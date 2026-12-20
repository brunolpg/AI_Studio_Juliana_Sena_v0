import { NextRequest, NextResponse } from "next/server";
import { AuthGuardError, assertPatientAccess, requireStaff } from "@/lib/auth/guards";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  createAuthorizedSignedUrl,
  extractSensitiveStoragePath,
  isSensitiveBucket,
  type SensitiveBucket,
} from "@/lib/supabase/storage-signed";
import { MAX_ATTACHMENT_SIZE_BYTES } from "@/lib/validations/file-upload";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const BUCKET_ALLOWED_MIMES: Record<SensitiveBucket, string[]> = {
  "prontuarios-documentos": [
    "application/pdf",
    "image/png",
    "image/jpeg",
    "image/jpg",
    "image/bmp",
    "image/webp",
  ],
  "prontuarios-fotos": [
    "image/png",
    "image/jpeg",
    "image/jpg",
    "image/bmp",
    "image/webp",
  ],
  "anexos-consultas": [
    "application/pdf",
    "image/png",
    "image/jpeg",
    "image/jpg",
    "image/bmp",
    "image/webp",
  ],
  prescricoes: ["application/pdf"],
  "comprovantes-pagamento": [
    "application/pdf",
    "image/png",
    "image/jpeg",
    "image/jpg",
    "image/bmp",
    "image/webp",
  ],
};

const BUCKET_ALLOWED_EXTENSIONS: Record<SensitiveBucket, string[]> = {
  "prontuarios-documentos": [".pdf", ".png", ".jpg", ".jpeg", ".bmp", ".webp"],
  "prontuarios-fotos": [".png", ".jpg", ".jpeg", ".bmp", ".webp"],
  "anexos-consultas": [".pdf", ".png", ".jpg", ".jpeg", ".bmp", ".webp"],
  prescricoes: [".pdf"],
  "comprovantes-pagamento": [".pdf", ".png", ".jpg", ".jpeg", ".bmp", ".webp"],
};

const EXT_TO_MIME: Record<string, string> = {
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".bmp": "image/bmp",
  ".webp": "image/webp",
};

const PATIENT_UPLOAD_ALLOWED_BUCKETS = new Set<SensitiveBucket>([
  "comprovantes-pagamento",
  "anexos-consultas",
]);

function sanitizeFileName(rawName: string): string {
  const baseName = rawName.split(/[\\/]/).pop() || "arquivo";
  const cleaned = baseName
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/\.{2,}/g, ".")
    .replace(/^\.+/, "");

  const finalName = cleaned || "anexo";
  return finalName.length > 120 ? finalName.slice(-120) : finalName;
}

function getFileExtension(name: string): string {
  const idx = name.lastIndexOf(".");
  if (idx <= 0 || idx === name.length - 1) return "";
  return name.slice(idx).toLowerCase();
}

/**
 * POST /api/clinical/attachments
 * Upload seguro server-side para buckets sensíveis PRIVADOS (`public: false`).
 * Armazena e retorna o `path` relativo e uma URL assinada temporária (300s) — nunca `getPublicUrl()`.
 */
