import { createServerClient } from "@supabase/ssr";
import { type NextRequest, NextResponse } from "next/server";

import { getPublicSupabaseConfig } from "@/lib/env";

const protectedPrefixes = [
  "/dashboard",
  "/avaliacoes",
  "/historico",
  "/dicas",
  "/curso",
  "/curadoria",
  "/configuracoes",
  "/admin",
];
// Rotas de API que entregam conteúdo pago ou dados do painel: mesmas regras,
// mas respondem 401/403 em JSON em vez de redirecionar.
const protectedApiPrefixes = ["/api/manual", "/api/admin"];
// /update-password NÃO entra aqui: a sessão de recovery/1º acesso é autenticada
// e PRECISA acessar essa tela pra criar/redefinir a senha. (Se entrasse, o
// middleware mandaria pro /dashboard e o usuário nunca criaria senha.)
const authPrefixes = ["/login", "/cadastro", "/reset-password"];

export async function proxy(request: NextRequest) {
  const { url, publishableKey } = getPublicSupabaseConfig();
  let response = NextResponse.next({ request });

  const supabase = createServerClient(url, publishableKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        cookiesToSet.forEach(({ name, value }) => {
          request.cookies.set(name, value);
        });

        response = NextResponse.next({ request });

        cookiesToSet.forEach(({ name, value, options }) => {
          response.cookies.set(name, value, options);
        });

        Object.entries(headers).forEach(([key, value]) => {
          response.headers.set(key, value);
        });
      },
    },
  });

  const pathname = request.nextUrl.pathname;
  const isProtectedApi = protectedApiPrefixes.some((prefix) => pathname.startsWith(prefix));
  const isProtectedRoute =
    isProtectedApi || protectedPrefixes.some((prefix) => pathname.startsWith(prefix));
  const isAuthRoute = authPrefixes.some((prefix) => pathname.startsWith(prefix));
  const { data } = await supabase.auth.getClaims();
  const isAuthenticated = Boolean(data?.claims);

  if (isProtectedApi && !isAuthenticated) {
    return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
  }

  if (isProtectedRoute && !isAuthenticated) {
    const redirectUrl = request.nextUrl.clone();
    redirectUrl.pathname = "/login";
    redirectUrl.searchParams.set("next", pathname);
    return NextResponse.redirect(redirectUrl);
  }

  // Portão de acesso em TODO request protegido (páginas, navegação RSC,
  // server actions e rotas) — não só no layout, que uma navegação parcial
  // pode pular. A regra mora no banco (public.app_access_status): bloqueio,
  // acesso pago, 2FA desta sessão e senha do 1º acesso.
  if (isProtectedRoute && isAuthenticated) {
    const { data: status, error } = await supabase.rpc("app_access_status");
    const st = error ? "no_access" : (status as string | null) ?? "no_access";
    if (st !== "ok") {
      if (isProtectedApi) {
        return NextResponse.json({ error: "Acesso não liberado.", status: st }, { status: 403 });
      }
      const target = request.nextUrl.clone();
      target.search = "";
      if (st === "needs_2fa") target.pathname = "/verificar";
      else if (st === "needs_password") target.pathname = "/update-password";
      else if (st === "anon") target.pathname = "/login";
      else {
        target.pathname = "/acesso-bloqueado";
        target.searchParams.set("motivo", st === "expired" ? "expired" : "blocked");
      }
      const redirect = NextResponse.redirect(target);
      response.cookies.getAll().forEach((c) => redirect.cookies.set(c));
      return redirect;
    }
  }

  if (isAuthRoute && isAuthenticated) {
    const redirectUrl = request.nextUrl.clone();
    redirectUrl.pathname = "/dashboard";
    redirectUrl.search = "";
    return NextResponse.redirect(redirectUrl);
  }

  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
