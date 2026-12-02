const DEFAULT_SUPABASE_URL = "https://phuomgqgucrcljwddrmq.supabase.co";

export function cleanEnv(value: string | undefined) {
  const cleaned = value?.trim();
  return cleaned && cleaned.length > 0 ? cleaned : undefined;
}

export function getPublicSupabaseConfig() {
  const url =
    cleanEnv(process.env.NEXT_PUBLIC_SUPABASE_URL) ??
    cleanEnv(process.env.Project_URL_SUPABASE) ??
    cleanEnv(process.env.PROJECT_URL_SUPABASE) ??
    DEFAULT_SUPABASE_URL;
  const publishableKey =
    cleanEnv(process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) ??
    cleanEnv(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) ??
    cleanEnv(process.env.PUBLISHABLE_KEY_SUPABASE) ??
    cleanEnv(process.env.ANON_PUBLIC_SUPABASE);

  if (!url || !publishableKey) {
    throw new Error(
      "Missing Supabase environment variables. Set NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY for browser usage, or PUBLISHABLE_KEY_SUPABASE for server-only usage.",
    );
  }

  return { url, publishableKey };
}

export function getSupabaseSecretKey() {
  return (
    cleanEnv(process.env.SUPABASE_SECRET_KEY) ??
    cleanEnv(process.env.SUPABASE_SERVICE_ROLE_KEY) ??
    cleanEnv(process.env.SECRET_KEYS_SUPABASE) ??
    cleanEnv(process.env.SERVICE_ROLE_SUPABASE)
  );
}

/**
 * Papéis da equipe interna (staff) com acesso ao painel admin.
 * - "admin": dono — pode tudo, inclusive remover/bloquear outros admins.
 * - "writer": acesso total ao painel, mas NÃO pode remover/bloquear um admin.
 */
export type StaffRole = "admin" | "writer";

/**
 * Papéis vêm SÓ da tabela user_roles (gravada pelo /admin/usuarios e pela
 * migration 0030, que semeou a equipe atual por id). Nada de papel derivado
 * de e-mail: o claim de e-mail do JWT pode ser trocado/registrado pelo próprio
 * usuário, então ele nunca decide permissão.
 *
 * Contas protegidas (por ID de auth.users, não por e-mail): o papel delas é
 * fixo e ninguém pelo painel troca o papel, bloqueia ou remove. É a conta do
 * desenvolvedor, que precisa continuar entrando no painel aconteça o que
 * acontecer com os outros papéis.
 */
const PROTECTED_ACCOUNTS: Readonly<Record<string, StaffRole>> = {
  "aa7a61df-92c6-4c74-bb70-675c91e9cd10": "writer",
};

export function isProtectedAccount(userId: string | null | undefined): boolean {
  return Boolean(userId && PROTECTED_ACCOUNTS[userId]);
}

/** Papel fixo da conta protegida, ou null se a conta não é protegida. */
export function protectedRoleForId(userId: string | null | undefined): StaffRole | null {
  return (userId && PROTECTED_ACCOUNTS[userId]) || null;
}

/**
 * Deploy Hook (Vercel) da landing. O Publicar do /admin dispara este hook para
 * rebuildar a LP: o HTML servido é pré-renderizado no build, então sem rebuild
 * o Google e as IAs continuam lendo o conteúdo anterior (o navegador não —
 * o JS hidrata com o banco).
 */
export function getLandingDeployHookUrl() {
  return cleanEnv(process.env.LANDING_DEPLOY_HOOK_URL);
}

export function getAppUrl() {
  const explicitUrl = cleanEnv(process.env.NEXT_PUBLIC_APP_URL);
  if (explicitUrl) return explicitUrl;

  const vercelProductionUrl = cleanEnv(process.env.VERCEL_PROJECT_PRODUCTION_URL);
  if (vercelProductionUrl) return `https://${vercelProductionUrl}`;

  const vercelUrl = cleanEnv(process.env.VERCEL_URL);
  if (vercelUrl) return `https://${vercelUrl}`;

  return "http://localhost:3000";
}
