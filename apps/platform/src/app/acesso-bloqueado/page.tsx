import { AccessBlocked } from "@/app/(app)/_components/access-blocked";

/**
 * Destino do proxy quando a conta está bloqueada, expirada ou sem acesso pago.
 * Fica FORA do grupo (app): nada do conteúdo pago é renderizado aqui.
 */
export default async function AcessoBloqueadoPage({
  searchParams,
}: {
  searchParams: Promise<{ motivo?: string }>;
}) {
  const { motivo } = await searchParams;
  return <AccessBlocked reason={motivo === "expired" ? "expired" : "blocked"} />;
}
