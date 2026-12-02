"use server";

import { redirect } from "next/navigation";

import { createClient } from "@/lib/supabase/server";
import { verifyLoginCode, issueLoginCode, markSession2faVerified, type IssueResult } from "@/lib/auth/two-factor";

function back(type: "error" | "message", value: string): never {
  // Mantém sent=1 para o formulário seguir no estado "código enviado".
  redirect(`/verificar?sent=1&${type}=${encodeURIComponent(value)}`);
}

function issueError(result: IssueResult): string | null {
  if (result.ok) return null;
  if (result.reason === "cooldown") return "Aguarde um minuto antes de pedir outro código.";
  if (result.reason === "limit") return "Muitos códigos pedidos. Tente novamente em uma hora.";
  return "Não foi possível enviar o código agora. Tente novamente em instantes.";
}

async function sessionIdentity() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub as string | undefined;
  const email = data?.claims?.email as string | undefined;
  const sessionId = data?.claims?.session_id as string | undefined;
  if (!userId || !email) redirect("/login");
  return { userId, email, sessionId };
}

/** Envia o código pela 1ª vez (botão explícito) e passa para o estado "enviado". */
export async function sendCodeAction() {
  const { userId, email } = await sessionIdentity();
  const err = issueError(await issueLoginCode(userId, email));
  if (err) redirect(`/verificar?error=${encodeURIComponent(err)}`);
  redirect("/verificar?sent=1");
}

export async function verifyCodeAction(formData: FormData) {
  const code = String(formData.get("code") ?? "");
  const { userId, sessionId } = await sessionIdentity();

  const ok = await verifyLoginCode(userId, code);
  if (!ok) back("error", "Código inválido ou expirado. Tente novamente.");

  // O 2FA vale para ESTA sessão do Supabase (session_id do JWT), no banco.
  await markSession2faVerified(userId, sessionId);
  redirect("/dashboard");
}

export async function resendCodeAction() {
  const { userId, email } = await sessionIdentity();
  const err = issueError(await issueLoginCode(userId, email));
  if (err) back("error", err);
  back("message", "Enviamos um novo código para o seu e-mail.");
}
