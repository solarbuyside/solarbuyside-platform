import { NextResponse, type NextRequest } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/server";
import { getAppUrl } from "@/lib/env";
import { makeRecoveryToken, RECOVERY_COOKIE, RECOVERY_TTL_SEC } from "@/lib/auth/two-factor";

/**
 * Callback de autenticação por e-mail (recuperação de senha, 1º acesso Greenn,
 * confirmação).
 *
 * - `code` (PKCE, vindo do resetPasswordForEmail): troca direto no GET. Só
 *   funciona no navegador que pediu o reset (o verifier está no cookie dele),
 *   então não dá para um terceiro forçar a sessão dele em outra pessoa.
 * - `token_hash` (links que nós montamos): o GET só leva à tela
 *   /auth/confirmar, onde a pessoa clica em "Continuar". A troca do token por
 *   sessão acontece no POST, com checagem de Origin. Sem isso, um link GET
 *   com o token de OUTRA conta (login CSRF) trocava a sessão da vítima.
 *
 * Em sucesso grava o cookie assinado RECOVERY_COOKIE (15 min): é a prova de
 * que a pessoa abriu o link do próprio e-mail, exigida pelo
 * updatePasswordAction.
 */

function safeNext(raw: string | null): string {
  const next = raw ?? "/update-password";
  if (!next.startsWith("/") || next.startsWith("//") || /[\\\u0000-\u001f\u007f]/.test(next)) {
    return "/update-password";
  }
  return next;
}

function fail(origin: string) {
  return NextResponse.redirect(
    `${origin}/login?error=${encodeURIComponent("Link inválido ou expirado. Solicite um novo.")}`,
    303,
  );
}

function success(origin: string, next: string, userId: string) {
  const response = NextResponse.redirect(`${origin}${next}`, 303);
  response.cookies.set(RECOVERY_COOKIE, makeRecoveryToken(userId), {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
    maxAge: RECOVERY_TTL_SEC,
  });
  return response;
}

export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type");
  const code = searchParams.get("code");
  const next = safeNext(searchParams.get("next"));

  if (tokenHash && type) {
    const params = new URLSearchParams({ token_hash: tokenHash, type, next });
    return NextResponse.redirect(`${origin}/auth/confirmar?${params.toString()}`);
  }

  if (code) {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    const userId = data?.user?.id ?? data?.session?.user.id;
    if (!error && userId) return success(origin, next, userId);
  }

  return fail(origin);
}

export async function POST(request: NextRequest) {
  const { origin } = new URL(request.url);

  // Só aceita o POST vindo das nossas próprias páginas.
  const sentOrigin = request.headers.get("origin");
  const allowed = new Set([origin, new URL(getAppUrl()).origin]);
  if (!sentOrigin || !allowed.has(sentOrigin)) return fail(origin);

  const form = await request.formData();
  const tokenHash = String(form.get("token_hash") ?? "");
  const type = String(form.get("type") ?? "") as EmailOtpType;
  const next = safeNext(String(form.get("next") ?? ""));
  if (!tokenHash || !type) return fail(origin);

  const supabase = await createClient();
  const { data, error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
  const userId = data?.user?.id ?? data?.session?.user.id;
  if (error || !userId) return fail(origin);
  return success(origin, next, userId);
}
