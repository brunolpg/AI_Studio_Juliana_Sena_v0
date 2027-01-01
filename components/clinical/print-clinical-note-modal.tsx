"use client";

import React, { useEffect, useState } from "react";
import {
  Archive,
  FileText,
  Loader2,
  Mail,
  Printer,
  Share2,
  ShieldCheck,
  X,
} from "lucide-react";
import type { Client } from "@/types/client";
import type { ClinicalNote } from "@/types/clinical-record";
import {
  downloadPdfFile,
  generateClinicalNotePdfFile,
  sharePdfViaWhatsApp,
} from "@/lib/utils/whatsapp-share-pdf";
import { useToast } from "@/components/ui/toast";

interface PrintClinicalNoteModalProps {
  isOpen: boolean;
  onClose: () => void;
  note: ClinicalNote;
  client: Client;
}

function formatCpfDisplay(cpf?: string | null): string {
  if (!cpf) return "Não informado";
  const clean = cpf.replace(/\D/g, "");
  if (clean.length !== 11) return cpf.trim() || "Não informado";
  return `${clean.substring(0, 3)}.${clean.substring(3, 6)}.${clean.substring(6, 9)}-${clean.substring(9, 11)}`;
}

function formatDateBR(dateStr?: string | null): string {
  if (!dateStr) return "";
  const clean = dateStr.split("T")[0];
  const parts = clean.split("-");
  if (parts.length === 3 && parts[0].length === 4) {
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }
  return clean;
}

function calculateAgeYears(birthDateStr?: string | null): number | null {
  if (!birthDateStr) return null;
  const clean = birthDateStr.split("T")[0];
  const parts = clean.split("-");
  if (parts.length !== 3) return null;
  const birth = new Date(
    parseInt(parts[0], 10),
    parseInt(parts[1], 10) - 1,
    parseInt(parts[2], 10)
  );
  if (Number.isNaN(birth.getTime())) return null;

  const nowParts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  })
    .format(new Date())
    .split("-");
  const today = new Date(
    parseInt(nowParts[0], 10),
    parseInt(nowParts[1], 10) - 1,
    parseInt(nowParts[2], 10)
  );
  let age = today.getFullYear() - birth.getFullYear();
  const monthDiff = today.getMonth() - birth.getMonth();
  if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birth.getDate())) {
    age--;
  }
  return age >= 0 ? age : null;
}

function formatDateTimeSaoPaulo(isoString?: string | null): string {
  if (!isoString) return "—";
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  const datePart = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(date);
  const timePart = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
  return `${datePart} às ${timePart}`;
}

function formatDateLongPortuguese(isoString?: string | null): string {
  const date = isoString ? new Date(isoString) : new Date();
  const valid = Number.isNaN(date.getTime()) ? new Date() : date;
  const formatted = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(valid);
  const capitalized = formatted.replace(
    / de ([a-zç])/i,
    (_, ch: string) => ` de ${ch.toUpperCase()}`
  );
  return `Salvador - BA, ${capitalized}`;
}