export async function POST(request: NextRequest) {
  try {
    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return NextResponse.json(
        { success: false, message: "Requisição inválida. Envie os dados em formato multipart/form-data." },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }

    const rawBucket = String(formData.get("bucket") || "").trim();
    const rawClientId = String(formData.get("clientId") || "").trim();
    const fileEntry = formData.get("file");

    if (!isSensitiveBucket(rawBucket)) {
      return NextResponse.json(
        { success: false, message: "Bucket de armazenamento não permitido." },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }

    let ctx: Awaited<ReturnType<typeof assertPatientAccess>>;
    try {
      if (PATIENT_UPLOAD_ALLOWED_BUCKETS.has(rawBucket) && UUID_REGEX.test(rawClientId)) {
        ctx = await assertPatientAccess(rawClientId);
      } else {
        ctx = await requireStaff();
      }
    } catch (err) {
      if (err instanceof AuthGuardError) {
        return NextResponse.json(
          { success: false, message: err.message },
          { status: err.status, headers: { "Cache-Control": "no-store" } }
        );
      }
      return NextResponse.json(
        { success: false, message: "Não autorizado." },
        { status: 401, headers: { "Cache-Control": "no-store" } }
      );
    }

    // Regra de privacidade clínica: administrador nunca envia nem acessa fotos clínicas de pacientes
    if (rawBucket === "prontuarios-fotos" && ctx.role === "administrador") {
      return NextResponse.json(
        {
          success: false,
          message: "Acesso restrito ao profissional de saúde para envio de fotografias clínicas.",
        },
        { status: 403, headers: { "Cache-Control": "no-store" } }
      );
    }

    const clientId =
      ctx.role === "paciente" && ctx.patientId ? ctx.patientId : rawClientId;

    if (!UUID_REGEX.test(clientId)) {
      return NextResponse.json(
        { success: false, message: "Identificador de paciente inválido." },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }

    if (!fileEntry || typeof fileEntry === "string") {
      return NextResponse.json(
        { success: false, message: "Nenhum arquivo enviado." },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }

    if (fileEntry.size <= 0) {
      return NextResponse.json(
        { success: false, message: `O arquivo "${fileEntry.name}" está vazio.` },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }

    if (fileEntry.size > MAX_ATTACHMENT_SIZE_BYTES) {
      return NextResponse.json(
        {
          success: false,
          message: `O arquivo "${fileEntry.name}" excede o limite máximo permitido de 5MB.`,
        },
        { status: 413, headers: { "Cache-Control": "no-store" } }
      );
    }

    const sanitizedName = sanitizeFileName(fileEntry.name);
    const ext = getFileExtension(sanitizedName);
    const allowedExts = BUCKET_ALLOWED_EXTENSIONS[rawBucket];
    const allowedMimes = BUCKET_ALLOWED_MIMES[rawBucket];

    const rawMime = (fileEntry.type || "").toLowerCase().trim();
    const isExtAllowed = Boolean(ext && allowedExts.includes(ext));
    const isMimeAllowed = Boolean(rawMime && allowedMimes.includes(rawMime));

    if (!isExtAllowed || (rawMime && !isMimeAllowed && rawMime !== "application/octet-stream")) {
      return NextResponse.json(
        {
          success: false,
          message: `Formato de arquivo não suportado para "${fileEntry.name}". Use ${allowedExts.join(", ").toUpperCase()}.`,
        },
        { status: 415, headers: { "Cache-Control": "no-store" } }
      );
    }

    const safeContentType = isMimeAllowed ? rawMime : EXT_TO_MIME[ext] || "application/octet-stream";

    // Confirma que o paciente existe e está ativo (soft delete) via cliente autenticado
    const { data: patientRow, error: patientErr } = await ctx.supabase
      .from("pacientes")
      .select("id")
      .eq("id", clientId)
      .is("deleted_at", null)
      .maybeSingle();

    if (patientErr || !patientRow) {
      return NextResponse.json(
        { success: false, message: "Paciente não encontrado ou inativo." },
        { status: 404, headers: { "Cache-Control": "no-store" } }
      );
    }

    const filePath = `${clientId}/${Date.now()}_${sanitizedName}`;
    const fileBuffer = Buffer.from(await fileEntry.arrayBuffer());

    let uploadRes = await ctx.supabase.storage
      .from(rawBucket)
      .upload(filePath, fileBuffer, {
        contentType: safeContentType,
        cacheControl: "3600",
        upsert: false,
      });

    // Cria o bucket estritamente como PRIVADO (public: false) se ainda não existir
    if (uploadRes.error && /bucket not found/i.test(uploadRes.error.message || "")) {
      const adminClient = getSupabaseAdminClient();
      if (adminClient) {
        try {
          await adminClient.storage.createBucket(rawBucket, {
            public: false,
            fileSizeLimit: MAX_ATTACHMENT_SIZE_BYTES,
            allowedMimeTypes: allowedMimes,
          });
          uploadRes = await ctx.supabase.storage
            .from(rawBucket)
            .upload(filePath, fileBuffer, {
              contentType: safeContentType,
              cacheControl: "3600",
              upsert: false,
            });
        } catch (retryErr) {
          console.error(`[clinical/attachments] Erro ao criar bucket privado '${rawBucket}':`, retryErr);
        }
      }
    }

    if (uploadRes.error) {
      const errMsg = uploadRes.error.message || "Erro desconhecido no Supabase Storage.";
      const isBucketNotFound = /bucket not found/i.test(errMsg);
      const isRlsError = /row-level security|not authorized|permission|policy/i.test(errMsg);

      const friendlyMessage = isBucketNotFound
        ? `Bucket privado "${rawBucket}" não encontrado no Supabase Storage.`
        : isRlsError
        ? `Permissão negada (RLS) ao enviar "${fileEntry.name}" para o bucket "${rawBucket}".`
        : `Falha ao enviar "${fileEntry.name}" para o bucket "${rawBucket}": ${errMsg}`;

      return NextResponse.json(
        { success: false, message: friendlyMessage },
        { status: 502, headers: { "Cache-Control": "no-store" } }
      );
    }

    const signedResult = await createAuthorizedSignedUrl({
      supabase: ctx.supabase,
      bucket: rawBucket,
      rawPath: filePath,
      expiresInSeconds: 300,
    });

    return NextResponse.json(
      {
        success: true,
        // `url` mantém o caminho relativo para persistência segura no banco (sem expor URL pública)
        url: filePath,
        path: filePath,
        signedUrl: signedResult.signedUrl,
        bucket: rawBucket,
      },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  } catch (err: any) {
    console.error("[POST /api/clinical/attachments] Erro inesperado:", err);
    return NextResponse.json(
      {
        success: false,
        message: err?.message || "Erro interno ao enviar anexo clínico.",
      },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}

/**
 * GET /api/clinical/attachments?bucket=<sensitive_bucket>&clientId=<uuid>&url=<path_or_legacy_url>
 * Valida autorização (assertPatientAccess / requireStaff) e gera URL assinada temporária (300s).
 * Nunca utiliza `getPublicUrl()`.
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const rawBucket = (searchParams.get("bucket") || "prontuarios-documentos").trim();
    const clientId = (searchParams.get("clientId") || "").trim();
    const rawUrl = (searchParams.get("url") || searchParams.get("path") || "").trim();

    if (!isSensitiveBucket(rawBucket)) {
      return NextResponse.json(
        { success: false, message: "Bucket inválido para visualização." },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }

    if (!UUID_REGEX.test(clientId)) {
      return NextResponse.json(
        { success: false, message: "Identificador de paciente inválido." },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }

    if (!rawUrl || rawUrl.includes("supabase-storage-fallback.local")) {
      return NextResponse.json(
        { success: false, message: "Anexo inválido ou indisponível." },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }

    let ctx: Awaited<ReturnType<typeof assertPatientAccess>>;
    try {
      ctx = await assertPatientAccess(clientId);
    } catch (err) {
      if (err instanceof AuthGuardError) {
        return NextResponse.json(
          { success: false, message: err.message },
          { status: err.status, headers: { "Cache-Control": "no-store" } }
        );
      }
      return NextResponse.json(
        { success: false, message: "Acesso negado." },
        { status: 403, headers: { "Cache-Control": "no-store" } }
      );
    }

    // Regra de privacidade clínica: administrador não acessa fotos clínicas de pacientes
    if (rawBucket === "prontuarios-fotos" && ctx.role === "administrador") {
      return NextResponse.json(
        { success: false, message: "Acesso restrito ao profissional de saúde para fotografias clínicas." },
        { status: 403, headers: { "Cache-Control": "no-store" } }
      );
    }

    // Paciente não acessa documentos internos de evoluções clínicas
    if (
      (rawBucket === "prontuarios-fotos" || rawBucket === "prontuarios-documentos") &&
      ctx.role === "paciente"
    ) {
      return NextResponse.json(
        { success: false, message: "Acesso restrito à equipe clínica." },
        { status: 403, headers: { "Cache-Control": "no-store" } }
      );
    }

    const storagePath = extractSensitiveStoragePath(rawUrl, rawBucket);
    if (!storagePath || storagePath.includes("..")) {
      return NextResponse.json(
        { success: false, message: "Caminho do anexo inválido." },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }

    // Garante isolamento por paciente: o caminho deve estar sob a pasta do paciente
    // ou referenciado explicitamente em um registro pertencente a este paciente.
    const belongsToPatientFolder = storagePath.startsWith(`${clientId}/`);
    if (!belongsToPatientFolder) {
      let hasMatch = false;

      if (rawBucket === "prontuarios-documentos" || rawBucket === "prontuarios-fotos") {
        const { data: evRows } = await ctx.supabase
          .from("evolucoes_clinicas")
          .select("exames_anexos, fotos_area_tratada")
          .eq("paciente_id", clientId);

        hasMatch = (evRows || []).some((row: any) => {
          const list =
            rawBucket === "prontuarios-fotos"
              ? row.fotos_area_tratada
              : row.exames_anexos;
          return (
            Array.isArray(list) &&
            list.some(
              (item: unknown) =>
                typeof item === "string" &&
                (item.trim() === rawUrl ||
                  extractSensitiveStoragePath(item, rawBucket) === storagePath)
            )
          );
        });
      } else if (rawBucket === "anexos-consultas" || rawBucket === "comprovantes-pagamento") {
        const { data: aptRows } = await ctx.supabase
          .from("appointments")
          .select("comprovante_url, anexos_clinicos")
          .eq("client_id", clientId);

        hasMatch = (aptRows || []).some((row: any) => {
          if (
            rawBucket === "comprovantes-pagamento" &&
            typeof row.comprovante_url === "string" &&
            (row.comprovante_url.trim() === rawUrl ||
              extractSensitiveStoragePath(row.comprovante_url, rawBucket) === storagePath)
          ) {
            return true;
          }
          if (
            rawBucket === "anexos-consultas" &&
            Array.isArray(row.anexos_clinicos) &&
            row.anexos_clinicos.some(
              (item: unknown) =>
                typeof item === "string" &&
                (item.trim() === rawUrl ||
                  extractSensitiveStoragePath(item, rawBucket) === storagePath)
            )
          ) {
            return true;
          }
          return false;
        });
      } else if (rawBucket === "prescricoes") {
        const { data: rxRows } = await ctx.supabase
          .from("prescricoes")
          .select("pdf_assinado_url")
          .eq("paciente_id", clientId);

        hasMatch = (rxRows || []).some(
          (row: any) =>
            typeof row.pdf_assinado_url === "string" &&
            (row.pdf_assinado_url.trim() === rawUrl ||
              extractSensitiveStoragePath(row.pdf_assinado_url, rawBucket) === storagePath)
        );
      }

      if (!hasMatch) {
        return NextResponse.json(
          { success: false, message: "Acesso negado ao documento solicitado." },
          { status: 403, headers: { "Cache-Control": "no-store" } }
        );
      }
    }

    const signedResult = await createAuthorizedSignedUrl({
      supabase: ctx.supabase,
      bucket: rawBucket,
      rawPath: storagePath,
      expiresInSeconds: 300,
    });

    if (signedResult.signedUrl) {
      return NextResponse.redirect(signedResult.signedUrl, {
        status: 302,
        headers: { "Cache-Control": "no-store" },
      });
    }

    return NextResponse.json(
      {
        success: false,
        message: signedResult.error || "Não foi possível abrir o documento solicitado.",
      },
      { status: 404, headers: { "Cache-Control": "no-store" } }
    );
  } catch (err: any) {
    console.error("[GET /api/clinical/attachments] Erro inesperado:", err);
    return NextResponse.json(
      { success: false, message: "Erro interno ao abrir anexo clínico." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
