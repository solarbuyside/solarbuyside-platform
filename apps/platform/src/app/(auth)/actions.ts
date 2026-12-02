"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAppUrl } from "@/lib/env";
import { resolveRoleById } from "@/lib/auth/role-store";
import { getAppAccessStatus } from "@/lib/auth/current-user";
import { markSession2faVerified, RECOVERY_COOKIE, verifyRecoveryToken } from "@/lib/auth/two-factor";
import { safeNextPath } from "@/lib/auth/safe-next";
import { clientIp, emailKey, takeRateLimit } from "@/lib/security/rate-limit";
import { validatePassword } from "@/lib/auth/password-rules";
import { sendAccessEmail } from "@/lib/email/brevo";

function stringValue(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

function redirectWith(pathname: string, type: "error" | "message", value: string) {
  const params = new URLSearchParams({ [type]: value });
  redirect(`${pathname}?${params.toString()}`);
}

export async function signInAction(formData: FormData) {
  const email = stringValue(formData, "email");
  const password = stringValue(formData, "password");
  const next = safeNextPath(stringValue(formData, "next"));

  if (!email || !password) {
    redirectWith("/login", "error", "Informe e-mail e senha.");
  }

  // Força bruta: no máximo 10 tentativas por e-mail e 50 por IP a cada 15 min.
  // A mensagem é a mesma do erro de senha (não revela o limite a quem testa).
  const ip = await clientIp();
  const allowed =
    (await takeRateLimit(`login:ip:${ip}`, 900, 50)) &&
    (await takeRateLimit(`login:email:${emailKey(email)}`, 900, 10));
  if (!allowed) {
    redirectWith("/login", "error", "Muitas tentativas. Aguarde alguns minutos e tente novamente.");
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });

  if (error) {
    console.error("[signIn] supabase error:", error.status, error.code, error.message);
    const friendly =
      error.code === "email_not_confirmed"
        ? "Confirme seu e-mail antes de entrar."
        : "Nao foi possivel entrar. Confira seus dados.";
    redirectWith("/login", "error", friendly);
  }

  // Cada login abre uma sessão nova do Supabase (session_id novo), e o 2FA é
  // amarrado à sessão no banco — então todo login exige o código de novo.

  // Refresh server-rendered routes so the freshly written session cookies are
  // picked up before navigating, avoiding the client "unexpected response" race.
  revalidatePath("/", "layout");

  // Equipe (admin/editor) não passa pelo 2FA por e-mail. O papel vem do banco
  // (user_roles), igual ao portão do app, para os dois nunca discordarem.
  if (!data.user || (await resolveRoleById(data.user.id)) !== "user") {
    redirect(next);
  }

  // Não-admin: vai para a verificação. O código NÃO é enviado automaticamente
  // — a tela /verificar tem um botão "Enviar código" (ação explícita, evita
  // o caso de chegar na tela sem código). Ver sendCodeAction.
  redirect("/verificar");
}

export async function signUpAction() {
  // Cadastro público FECHADO (modelo gated GREENN): a conta nasce pela compra
  // do Manual + Código, provisionada pelo webhook. Não há auto-cadastro.
  redirectWith(
    "/login",
    "message",
    "O acesso é liberado após a compra do Manual Solar Buy-Side. Use o e-mail da compra para entrar.",
  );
}

/**
 * 1º acesso fora do link da compra. Quem comprou (Manual/PDF) já tem conta
 * provisionada pela Greenn, mas pode chegar ao site sem ter clicado no e-mail
 * inicial. Aqui ele informa o e-mail da compra e reenviamos o mesmo link seguro
 * de criação de senha (token recovery via Brevo, idêntico ao provisionamento).
 *
 * Anti-enumeração: a resposta é SEMPRE neutra — não revelamos se o e-mail tem
 * acesso. Se a conta não existir, geramos silêncio (nenhum e-mail é enviado).
 */
async function sendFirstAccessLink(email: string): Promise<void> {
  const admin = createAdminClient();
  const { data: linkData, error: linkErr } = await admin.auth.admin.generateLink({
    type: "recovery",
    email,
    options: { redirectTo: `${getAppUrl()}/update-password` },
  });
  const tokenHash = linkData?.properties?.hashed_token;
  const userId = linkData?.user?.id;
  if (linkErr || !tokenHash || !userId) return; // conta inexistente: silêncio

  // Perfil pelo ID do auth (não por profiles.email, que não é fonte de verdade).
  const { data: profile } = await admin
    .from("profiles")
    .select("full_name,password_set_at")
    .eq("id", userId)
    .maybeSingle();
  // Quem já criou a senha usa "Esqueci a senha"; aqui não reenviamos.
  if (profile?.password_set_at) return;

  const actionLink = `${getAppUrl()}/auth/confirm?token_hash=${encodeURIComponent(tokenHash)}&type=recovery&next=${encodeURIComponent("/update-password")}`;

  await sendAccessEmail({ to: email, name: profile?.full_name ?? null, actionLink });
}

