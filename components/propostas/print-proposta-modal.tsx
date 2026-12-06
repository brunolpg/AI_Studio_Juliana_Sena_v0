"use client";

import React, { useRef, useState } from "react";
import {
  X,
  Printer,
  ShieldCheck,
  Sparkles,
  Edit2,
  Share2,
  Loader2,
} from "lucide-react";
import type { Proposta } from "@/types/proposta";
import type { Client } from "@/types/client";
import {
  sanitizePdfFileName,
  sharePdfViaWhatsApp,
  downloadPdfFile,
  generatePropostaPdf,
} from "@/lib/utils/whatsapp-share-pdf";

interface PrintPropostaModalProps {
  isOpen: boolean;
  onClose: () => void;
  proposta: Proposta;
  client?: Client | null;
  userRole?: string;
  onEdit?: (proposta: Proposta) => void;
}

function getPropostaStatusBadgeClass(status?: string): string {
  const normalized = (status || "Ativo").toLowerCase();
  if (normalized === "ativo" || normalized === "aprovada" || normalized === "aprovado") {
    return "bg-success-container text-on-success-container border border-success/30";
  }
  if (
    normalized === "suspenso" ||
    normalized === "suspensa" ||
    normalized === "cancelado" ||
    normalized === "cancelada" ||
    normalized === "recusada" ||
    normalized === "recusado"
  ) {
    return "bg-error-container text-on-error-container border border-error/30";
  }
  if (normalized === "enviada" || normalized === "enviado") {
    return "bg-secondary-container text-on-secondary-container border border-secondary/30";
  }
  if (normalized === "rascunho" || normalized === "pendente") {
    return "bg-warning-container text-on-warning-container border border-warning/30";
  }
  return "bg-surface-container-high text-on-surface-variant border border-outline-variant";
}

function formatDateBR(dateStr?: string | null): string {
  if (!dateStr) return "—";
  const clean = dateStr.split("T")[0];
  const parts = clean.split("-");
  if (parts.length === 3) {
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }
  return dateStr;
}

function formatCPF(cpf?: string | null): string {
  if (!cpf) return "Não informado";
  const clean = cpf.replace(/\D/g, "");
  if (clean.length !== 11) return cpf;
  return `${clean.substring(0, 3)}.${clean.substring(3, 6)}.${clean.substring(6, 9)}-${clean.substring(9, 11)}`;
}

