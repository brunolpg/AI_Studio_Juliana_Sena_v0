import { NextResponse } from "next/server";
import { AuthGuardError, requireStaff } from "@/lib/auth/guards";
import { extractSensitiveStoragePath } from "@/lib/supabase/storage-signed";
import { SIGNED_BUCKET } from "@/lib/prescricoes/attach-signed";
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

export async function POST(request: Request) {
  try {
    let ctx: Awaited<ReturnType<typeof requireStaff>>;
    try {
      ctx = await requireStaff();
    } catch (err) {
      if (err instanceof AuthGuardError) {
        return NextResponse.json({ success: false, error: err.message }, { status: err.status });
      }
      return NextResponse.json({ success: false, error: "Não autorizado." }, { status: 401 });
    }

    const body = await request.json();
    const {
      patientName,
      patientEmail,
      formulaName,
      pdfUrl,
    } = body;

    if (!patientEmail || !pdfUrl) {
      return NextResponse.json(
        { success: false, error: "E-mail do paciente e caminho do PDF são obrigatórios." },
        { status: 400 }
      );
    }

    const storagePath = extractSensitiveStoragePath(String(pdfUrl), SIGNED_BUCKET);
    if (!storagePath) {
      return NextResponse.json(
        { success: false, error: "Caminho do documento PDF inválido ou fora do bucket autorizado." },
        { status: 400 }
      );
    }

    const { data: blob, error: dlErr } = await ctx.supabase.storage
      .from(SIGNED_BUCKET)
      .download(storagePath);

    if (dlErr || !blob) {
      throw new Error("Não foi possível obter o arquivo PDF assinado no armazenamento privado.");
    }
    const pdfArrayBuffer = await blob.arrayBuffer();
    const pdfBase64 = Buffer.from(pdfArrayBuffer).toString("base64");

    const safePatientName = String(patientName || "Paciente");
    const safeFormulaName = String(formulaName || "Fórmula Magistral");

    const fileName = `Receita_Assinada_${safePatientName
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-zA-Z0-9]+/g, "_")}.pdf`;

    const htmlContent = `
      <div style="font-family: 'Plus Jakarta Sans', Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 16px; color: #1e293b;">
        <h2 style="color: #0d9488; margin-top: 0;">Dra. Juliana Sena</h2>
        <p style="font-size: 13px; color: #64748b; margin-top: -8px;">Enfermeira Esteta • COREN-BA 366.344</p>
        <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 16px 0;" />
        <p>Olá, <strong>${escapeHtml(safePatientName)}</strong>!</p>
        <p>Sua prescrição <strong>${escapeHtml(safeFormulaName)}</strong> foi assinada digitalmente com certificado ICP-Brasil e já está disponível.</p>
        <p>Segue em anexo neste e-mail o arquivo PDF assinado. Você também pode consultá-lo e baixá-lo a qualquer momento acessando o seu <strong>Portal do Paciente</strong> em nosso site.</p>
        <div style="margin: 24px 0; padding: 14px; background-color: #f0fdfa; border: 1px solid #ccfbf1; border-radius: 12px; font-size: 13px; color: #0f766e;">
          <strong>Prescrição:</strong> ${escapeHtml(safeFormulaName || "Receituário Magistral")}<br/>
          <strong>Status:</strong> Assinada Digitalmente (ICP-Brasil / VIDaaS)
        </div>
        <p style="font-size: 12px; color: #94a3b8; margin-top: 24px;">
          Atenciosamente,<br/>
          <strong>Dra. Juliana Sena</strong><br/>
          Estética Avançada e Regenerativa • Salvador - BA
        </p>
      </div>
    `;

    const gmailResult = await sendEmailViaGmail({
      to: String(patientEmail).trim(),
      subject: `Receita Digital Assinada - ${formulaName || "Dra. Juliana Sena"}`,
      html: htmlContent,
      attachments: [
        {
          filename: fileName,
          content: pdfBase64,
          contentType: "application/pdf",
        },
      ],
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
      message: "E-mail com PDF assinado enviado com sucesso.",
      data: {
        id: gmailResult.messageId,
        threadId: gmailResult.threadId,
        sender: gmailResult.sender,
      },
      recipient: String(patientEmail).trim(),
    });
  } catch (error: any) {
    console.error("Erro ao enviar e-mail da prescrição:", error);
    return NextResponse.json(
      { success: false, error: error?.message || "Falha ao enviar e-mail." },
      { status: 500 }
    );
  }
}
