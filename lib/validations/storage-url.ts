import { z } from "zod";

const FORBIDDEN_SCHEMES_RE = /^(javascript|data|vbscript|file|blob|ftp|http):/i;
const SUPABASE_STORAGE_HOST_RE = /^[a-z0-9-]+\.supabase\.co$/i;
const VALID_RELATIVE_PATH_RE = /^[a-zA-Z0-9][a-zA-Z0-9._\-\/ ]*$/;

function getConfiguredSupabaseHost(): string | null {
  const raw = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!raw) return null;
  try {
    return new URL(raw).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Valida se uma referência de arquivo (anexo, comprovante, foto ou PDF) é:
 * 1) Uma URL HTTPS exclusivamente do domínio Supabase Storage do projeto
 *    (`https://<projeto>.supabase.co/storage/v1/...`), OU
 * 2) Um path relativo válido sem path traversal (`..`), sem barra inicial e sem esquemas perigosos.
 */
export function isSafeStorageUrlOrPath(rawValue: string): boolean {
  const value = rawValue.trim();
  if (!value || value.length > 2048) return false;
  if (/[\u0000-\u001F\u007F\\]/.test(value)) return false;

  // Bloqueia explicitamente esquemas inseguros (javascript:, data:, vbscript:, http:, etc.)
  if (FORBIDDEN_SCHEMES_RE.test(value)) return false;

  // Caso 1: URL HTTPS
  if (/^https:\/\//i.test(value)) {
    try {
      const parsed = new URL(value);
      if (parsed.protocol !== "https:") return false;
      if (parsed.username || parsed.password) return false;

      const host = parsed.hostname.toLowerCase();
      const configuredHost = getConfiguredSupabaseHost();
      const hostMatchesSupabase = configuredHost
        ? host === configuredHost
        : SUPABASE_STORAGE_HOST_RE.test(host);

      if (!hostMatchesSupabase) return false;
      if (!parsed.pathname.startsWith("/storage/v1/")) return false;
      if (parsed.pathname.includes("..") || parsed.pathname.includes("%2e%2e")) return false;
      return true;
    } catch {
      return false;
    }
  }

  // Rejeita qualquer outro esquema (ex: custom:, //evil.com)
  if (value.startsWith("/") || value.includes("://") || /^[a-z][a-z0-9+.-]*:/i.test(value)) {
    return false;
  }

  // Caso 2: Path relativo válido dentro do bucket
  if (
    value.includes("..") ||
    value.includes("%2e") ||
    value.includes("%2E") ||
    value.includes("//") ||
    value.includes("?") ||
    value.includes("#")
  ) {
    return false;
  }

  return VALID_RELATIVE_PATH_RE.test(value);
}

export const safeStorageUrlOrPathSchema = z
  .string()
  .trim()
  .min(1, { message: "Referência de arquivo inválida." })
  .max(2048, { message: "Referência de arquivo excede o tamanho máximo permitido." })
  .refine(isSafeStorageUrlOrPath, {
    message:
      "URL ou caminho de arquivo inválido. Apenas arquivos hospedados no Supabase Storage do projeto ou caminhos relativos seguros são permitidos.",
  });

export const safeOptionalStorageUrlOrPathSchema = z
  .string()
  .trim()
  .max(2048)
  .refine((val) => val === "" || isSafeStorageUrlOrPath(val), {
    message:
      "URL ou caminho de arquivo inválido. Apenas Supabase Storage ou caminho relativo seguro é permitido.",
  })
  .optional()
  .nullable()
  .transform((val) => (val && val.length > 0 ? val : null));

export const safeStorageArraySchema = z.array(safeStorageUrlOrPathSchema).max(50);
