import { NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";

import { cleanEnv } from "@/lib/env";
import { provisionGreennAccess, revokeGreennAccess } from "@/lib/access/provisioning";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Json } from "@/lib/supabase/database.types";

export const runtime = "nodejs";

/**
 * Webhook da Greenn (compra/reembolso).
 *
 * A Greenn não documenta como o token chega, então aceitamos em 3 lugares
 * (query ?token=, header, ou campo no corpo) e comparamos em tempo constante
 * com GREENN_WEBHOOK_TOKEN. O payload exato dos campos é logado cru na primeira
 * chamada real para confirmar/ajustar o mapeamento.
 *
 * Status (currentStatus): paid -> provisiona; refunded/chargedback -> bloqueia.
 */

function safeEqual(a: string, b: string) {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

function pick(obj: unknown, paths: string[]): string | undefined {
  if (!obj || typeof obj !== "object") return undefined;
  for (const path of paths) {
    let cur: unknown = obj;
    for (const part of path.split(".")) {
      if (cur && typeof cur === "object" && part in (cur as Record<string, unknown>)) {
        cur = (cur as Record<string, unknown>)[part];
      } else {
        cur = undefined;
        break;
      }
    }
    if (typeof cur === "string" && cur.trim()) return cur.trim();
    if (typeof cur === "number") return String(cur);
  }
  return undefined;
}

async function readBody(req: NextRequest): Promise<Record<string, unknown>> {
  const ctype = req.headers.get("content-type") ?? "";
  try {
    if (ctype.includes("application/json")) return (await req.json()) as Record<string, unknown>;
    if (ctype.includes("form")) {
      const form = await req.formData();
      return Object.fromEntries(form.entries());
    }
    const text = await req.text();
    return text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/**
 * Tira do payload o que não precisamos guardar (CPF/CNPJ, telefone, endereço,
 * token do webhook). Fica o necessário para métricas de venda.
 */
const PII_KEYS = /^(token|webhook_token|document|cpf|cnpj|cpf_cnpj|doc|phone|cellphone|cel|telefone|mobile|address|endereco|zipcode|cep|street|number|complement|neighborhood|ip)$/i;
function redactPii(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactPii);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (PII_KEYS.test(k)) continue;
      out[k] = redactPii(v);
    }
    return out;
  }
  return value;
}

export async function POST(req: NextRequest) {
  const expected = cleanEnv(process.env.GREENN_WEBHOOK_TOKEN);
  if (!expected) {
    console.error("[greenn] GREENN_WEBHOOK_TOKEN não configurado");
    return NextResponse.json({ ok: false, error: "not configured" }, { status: 503 });
  }

  const body = await readBody(req);

  // Token: query, header ou corpo.
  const provided =
    req.nextUrl.searchParams.get("token") ??
    req.headers.get("x-greenn-token") ??
    req.headers.get("x-webhook-token") ??
    (req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") || null) ??
    (typeof body.token === "string" ? body.token : null) ??
    (typeof body.webhook_token === "string" ? body.webhook_token : null);

  if (!provided || !safeEqual(provided, expected)) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }


  const status =
    pick(body, ["currentStatus", "sale.currentStatus", "sale.status", "status"]) ?? "";
  const email = pick(body, [
    "client.email",
    "customer.email",
    "buyer.email",
    "sale.client.email",
    "email",
  ]);
  const name = pick(body, ["client.name", "customer.name", "buyer.name", "sale.client.name", "name"]);
  const orderId = pick(body, ["sale.id", "saleId", "order_id", "id", "sale.code"]) ?? "";
  const normalized = status.toLowerCase();
  const eventName = pick(body, ["event"]) ?? null;

  // Log do evento para métricas de vendas (best-effort, não bloqueia).
  try {
    await createAdminClient()
      .from("greenn_events")
      .insert({
        order_id: orderId || null,
        email: email ?? null,
        status: normalized || null,
        event: eventName,
        raw: redactPii(body) as unknown as Json,
      });
  } catch (e) {
    console.error("[greenn] log event falhou:", e instanceof Error ? e.message : e);
  }

  // Retenção: eventos da Greenn com mais de 12 meses saem do banco.
  try {
    const limite = new Date(Date.now() - 365 * 86_400_000).toISOString();
    await createAdminClient().from("greenn_events").delete().lt("created_at", limite);
  } catch {
    // faxina best-effort
  }

  if (!email) {
    console.error("[greenn] webhook sem email — evento:", eventName, "status:", normalized);
    // 200 para não disparar retries; nada a fazer sem e-mail.
    return NextResponse.json({ ok: true, ignored: "no email" });
  }

  try {
    if (normalized === "paid") {
      const res = await provisionGreennAccess({ email, orderId, fullName: name ?? null });
      return NextResponse.json({ ok: res.ok, action: "provision", created: res.created, error: res.error });
    }
    if (normalized === "refunded" || normalized === "chargedback") {
      const res = await revokeGreennAccess({
        orderId: orderId || undefined,
        email: orderId ? undefined : email,
        status: normalized === "chargedback" ? "chargedback" : "refunded",
      });
      return NextResponse.json({ ok: res.ok, action: "revoke", error: res.error });
    }
    // refused/waiting_payment/etc — sem ação.
    return NextResponse.json({ ok: true, ignored: normalized || "unknown status" });
  } catch (err) {
    const message = err instanceof Error ? err.message : "erro inesperado";
    console.error("[greenn] webhook erro:", message);
    // 200 evita retry-storm; o erro fica no log para investigação.
    return NextResponse.json({ ok: false, error: message });
  }
}
