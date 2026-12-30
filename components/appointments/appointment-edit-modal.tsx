"use client";

import React, { useState, useEffect } from "react";
import {
  X,
  Calendar as CalendarIcon,
  Clock,
  Check,
  AlertCircle,
  Paperclip,
  ImageIcon,
  FileText,
  Trash2,
  UploadCloud,
  Lock,
  RefreshCw,
} from "lucide-react";
import { AppointmentCalendarPicker } from "./appointment-calendar-picker";
import { TimeSlotGrid } from "./time-slot-grid";
import {
  getTimeSlotsForDateAction,
  updateAppointmentAction,
} from "@/actions/appointment-actions";
import { getSupabaseClient } from "@/lib/supabase/client";
import { useToast } from "@/components/ui/toast";
import { useAuth } from "@/components/auth/auth-context";
import { validateFileSize } from "@/lib/validations/file-upload";
import { compressReceiptFile } from "@/lib/utils/compressFile";
import type { Appointment, AppointmentStatus, TimeSlot } from "@/types/appointment";
import { getMinSelectableAppointmentDateString } from "@/types/appointment";

interface AppointmentEditModalProps {
  isOpen: boolean;
  appointment: Appointment | null;
  onClose: () => void;
  onSuccess: () => void;
}

const STATUS_OPTIONS: AppointmentStatus[] = ["Confirmado", "Pendente", "Concluído", "Cancelado"];
const PAYMENT_STATUS_OPTIONS = ["Pendente", "Em Análise", "Pago", "Cancelado"] as const;
type PaymentStatusOption = typeof PAYMENT_STATUS_OPTIONS[number];

interface EditContentProps {
  appointment: Appointment;
  onClose: () => void;
  onSuccess: () => void;
}

