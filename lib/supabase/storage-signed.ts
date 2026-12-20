import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isSafeStorageUrlOrPath } from "@/lib/validations/storage-url";

export const SENSITIVE_BUCKETS = [
  "prontuarios-fotos",
  "prontuarios-documentos",
  "anexos-consultas",
  "prescricoes",
  "comprovantes-pagamento",
] as const;

export type SensitiveBucket = (typeof SENSITIVE_BUCKETS)[number];

export function isSensitiveBucket(value: string): value is SensitiveBucket {
  return (SENSITIVE_BUCKETS as readonly string[]).includes(value);
}

/**
 * Extrai o caminho relativo seguro dentro de um bucket sensível,
 * aceitando paths relativos limpos ou URLs legadas do próprio projeto Supabase Storage.
 * Rejeita path traversal (`..`), `javascript:`, `data:` e domínios externos.
 */
export function extractSensitiveStoragePath(
  rawValue: string,
  bucket: SensitiveBucket
): string | null {
  const trimmed = String(rawValue || "").trim();
  if (!trimmed) return null;
  if (!isSafeStorageUrlOrPath(trimmed)) return null;

  const withoutQuery = trimmed.split("?")[0].split("#")[0];

  const markers = [
    `/storage/v1/object/public/${bucket}/`,
    `/storage/v1/object/sign/${bucket}/`,
    `/storage/v1/object/authenticated/${bucket}/`,
  ];

  for (const marker of markers) {
    const idx = withoutQuery.indexOf(marker);
    if (idx !== -1) {
      const extracted = withoutQuery.slice(idx + marker.length);
      try {
        const decoded = decodeURIComponent(extracted).replace(/^\/+/, "");
        return decoded && !decoded.includes("..") ? decoded : null;
      } catch {
        const clean = extracted.replace(/^\/+/, "");
        return clean && !clean.includes("..") ? clean : null;
      }
    }
  }

  if (/^https?:\/\//i.test(withoutQuery)) {
    // URL de outro bucket não corresponde ao bucket solicitado
    return null;
  }

  const cleaned = withoutQuery.replace(/^(\.\/|\/)+/, "");
  if (!cleaned || cleaned.includes("..")) return null;
  if (cleaned.startsWith(`${bucket}/`)) {
    return cleaned.slice(bucket.length + 1);
  }
  return cleaned;
}

/**
 * Gera URL assinada temporária (padrão 300s) para buckets privados no servidor.
 * Nunca utiliza `getPublicUrl()`.
 */
export async function createAuthorizedSignedUrl(params: {
  supabase: SupabaseClient;
  bucket: SensitiveBucket;
  rawPath: string;
  expiresInSeconds?: number;
}): Promise<{ signedUrl: string | null; path: string | null; error?: string }> {
  const path = extractSensitiveStoragePath(params.rawPath, params.bucket);
  if (!path) {
    return { signedUrl: null, path: null, error: "Caminho de armazenamento inválido." };
  }

  const expiresIn = Math.max(30, Math.min(params.expiresInSeconds ?? 300, 900));
  const { data, error } = await params.supabase.storage
    .from(params.bucket)
    .createSignedUrl(path, expiresIn);

  if (error || !data?.signedUrl) {
    return {
      signedUrl: null,
      path,
      error: error?.message || "Falha ao gerar URL assinada temporária.",
    };
  }

  return {
    signedUrl: data.signedUrl,
    path,
  };
}
