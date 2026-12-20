import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { inspectSignedPdf } from "./signed-pdf";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import { createAuthorizedSignedUrl } from "@/lib/supabase/storage-signed";

/** Bucket privado padronizado para armazenamento de prescrições e receitas assinadas */
export const SIGNED_BUCKET = "prescricoes";

export type AttachSignedResult =
  | { success: true; url: string; path: string; signedUrl: string | null; warnings: string[] }
  | { success: false; status: number; message: string; errors?: string[] };

/**
 * Confere o PDF assinado e o vincula à prescrição (Storage privado + colunas
 * `pdf_assinado_url` armazenando o caminho relativo + `data_assinatura`).
 */
export async function attachSignedPrescription(
  supabase: SupabaseClient,
  prescriptionId: string,
  pdfBytes: Uint8Array
): Promise<AttachSignedResult> {
  let targetId = prescriptionId;
  let { data: rx, error: rxErr } = await supabase
    .from("prescricoes")
    .select("id, pdf_assinado_url")
    .eq("id", targetId)
    .maybeSingle();

  if (!rx) {
    const { data: itemData } = await supabase
      .from("prescricao_itens")
      .select("prescricao_id")
      .eq("id", targetId)
      .maybeSingle();

    if (itemData?.prescricao_id) {
      targetId = itemData.prescricao_id;
      const res = await supabase
        .from("prescricoes")
        .select("id, pdf_assinado_url")
        .eq("id", targetId)
        .maybeSingle();
      rx = res.data;
      rxErr = res.error;
    }
  }

  if (rxErr || !rx) {
    return { success: false, status: 404, message: "Prescrição não encontrada." };
  }
  if (rx.pdf_assinado_url) {
    return { success: false, status: 409, message: "Esta receita já possui um PDF assinado anexado." };
  }

  const inspection = await inspectSignedPdf(pdfBytes, prescriptionId);
  if (!inspection.ok) {
    return { success: false, status: 422, message: inspection.errors[0], errors: inspection.errors };
  }

  // Caminho relativo padronizado: prescricoes/<id>/<timestamp>-assinada.pdf
  const filePath = `prescricoes/${targetId}/${Date.now()}-assinada.pdf`;

  let uploadResult = await supabase.storage
    .from(SIGNED_BUCKET)
    .upload(filePath, Buffer.from(pdfBytes), {
      contentType: "application/pdf",
      upsert: false,
    });

  // Provisiona bucket privado (public: false) apenas se ainda não existir
  if (uploadResult.error && /bucket not found/i.test(uploadResult.error.message || "")) {
    const admin = getSupabaseAdminClient();
    if (admin) {
      try {
        await admin.storage.createBucket(SIGNED_BUCKET, {
          public: false,
          fileSizeLimit: 5242880,
          allowedMimeTypes: ["application/pdf"],
        });
        uploadResult = await supabase.storage
          .from(SIGNED_BUCKET)
          .upload(filePath, Buffer.from(pdfBytes), {
            contentType: "application/pdf",
            upsert: false,
          });
      } catch (createErr) {
        console.error(`[storage] Erro na criação do bucket privado '${SIGNED_BUCKET}':`, createErr);
      }
    }
  }

  if (uploadResult.error) {
    const isBucketNotFound = /bucket not found/i.test(uploadResult.error.message || "");
    const friendlyMessage = isBucketNotFound
      ? `Falha ao salvar o arquivo: O bucket privado '${SIGNED_BUCKET}' não foi encontrado no Supabase.`
      : `Falha ao salvar o arquivo: ${uploadResult.error.message}`;

    return { success: false, status: 502, message: friendlyMessage };
  }

  // Atualiza banco de dados gravando o caminho relativo (sem URL pública)
  const now = new Date().toISOString();
  const { data: updated, error: dbErr } = await supabase
    .from("prescricoes")
    .update({
      pdf_assinado_url: filePath,
      data_assinatura: now,
      updated_at: now,
    })
    .eq("id", targetId)
    .is("pdf_assinado_url", null)
    .select("id");

  if (dbErr || !updated || updated.length === 0) {
    await supabase.storage.from(SIGNED_BUCKET).remove([filePath]);
    return dbErr
      ? { success: false, status: 502, message: `Falha ao vincular à prescrição: ${dbErr.message}` }
      : { success: false, status: 409, message: "Esta receita já possui um PDF assinado anexado." };
  }

  const signedResult = await createAuthorizedSignedUrl({
    supabase,
    bucket: SIGNED_BUCKET,
    rawPath: filePath,
    expiresInSeconds: 300,
  });

  return {
    success: true,
    url: filePath,
    path: filePath,
    signedUrl: signedResult.signedUrl,
    warnings: inspection.warnings,
  };
}
