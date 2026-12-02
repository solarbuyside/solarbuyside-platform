import type { AppAccessStatus } from "./database.types";

/**
 * Funções SQL (RPC) da migration 0030, tipadas aqui. Ficam fora do
 * database.types.ts de propósito: tipar `Functions` lá deixa a inferência do
 * supabase-js mais estrita e quebra selects aninhados existentes.
 */
export type RpcFunctions = {
  app_access_status: { args: Record<string, never>; returns: AppAccessStatus };
  has_app_access: { args: Record<string, never>; returns: boolean };
  rate_limit_take: { args: { p_key: string; p_window: string; p_max: number }; returns: boolean };
  consume_login_code: { args: { p_user: string; p_hash: string }; returns: boolean };
  auth_user_id_by_email: { args: { p_email: string }; returns: string | null };
};

type RpcCapable = {
  rpc: (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
};

export async function callRpc<K extends keyof RpcFunctions>(
  client: unknown,
  fn: K,
  args?: RpcFunctions[K]["args"],
): Promise<{ data: RpcFunctions[K]["returns"] | null; error: { message: string } | null }> {
  const { data, error } = await (client as RpcCapable).rpc(fn, args as Record<string, unknown> | undefined);
  return { data: (data as RpcFunctions[K]["returns"] | null) ?? null, error };
}
