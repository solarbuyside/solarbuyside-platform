/**
 * Destino pós-login: só caminhos internos. Barra "//x" e também "/\x",
 * "/\t/x" e afins — os navegadores tratam a barra invertida como barra e
 * removem tab/quebra de linha da URL, então "/\evil.com" viraria
 * "//evil.com" (outro domínio).
 */
export function safeNextPath(value: string): string {
  if (!value || !value.startsWith("/") || value.startsWith("//")) return "/dashboard";
  if (/[\\\u0000-\u001f\u007f]/.test(value)) return "/dashboard";
  return value;
}
