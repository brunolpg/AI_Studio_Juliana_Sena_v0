"use client";

import React from "react";
import { X, User, Calendar, Mail, Phone, MapPin, Briefcase, FileText, Clock, ShieldCheck, Tag, Stethoscope } from "lucide-react";
import { PatientClinicalTabs } from "@/components/clinical/patient-clinical-tabs";
import { useAuth } from "@/components/auth/auth-context";
import type { Client } from "@/types/client";

interface ClientDetailsModalProps {
  isOpen: boolean;
  onClose: () => void;
  client: Client | null;
  onEdit: (client: Client) => void;
}

export function ClientDetailsModal({
  isOpen,
  onClose,
  client,
  onEdit,
}: ClientDetailsModalProps) {
  const { user } = useAuth();
  if (!isOpen || !client) return null;
  const isAdmin = user?.role === "administrador";
  const sanitizedClient: Client = isAdmin
    ? { ...client, avatar_url: null, foto_perfil: null }
    : client;

  const formattedBirthDate = (() => {
    if (!client.data_nascimento) return "Não informado";
    const cleanDate = client.data_nascimento.split("T")[0];
    const parsed = new Date(`${cleanDate}T00:00:00`);
    if (isNaN(parsed.getTime())) return "Não informado";
    return parsed.toLocaleDateString("pt-BR", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    });
  })();

  const formattedAge =
    client.idade !== null && client.idade !== undefined
      ? `${client.idade} anos`
      : "Não informado";

  const formattedAddress = (() => {
    const streetPart = [
      client.logradouro,
      client.numero ? `nº ${client.numero}` : null,
    ]
      .filter(Boolean)
      .join(", ");
    const complementPart = client.complemento ? `(${client.complemento})` : "";
    const cityStatePart = [client.cidade, client.estado].filter(Boolean).join(" / ");
    const cepPart = client.cep ? `CEP: ${client.cep}` : "";

    const segments = [
      cepPart,
      [streetPart, complementPart].filter(Boolean).join(" "),
      cityStatePart,
    ].filter(Boolean);

    return segments.length > 0 ? segments.join(" — ") : "Endereço não informado";
  })();

  const isPreRegistration = client.cadastro_completo === false;

  const formattedCreatedAt = new Date(client.created_at).toLocaleString("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
  });

  const formattedUpdatedAt = new Date(client.updated_at).toLocaleString("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
  });

  return (
    <div
      id="client-details-modal-backdrop"
      className="fixed inset-0 z-50 flex items-end sm:items-center landscape:items-center justify-center p-0 sm:p-4 landscape:p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto"
    >
      <div
        id="client-details-modal-dialog"
        className="relative w-full max-w-4xl bg-white dark:bg-slate-900 rounded-t-3xl sm:rounded-3xl landscape:rounded-3xl shadow-2xl border border-slate-200/90 dark:border-slate-800 overflow-hidden flex flex-col max-h-[92dvh] sm:max-h-[85dvh] landscape:max-h-[85dvh] transition-all"
      >
        {/* Handle indicador para Bottom Sheet no Mobile Vertical */}
        <div className="sm:hidden landscape:hidden w-12 h-1.5 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto my-2 shrink-0" />

        {/* Top bar */}
        <div className="shrink-0 flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/50">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-teal-500/10 text-teal-600 dark:text-teal-400 flex items-center justify-center font-bold text-base shadow-2xs">
              {client.nome.charAt(0)}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-semibold text-on-surface text-lg leading-tight">
                  {client.nome}
                </h3>
                <span
                  className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold shadow-2xs ${
                    client.deleted_at
                      ? "bg-error-container text-on-error-container border border-error/30"
                      : client.status === "Ativo"
                      ? "bg-success-container text-on-success-container border border-success/30"
                      : "bg-surface-container-high text-on-surface-variant border border-outline-variant"
                  }`}
                >
                  {client.deleted_at ? "Excluído (Lixeira)" : client.status}
                </span>
                {isPreRegistration && !client.deleted_at && (
                  <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-warning-container text-on-warning-container border border-warning/30 shadow-2xs">
                    Pré-cadastro
                  </span>
                )}
              </div>
              <p className="text-xs text-on-surface-variant mt-0.5 flex items-center gap-2">
                <span>CPF: {client.cpf || "Não informado"}</span>
                <span>•</span>
                <span>{client.sexo || "Não informado"}</span>
              </p>
            </div>
          </div>
          <button
            id="close-details-btn"
            type="button"
            onClick={onClose}
            className="p-2 rounded-full text-slate-500 hover:text-slate-700 hover:bg-slate-200/70 dark:text-slate-400 dark:hover:text-slate-200 dark:hover:bg-slate-800 transition-colors md-state-layer cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="p-6 space-y-6 overflow-y-auto flex-1 min-h-0">
          {/* Quick Metrics */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-3.5 rounded-md-lg border border-outline-variant bg-surface-container shadow-2xs">
              <span className="text-[11px] font-medium text-on-surface-variant block">Idade Atual</span>
              <span className="text-lg font-bold text-primary">
                {formattedAge}
              </span>
            </div>
            <div className="p-3.5 rounded-md-lg border border-outline-variant bg-surface-container shadow-2xs">
              <span className="text-[11px] font-medium text-on-surface-variant block">Nascimento</span>
              <span className="text-sm font-semibold text-on-surface">
                {formattedBirthDate}
              </span>
            </div>
            <div className="p-3.5 rounded-md-lg border border-outline-variant bg-surface-container">
              <span className="text-[11px] font-medium text-on-surface-variant block">Estado / UF</span>
              <span className="text-sm font-semibold text-on-surface">
                {client.estado || "Não informado"}
              </span>
            </div>
            <div className="p-3.5 rounded-md-lg border border-outline-variant bg-surface-container">
              <span className="text-[11px] font-medium text-on-surface-variant block">Profissão</span>
              <span className="text-sm font-semibold text-on-surface truncate block">
                {client.profissao || "Não informada"}
              </span>
            </div>
          </div>

          {/* Contact & Location */}
          <div className="space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-on-surface-variant flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5" /> Contato e Localização
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
              <div className="flex items-center gap-2.5 p-3 rounded-md-lg border border-outline-variant bg-surface-container-lowest">
                <Mail className="w-4 h-4 text-primary shrink-0" />
                <div className="min-w-0">
                  <span className="text-xs text-on-surface-variant block">E-mail</span>
                  <span className="font-medium text-on-surface truncate block">{client.email}</span>
                </div>
              </div>

              <div className="flex items-center gap-2.5 p-3 rounded-md-lg border border-outline-variant bg-surface-container-lowest">
                <Phone className="w-4 h-4 text-primary shrink-0" />
                <div className="min-w-0">
                  <span className="text-xs text-on-surface-variant block">Telefone</span>
                  <span className="font-medium text-on-surface">
                    {client.telefone || "Não informado"}
                  </span>
                </div>
              </div>

              <div className="sm:col-span-2 p-3 rounded-md-lg border border-outline-variant bg-surface-container-lowest">
                <span className="text-xs text-on-surface-variant block mb-1">Endereço Completo</span>
                <p className="font-medium text-on-surface">
                  {formattedAddress}
                </p>
              </div>
            </div>
          </div>

          {/* Clinical Observations */}
          <div className="space-y-2">
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
              <FileText className="w-3.5 h-3.5 text-teal-600" /> Observações Administrativas & Iniciais
            </h4>
            <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 text-xs text-slate-700 dark:text-slate-300 whitespace-pre-wrap leading-relaxed">
              {client.observacoes || "Nenhuma observação clínica ou administrativa registrada."}
            </div>
          </div>


          {/* Subcomponente de Abas do Prontuário, Histórico e Evoluções Clínicas */}
          <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <Stethoscope className="w-4 h-4 text-teal-600" />
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                Prontuário Médico & Evoluções Clínicas
              </h4>
            </div>
            <PatientClinicalTabs client={sanitizedClient} />
          </div>

          {/* Audit Trail */}
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
            <div className="flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5" />
              <span>Cadastrado em: {formattedCreatedAt}</span>
            </div>
            <div>
              <span>Última atualização: {formattedUpdatedAt}</span>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="shrink-0 flex items-center justify-between px-6 py-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/50">
          <span className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate max-w-[200px]">
            UUID: {client.id}
          </span>
          <div className="flex items-center gap-2">
            <button
              id="details-close-bottom-btn"
              type="button"
              onClick={onClose}
              className="px-5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 rounded-full transition-colors md-state-layer cursor-pointer"
            >
              Fechar
            </button>
            {!client.deleted_at && (
              <button
                id="details-edit-btn"
                type="button"
                onClick={() => {
                  onClose();
                  onEdit(client);
                }}
                className="min-h-[44px] px-5 py-2 text-xs font-bold text-on-primary bg-primary hover:opacity-90 rounded-full shadow-xs hover:shadow transition-all md-state-layer cursor-pointer"
              >
                {isPreRegistration ? "Completar Ficha" : "Editar Paciente"}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
