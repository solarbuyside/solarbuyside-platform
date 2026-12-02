import { protectedRoleForId } from "../env";
import type { UserRole } from "./roles";

/**
 * Resolução do papel efetivo (server-only). O papel vem só do que está salvo
 * em user_roles; sem linha, é comprador. Conta protegida (por id) tem papel
 * fixo. E-mail nunca decide papel (o usuário controla o próprio e-mail).
 */
export function resolveRole(userId: string | null | undefined, stored: UserRole | null): UserRole {
  return protectedRoleForId(userId) ?? stored ?? "user";
}
