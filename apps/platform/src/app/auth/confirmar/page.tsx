import { AuthShell } from "@/app/(auth)/_components/auth-shell";

/**
 * Passo de confirmação do link do e-mail: a troca do token por sessão só
 * acontece quando a pessoa clica (POST em /auth/confirm, com checagem de
 * Origin). Evita que um link GET com o token de outra conta troque a sessão
 * de quem o abriu (login CSRF).
 */
export default async function ConfirmarPage({
  searchParams,
}: {
  searchParams: Promise<{ token_hash?: string; type?: string; next?: string }>;
}) {
  const { token_hash = "", type = "", next = "/update-password" } = await searchParams;

  return (
    <AuthShell>
      <div className="mb-7">
        <h2 className="text-2xl font-bold tracking-tight text-slate-900">Confirme seu acesso</h2>
        <p className="mt-1 text-sm text-slate-500">
          Clique em continuar para criar ou redefinir a sua senha.
        </p>
      </div>

      <form action="/auth/confirm" method="post" className="grid gap-4">
        <input type="hidden" name="token_hash" value={token_hash} />
        <input type="hidden" name="type" value={type} />
        <input type="hidden" name="next" value={next} />
        <button
          type="submit"
          className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 text-sm font-bold text-primary-foreground outline-none transition-all duration-200 hover:-translate-y-[1px] hover:bg-primary/95 hover:shadow-[0_4px_15px_rgba(249,115,22,0.3)] active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-offset-2"
        >
          Continuar
        </button>
      </form>
    </AuthShell>
  );
}
