import { createHash, createHmac, randomInt, timingSafeEqual } from "node:crypto";

import { createAdminClient } from "@/lib/supabase/admin";
import { getSupabaseSecretKey } from "@/lib/env";
import { sendLoginCodeEmail } from "@/lib/email/brevo";
import { takeRateLimit } from "@/lib/security/rate-limit";

import { callRpc } from "@/lib/supabase/rpc";
/**
 * 2FA por e-mail no login (server-only). A cada login com senha (de não-admin),
 * gera um código de 6 dígitos enviado por e-mail; o app só libera após verificar.
 *
 * O "estado verificado" mora no BANCO (tabela session_2fa), amarrado ao
 * session_id do JWT do Supabase — não num cookie. Assim ele vale para a RLS e
 * para a REST do Supabase (função public.app_access_status, migration 0030),
 * morre junto com a sessão e não dá para reaproveitar em outro login.
 */

const CODE_TTL_MIN = 10;
/** Envios de código: 1 a cada 60 s e no máximo 5 por hora, por usuário. */
const SEND_COOLDOWN_SEC = 60;
const SEND_MAX_PER_HOUR = 5;

function hashCode(code: string) {
  return createHash("sha256").update(code).digest("hex");
}

/** Chave do HMAC. Sem a service key configurada, falha — nunca uma constante. */
function signingSecret(): string {
  const secret = getSupabaseSecretKey();
  if (!secret) throw new Error("Chave do servidor ausente: configure a service key do Supabase.");
  return secret;
}

/** Marca a sessão atual (session_id do JWT) como verificada no 2FA. */
export async function markSession2faVerified(userId: string, sessionId: string | undefined | null) {
  if (!sessionId) return;
  const admin = createAdminClient();
  await admin
    .from("session_2fa")
    .upsert({ session_id: sessionId, user_id: userId, verified_at: new Date().toISOString() });
}

/** Esquece as verificações de 2FA do usuário (logout / troca de senha). */
export async function clearSession2fa(userId: string) {
  await createAdminClient().from("session_2fa").delete().eq("user_id", userId);
}

/**
 * Prova de que a sessão veio de um link enviado ao e-mail (recuperação de
 * senha / 1º acesso), gravada pelo /auth/confirm. Só com ela (ou com o 2FA já
 * verificado) o /update-password troca a senha e libera o 2FA — sem isso, quem
 * soubesse só a senha trocava a senha e pulava o código por e-mail.
 */
export const RECOVERY_COOKIE = "sb-recovery";
export const RECOVERY_TTL_SEC = 15 * 60;

export function makeRecoveryToken(userId: string, expiresAtMs = Date.now() + RECOVERY_TTL_SEC * 1000): string {
  const sig = createHmac("sha256", signingSecret()).update(`recovery:${userId}:${expiresAtMs}`).digest("hex");
  return `${expiresAtMs}.${sig}`;
}

export function verifyRecoveryToken(userId: string, token: string | undefined | null): boolean {
  if (!token) return false;
  const [expRaw] = token.split(".");
  const exp = Number(expRaw);
  if (!Number.isFinite(exp) || exp < Date.now()) return false;
  const a = Buffer.from(token);
  const b = Buffer.from(makeRecoveryToken(userId, exp));
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export type IssueResult = { ok: true } | { ok: false; reason: "cooldown" | "limit" | "email" };

/**
 * Gera + envia o código por e-mail, respeitando o limite de envios (protege a
 * cota da Brevo e impede zerar o contador de tentativas à vontade).
 */
export async function issueLoginCode(userId: string, email: string): Promise<IssueResult> {
  if (!(await takeRateLimit(`2fa-cooldown:${userId}`, SEND_COOLDOWN_SEC, 1))) {
    return { ok: false, reason: "cooldown" };
  }
  if (!(await takeRateLimit(`2fa-hour:${userId}`, 3600, SEND_MAX_PER_HOUR))) {
    return { ok: false, reason: "limit" };
  }
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const admin = createAdminClient();
  const expiresAt = new Date(Date.now() + CODE_TTL_MIN * 60_000).toISOString();
  await admin
    .from("login_2fa_codes")
    .upsert(
      { user_id: userId, code_hash: hashCode(code), expires_at: expiresAt, attempts: 0 },
      { onConflict: "user_id" },
    );
  const sent = await sendLoginCodeEmail(email, code);
  return sent.ok ? { ok: true } : { ok: false, reason: "email" };
}

/**
 * Verifica o código. A tentativa é contada no banco ANTES da comparação, numa
 * única instrução (public.consume_login_code), então requisições concorrentes
 * não furam o limite de 5. Consome o código em caso de sucesso.
 */
export async function verifyLoginCode(userId: string, code: string): Promise<boolean> {
  const clean = code.replace(/\D/g, "");
  if (clean.length !== 6) return false;
  const { data, error } = await callRpc(createAdminClient(), "consume_login_code", {
    p_user: userId,
    p_hash: hashCode(clean),
  });
  if (error) {
    console.error("[2fa] consume_login_code falhou:", error.message);
    return false;
  }
  return data === true;
}
