import { headers } from "next/headers";

import { createAdminClient } from "@/lib/supabase/admin";

import { callRpc } from "@/lib/supabase/rpc";
/**
 * Limite de uso por chave numa janela (tabela rate_limit_hits, função
 * public.rate_limit_take da migration 0030). Server-only, via service role.
 *
 * true = pode seguir (e o uso foi registrado); false = estourou o limite.
 * Falha do banco não trava o fluxo (fica registrada no log): o limite protege
 * cota de e-mail e volume, e não deve derrubar o login se o banco piscar.
 */
export async function takeRateLimit(key: string, windowSeconds: number, max: number): Promise<boolean> {
  try {
    const { data, error } = await callRpc(createAdminClient(), "rate_limit_take", {
      p_key: key,
      p_window: `${windowSeconds} seconds`,
      p_max: max,
    });
    if (error) {
      console.error("[rate-limit] rpc falhou:", error.message);
      return true;
    }
    return data === true;
  } catch (err) {
    console.error("[rate-limit] erro:", err instanceof Error ? err.message : err);
    return true;
  }
}

/** IP do cliente como a Vercel repassa (x-real-ip / 1º de x-forwarded-for). */
export async function clientIp(): Promise<string> {
  const h = await headers();
  return (
    h.get("x-real-ip")?.trim() ||
    h.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown"
  );
}

/** Normaliza e-mail para chave de limite. */
export function emailKey(email: string): string {
  return email.trim().toLowerCase().slice(0, 200);
}
