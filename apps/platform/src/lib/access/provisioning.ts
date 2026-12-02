import { createAdminClient } from "@/lib/supabase/admin";
import { getAppUrl } from "@/lib/env";
import { computeAccessExpiry } from "@/lib/access/access-policy";
import { sendAccessEmail } from "@/lib/email/brevo";
import type { Database } from "@/lib/supabase/database.types";

import { callRpc } from "@/lib/supabase/rpc";
type ProfileUpdate = Database["public"]["Tables"]["profiles"]["Update"];

/**
 * Provisão de acesso pós-compra (Greenn). Server-only.
 *
 * Fluxo: cria (ou reaproveita) o usuário no Supabase, marca a validade de 6
 * meses no profile, gera o link seguro de definição de senha (sem enviar
 * e-mail pelo Supabase) e dispara o e-mail de acesso pelo Brevo.
 */

export type ProvisionInput = {
  email: string;
  orderId: string;
  fullName?: string | null;
};

export type ProvisionResult = { ok: boolean; created: boolean; error?: string };

/** Id do usuário pelo e-mail do AUTH (não por profiles.email). */
async function authUserIdByEmail(email: string): Promise<string | null> {
  const { data, error } = await callRpc(createAdminClient(), "auth_user_id_by_email", { p_email: email });
  if (error) return null;
  return data ?? null;
}

export async function provisionGreennAccess(input: ProvisionInput): Promise<ProvisionResult> {
  const email = input.email.trim().toLowerCase();
  if (!email) return { ok: false, created: false, error: "email vazio" };

  const admin = createAdminClient();

  // 1. Cria ou reaproveita o usuário (busca pelo e-mail do auth.users).
  let userId: string | null = null;
  let created = false;
  const createRes = await admin.auth.admin.createUser({
    email,
    email_confirm: true,
    user_metadata: input.fullName ? { full_name: input.fullName } : undefined,
  });

  if (createRes.data?.user) {
    userId = createRes.data.user.id;
    created = true;
  } else {
    userId = await authUserIdByEmail(email);
  }

  if (!userId) {
    return { ok: false, created: false, error: "não foi possível criar/encontrar o usuário" };
  }

  // 2. Registra o pedido (1:N por conta) e libera/estende o acesso.
  if (input.orderId) {
    const { error: orderErr } = await admin
      .from("greenn_orders")
      .upsert({ order_id: input.orderId, user_id: userId, status: "paid", updated_at: new Date().toISOString() });
    if (orderErr) return { ok: false, created, error: `falha ao registrar pedido: ${orderErr.message}` };
  }

  const { data: current } = await admin
    .from("profiles")
    .select("access_expires_at,access_source,password_set_at")
    .eq("id", userId)
    .maybeSingle();

  const newExpiry = computeAccessExpiry(new Date());
  const update: ProfileUpdate = { blocked_at: null };
  const manualAccount = current?.access_source === "admin" || current?.access_source === "legacy";
  if (!manualAccount) {
    // Nunca encurta: fica com a maior validade entre a atual e a nova.
    const currentExpiry = current?.access_expires_at ? new Date(current.access_expires_at) : null;
    update.access_expires_at = (
      currentExpiry && currentExpiry > newExpiry ? currentExpiry : newExpiry
    ).toISOString();
    update.access_source = "greenn";
    update.greenn_order_id = input.orderId || null;
  }
  // Conta manual/legado (sem validade) continua sem validade.
  if (created && input.fullName) update.full_name = input.fullName;
  const { error: updateErr } = await admin.from("profiles").update(update).eq("id", userId);
  if (updateErr) {
    return { ok: false, created, error: `falha ao atualizar profile: ${updateErr.message}` };
  }

  // Compra paga tira o ban de um bloqueio anterior.
  if (!created) await admin.auth.admin.updateUserById(userId, { ban_duration: "none" });

  // Conta que já tem senha própria não recebe link de criar senha de novo.
  if (!created && current?.password_set_at) return { ok: true, created };

  // 3. Gera o link seguro (NÃO envia e-mail) e dispara via Brevo. Usamos o
  // token_hash através da nossa rota /auth/confirm (estabelece a sessão
  // server-side) em vez do action_link cru, que cairia no /update-password
  // sem sessão.
  const { data: linkData, error: linkErr } = await admin.auth.admin.generateLink({
    type: "recovery",
    email,
    options: { redirectTo: `${getAppUrl()}/update-password` },
  });
  const tokenHash = linkData?.properties?.hashed_token;
  if (linkErr || !tokenHash) {
    return { ok: false, created, error: `falha ao gerar link: ${linkErr?.message ?? "sem token_hash"}` };
  }
  const actionLink = `${getAppUrl()}/auth/confirm?token_hash=${encodeURIComponent(tokenHash)}&type=recovery&next=${encodeURIComponent("/update-password")}`;

  const mail = await sendAccessEmail({
    to: email,
    name: input.fullName ?? null,
    actionLink,
  });
  if (!mail.ok) {
    return { ok: false, created, error: `acesso provisionado, mas e-mail falhou: ${mail.error ?? mail.status}` };
  }

  return { ok: true, created };
}

/**
 * Reembolso/chargeback de um pedido. Marca o pedido; a conta só é bloqueada
 * se NÃO sobrar outro pedido pago cobrindo-a e se o acesso dela veio da
 * Greenn (conta manual/legado não é bloqueada por pedido de terceiros).
 * Bloqueio também bane no Auth e derruba o 2FA das sessões abertas.
 */
export async function revokeGreennAccess(input: {
  orderId?: string;
  email?: string;
  status?: "refunded" | "chargedback";
}): Promise<{ ok: boolean; error?: string; blocked?: boolean }> {
  const admin = createAdminClient();
  const status = input.status ?? "refunded";

  let userId: string | null = null;
  if (input.orderId) {
    const { data: order } = await admin
      .from("greenn_orders")
      .select("user_id")
      .eq("order_id", input.orderId)
      .maybeSingle();
    userId = order?.user_id ?? null;
    if (userId) {
      await admin
        .from("greenn_orders")
        .update({ status, updated_at: new Date().toISOString() })
        .eq("order_id", input.orderId);
    }
  } else if (input.email) {
    userId = await authUserIdByEmail(input.email);
  } else {
    return { ok: false, error: "informe orderId ou email" };
  }
  if (!userId) return { ok: true, blocked: false }; // pedido desconhecido: nada a bloquear

  const [{ data: paid }, { data: profile }] = await Promise.all([
    admin.from("greenn_orders").select("order_id").eq("user_id", userId).eq("status", "paid").limit(1),
    admin.from("profiles").select("access_source").eq("id", userId).maybeSingle(),
  ]);
  if ((paid ?? []).length > 0) return { ok: true, blocked: false };
  if (profile?.access_source !== "greenn") return { ok: true, blocked: false };

  const { error } = await admin
    .from("profiles")
    .update({ blocked_at: new Date().toISOString() })
    .eq("id", userId);
  if (error) return { ok: false, error: error.message };
  await admin.auth.admin.updateUserById(userId, { ban_duration: "876000h" });
  await admin.from("session_2fa").delete().eq("user_id", userId);
  return { ok: true, blocked: true };
}
