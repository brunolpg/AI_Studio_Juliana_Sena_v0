import { NextResponse } from "next/server";
import { AuthGuardError, assertPatientAccess, requireStaff } from "@/lib/auth/guards";
import { UUID_RE, jsonError } from "@/lib/prescricoes/access";
import { attachSignedPrescription, SIGNED_BUCKET } from "@/lib/prescricoes/attach-signed";
import { MAX_SIGNED_PDF_BYTES } from "@/lib/prescricoes/signed-pdf";
import { createAuthorizedSignedUrl } from "@/lib/supabase/storage-signed";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/prescricoes/[id]/assinado
 * Valida acesso (staff ou próprio paciente) e redireciona para URL assinada temporária (300s).
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    if (!UUID_RE.test(id)) return jsonError(400, "Identificador de prescrição inválido.");

    const { createClient } = await import("@/lib/supabase/server");
    const supabase = await createClient();
    if (!supabase) return jsonError(500, "Falha de conexão com o banco de dados.");

    const { data: rx } = await supabase
      .from("prescricoes")
      .select("id, paciente_id, pdf_assinado_url")
      .eq("id", id)
      .maybeSingle();

    if (!rx || !rx.pdf_assinado_url) {
      return jsonError(404, "PDF assinado da prescrição não encontrado.");
    }

    const ctx = await assertPatientAccess(rx.paciente_id, supabase);
    const signed = await createAuthorizedSignedUrl({
      supabase: ctx.supabase,
      bucket: SIGNED_BUCKET,
      rawPath: rx.pdf_assinado_url,
      expiresInSeconds: 300,
    });

    if (!signed.signedUrl) {
      return jsonError(404, signed.error || "Não foi possível gerar link temporário do PDF.");
    }

    return NextResponse.redirect(signed.signedUrl, {
      status: 302,
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (err) {
    if (err instanceof AuthGuardError) {
      return jsonError(err.status, err.message);
    }
    console.error("Erro ao abrir receita assinada:", err);
    return jsonError(500, "Erro interno ao abrir a receita assinada.");
  }
}

/**
 * Recebe o PDF assinado (multipart, campo "file"), confere se é um PDF com
 * assinatura digital desta receita e o vincula ao prontuário.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    if (!UUID_RE.test(id)) return jsonError(400, "Identificador de prescrição inválido.");

    const ctx = await requireStaff();

    let file: FormDataEntryValue | null = null;
    try {
      file = (await request.formData()).get("file");
    } catch {
      return jsonError(400, "Envio inválido. Selecione o arquivo PDF assinado.");
    }
    if (!file || typeof file === "string") return jsonError(400, "Selecione o arquivo PDF assinado.");
    if (file.size > MAX_SIGNED_PDF_BYTES) return jsonError(413, "O tamanho do arquivo excede o limite máximo permitido de 5MB.");

    const result = await attachSignedPrescription(ctx.supabase, id, new Uint8Array(await file.arrayBuffer()));

    if (!result.success) {
      return NextResponse.json(
        { success: false, message: result.message, errors: result.errors },
        { status: result.status, headers: { "Cache-Control": "no-store" } }
      );
    }
    return NextResponse.json(
      {
        success: true,
        url: result.path,
        path: result.path,
        signedUrl: result.signedUrl,
        pdf_assinado_url: result.path,
        warnings: result.warnings,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    if (err instanceof AuthGuardError) {
      return jsonError(err.status, err.message);
    }
    console.error("Erro ao anexar receita assinada:", err);
    return jsonError(500, "Erro interno ao anexar a receita assinada.");
  }
}
