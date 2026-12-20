import { NextResponse } from "next/server";
import { AuthGuardError, requireStaff } from "@/lib/auth/guards";
import { extractSensitiveStoragePath } from "@/lib/supabase/storage-signed";
import { SIGNED_BUCKET } from "@/lib/prescricoes/attach-signed";
import { buildPrescriptionPdf, type PrescriptionPdfInput } from "@/lib/prescricoes/pdf";
import { sendEmailViaGmail } from "@/lib/google-gmail/gmail-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    let ctx: Awaited<ReturnType<typeof requireStaff>>;
    try {
      ctx = await requireStaff();
    } catch (err) {
      if (err instanceof AuthGuardError) {
        return NextResponse.json({ success: false, message: err.message }, { status: err.status });
      }
      return NextResponse.json({ success: false, message: "Não autorizado." }, { status: 401 });
    }

    const { id: prescriptionId } = await params;
    const body = await request.json().catch(() => ({}));

    let patientName = body.patientName;
    let patientEmail = body.patientEmail;
    let formulaName = body.formulaName;
    let storedPdfRef: string | null = null;
    const prescriptionDate = body.prescriptionDate || new Date().toISOString();
    let prescRecordForPdf: any = null;

    if (prescriptionId) {
      const { data: prescData } = await ctx.supabase
        .from("prescricoes")
        .select(`
          id,
          paciente_id,
          pdf_assinado_url,
          data_prescricao,
          observacoes,
          pacientes (
            id,
            nome,
            email,
            cpf,
            deleted_at
          ),
          prescricao_itens (*)
        `)
        .eq("id", prescriptionId)
        .maybeSingle();

      if (prescData) {
        const pacObj = Array.isArray(prescData.pacientes)
          ? prescData.pacientes[0]
          : prescData.pacientes;

        if (pacObj && (pacObj as any).deleted_at) {
          return NextResponse.json(
            { success: false, message: "Paciente inativo ou removido." },
            { status: 404 }
          );
        }

        prescRecordForPdf = prescData;
        storedPdfRef = prescData.pdf_assinado_url || null;
        if (!patientEmail) patientEmail = (pacObj as any)?.email;
        if (!patientName) patientName = (pacObj as any)?.nome;
        if (!formulaName && Array.isArray(prescData.prescricao_itens) && prescData.prescricao_itens.length > 0) {
          formulaName = (prescData.prescricao_itens[0] as any)?.nome_formula;
        }
      }
    }

    if (!patientEmail) {
      return NextResponse.json(
        { success: false, message: "E-mail do paciente não informado ou não cadastrado." },
        { status: 400 }
      );
    }

    if (!storedPdfRef && !prescRecordForPdf) {
      return NextResponse.json(
        { success: false, message: "Prescrição ou documento PDF assinado não localizado." },
        { status: 404 }
      );
    }

    // Baixa o PDF assinado diretamente do bucket privado 'prescricoes' no Storage (sem SSRF/fetch externo)
    let pdfBase64: string | null = null;
    if (storedPdfRef) {
      const storagePath = extractSensitiveStoragePath(storedPdfRef, SIGNED_BUCKET);
      if (storagePath) {
        const { data: blob, error: dlErr } = await ctx.supabase.storage
          .from(SIGNED_BUCKET)
          .download(storagePath);
        if (!dlErr && blob) {
          const ab = await blob.arrayBuffer();
          pdfBase64 = Buffer.from(ab).toString("base64");
        } else {
          console.warn("[notify-email] Aviso ao baixar PDF do storage privado:", dlErr?.message);
        }
      }
    }

    if (!pdfBase64 && prescRecordForPdf) {
      try {
        const pac = Array.isArray(prescRecordForPdf.pacientes)
          ? prescRecordForPdf.pacientes[0]
          : prescRecordForPdf.pacientes;
        const item = (prescRecordForPdf.prescricao_itens?.[0] ?? {}) as PrescriptionPdfInput["item"];
        const generated = await buildPrescriptionPdf({
          id: prescRecordForPdf.id,
          dataPrescricao: prescRecordForPdf.data_prescricao,
          observacoes: prescRecordForPdf.observacoes,
          paciente: { nome: pac?.nome || patientName, cpf: pac?.cpf },
          item,
        });
        pdfBase64 = Buffer.from(generated).toString("base64");
      } catch (genErr) {
        console.warn("[notify-email] Aviso ao gerar PDF fallback da prescrição:", genErr);
      }
    }

    const safePatientName = String(patientName || "Paciente");
    const safeFormulaName = String(formulaName || "Fórmula Magistral");
    const fileName = `Receita_Assinada_${safePatientName
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-zA-Z0-9]+/g, "_")}.pdf`;

    const safeLinkUrl: { allowed: boolean; resolvedUrl: string } | null = null;

    const htmlContent = `
      <div style="font-family: 'Plus Jakarta Sans', Arial, -apple-system, BlinkMacSystemFont, sans-serif; max-width: 600px; margin: 0 auto; padding: 28px 24px; border: 1px solid #e2e8f0; border-radius: 20px; color: #1e293b; background-color: #ffffff;">
        <div style="margin-bottom: 20px; text-align: left;">
          <h2 style="color: #004d40; margin: 0 0 4px 0; font-size: 22px; font-weight: 800; letter-spacing: -0.5px;">Dra. Juliana Sena</h2>
          <p style="font-size: 13px; color: #64748b; margin: 0; font-weight: 500;">Enfermeira Esteta • COREN-BA 366.344</p>
        </div>
        
        <hr style="border: none; border-top: 1px solid #f1f5f9; margin: 18px 0;" />
        
        <p style="font-size: 15px; line-height: 1.6; margin: 0 0 16px 0;">Olá, <strong>${escapeHtml(safePatientName)}</strong>!</p>
        
        <p style="font-size: 14px; line-height: 1.6; color: #334155; margin: 0 0 16px 0;">
          Sua prescrição médica <strong>${escapeHtml(safeFormulaName)}</strong> foi assinada digitalmente com certificado padrão <strong>ICP-Brasil / VIDaaS</strong> e já está vinculada com segurança ao seu histórico clínico.
        </p>
        
        <div style="margin: 20px 0; padding: 18px; background-color: #f0fdfa; border: 1px solid #ccfbf1; border-radius: 16px;">
          <table style="width: 100%; border-collapse: collapse; font-size: 13px; color: #0f766e;">
            <tr>
              <td style="padding: 4px 0; font-weight: 600;">Prescrição:</td>
              <td style="padding: 4px 0; text-align: right; font-weight: 700; color: #004d40;">${escapeHtml(safeFormulaName)}</td>
            </tr>
            <tr>
              <td style="padding: 4px 0; font-weight: 600;">Validação:</td>
              <td style="padding: 4px 0; text-align: right; color: #059669; font-weight: 700;">ICP-Brasil Digital (VIDaaS)</td>
            </tr>
            <tr>
              <td style="padding: 4px 0; font-weight: 600;">Data do Registro:</td>
              <td style="padding: 4px 0; text-align: right; color: #475569;">${escapeHtml(new Date(prescriptionDate).toLocaleDateString("pt-BR"))}</td>
            </tr>
          </table>
        </div>

        <p style="font-size: 14px; line-height: 1.6; color: #334155; margin: 0 0 20px 0;">
          O documento oficial em formato <strong>PDF assinado</strong> segue anexado diretamente a esta mensagem. Você também pode visualizá-lo e baixá-lo a qualquer momento através do seu <strong>Portal do Paciente</strong>.
        </p>

        ${
          safeLinkUrl?.allowed
            ? `
        <div style="text-align: center; margin: 28px 0;">
          <a href="${escapeHtml(safeLinkUrl.resolvedUrl)}" target="_blank" rel="noopener noreferrer" style="background-color: #004d40; color: #ffffff; padding: 12px 24px; border-radius: 9999px; text-decoration: none; font-size: 13px; font-weight: 700; display: inline-block; box-shadow: 0 2px 6px rgba(0,77,64,0.2);">
            Visualizar Receita Assinada Online
          </a>
        </div>
        `
            : ""
        }

        <hr style="border: none; border-top: 1px solid #f1f5f9; margin: 24px 0 18px 0;" />

        <p style="font-size: 12px; color: #94a3b8; line-height: 1.5; margin: 0;">
          Atenciosamente,<br />
          <strong style="color: #475569;">Dra. Juliana Sena</strong><br />
          Estética Avançada e Regenerativa • Salvador - BA
        </p>
      </div>
    `;

    const attachments = pdfBase64
      ? [
          {
            filename: fileName,
            content: pdfBase64,
            contentType: "application/pdf",
          },
        ]
      : [];

    const gmailResult = await sendEmailViaGmail({
      to: String(patientEmail).trim(),
      subject: `Receita Digital Assinada - ${safeFormulaName}`,
      html: htmlContent,
      attachments,
    });

    if (!gmailResult.success) {
      return NextResponse.json(
        {
          success: false,
          code: gmailResult.code,
          ...(gmailResult.authUrl ? { authUrl: gmailResult.authUrl } : {}),
          message: gmailResult.error,
          error: gmailResult.error,
        },
        { status: gmailResult.status }
      );
    }

    return NextResponse.json({
      success: true,
      message: "Receita assinada enviada com anexo para o e-mail do paciente com sucesso.",
      data: {
        id: gmailResult.messageId,
        threadId: gmailResult.threadId,
        sender: gmailResult.sender,
      },
      recipient: String(patientEmail).trim(),
    });
  } catch (error: any) {
    console.error("[notify-email] Erro ao enviar e-mail da prescrição:", error);
    return NextResponse.json(
      { success: false, error: error?.message || "Falha interna ao processar envio de e-mail." },
      { status: 500 }
    );
  }
}