function AppointmentEditModalContent({ appointment, onClose, onSuccess }: EditContentProps) {
  const { toast } = useToast();
  const { user } = useAuth();
  const isPatient = user?.role === "paciente";
  const isAdmin = user?.role === "administrador";
  const isAdminOrProfessional =
    user?.role === "administrador" || user?.role === "profissional";
  const isImageAttachment = (nameOrUrl: string) =>
    /\.(jpeg|jpg|png|webp|bmp|gif)($|\?)/i.test(nameOrUrl);

  const availableStatusOptions = isPatient
    ? STATUS_OPTIONS.filter((opt) => opt !== "Cancelado")
    : STATUS_OPTIONS;

  const [date, setDate] = useState<string>(appointment.data);
  const [selectedSlot, setSelectedSlot] = useState<string | null>(appointment.horario_inicio);
  const [slots, setSlots] = useState<TimeSlot[]>([]);
  const [slotsEmptyMessage, setSlotsEmptyMessage] = useState<string | null>(null);
  const [calendarRefreshTrigger, setCalendarRefreshTrigger] = useState<number>(0);
  const [isSyncingSlots, setIsSyncingSlots] = useState(false);
  const [isLoadingSlots, setIsLoadingSlots] = useState(false);
  const [procedimento, setProcedimento] = useState(appointment.procedimento);
  const [observacoes, setObservacoes] = useState(appointment.observacoes || "");
  const [status, setStatus] = useState<AppointmentStatus>(appointment.status);
  const [paymentStatus, setPaymentStatus] = useState<PaymentStatusOption>(
    (appointment.status_pagamento as PaymentStatusOption) || "Pendente"
  );
  const [clinicalAttachments, setClinicalAttachments] = useState<string[]>(
    appointment.anexos_clinicos || []
  );
  const [isUploadingAttachment, setIsUploadingAttachment] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let isMounted = true;
    async function loadSlots() {
      if (!date) return;
      setIsLoadingSlots(true);
      try {
        const res = await getTimeSlotsForDateAction(date, {
          excludeAppointmentId: appointment.id,
          excludeGoogleEventId: appointment.google_event_id,
        });
        if (isMounted) {
          if (res.success && res.data) {
            setSlots(res.data);
            setSlotsEmptyMessage(
              res.data.length === 0 ? res.message || null : null
            );
          } else {
            setSlots([]);
            setSlotsEmptyMessage(res.message || null);
          }
        }
      } catch (err) {
        console.error(err);
      } finally {
        if (isMounted) setIsLoadingSlots(false);
      }
    }

    loadSlots();

    return () => {
      isMounted = false;
    };
  }, [date, appointment.id, appointment.google_event_id]);

  const handleRefreshSlots = async () => {
    if (!date) return;
    setIsSyncingSlots(true);
    try {
      const res = await getTimeSlotsForDateAction(date, {
        excludeAppointmentId: appointment.id,
        excludeGoogleEventId: appointment.google_event_id,
        bypassCache: true,
      });
      setCalendarRefreshTrigger((n) => n + 1);
      if (res.success && res.data) {
        setSlots(res.data);
        setSlotsEmptyMessage(
          res.data.length === 0 ? res.message || null : null
        );
        toast({
          type: "success",
          title: "Horários atualizados",
          description: "Disponibilidade sincronizada com a agenda e o Google Calendar.",
        });
      }
    } catch {
      toast({
        type: "error",
        title: "Falha ao atualizar",
        description: "Não foi possível recarregar os horários agora.",
      });
    } finally {
      setIsSyncingSlots(false);
    }
  };

  const handleUploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (isAdmin && (file.type.startsWith("image/") || isImageAttachment(file.name))) {
      toast({
        type: "error",
        title: "Acesso restrito",
        description: "O envio de fotos de pacientes é restrito ao profissional de saúde.",
      });
      e.target.value = "";
      return;
    }
    if (clinicalAttachments.length >= 3) {
      toast({ type: "error", title: "Limite atingido", description: "Máximo de 3 anexos por agendamento." });
      return;
    }
    const check = validateFileSize(file);
    if (!check.valid) {
      toast({ type: "error", title: "Arquivo muito grande", description: check.error });
      return;
    }

    setIsUploadingAttachment(true);
    try {
      const supabase = getSupabaseClient();
      const optimizedFile = await compressReceiptFile(file, { maxWidth: 1200, quality: 0.80 });
      const formData = new FormData();
      formData.append("file", optimizedFile);
      formData.append("bucket", "anexos-consultas");
      formData.append("clientId", appointment.client_id);

      const uploadRes = await fetch("/api/clinical/attachments", {
        method: "POST",
        body: formData,
        credentials: "same-origin",
      });
      const uploadPayload = await uploadRes.json().catch(() => null);
      const storedPath =
        (typeof uploadPayload?.path === "string" && uploadPayload.path.trim()) ||
        (typeof uploadPayload?.url === "string" && uploadPayload.url.trim()) ||
        "";

      if (!uploadRes.ok || !uploadPayload?.success || !storedPath) {
        throw new Error(uploadPayload?.message || "Falha ao enviar arquivo.");
      }

      const updated = [...clinicalAttachments, storedPath];
      setClinicalAttachments(updated);

      // Persiste imediatamente no banco de dados para evitar perda ao fechar o modal
      if (supabase) {
        await supabase
          .from("appointments")
          .update({ anexos_clinicos: updated, updated_at: new Date().toISOString() })
          .eq("id", appointment.id);
      }

      toast({ type: "success", title: "Anexo salvo!", description: "Arquivo anexado e sincronizado." });
    } catch (err: any) {
      toast({ type: "error", title: "Erro no envio", description: err.message || "Falha ao enviar arquivo." });
    } finally {
      setIsUploadingAttachment(false);
    }
  };

  const handleDeleteAttachment = async (indexToRemove: number) => {
    const targetUrl = clinicalAttachments[indexToRemove] || "";
    if (isAdmin && isImageAttachment(targetUrl)) {
      return;
    }
    const updated = clinicalAttachments.filter((_, idx) => idx !== indexToRemove);
    setClinicalAttachments(updated);
    try {
      const supabase = getSupabaseClient();
      await supabase
        .from("appointments")
        .update({ anexos_clinicos: updated, updated_at: new Date().toISOString() })
        .eq("id", appointment.id);
      toast({ type: "success", title: "Anexo removido", description: "Arquivo removido do atendimento." });
    } catch (err: any) {
      console.error(err);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!date) {
      setErrorMsg("Selecione a data do agendamento.");
      return;
    }

    if (isPatient && status === "Cancelado") {
      setErrorMsg("Pacientes não têm permissão para cancelar agendamentos pelo portal. Favor entrar em contato diretamente com a clínica.");
      return;
    }

    // Validação de antecedência mínima de 2 dias corridos apenas para pacientes ao reagendar
    if (isPatient && date !== appointment.data) {
      const minAllowedDate = getMinSelectableAppointmentDateString();
      if (date < minAllowedDate) {
        setErrorMsg("Os agendamentos por pacientes devem ser feitos com no mínimo 2 dias de antecedência.");
        return;
      }
    }

    if (!selectedSlot) {
      setErrorMsg("Selecione um horário.");
      return;
    }

    const isChangingDateOrTime =
      date !== appointment.data || selectedSlot !== appointment.horario_inicio;
    const chosenSlot = slots.find((s) => s.slot === selectedSlot);
    if (isChangingDateOrTime && (!chosenSlot || chosenSlot.isOccupied)) {
      setErrorMsg(
        "O horário selecionado não está disponível nesta data. Escolha outro horário livre na grade."
      );
      return;
    }

    setIsSubmitting(true);
    setErrorMsg(null);

    try {
      const res = await updateAppointmentAction(appointment.id, {
        data: date,
        horario_inicio: selectedSlot,
        procedimento,
        observacoes,
        status,
        status_pagamento: paymentStatus,
        anexos_clinicos: clinicalAttachments,
      });

      if (res.success) {
        toast({
          type: "success",
          title: "Agendamento atualizado",
          description: "Os dados do atendimento foram salvos com sucesso.",
        });
        onSuccess();
        onClose();
      } else {
        setErrorMsg(res.message || "Erro ao atualizar.");
      }
    } catch (err) {
      console.error(err);
      setErrorMsg("Erro ao salvar alterações.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="relative w-full max-w-xl bg-white dark:bg-slate-900 rounded-t-3xl sm:rounded-3xl landscape:rounded-3xl border border-slate-200/90 dark:border-slate-800 shadow-2xl overflow-hidden max-h-[92dvh] sm:max-h-[85dvh] landscape:max-h-[85dvh] flex flex-col transition-all">
      {/* Handle indicador para Bottom Sheet no Mobile Vertical */}
      <div className="sm:hidden landscape:hidden w-12 h-1.5 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto my-2 shrink-0" />

      <div className="shrink-0 flex items-center justify-between px-4 sm:px-6 py-3.5 sm:py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/95 dark:bg-slate-800/95 backdrop-blur-xs z-10">
        <div>
          <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
            Editar Agendamento
          </h3>
          <p className="text-[11px] sm:text-xs text-slate-500">
            Paciente: <strong>{appointment.client_nome}</strong>
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-2 rounded-full text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer md-state-layer"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {errorMsg && (
        <div className="shrink-0 mx-4 sm:mx-6 mt-3 p-3 rounded-xl bg-error-container text-on-error-container text-xs flex items-center gap-2 border border-error">
          <AlertCircle className="w-4 h-4 shrink-0 text-error" />
          <span>{errorMsg}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0 overflow-hidden">
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4 overscroll-contain">
        {/* Orientação informativa para Pacientes */}
        {isPatient && (
          <div className="p-3.5 rounded-xl bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800 text-xs text-teal-900 dark:text-teal-200 flex items-center gap-2.5">
            <AlertCircle className="w-4 h-4 text-teal-600 shrink-0" />
            <span>Para cancelamentos ou reagendamentos, entre em contato diretamente com a clínica.</span>
          </div>
        )}

        {/* Status */}
        <div>
          <label className="text-xs font-bold text-slate-700 dark:text-slate-200 block mb-1.5">
            Status do Atendimento
          </label>
          <div className="flex flex-wrap gap-2">
            {availableStatusOptions.map((opt) => (
              <button
                key={opt}
                type="button"
                onClick={() => setStatus(opt)}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-full border transition-all cursor-pointer md-state-layer shadow-2xs ${
                  status === opt
                    ? opt === "Confirmado"
                      ? "bg-success text-on-success border-success"
                      : opt === "Pendente"
                      ? "bg-warning text-on-warning border-warning"
                      : opt === "Concluído"
                      ? "bg-sky-600 text-white border-sky-600"
                      : "bg-error text-on-error border-error"
                    : "bg-slate-100/90 dark:bg-slate-800/80 text-slate-700 dark:text-slate-300 border-slate-200/80 dark:border-slate-700/80 hover:bg-slate-200/60 dark:hover:bg-slate-700"
                }`}
              >
                {opt}
              </button>
            ))}
          </div>
        </div>

        {/* Status do Pagamento */}
        <div>
          <label className="text-xs font-bold text-slate-700 dark:text-slate-200 block mb-1.5">
            Status do Pagamento
          </label>
          <div className="flex flex-wrap gap-2">
            {PAYMENT_STATUS_OPTIONS.map((opt) => (
              <button
                key={opt}
                type="button"
                onClick={() => setPaymentStatus(opt)}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-full border transition-all cursor-pointer md-state-layer shadow-2xs ${
                  paymentStatus === opt
                    ? opt === "Pago"
                      ? "bg-success text-on-success border-success"
                      : opt === "Pendente"
                      ? "bg-warning text-on-warning border-warning"
                      : opt === "Em Análise"
                      ? "bg-sky-600 text-white border-sky-600"
                      : "bg-error text-on-error border-error"
                    : "bg-slate-100/90 dark:bg-slate-800/80 text-slate-700 dark:text-slate-300 border-slate-200/80 dark:border-slate-700/80 hover:bg-slate-200/60 dark:hover:bg-slate-700"
                }`}
              >
                {opt}
              </button>
            ))}
          </div>
        </div>

        {/* Data e Grade de Horários */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1">
              <CalendarIcon className="w-3.5 h-3.5 text-teal-600" />
              <span>Data</span>
            </label>
            <AppointmentCalendarPicker
              selectedDate={date}
              onSelectDate={(d) => setDate(d)}
              minDate={isPatient ? getMinSelectableAppointmentDateString() : undefined}
              isAdminOrProfessional={isAdminOrProfessional}
              refreshTrigger={calendarRefreshTrigger}
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-bold text-on-surface flex items-center gap-1">
                <Clock className="w-3.5 h-3.5 text-primary" />
                <span>Horário</span>
              </label>
              <button
                type="button"
                onClick={handleRefreshSlots}
                disabled={isSyncingSlots || isLoadingSlots}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-surface-container text-on-surface-variant hover:bg-surface-container-high transition-colors cursor-pointer disabled:opacity-50"
                title="Sincronizar horários em tempo real com o Google Calendar"
              >
                <RefreshCw
                  className={`w-3 h-3 ${isSyncingSlots ? "animate-spin" : ""}`}
                />
                <span>Atualizar</span>
              </button>
            </div>
            <TimeSlotGrid
              slots={slots}
              selectedSlot={selectedSlot}
              onSelectSlot={(s) => setSelectedSlot(s)}
              isLoading={isLoadingSlots}
              dateStr={date}
              isAdminOrProfessional={isAdminOrProfessional}
              emptyMessage={slotsEmptyMessage}
            />
          </div>
        </div>

        {/* Procedimento */}
        <div>
          <label className="text-xs font-bold text-slate-700 dark:text-slate-200 block mb-1">
            Procedimento
          </label>
          <input
            type="text"
            value={procedimento}
            onChange={(e) => setProcedimento(e.target.value)}
            required
            className="w-full px-3.5 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100"
          />
        </div>

        {/* Observações */}
        <div>
          <label className="text-xs font-bold text-slate-700 dark:text-slate-200 block mb-1">
            Observações
          </label>
          <textarea
            rows={2}
            value={observacoes}
            onChange={(e) => setObservacoes(e.target.value)}
            className="w-full px-3.5 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 resize-none"
          />
        </div>

        {/* Exames e Fotos da Região */}
        <div className="space-y-2 pt-2 border-t border-outline-variant">
          <div className="flex items-center justify-between">
            <label className="text-xs font-bold text-on-surface flex items-center gap-1.5">
              <Paperclip className="w-3.5 h-3.5 text-primary" />
              <span>{isAdmin ? "Exames e Documentos (PDF)" : "Exames e Fotos da Região"}</span>
            </label>
            <span className="text-[10px] text-on-surface-variant font-medium">
              {clinicalAttachments.length}/3 arquivos anexados
            </span>
          </div>

          {isAdmin && (
            <div className="p-2.5 rounded-md-lg bg-surface-container border border-outline-variant text-on-surface-variant text-[11px] flex items-center gap-2">
              <Lock className="w-3.5 h-3.5 shrink-0 text-on-surface-variant" />
              <span>
                A visualização e o envio de fotos clínicas de pacientes são restritos ao profissional de saúde.
              </span>
            </div>
          )}

          {/* Lista de anexos existentes */}
          {clinicalAttachments.length > 0 && (
            <div className="space-y-1.5">
              {clinicalAttachments.map((url, idx) => {
                const isImage = isImageAttachment(url);
                if (isAdmin && isImage) {
                  return (
                    <div
                      key={idx}
                      className="flex items-center justify-between p-2.5 rounded-md-lg bg-surface-container border border-outline-variant text-on-surface-variant text-xs min-h-[44px]"
                    >
                      <div className="flex items-center gap-2 truncate">
                        <Lock className="w-4 h-4 text-on-surface-variant shrink-0" />
                        <span className="truncate font-medium">
                          Anexo {idx + 1} (Foto restrita ao profissional)
                        </span>
                      </div>
                    </div>
                  );
                }
                return (
                  <div
                    key={idx}
                    className="flex items-center justify-between p-2 rounded-md-lg bg-surface-container border border-outline-variant text-xs min-h-[44px]"
                  >
                    <div className="flex items-center gap-2 truncate">
                      {isImage ? (
                        <ImageIcon className="w-4 h-4 text-secondary shrink-0" />
                      ) : (
                        <FileText className="w-4 h-4 text-tertiary shrink-0" />
                      )}
                      <a
                        href={`/api/clinical/attachments?bucket=anexos-consultas&clientId=${encodeURIComponent(
                          appointment.client_id
                        )}&url=${encodeURIComponent(url)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="truncate text-primary hover:underline font-medium"
                      >
                        Anexo {idx + 1} ({isImage ? "Foto" : "Documento"})
                      </a>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDeleteAttachment(idx)}
                      className="text-on-surface-variant hover:text-error p-1.5 rounded-md-sm transition-colors cursor-pointer min-h-[36px] min-w-[36px] flex items-center justify-center"
                      title="Excluir anexo"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {/* Botão de Upload se restarem vagas */}
          {clinicalAttachments.length < 3 && (
            <label className="flex items-center justify-center gap-2 p-3 border border-dashed border-outline rounded-md-lg bg-surface-container hover:bg-surface-container-high transition-all cursor-pointer min-h-[44px]">
              <UploadCloud className="w-4 h-4 text-primary shrink-0" />
              <span className="text-xs font-semibold text-on-surface">
                {isUploadingAttachment
                  ? "Enviando arquivo..."
                  : isAdmin
                  ? `Adicionar documento PDF - Restam ${3 - clinicalAttachments.length}`
                  : `Adicionar arquivo (PDF, PNG ou JPG) - Restam ${3 - clinicalAttachments.length}`}
              </span>
              <input
                type="file"
                disabled={isUploadingAttachment}
                accept={isAdmin ? ".pdf,application/pdf" : ".pdf,image/png,image/jpeg,image/jpg,image/webp"}
                className="hidden"
                onChange={handleUploadFile}
              />
            </label>
          )}
        </div>

        </div>

        <div className="shrink-0 flex items-center justify-end gap-2 px-4 sm:px-6 py-3 border-t border-slate-100 dark:border-slate-800 bg-slate-50/95 dark:bg-slate-800/95">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-full cursor-pointer md-state-layer transition-colors"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={isSubmitting}
            className="flex items-center gap-1.5 px-5 py-2 text-xs font-semibold text-white dark:text-slate-950 bg-teal-700 dark:bg-teal-500 hover:bg-teal-800 dark:hover:bg-teal-400 rounded-full cursor-pointer md-state-layer shadow-xs transition-all"
          >
            <Check className="w-3.5 h-3.5" />
            <span>Salvar Alterações</span>
          </button>
        </div>
      </form>
    </div>
  );
}

export function AppointmentEditModal({
  isOpen,
  appointment,
  onClose,
  onSuccess,
}: AppointmentEditModalProps) {
  if (!isOpen || !appointment) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center landscape:items-center justify-center p-0 sm:p-4 landscape:p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto">
      <AppointmentEditModalContent
        key={appointment.id}
        appointment={appointment}
        onClose={onClose}
        onSuccess={onSuccess}
      />
    </div>
  );
}
