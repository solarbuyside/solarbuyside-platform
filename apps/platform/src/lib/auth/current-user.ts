import { cache } from "react";
import { redirect } from "next/navigation";

import { createClient } from "@/lib/supabase/server";
import { isUserRole, type UserRole } from "@/lib/auth/roles";
import { resolveRole } from "@/lib/auth/role-resolution";
import { isProtectedAccount } from "@/lib/env";
import type { AppAccessStatus } from "@/lib/supabase/database.types";

import { callRpc } from "@/lib/supabase/rpc";
/** Papel do usuário no painel. "user" = comprador comum (sem acesso ao admin). */
export type { UserRole };

export type CurrentUser = {
  id: string;
  email: string | null;
  fullName: string | null;
  /** "admin" | "writer" = equipe (acessa o painel); "user" = comprador. */
  role: UserRole;
  /** Atalho de gating: true para qualquer membro da equipe (admin ou writer). */
  isAdmin: boolean;
};

type SessionClaims = {
  sub: string;
  email: string | null;
  fullName: string | null;
  /** id da sessão do Supabase (claim session_id) — o 2FA é amarrado a ela. */
  sessionId: string | null;
};

type GateProfile = {
  access_expires_at: string | null;
  access_source: string | null;
  blocked_at: string | null;
  password_set_at: string | null;
  onboarded_at: string | null;
  full_name: string | null;
  phone: string | null;
  company_name: string | null;
};

/**
 * Identidade da sessão — UMA verificação por request (memoizada com React
 * cache()). `getClaims()` valida o JWT localmente (sem ida ao Auth server com
 * chaves assimétricas), então é seguro e rápido. Layout, páginas e actions que
 * chamam isto no mesmo request reusam o mesmo resultado.
 */
export const getSessionClaims = cache(async (): Promise<SessionClaims | null> => {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();
  if (error || !data?.claims?.sub) return null;
  const claims = data.claims;
  const meta = (claims.user_metadata ?? {}) as { full_name?: string };
  return {
    sub: claims.sub,
    email: (claims.email as string | undefined) ?? null,
    fullName: meta.full_name ?? null,
    sessionId: (claims.session_id as string | undefined) ?? null,
  };
});

/**
 * Status de acesso do usuário logado, calculado NO BANCO
 * (public.app_access_status, migration 0030): bloqueio, origem/validade do
 * acesso pago, 2FA desta sessão e senha do 1º acesso. É a mesma regra que a
 * RLS usa, então página, action, rota e REST do Supabase concordam.
 * Memoizado por request. Falha de consulta = sem acesso (fecha por padrão).
 */
export const getAppAccessStatus = cache(async (): Promise<AppAccessStatus> => {
  const claims = await getSessionClaims();
  if (!claims) return "anon";
  const supabase = await createClient();
  const { data, error } = await callRpc(supabase, "app_access_status");
  if (error || !data) {
    console.error("[access] app_access_status falhou:", error?.message);
    return "no_access";
  }
  return data;
});

/**
 * Para páginas do app: garante acesso liberado antes de buscar qualquer dado
 * pago, redirecionando conforme o status (o layout não é fronteira de
 * autorização — uma navegação parcial pode pulá-lo).
 */
export async function requirePageAccess(): Promise<void> {
  const status = await getAppAccessStatus();
  if (status === "ok") return;
  if (status === "anon") redirect("/login");
  if (status === "needs_2fa") redirect("/verificar");
  if (status === "needs_password") redirect("/update-password");
  redirect(`/acesso-bloqueado?motivo=${status === "expired" ? "expired" : "blocked"}`);
}

export class AccessDeniedError extends Error {
  constructor(public status: AppAccessStatus) {
    super(`Acesso negado (${status}).`);
    this.name = "AccessDeniedError";
  }
}

/**
 * Exige acesso liberado (status "ok"). Use no início de toda server action,
 * route handler e página do app que entrega conteúdo pago ou grava dados —
 * nunca confie só no layout. Lança AccessDeniedError; devolve o userId.
 */
export async function requireAppAccess(): Promise<string> {
  const claims = await getSessionClaims();
  if (!claims) throw new AccessDeniedError("anon");
  const status = await getAppAccessStatus();
  if (status !== "ok") throw new AccessDeniedError(status);
  return claims.sub;
}

/**
 * Perfil de gating — UMA query por request (memoizada). Traz todas as colunas
 * que o portão do app + telas precisam, evitando N consultas separadas. Null se
 * não logado ou se a query falhar (o portão não trava o app em falha).
 */
