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

/**
 * Content-Security-Policy com nonce por request. O Next lê o nonce do
 * cabeçalho CSP do request e o aplica nos próprios scripts; com
 * 'strict-dynamic', script inline sem nonce e handlers `on*=` são bloqueados —
 * mesmo que um texto com HTML escape da sanitização, ele não executa.
 */
function buildCsp(nonce: string, supabaseUrl: string): string {
  const supabase = new URL(supabaseUrl).origin;
  const supabaseWs = supabase.replace(/^https:/, "wss:");
  const dev = process.env.NODE_ENV !== "production";
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    `connect-src 'self' ${supabase} ${supabaseWs} https://vitals.vercel-insights.com`,
    "worker-src 'self' blob:",
    "frame-src https://solarbuyside.com.br https://www.solarbuyside.com.br",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ].join("; ");
}

export async function proxy(request: NextRequest) {
  const { url, publishableKey } = getPublicSupabaseConfig();
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const csp = buildCsp(nonce, url);

  // O request segue com o nonce/CSP (o Next usa para marcar os scripts dele).
  const nextWithCsp = () => {
    const headers = new Headers(request.headers);
    headers.set("x-nonce", nonce);
    headers.set("Content-Security-Policy", csp);
    const res = NextResponse.next({ request: { headers } });
    res.headers.set("Content-Security-Policy", csp);
    return res;
  };

  let response = nextWithCsp();

  const supabase = createServerClient(url, publishableKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        cookiesToSet.forEach(({ name, value }) => {
          request.cookies.set(name, value);
        });

        response = nextWithCsp();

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