export function PrintClinicalNoteModal({
  isOpen,
  onClose,
  note,
  client,
}: PrintClinicalNoteModalProps) {
  const { toast } = useToast();
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);
  const [isSharingWhatsApp, setIsSharingWhatsApp] = useState(false);
  const [isSendingEmail, setIsSendingEmail] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !isGeneratingPdf && !isSharingWhatsApp && !isSendingEmail) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, isGeneratingPdf, isSharingWhatsApp, isSendingEmail, onClose]);

  if (!isOpen) return null;

  const isArchived = note.status === "Arquivado";
  const isBusy = isGeneratingPdf || isSharingWhatsApp || isSendingEmail;
  const patientName = client?.nome || "Paciente";
  const dobText = formatDateBR(client?.data_nascimento);
  const resolvedAge =
    calculateAgeYears(client?.data_nascimento) ??
    (typeof client?.idade === "number" && client.idade >= 0 ? client.idade : null);
  const dobAndAgeDisplay = dobText
    ? `${dobText}${resolvedAge !== null ? ` (${resolvedAge} anos)` : ""}`
    : resolvedAge !== null
      ? `${resolvedAge} anos`
      : "Não informado";

  const contactParts = [client?.telefone?.trim(), client?.email?.trim()].filter(Boolean);
  const contactDisplay = contactParts.length > 0 ? contactParts.join(" • ") : "Não informado";
  const emissionDisplay = formatDateTimeSaoPaulo(note.created_at);
  const signedDisplay = formatDateTimeSaoPaulo(note.assinado_em || note.created_at);
  const archivedDisplay = note.arquivado_em ? formatDateTimeSaoPaulo(note.arquivado_em) : null;
  const profDisplay = note.profissional?.trim() || "Juliana Sena de Souza Vieira";

  const buildPdfFile = async (): Promise<File> => {
    return generateClinicalNotePdfFile(note, {
      nome: patientName,
      cpf: client?.cpf ?? null,
      data_nascimento: client?.data_nascimento ?? null,
      idade: client?.idade ?? null,
      telefone: client?.telefone ?? null,
      email: client?.email ?? null,
    });
  };

  const handleDownloadPdf = async () => {
    try {
      setIsGeneratingPdf(true);
      const pdfFile = await buildPdfFile();
      downloadPdfFile(pdfFile);
      toast({
        type: "success",
        title: "Relatório PDF gerado!",
        description: `Arquivo ${pdfFile.name} pronto para download.`,
      });
    } catch (error) {
      console.error("Erro ao gerar PDF da nota clínica:", error);
      toast({
        type: "error",
        title: "Erro ao gerar PDF",
        description: "Não foi possível gerar o relatório da nota clínica.",
      });
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  const handleShareWhatsApp = async () => {
    try {
      setIsSharingWhatsApp(true);
      const pdfFile = await buildPdfFile();
      await sharePdfViaWhatsApp({
        file: pdfFile,
        documentTitle: `Nota Clínica - ${patientName}`,
        patientName,
        patientPhone: client?.telefone || (client as any)?.whatsapp || null,
      });
    } catch (error) {
      console.error("Erro ao compartilhar nota clínica via WhatsApp:", error);
      toast({
        type: "error",
        title: "Erro ao compartilhar",
        description: "Não foi possível compartilhar o PDF pelo WhatsApp.",
      });
    } finally {
      setIsSharingWhatsApp(false);
    }
  };

  const handleShareEmail = async () => {
    try {
      setIsSendingEmail(true);
      const pdfFile = await buildPdfFile();
      downloadPdfFile(pdfFile);

      const recipient = client?.email?.trim() || "";
      const subject = `Nota Clínica - ${patientName}`;
      const body = [
        `Olá, ${patientName}!`,
        "",
        `Segue em anexo o relatório da Nota Clínica emitida em ${emissionDisplay}.`,
        "",
        "Atenciosamente,",
        "Juliana Sena de Souza Vieira",
        "Enfermeira Esteta • COREN-BA 366.344",
      ].join("\n");

      const mailtoHref = `mailto:${encodeURIComponent(recipient)}?subject=${encodeURIComponent(
        subject
      )}&body=${encodeURIComponent(body)}`;

      const anchor = document.createElement("a");
      anchor.href = mailtoHref;
      anchor.style.display = "none";
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);

      toast({
        type: recipient ? "success" : "warning",
        title: recipient ? "PDF baixado para envio por e-mail" : "Paciente sem e-mail cadastrado",
        description: recipient
          ? `Anexe o arquivo ${pdfFile.name} ao e-mail preparado para ${recipient}.`
          : `O arquivo ${pdfFile.name} foi baixado; informe o destinatário no seu cliente de e-mail.`,
      });
    } catch (error) {
      console.error("Erro ao preparar e-mail da nota clínica:", error);
      toast({
        type: "error",
        title: "Erro ao preparar e-mail",
        description: "Não foi possível gerar o PDF para envio por e-mail.",
      });
    } finally {
      setIsSendingEmail(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-60 flex items-center justify-center p-3 sm:p-4 md:p-6 bg-on-surface/50 backdrop-blur-xs print:p-0 print:bg-surface print:fixed print:inset-0"
      role="dialog"
      aria-modal="true"
      aria-labelledby="print-clinical-note-modal-title"
      onClick={(event) => {
        if (event.target === event.currentTarget && !isBusy) {
          onClose();
        }
      }}
    >
      <div className="w-full max-w-4xl max-h-[85dvh] bg-surface rounded-md-2xl sm:rounded-md-3xl border border-outline shadow-2xl flex flex-col overflow-hidden print:border-none print:shadow-none print:max-h-none print:rounded-none">
        {/* Barra Superior de Ações (Oculta na Impressão) */}
        <div className="flex items-center justify-between p-4 sm:p-5 border-b border-outline-variant bg-surface-container shrink-0 print:hidden flex-wrap gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-10 rounded-md-lg bg-primary-container text-on-primary-container flex items-center justify-center shrink-0">
              <FileText className="w-5 h-5 text-primary" />
            </div>
            <div className="min-w-0">
              <h3
                id="print-clinical-note-modal-title"
                className="text-sm sm:text-base font-bold text-on-surface truncate"
              >
                Relatório de Nota Clínica
              </h3>
              <div className="flex items-center gap-2 text-[11px] text-on-surface-variant flex-wrap">
                <span className="truncate max-w-[200px] sm:max-w-none">{patientName}</span>
                <span aria-hidden="true">•</span>
                <span>{emissionDisplay}</span>
                <span aria-hidden="true">•</span>
                <span
                  className={`px-2 py-0.5 rounded-full font-semibold ${
                    isArchived
                      ? "bg-surface-container-high text-on-surface-variant border border-outline-variant"
                      : "bg-success-container text-on-success-container border border-success/30"
                  }`}
                >
                  {note.status}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {/* Compartilhar via WhatsApp */}
            <button
              type="button"
              onClick={handleShareWhatsApp}
              disabled={isBusy}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 py-2 text-xs font-semibold rounded-full border border-outline-variant bg-surface-container-lowest text-on-surface hover:bg-surface-container-high transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
              title="Compartilhar nota clínica em PDF pelo WhatsApp"
            >
              {isSharingWhatsApp ? (
                <Loader2 className="w-3.5 h-3.5 text-primary animate-spin shrink-0" />
              ) : (
                <Share2 className="w-3.5 h-3.5 text-primary shrink-0" />
              )}
              <span>{isSharingWhatsApp ? "Compartilhando..." : "WhatsApp"}</span>
            </button>

            {/* Enviar por E-mail */}
            <button
              type="button"
              onClick={handleShareEmail}
              disabled={isBusy}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 py-2 text-xs font-semibold rounded-full border border-outline-variant bg-surface-container-lowest text-on-surface hover:bg-surface-container-high transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
              title="Baixar PDF e preparar envio por e-mail"
            >
              {isSendingEmail ? (
                <Loader2 className="w-3.5 h-3.5 text-primary animate-spin shrink-0" />
              ) : (
                <Mail className="w-3.5 h-3.5 text-primary shrink-0" />
              )}
              <span>{isSendingEmail ? "Preparando..." : "E-mail"}</span>
            </button>

            {/* Baixar / Gerar PDF */}
            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={isBusy}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 py-2 text-xs font-semibold rounded-full bg-primary text-on-primary hover:brightness-105 transition-all shadow-xs cursor-pointer disabled:opacity-60 whitespace-nowrap active:scale-[0.98]"
            >
              {isGeneratingPdf ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : (
                <Printer className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>{isGeneratingPdf ? "Gerando PDF..." : "Baixar / Gerar PDF"}</span>
            </button>

            {/* Fechar */}
            <button
              type="button"
              onClick={onClose}
              disabled={isBusy}
              aria-label="Fechar relatório"
              className="min-h-[44px] min-w-[44px] rounded-full text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high transition-colors cursor-pointer inline-flex items-center justify-center disabled:opacity-60"
              title="Fechar"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Pré-visualização da Folha A4 */}
        <div className="flex-1 overflow-y-auto overflow-x-auto p-4 sm:p-6 bg-surface-container-high/40 print:p-0 print:overflow-visible">
          <div className="w-full max-w-[210mm] min-h-[297mm] bg-surface-container-lowest text-on-surface p-6 sm:p-10 md:p-12 shadow-lg border border-outline rounded-md-lg flex flex-col justify-between space-y-6 mx-auto">
            <div>
              {/* Cabeçalho Institucional (1:1 com Receituário) */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-on-surface pb-3 mb-6 w-full print-avoid-break break-inside-avoid">
                <div className="flex items-center gap-4 min-w-0">
                  <img
                    src="/logo-clinica.png"
                    alt="Logo Clínica"
                    className="h-14 sm:h-16 w-auto object-contain shrink-0"
                    referrerPolicy="no-referrer"
                  />
                  <div className="flex flex-col justify-center min-w-0">
                    <span className="text-xs sm:text-sm font-bold tracking-wider text-on-surface uppercase leading-tight mb-0.5">
                      NOTA CLÍNICA
                    </span>
                    <span className="text-base font-bold text-on-surface leading-tight">
                      Juliana Sena de Souza Vieira
                    </span>
                    <span className="text-xs text-on-surface-variant font-medium leading-tight">
                      Enfermeira Esteta
                    </span>
                  </div>
                </div>

                <div className="sm:text-right shrink-0">
                  <span className="text-xs font-medium text-on-surface-variant whitespace-nowrap">
                    COREN-BA 366.344
                  </span>
                </div>
              </div>

              {/* Bloco de Identificação do Paciente */}
              <div className="p-4 sm:p-5 rounded-md-2xl border border-outline-variant bg-surface-container w-full mb-5 space-y-3.5 print-avoid-break break-inside-avoid">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="min-w-0">
                    <span className="text-[11px] font-semibold text-on-surface-variant uppercase tracking-wider block mb-1">
                      Paciente
                    </span>
                    <span className="text-base font-bold text-on-surface break-words">
                      {patientName}
                    </span>
                  </div>

                  <div className="flex flex-col sm:items-end gap-1.5 shrink-0">
                    <span
                      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wide ${
                        isArchived
                          ? "bg-surface-container-high text-on-surface-variant border border-outline-variant"
                          : "bg-success-container text-on-success-container border border-success/30"
                      }`}
                    >
                      {note.status}
                    </span>
                    <div className="sm:text-right">
                      <span className="text-[10px] font-semibold text-on-surface-variant uppercase tracking-wider block">
                        CPF
                      </span>
                      <span className="text-sm font-bold text-on-surface">
                        {formatCpfDisplay(client?.cpf)}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="pt-3 border-t border-outline-variant grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                  <div>
                    <span className="text-[10px] font-semibold text-on-surface-variant uppercase tracking-wider block mb-0.5">
                      Nascimento / Idade
                    </span>
                    <span className="font-medium text-on-surface">{dobAndAgeDisplay}</span>
                  </div>

                  <div>
                    <span className="text-[10px] font-semibold text-on-surface-variant uppercase tracking-wider block mb-0.5">
                      Contato
                    </span>
                    <span className="font-medium text-on-surface break-words">
                      {contactDisplay}
                    </span>
                  </div>

                  <div className="md:text-right">
                    <span className="text-[10px] font-semibold text-on-surface-variant uppercase tracking-wider block mb-0.5">
                      Data e Hora de Emissão
                    </span>
                    <span className="font-bold text-primary">{emissionDisplay}</span>
                  </div>
                </div>
              </div>

              {/* Faixa de Arquivamento (Condicional) */}
              {isArchived && (
                <div className="mb-5 p-3.5 rounded-md-lg border border-warning/40 border-l-4 border-l-warning bg-warning-container text-on-warning-container flex items-start gap-2.5 text-xs print-avoid-break break-inside-avoid">
                  <Archive className="w-4 h-4 text-warning shrink-0 mt-0.5" />
                  <div className="space-y-0.5 leading-relaxed">
                    <p className="font-bold">
                      Registro Arquivado • Motivo:{" "}
                      {note.motivo_arquivamento || "nota editada"}
                    </p>
                    {archivedDisplay && (
                      <p className="text-[11px] opacity-90">
                        Arquivado em: {archivedDisplay}
                      </p>
                    )}
                  </div>
                </div>
              )}

              {/* Corpo da Nota Clínica */}
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-[11px] font-bold text-on-surface-variant uppercase tracking-wider">
                    Registro da Nota Clínica
                  </h4>
                  <span className="text-xs text-on-surface-variant">
                    Profissional: <strong className="text-on-surface">{profDisplay}</strong>
                  </span>
                </div>

                <div
                  className={`p-4 sm:p-5 rounded-md-lg border border-l-4 ${
                    isArchived
                      ? "bg-surface-container border-outline-variant border-l-outline"
                      : "bg-surface-container-lowest border-outline-variant border-l-primary"
                  }`}
                >
                  <p className="text-sm text-on-surface leading-relaxed whitespace-pre-wrap break-words">
                    {note.conteudo}
                  </p>
                </div>
              </div>
            </div>

            {/* Bloco de Assinatura, Integridade Digital e Rodapé */}
            <div className="mt-auto pt-6 border-t border-outline-variant space-y-4 print-footer print-avoid-break break-inside-avoid">
              <div className="text-center text-xs text-on-surface-variant">
                <span>{formatDateLongPortuguese(note.created_at)}</span>
              </div>

              {/* Bloco de Assinatura */}
              <div className="flex flex-col items-center justify-center p-3.5 border-2 border-dashed border-primary/40 rounded-md-lg bg-surface-container-lowest max-w-sm mx-auto text-center">
                <span className="text-xs font-bold text-on-surface">
                  Juliana Sena de Souza Vieira
                </span>
                <span className="text-[11px] text-primary font-semibold">
                  Enfermeira Esteta • COREN-BA 366.344
                </span>
              </div>

              {/* Selo de Autenticidade e Integridade Digital */}
              <div className="p-3 rounded-md-lg bg-success-container text-on-success-container border border-success/30 space-y-1">
                <div className="flex items-center gap-1.5 text-[11px] font-bold flex-wrap">
                  <ShieldCheck className="w-4 h-4 text-success shrink-0" />
                  <span>Documento Assinado Digitalmente</span>
                  <span aria-hidden="true">•</span>
                  <span>Algoritmo: {note.algoritmo || "SHA-256"}</span>
                  <span aria-hidden="true">•</span>
                  <span>Assinado em: {signedDisplay}</span>
                </div>
                <p className="font-mono text-[10px] break-all pl-5.5">
                  Hash SHA-256: {note.payload_hash || "—"}
                </p>
              </div>

              {/* Rodapé Institucional */}
              <div className="text-center text-[10px] text-on-surface-variant border-t border-outline-variant pt-3">
                Juliana Sena de Souza Vieira • Estética Avançada e Laserterapia • Salvador - BA • Telefone: (71) 98661-2878 • Página 1 de 1
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