export const getGateProfile = cache(async (): Promise<GateProfile | null> => {
  const claims = await getSessionClaims();
  if (!claims) return null;
  const supabase = await createClient();
  const { data } = await supabase
    .from("profiles")
    .select("access_expires_at,access_source,blocked_at,password_set_at,onboarded_at,full_name,phone,company_name")
    .eq("id", claims.sub)
    .maybeSingle();
  return data ?? null;
});

/**
 * Papel salvo na tabela user_roles — UMA query por request (memoizada). Lida
 * com a sessão do próprio usuário (a RLS só deixa ler a própria linha). Falha
 * ou tabela ausente = null, e vale o papel padrão do código.
 */
const getStoredRole = cache(async (userId: string): Promise<UserRole | null> => {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", userId)
      .maybeSingle();
    if (error) return null;
    return isUserRole(data?.role) ? data.role : null;
  } catch {
    return null;
  }
});

/** Reads the authenticated user's identity for UI (header, admin gating). */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const claims = await getSessionClaims();
  if (!claims) return null;

  // Papel salvo no banco (o Francis troca pelo /admin/usuarios); sem papel
  // salvo é comprador. Conta protegida tem papel fixo (por id). Equipe
  // bloqueada perde o papel na hora: vira comprador bloqueado no portão.
  const resolved = resolveRole(claims.sub, await getStoredRole(claims.sub));
  const blocked = Boolean((await getGateProfile())?.blocked_at);
  const role = blocked && !isProtectedAccount(claims.sub) ? "user" : resolved;

  return {
    id: claims.sub,
    email: claims.email,
    fullName: claims.fullName,
    role,
    isAdmin: role !== "user",
  };
});

/** True quando o usuário logado é da equipe (admin ou editor). */
async function isStaffSession(): Promise<boolean> {
  return (await getCurrentUser())?.isAdmin ?? false;
}

export type AccessGate = { allowed: boolean; reason: "ok" | "expired" | "blocked" };

/**
 * Dias restantes de acesso do usuário logado (não-admin). Retorna null para
 * admin, conta sem validade, ou não logado. Usado no aviso de expiração
 * (banner de contagem regressiva nos últimos dias).
 */
export async function getAccessExpiry(): Promise<{ expiresAt: string; daysLeft: number } | null> {
  const claims = await getSessionClaims();
  if (!claims || (await isStaffSession())) return null;

  const exp = (await getGateProfile())?.access_expires_at;
  if (!exp) return null;
  const daysLeft = Math.ceil((new Date(exp).getTime() - Date.now()) / 86_400_000);
  return { expiresAt: exp, daysLeft };
}

/**
 * Portão de acesso pago (épico GREENN), derivado do status calculado no banco.
 * Fecha por padrão: conta sem origem de acesso (criada direto no Supabase
 * Auth), bloqueada ou expirada não passa. Equipe passa (exceto bloqueada).
 */
export async function getAccessGate(): Promise<AccessGate> {
  const status = await getAppAccessStatus();
  if (status === "expired") return { allowed: false, reason: "expired" };
  if (status === "blocked" || status === "no_access") return { allowed: false, reason: "blocked" };
  return { allowed: true, reason: "ok" };
}

export type ProfileDetails = {
  fullName: string | null;
  phone: string | null;
  companyName: string | null;
};

/**
 * True quando o usuário ainda NÃO concluiu o onboarding (primeiro acesso).
 * Se não houver linha de perfil ainda, tratamos como primeiro acesso.
 */
export async function needsOnboarding(): Promise<boolean> {
  const claims = await getSessionClaims();
  if (!claims) return false;
  return !(await getGateProfile())?.onboarded_at;
}

/**
 * True quando o usuário ainda NÃO criou a própria senha (1º acesso Greenn).
 * O provisionamento cria a conta com senha aleatória e password_set_at NULL;
 * o app deve forçar /update-password até a senha ser definida. Admin nunca cai
 * aqui (não passa pelo provisionamento).
 */
export async function needsPasswordSetup(): Promise<boolean> {
  const claims = await getSessionClaims();
  if (!claims || (await isStaffSession())) return false;
  const data = await getGateProfile();
  if (!data) return false; // não trava o app em falha de query
  return !data.password_set_at;
}

/** Reads the editable profile row for the current user. */
export async function getProfileDetails(): Promise<ProfileDetails | null> {
  const claims = await getSessionClaims();
  if (!claims) return null;
  const data = await getGateProfile();
  if (!data) return { fullName: null, phone: null, companyName: null };
  return {
    fullName: data.full_name,
    phone: data.phone,
    companyName: data.company_name,
  };
}