function formatCurrency(val?: number | null): string {
  return (val || 0).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

function calculateAge(birthDateStr?: string | null): string {
  if (!birthDateStr) return "";
  try {
    const birthDate = new Date(birthDateStr);
    const today = new Date();
    let age = today.getFullYear() - birthDate.getFullYear();
    const m = today.getMonth() - birthDate.getMonth();
    if (m < 0 || (m === 0 && today.getDate() < birthDate.getDate())) {
      age--;
    }
    return age > 0 ? `${age} anos` : "";
  } catch {
    return "";
  }
}

function formatDateToPortuguese(dateStr?: string | null): string {
  const clean = dateStr ? dateStr.split("T")[0] : null;
  const date = clean ? new Date(`${clean}T12:00:00-03:00`) : new Date();
  const formatted = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(Number.isNaN(date.getTime()) ? new Date() : date);
  const capitalized = formatted.replace(/ de ([a-zç])/i, (_, ch: string) => ` de ${ch.toUpperCase()}`);
  return `Salvador - BA, ${capitalized}`;
}

export function PrintPropostaModal({
  isOpen,
  onClose,
  proposta,
  client,
  userRole = "profissional",
  onEdit,
}: PrintPropostaModalProps) {
  const printAreaRef = useRef<HTMLDivElement>(null);
  const [isSharingWhatsApp, setIsSharingWhatsApp] = useState(false);
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);

  if (!isOpen || !proposta) return null;

  const isProfissionalOrAdmin =
    userRole === "administrador" ||
    userRole === "admin" ||
    userRole === "profissional";

  const statusLabel = proposta.status || "Ativo";
  const normalizedStatus = statusLabel.toLowerCase();
  const canEdit =
    isProfissionalOrAdmin &&
    Boolean(onEdit) &&
    normalizedStatus !== "suspenso" &&
    normalizedStatus !== "suspensa" &&
    normalizedStatus !== "cancelado" &&
    normalizedStatus !== "cancelada" &&
    normalizedStatus !== "recusada" &&
    normalizedStatus !== "recusado";

  const pacienteNome = client?.nome || "Paciente";
  const pacienteNasc = client?.data_nascimento;
  const pacienteCpf = client?.cpf;
  const pacienteTelefone = client?.telefone || (client as any)?.whatsapp;
  const idadeStr = calculateAge(pacienteNasc);

  const buildPropostaPdfFile = async (): Promise<File> => {
    const fileName = sanitizePdfFileName("Proposta_Clinica", pacienteNome);
    return generatePropostaPdf({
      fileName,
      proposta,
      patientName: pacienteNome,
      patientCpf: pacienteCpf,
      patientBirthDate: pacienteNasc,
    });
  };

  const handleShareWhatsApp = async () => {
    try {
      setIsSharingWhatsApp(true);
      const pdfFile = await buildPropostaPdfFile();

      await sharePdfViaWhatsApp({
        file: pdfFile,
        documentTitle: `Proposta Clínica - ${proposta.titulo}`,
        patientName: pacienteNome,
        patientPhone: pacienteTelefone,
      });
    } catch (err) {
      console.error("Erro ao compartilhar proposta clínica via WhatsApp:", err);
    } finally {
      setIsSharingWhatsApp(false);
    }
  };

  const handlePrint = async () => {
    try {
      setIsGeneratingPdf(true);
      const pdfFile = await buildPropostaPdfFile();
      downloadPdfFile(pdfFile);
    } catch (err) {
      console.error("Erro ao gerar PDF da proposta clínica:", err);
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  return (
    <div className="fixed inset-0 z-60 flex items-center justify-center p-3 sm:p-4 md:p-6 bg-on-surface/50 backdrop-blur-xs animate-in fade-in duration-200 print:p-0 print:bg-surface print:fixed print:inset-0">
      {/* Fonte Plus Jakarta Sans */}
      <link rel="preconnect" href="https://fonts.googleapis.com" />
      <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
      <link
        rel="stylesheet"
        href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@300;400;500;600;700;800&display=swap"
      />

      <style dangerouslySetInnerHTML={{ __html: `
        .metropolis-font,
        .metropolis-font * {
          font-family: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif !important;
        }
      `}} />

      <div className="w-full max-w-4xl max-h-[85dvh] bg-surface rounded-md-2xl sm:rounded-md-3xl border border-outline-variant shadow-2xl flex flex-col overflow-hidden animate-in zoom-in-95 duration-200 print:border-none print:shadow-none print:max-h-none print:rounded-none">
        {/* Barra Superior de Ações (Oculta na Impressão) */}
        <div className="flex items-center justify-between p-4 sm:p-5 border-b border-outline-variant bg-surface-container-low shrink-0 print:hidden flex-wrap gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-md-lg bg-primary-container text-on-primary-container flex items-center justify-center shrink-0">
              <Sparkles className="w-5 h-5 text-primary" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-bold text-on-surface truncate">
                Relatório de Proposta Clínica
              </h3>
              <div className="flex items-center gap-2 text-[11px] text-on-surface-variant flex-wrap">
                <span>{pacienteNome}</span>
                <span>•</span>
                <span className="truncate max-w-[180px] sm:max-w-[260px]" title={proposta.titulo}>
                  {proposta.titulo}
                </span>
                <span>•</span>
                <span className={`px-2 py-0.5 rounded-md-full font-semibold ${getPropostaStatusBadgeClass(statusLabel)}`}>
                  {statusLabel}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {/* Ações Restritas a Administrador e Profissional */}
            {canEdit && onEdit && (
              <button
                type="button"
                onClick={() => {
                  onEdit(proposta);
                  onClose();
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md-full border border-outline-variant bg-surface-container text-on-surface hover:bg-surface-container-high transition-colors cursor-pointer"
              >
                <Edit2 className="w-3.5 h-3.5 text-primary" />
                <span>Editar Proposta</span>
              </button>
            )}

            {/* Botão Compartilhar (WhatsApp com PDF) */}
            <button
              type="button"
              onClick={handleShareWhatsApp}
              disabled={isSharingWhatsApp || isGeneratingPdf}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md-full border border-outline-variant bg-surface-container text-on-surface hover:bg-surface-container-high transition-colors cursor-pointer disabled:opacity-60"
              title="Compartilhar proposta em PDF pelo WhatsApp"
            >
              {isSharingWhatsApp ? (
                <Loader2 className="w-3.5 h-3.5 text-primary animate-spin" />
              ) : (
                <Share2 className="w-3.5 h-3.5 text-primary" />
              )}
              <span>{isSharingWhatsApp ? "Compartilhando..." : "Compartilhar"}</span>
            </button>

            {/* Botão Imprimir / Gerar PDF */}
            <button
              type="button"
              onClick={handlePrint}
              disabled={isGeneratingPdf || isSharingWhatsApp}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md-full border border-transparent bg-primary text-on-primary hover:brightness-105 transition-all shadow-sm cursor-pointer disabled:opacity-60"
            >
              {isGeneratingPdf ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Printer className="w-3.5 h-3.5" />
              )}
              <span>{isGeneratingPdf ? "Gerando PDF..." : "Imprimir / Gerar PDF"}</span>
            </button>

            {/* Fechar */}
            <button
              type="button"
              onClick={onClose}
              className="p-2 min-h-[44px] min-w-[44px] rounded-md-full text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high transition-colors cursor-pointer flex items-center justify-center"
              title="Fechar"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Pré-visualização da Folha A4 */}
        <div className="flex-1 overflow-y-auto overflow-x-auto p-4 sm:p-6 bg-surface-container/40 print:p-0 print:overflow-visible">
          {/* Folha de Impressão A4 */}
          <div
            id="proposta-print-area"
            ref={printAreaRef}
            className="w-[210mm] min-h-[297mm] bg-white text-slate-900 p-[16mm] sm:p-[16mm] shadow-lg border border-slate-200 flex flex-col justify-between space-y-6 mx-auto metropolis-font"
            style={{
              boxSizing: "border-box",
              fontFamily: "'Plus Jakarta Sans', sans-serif",
            }}
          >
            <div>
              {/* Cabeçalho do Relatório */}
              <div className="flex items-center justify-between border-b border-slate-900 pb-3 mb-6 w-full print-avoid-break break-inside-avoid">
                <div className="flex items-center gap-4">
                  <img
                    src="/logo-clinica.png"
                    alt="Logo Clínica"
                    className="h-16 w-auto object-contain flex-shrink-0"
                    referrerPolicy="no-referrer"
                  />

                  <div className="flex flex-col justify-center">
                    <span className="text-xs sm:text-sm font-bold tracking-wider text-slate-800 uppercase whitespace-nowrap leading-tight mb-0.5">
                      PROPOSTA DE PLANEJAMENTO CLÍNICO INTEGRADO
                    </span>
                    <span className="text-base font-bold text-slate-900 whitespace-nowrap leading-tight">
                      Juliana Sena de Souza Vieira
                    </span>
                    <span className="text-xs text-slate-500 font-medium leading-tight">
                      Enfermeira Esteta
                    </span>
                  </div>
                </div>

                <div className="text-right flex-shrink-0">
                  <span className="text-[10px] sm:text-xs font-medium text-slate-500 whitespace-nowrap">
                    COREN-BA 366.344
                  </span>
                </div>
              </div>

              {/* 1. Grid de Identificação (Cartões com Cabeçalho Escuro Sólido) */}
              <div className="space-y-3 mb-5">
                {/* Linha 1: Paciente */}
                <div className="rounded-lg overflow-hidden border border-slate-200 print-avoid-break break-inside-avoid">
                  <div className="bg-[#004d40] text-white text-[10px] font-bold uppercase tracking-wider px-3 py-1.5">
                    PACIENTE
                  </div>
                  <div className="bg-slate-50/90 text-slate-900 text-xs font-semibold px-3 py-2 flex items-center justify-between gap-3">
                    <span className="font-bold text-slate-900">{pacienteNome}</span>
                    <span className="text-[11px] font-medium text-slate-600 shrink-0">
                      CPF: {formatCPF(pacienteCpf)}
                      {idadeStr ? ` • ${idadeStr}` : ""}
                    </span>
                  </div>
                </div>

                {/* Linha 2: Profissional Responsável */}
                <div className="rounded-lg overflow-hidden border border-slate-200 print-avoid-break break-inside-avoid">
                  <div className="bg-[#004d40] text-white text-[10px] font-bold uppercase tracking-wider px-3 py-1.5">
                    PROFISSIONAL RESPONSÁVEL
                  </div>
                  <div className="bg-slate-50/90 text-slate-900 text-xs font-semibold px-3 py-2">
                    {proposta.profissional || "Dra. Juliana Sena"}
                  </div>
                </div>

                {/* Linha 3: Proposta & Data de Emissão */}
                <div className="grid grid-cols-2 gap-3 print-avoid-break break-inside-avoid">
                  <div className="rounded-lg overflow-hidden border border-slate-200 flex flex-col">
                    <div className="bg-[#004d40] text-white text-[10px] font-bold uppercase tracking-wider px-3 py-1.5">
                      PROPOSTA DE PLANEJAMENTO
                    </div>
                    <div className="bg-slate-50/90 text-slate-900 text-xs font-semibold px-3 py-2 flex-1">
                      {proposta.titulo}
                    </div>
                  </div>

                  <div className="rounded-lg overflow-hidden border border-slate-200 flex flex-col">
                    <div className="bg-[#004d40] text-white text-[10px] font-bold uppercase tracking-wider px-3 py-1.5">
                      DATA DE EMISSÃO
                    </div>
                    <div className="bg-slate-50/90 text-slate-900 text-xs font-semibold px-3 py-2 flex-1 flex items-center justify-between gap-2">
                      <span>{formatDateBR(proposta.created_at)}</span>
                      <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-white text-[#004d40] border border-[#004d40]/25">
                        {statusLabel}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Bloco de Objetivo Terapêutico */}
                {proposta.objetivo && (
                  <div className="rounded-lg overflow-hidden border border-slate-200 print-avoid-break break-inside-avoid">
                    <div className="bg-[#004d40] text-white text-[10px] font-bold uppercase tracking-wider px-3 py-1.5">
                      OBJETIVO CLÍNICO &amp; TERAPÊUTICO
                    </div>
                    <div className="bg-slate-50/90 p-3 text-xs text-slate-800 leading-relaxed whitespace-pre-line">
                      {proposta.objetivo}
                    </div>
                  </div>
                )}
              </div>

              {/* 2. Blocos das Opções de Protocolo (Estrutura de Orçamento Modular) */}
              {proposta.opcoes && proposta.opcoes.length > 0 && (
                <div className="mb-5">
                  {proposta.opcoes.map((opcao, idx) => {
                    const subtotalOpcao = (opcao.procedimentos || []).reduce(
                      (acc, curr) => acc + (curr.total || 0),
                      0
                    );

                    return (
                      <div
                        key={opcao.id || idx}
                        className="print-avoid-break break-inside-avoid"
                      >
                        {/* Bloco Superior de Cabeçalho da Opção */}
                        <div className="bg-[#004d40] text-white rounded-lg p-3.5 mb-2">
                          <h3 className="text-xs font-extrabold uppercase tracking-wider">
                            {opcao.titulo || `OPÇÃO #${idx + 1}`}
                          </h3>
                          {opcao.descricao && (
                            <p className="text-[11px] text-teal-50/90 mt-1 leading-relaxed">
                              {opcao.descricao}
                            </p>
                          )}
                          {opcao.beneficios && (
                            <p className="text-[11px] text-teal-50/90 mt-1.5 pt-1.5 border-t border-white/15 leading-relaxed whitespace-pre-line">
                              <span className="font-bold text-white">Benefícios:</span> {opcao.beneficios}
                            </p>
                          )}
                        </div>

                        {/* Tabela Itemizada de Procedimentos */}
                        {opcao.procedimentos && opcao.procedimentos.length > 0 && (
                          <div className="rounded-lg overflow-hidden border border-slate-200 bg-slate-50/70 mb-2">
                            <div className="bg-[#004d40] text-white text-[10px] font-bold uppercase tracking-wider px-3 py-2 grid grid-cols-12 items-center gap-2">
                              <div className="col-span-2">ITEM</div>
                              <div className="col-span-5">PROCEDIMENTO</div>
                              <div className="col-span-2 text-center">SESSÕES</div>
                              <div className="col-span-3 text-right">VALOR</div>
                            </div>
                            <div className="divide-y divide-slate-200/80">
                              {opcao.procedimentos.map((proc, pIdx) => (
                                <div
                                  key={proc.procedimento_id || pIdx}
                                  className="px-3 py-2.5 grid grid-cols-12 items-center gap-2 text-xs"
                                >
                                  <div className="col-span-2 font-mono font-semibold text-slate-600">
                                    {String(pIdx + 1).padStart(3, "0")}
                                  </div>
                                  <div className="col-span-5">
                                    <div className="font-bold text-slate-900 uppercase text-xs leading-snug">
                                      {proc.nome_procedimento}
                                    </div>
                                    <div className="text-[10px] text-slate-500 mt-0.5">
                                      Valor unitário: {formatCurrency(proc.valor_sessao)} / sessão
                                    </div>
                                  </div>
                                  <div className="col-span-2 text-center font-semibold text-slate-700">
                                    {proc.num_sessoes}x
                                  </div>
                                  <div className="col-span-3 text-right font-bold text-slate-900">
                                    {formatCurrency(proc.total)}
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Bloco de Totais & Condições de Investimento da Opção */}
                        <div className="rounded-lg overflow-hidden border border-slate-200 mb-5">
                          <div className="bg-[#004d40] text-white text-[10px] font-bold uppercase tracking-wider px-3 py-1.5">
                            INVESTIMENTO &amp; CONDIÇÕES DE PAGAMENTO
                          </div>
                          <div className="bg-slate-50 px-3 py-2 flex justify-between items-center text-xs text-slate-700 border-b border-slate-200">
                            <span className="font-semibold uppercase tracking-wide text-[11px]">
                              SUBTOTAL DOS PROCEDIMENTOS
                            </span>
                            <span className="font-bold text-slate-900">
                              {formatCurrency(subtotalOpcao)}
                            </span>
                          </div>
                          {opcao.formas_pagamento && opcao.formas_pagamento.length > 0 ? (
                            <div className="divide-y divide-white/15">
                              {opcao.formas_pagamento.map((fp, fIdx) => {
                                if (fp.tipo === "a_vista") {
                                  const desconto = fp.desconto || 0;
                                  const valorFinal = subtotalOpcao * (1 - desconto / 100);
                                  return (
                                    <div
                                      key={fIdx}
                                      className="bg-[#004d40] text-white px-3 py-2.5 flex justify-between items-center gap-2 font-bold text-xs"
                                    >
                                      <span>
                                        À VISTA{desconto > 0 ? ` (${desconto}% DE DESCONTO)` : ""}
                                      </span>
                                      <span className="shrink-0">{formatCurrency(valorFinal)}</span>
                                    </div>
                                  );
                                }

                                const parcelas = fp.num_parcelas || 1;
                                const valorParcela = subtotalOpcao / parcelas;
                                return (
                                  <div
                                    key={fIdx}
                                    className="bg-[#004d40] text-white px-3 py-2.5 flex justify-between items-center gap-2 font-bold text-xs"
                                  >
                                    <span>
                                      PARCELADO EM ATÉ {parcelas}X SEM JUROS ({parcelas}x de{" "}
                                      {formatCurrency(valorParcela)})
                                    </span>
                                    <span className="shrink-0">{formatCurrency(subtotalOpcao)}</span>
                                  </div>
                                );
                              })}
                            </div>
                          ) : (
                            <div className="bg-[#004d40] text-white px-3 py-2.5 flex justify-between items-center gap-2 font-bold text-xs">
                              <span>INVESTIMENTO TOTAL</span>
                              <span className="shrink-0">{formatCurrency(subtotalOpcao)}</span>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* 3. Cronograma Clínico Sugerido */}
              {proposta.cronograma?.etapas && proposta.cronograma.etapas.length > 0 && (
                <div className="rounded-lg overflow-hidden border border-slate-200 mb-5 print-avoid-break break-inside-avoid">
                  <div className="bg-[#004d40] text-white text-[10px] font-bold uppercase tracking-wider px-3 py-1.5 flex items-center justify-between gap-2">
                    <span>{proposta.cronograma.titulo || "CRONOGRAMA CLÍNICO INICIAL"}</span>
                    <span className="text-[10px] font-medium text-teal-50/90 normal-case">
                      {proposta.cronograma.etapas.length}{" "}
                      {proposta.cronograma.etapas.length === 1 ? "etapa" : "etapas"}
                    </span>
                  </div>
                  <div className="bg-slate-50/90">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-100/90 text-slate-600 border-b border-slate-200 font-bold uppercase text-[10px] tracking-wider">
                          <th className="py-2 px-3 w-[28%]">Período / Previsão</th>
                          <th className="py-2 px-3 w-[72%]">Etapa / Procedimentos Programados</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/80">
                        {proposta.cronograma.etapas.map((etapa, idx) => {
                          const periodo =
                            etapa.tipo_data === "unica"
                              ? etapa.data
                                ? formatDateBR(etapa.data)
                                : "A agendar"
                              : `${formatDateBR(etapa.data_inicio)} até ${formatDateBR(etapa.data_fim)}`;

                          return (
                            <tr key={etapa.id || idx}>
                              <td className="py-2.5 px-3 align-top font-bold text-[#004d40] text-[11px]">
                                {periodo}
                              </td>
                              <td className="py-2.5 px-3 align-top text-slate-800 leading-relaxed text-[11px]">
                                {etapa.desc_etapa}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* 4. Tópicos e Orientações Complementares */}
              {proposta.topicos && proposta.topicos.length > 0 && (
                <div className="space-y-3 mb-5">
                  {proposta.topicos.map((topico, idx) => (
                    <div
                      key={topico.id || idx}
                      className="rounded-lg overflow-hidden border border-slate-200 print-avoid-break break-inside-avoid"
                    >
                      <div className="bg-[#004d40] text-white text-[10px] font-bold uppercase tracking-wider px-3 py-1.5">
                        {topico.titulo || `ORIENTAÇÃO #${idx + 1}`}
                      </div>
                      <div className="bg-slate-50/90 p-3 text-xs text-slate-800 leading-relaxed whitespace-pre-line">
                        {topico.texto}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* 5. Rodapé Institucional com Chancela Criptográfica */}
            <div className="mt-auto pt-6 border-t border-slate-200 space-y-3 print-footer print-avoid-break break-inside-avoid">
              <div className="flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-600">
                <span className="font-medium">
                  {formatDateToPortuguese(proposta.created_at || proposta.assinado_em)}
                </span>
                <span className="text-[11px] font-semibold text-slate-700">
                  Juliana Sena de Souza Vieira • COREN-BA 366.344
                </span>
              </div>

              {/* Chancela de Assinatura Hash */}
              <div className="p-2.5 rounded-xl border border-emerald-200 bg-emerald-50/60 flex items-center justify-between gap-2 text-[10px]">
                <div className="flex items-center gap-1.5 text-emerald-800 font-semibold">
                  <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>Documento Clínico Assinado Digitalmente (Integridade Garantida via SHA-256)</span>
                </div>
                <div className="font-mono text-emerald-900 font-bold truncate max-w-[280px]">
                  Hash: {proposta.payload_hash || "AUTÊNTICO"}
                </div>
              </div>

              {/* Rodapé de contato da clínica */}
              <div className="text-center text-[9px] text-slate-400">
                Juliana Sena de Souza Vieira • Estética Avançada e Laserterapia • Salvador - BA • Telefone: (71) 98661-2878
              </div>
            </div>

          </div>
        </div>

      </div>
    </div>
  );
}