export async function firstAccessAction(formData: FormData) {
  const email = stringValue(formData, "email").toLowerCase();

  if (!email) {
    redirectWith("/primeiro-acesso", "error", "Informe seu e-mail.");
  }

  // Anônimo e dispara e-mail: limite por IP e por e-mail (protege a cota da
  // Brevo, que também entrega os códigos de 2FA de todo mundo).
  const ip = await clientIp();
  const allowed =
    (await takeRateLimit(`first-access:ip:${ip}`, 3600, 5)) &&
    (await takeRateLimit(`first-access:email:${emailKey(email)}`, 600, 1));
  if (allowed) await sendFirstAccessLink(email);

  redirectWith(
    "/primeiro-acesso",
    "message",
    "Se este e-mail tiver acesso liberado, enviamos um link para você criar sua senha. Confira a caixa de entrada (e o spam).",
  );
}

export async function resetPasswordAction(formData: FormData) {
  const email = stringValue(formData, "email");

  if (!email) {
    redirectWith("/reset-password", "error", "Informe seu e-mail.");
  }

  // Limite por IP e por e-mail: cada pedido gasta a cota de e-mail do projeto.
  const ip = await clientIp();
  const allowed =
    (await takeRateLimit(`reset:ip:${ip}`, 3600, 5)) &&
    (await takeRateLimit(`reset:email:${emailKey(email)}`, 300, 1));
  if (!allowed) {
    // Resposta neutra (não revela se o e-mail existe nem o limite).
    redirectWith("/reset-password", "message", "Enviamos um link de recuperacao para o seu e-mail.");
  }

  // Base fixa do app — nunca o cabeçalho Origin do cliente (dava para apontar
  // o link do e-mail para um domínio de terceiros).
  const origin = getAppUrl();
  const supabase = await createClient();
  // redirect_to aponta para a nossa rota de callback, que troca o token por
  // sessão (server-side) antes de seguir para /update-password.
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${origin}/auth/confirm?next=${encodeURIComponent("/update-password")}`,
  });

  if (error) {
    redirectWith("/reset-password", "error", "Nao foi possivel enviar o link de recuperacao.");
  }

  redirectWith("/reset-password", "message", "Enviamos um link de recuperacao para o seu e-mail.");
}

export async function updatePasswordAction(formData: FormData) {
  const password = stringValue(formData, "password");
  const confirmPassword = stringValue(formData, "confirmPassword");

  if (password !== confirmPassword) {
    redirectWith("/update-password", "error", "As senhas precisam ser iguais.");
  }
  if (!validatePassword(password).ok) {
    redirectWith(
      "/update-password",
      "error",
      "A senha precisa ter pelo menos 8 caracteres, uma letra maiúscula, um número e um símbolo.",
    );
  }

  const supabase = await createClient();

  // Só troca a senha quem (a) veio do link enviado ao próprio e-mail
  // (/auth/confirm grava RECOVERY_COOKIE) ou (b) já passou pelo 2FA desta
  // sessão / é da equipe (status do banco "ok" ou "needs_password"). Sem isso,
  // quem soubesse só a senha abria /update-password, trocava a senha e
  // pulava o código por e-mail.
  const { data: current } = await supabase.auth.getClaims();
  const currentUserId = current?.claims?.sub as string | undefined;
  const sessionId = current?.claims?.session_id as string | undefined;
  if (!currentUserId) {
    redirectWith("/login", "error", "Sua sessão expirou. Entre novamente ou solicite um novo link.");
  }
  const cookieJar = await cookies();
  const fromEmailLink = verifyRecoveryToken(currentUserId!, cookieJar.get(RECOVERY_COOKIE)?.value);
  const status = await getAppAccessStatus();
  const passed2fa = status === "ok" || status === "needs_password";
  if (!fromEmailLink && !passed2fa) {
    redirectWith(
      "/reset-password",
      "error",
      "Por segurança, abra o link enviado ao seu e-mail para definir a senha.",
    );
  }

  const { data: updated, error } = await supabase.auth.updateUser({ password });

  if (error) {
    redirectWith("/update-password", "error", "Nao foi possivel atualizar a senha.");
  }

  const userId = updated?.user?.id;
  if (userId) {
    // Marca que o usuário já criou a própria senha (encerra o 1º acesso).
    await createAdminClient()
      .from("profiles")
      .update({ password_set_at: new Date().toISOString() })
      .eq("id", userId);

    // Veio do link do e-mail = já provou posse do e-mail: satisfaz o 2FA
    // desta sessão (evita o /verificar redundante após reset / 1º acesso).
    if (fromEmailLink) await markSession2faVerified(userId, sessionId);

    // Senha nova derruba as outras sessões abertas (quem tinha a senha antiga).
    await supabase.auth.signOut({ scope: "others" });

    const cookieStore = await cookies();
    cookieStore.delete(RECOVERY_COOKIE);
  }

  revalidatePath("/", "layout");
  redirect("/dashboard");
}

export async function signOutAction() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const sessionId = data?.claims?.session_id as string | undefined;
  await supabase.auth.signOut();
  if (sessionId) await createAdminClient().from("session_2fa").delete().eq("session_id", sessionId);
  const cookieStore = await cookies();
  cookieStore.delete(RECOVERY_COOKIE);
  revalidatePath("/", "layout");
  redirect("/login");
}
