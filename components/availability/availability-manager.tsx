"use client";

import React, { useCallback, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Calendar,
  CalendarCheck,
  CalendarOff,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Info,
  Loader2,
  Lock,
  LockOpen,
  RefreshCw,
  Trash2,
  User,
  X,
} from "lucide-react";
import { AppHeader, type DashboardTab } from "@/components/shared/app-header";
import { useToast } from "@/components/ui/toast";
import {
  getDayAvailabilityDetailAction,
  getMonthAvailabilitySummaryAction,
  toggleFullDayAvailabilityAction,
  toggleSlotAvailabilityAction,
} from "@/app/actions/availability-actions";
import type {
  DayAvailabilityDetail,
  DayAvailabilitySummary,
  ManagedTimeSlot,
} from "@/types/availability";
import { getTodaySaoPauloDateString } from "@/types/appointment";
import { getSalvadorHoliday } from "@/lib/utils/brazil-holidays";

interface AvailabilityManagerProps {
  initialDate: string;
  initialMonthSummary: Record<string, DayAvailabilitySummary>;
  initialDayDetail: DayAvailabilityDetail | null;
}

const MONTH_NAMES = [
  "Janeiro",
  "Fevereiro",
  "Março",
  "Abril",
  "Maio",
  "Junho",
  "Julho",
  "Agosto",
  "Setembro",
  "Outubro",
  "Novembro",
  "Dezembro",
];

const WEEKDAY_SHORT = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

const WEEKDAY_FULL = [
  "Domingo",
  "Segunda-feira",
  "Terça-feira",
  "Quarta-feira",
  "Quinta-feira",
  "Sexta-feira",
  "Sábado",
];

function formatDateHeading(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  if (!y || !m || !d) return dateStr;
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const weekday = WEEKDAY_FULL[dt.getUTCDay()] || "";
  const dd = String(d).padStart(2, "0");
  const mm = String(m).padStart(2, "0");
  return `${weekday}, ${dd}/${mm}/${y}`;
}

function buildDateStr(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function AvailabilityManager({
  initialDate,
  initialMonthSummary,
  initialDayDetail,
}: AvailabilityManagerProps) {
  const router = useRouter();
  const { toast } = useToast();

  const todayStr = useMemo(() => getTodaySaoPauloDateString(), []);
  const [initYear, initMonth] = useMemo(
    () => initialDate.split("-").map(Number),
    [initialDate]
  );

  const [viewYear, setViewYear] = useState<number>(initYear);
  const [viewMonth, setViewMonth] = useState<number>(initMonth); // 1..12
  const [selectedDate, setSelectedDate] = useState<string>(initialDate);

  const [monthSummary, setMonthSummary] =
    useState<Record<string, DayAvailabilitySummary>>(initialMonthSummary);
  const [dayDetail, setDayDetail] = useState<DayAvailabilityDetail | null>(
    initialDayDetail
  );

  const [motivo, setMotivo] = useState<string>("");
  const [isLoadingMonth, setIsLoadingMonth] = useState<boolean>(false);
  const [isLoadingDay, setIsLoadingDay] = useState<boolean>(false);
  const [isSyncingGoogle, setIsSyncingGoogle] = useState<boolean>(false);
  const [busySlotKey, setBusySlotKey] = useState<string | null>(null);
  const [isFullDayMutating, setIsFullDayMutating] = useState<boolean>(false);

  const [statusBanner, setStatusBanner] = useState<{
    tone: "success" | "warning" | "error";
    text: string;
  } | null>(null);

  const [confirmFullDayBlockOpen, setConfirmFullDayBlockOpen] =
    useState<boolean>(false);
  const [googleEventToDelete, setGoogleEventToDelete] =
    useState<ManagedTimeSlot | null>(null);

  const handleTabChange = (tab: DashboardTab) => {
    const routes: Record<DashboardTab, string> = {
      pacientes: "/dashboard",
      prontuarios: "/clinical",
      agendamentos: "/appointments",
      pops: "/pops",
      deliverables: "/dashboard",
    };
    router.push(routes[tab] || "/dashboard");
  };

  const fetchMonthSummary = useCallback(
    async (year: number, month: number, bypassCache = false) => {
      setIsLoadingMonth(true);
      try {
        const res = await getMonthAvailabilitySummaryAction(
          year,
          month,
          "staff",
          bypassCache
        );
        if (res.success && res.data) {
          setMonthSummary(res.data);
          return true;
        }
        toast({
          type: "error",
          title: "Erro ao carregar calendário",
          description:
            res.message || "Não foi possível carregar o resumo mensal.",
        });
        return false;
      } catch {
        toast({
          type: "error",
          title: "Erro de conexão",
          description: "Falha ao consultar a disponibilidade do mês.",
        });
        return false;
      } finally {
        setIsLoadingMonth(false);
      }
    },
    [toast]
  );

  const fetchDayDetail = useCallback(
    async (dateStr: string, bypassCache = true) => {
      setIsLoadingDay(true);
      try {
        const res = await getDayAvailabilityDetailAction(dateStr, bypassCache);
        if (res.success && res.data) {
          setDayDetail(res.data);
          return true;
        }
        toast({
          type: "error",
          title: "Erro ao carregar dia",
          description:
            res.message || "Não foi possível carregar os horários do dia.",
        });
        return false;
      } catch {
        toast({
          type: "error",
          title: "Erro de conexão",
          description: "Falha ao consultar os horários da data selecionada.",
        });
        return false;
      } finally {
        setIsLoadingDay(false);
      }
    },
    [toast]
  );

  const handleSelectDate = async (dateStr: string) => {
    setSelectedDate(dateStr);
    setStatusBanner(null);
    const [y, m] = dateStr.split("-").map(Number);
    if (y !== viewYear || m !== viewMonth) {
      setViewYear(y);
      setViewMonth(m);
      await Promise.all([
        fetchMonthSummary(y, m, false),
        fetchDayDetail(dateStr, true),
      ]);
    } else {
      await fetchDayDetail(dateStr, true);
    }
  };

  const handlePrevMonth = async () => {
    const nextMonth = viewMonth === 1 ? 12 : viewMonth - 1;
    const nextYear = viewMonth === 1 ? viewYear - 1 : viewYear;
    setViewYear(nextYear);
    setViewMonth(nextMonth);
    await fetchMonthSummary(nextYear, nextMonth, false);
  };

  const handleNextMonth = async () => {
    const nextMonth = viewMonth === 12 ? 1 : viewMonth + 1;
    const nextYear = viewMonth === 12 ? viewYear + 1 : viewYear;
    setViewYear(nextYear);
    setViewMonth(nextMonth);
    await fetchMonthSummary(nextYear, nextMonth, false);
  };

  const handleJumpToToday = async () => {
    await handleSelectDate(todayStr);
  };

  const handleSyncGoogleCalendar = async () => {
    setIsSyncingGoogle(true);
    setStatusBanner(null);
    try {
      const [monthOk, dayOk] = await Promise.all([
        fetchMonthSummary(viewYear, viewMonth, true),
        fetchDayDetail(selectedDate, true),
      ]);
      if (monthOk && dayOk) {
        const msg =
          "Agenda sincronizada com o Google Calendar em tempo real.";
        setStatusBanner({ tone: "success", text: msg });
        toast({
          type: "success",
          title: "Google Calendar sincronizado",
          description: msg,
        });
      }
    } finally {
      setIsSyncingGoogle(false);
    }
  };

  const refreshCurrentView = useCallback(async () => {
    await Promise.all([
      fetchDayDetail(selectedDate, true),
      fetchMonthSummary(viewYear, viewMonth, true),
    ]);
  }, [fetchDayDetail, fetchMonthSummary, selectedDate, viewMonth, viewYear]);

  const executeSlotToggle = async (
    slotItem: ManagedTimeSlot,
    action: "block" | "unblock",
    allowDeleteExternalGoogleEvent = false
  ) => {
    setBusySlotKey(slotItem.slot);
    setStatusBanner(null);
    try {
      const res = await toggleSlotAvailabilityAction({
        date: selectedDate,
        slot: slotItem.slot,
        endSlot: slotItem.endSlot,
        action,
        motivo: motivo.trim() || undefined,
        allowDeleteExternalGoogleEvent,
      });

      if (res.success) {
        const message =
          res.message ||
          (action === "block"
            ? "Horário bloqueado com sucesso."
            : "Horário liberado com sucesso.");
        const isSyncedMsg = message.toLowerCase().includes("google calendar");
        setStatusBanner({
          tone: "success",
          text: message,
        });
        toast({
          type: "success",
          title:
            action === "block" ? "Horário atualizado" : "Horário liberado",
          description: isSyncedMsg
            ? message
            : `${message} (${slotItem.label})`,
        });
        await refreshCurrentView();
      } else {
        const errorMsg =
          res.message || "Não foi possível atualizar o horário selecionado.";
        setStatusBanner({ tone: "error", text: errorMsg });
        toast({
          type: "error",
          title: "Falha ao atualizar horário",
          description: errorMsg,
        });
      }
    } catch {
      const errorMsg = "Erro inesperado ao atualizar o horário.";
      setStatusBanner({ tone: "error", text: errorMsg });
      toast({
        type: "error",
        title: "Erro inesperado",
        description: errorMsg,
      });
    } finally {
      setBusySlotKey(null);
    }
  };

  const handleSlotClick = (slotItem: ManagedTimeSlot) => {
    if (isFullDayMutating || busySlotKey !== null) return;

    if (slotItem.status === "appointment") {
      return;
    }

    if (slotItem.status === "google_event") {
      setGoogleEventToDelete(slotItem);
      return;
    }

    if (slotItem.status === "available") {
      void executeSlotToggle(slotItem, "block", false);
      return;
    }

    // manual_block ou default_closed -> desbloquear/liberar
    void executeSlotToggle(slotItem, "unblock", false);
  };

  const executeFullDayAction = async (action: "block" | "unblock") => {
    setIsFullDayMutating(true);
    setStatusBanner(null);
    try {
      const res = await toggleFullDayAvailabilityAction({
        date: selectedDate,
        action,
        motivo: motivo.trim() || undefined,
      });

      if (res.success) {
        const message =
          res.message ||
          (action === "block"
            ? "Dia inteiro bloqueado com sucesso."
            : "Dia inteiro liberado com sucesso.");
        const hasWarning = Boolean(
          action === "block" &&
            res.data?.existingAppointmentsCount &&
            res.data.existingAppointmentsCount > 0
        );
        setStatusBanner({
          tone: hasWarning ? "warning" : "success",
          text: message,
        });
        toast({
          type: hasWarning ? "info" : "success",
          title:
            action === "block"
              ? "Dia inteiro bloqueado"
              : "Dia inteiro liberado",
          description: message,
        });
        await refreshCurrentView();
      } else {
        const errorMsg =
          res.message || "Não foi possível atualizar o dia selecionado.";
        setStatusBanner({ tone: "error", text: errorMsg });
        toast({
          type: "error",
          title: "Falha na ação em massa",
          description: errorMsg,
        });
      }
    } catch {
      const errorMsg = "Erro inesperado ao atualizar o dia inteiro.";
      setStatusBanner({ tone: "error", text: errorMsg });
      toast({
        type: "error",
        title: "Erro inesperado",
        description: errorMsg,
      });
    } finally {
      setIsFullDayMutating(false);
    }
  };

  const handleConfirmDeleteGoogleEvent = async () => {
    if (!googleEventToDelete) return;
    const target = googleEventToDelete;
    setGoogleEventToDelete(null);
    await executeSlotToggle(target, "unblock", true);
  };

  // Cálculo dos dias do mês no calendário (Dom a Sáb)
  const calendarCells = useMemo(() => {
    const firstWeekday = new Date(Date.UTC(viewYear, viewMonth - 1, 1, 12, 0, 0)).getUTCDay();
    const totalDays = new Date(Date.UTC(viewYear, viewMonth, 0, 12, 0, 0)).getUTCDate();
    const cells: Array<{ day: number | null; dateStr: string | null }> = [];
    for (let i = 0; i < firstWeekday; i++) {
      cells.push({ day: null, dateStr: null });
    }
    for (let d = 1; d <= totalDays; d++) {
      cells.push({ day: d, dateStr: buildDateStr(viewYear, viewMonth, d) });
    }
    return cells;
  }, [viewMonth, viewYear]);

  // Estatísticas do dia selecionado
  const dayStats = useMemo(() => {
    const slots = dayDetail?.slots || [];
    const availableCount = slots.filter((s) => s.status === "available").length;
    const manualBlockCount = slots.filter((s) => s.status === "manual_block").length;
    const googleEventCount = slots.filter((s) => s.status === "google_event").length;
    const defaultClosedCount = slots.filter((s) => s.status === "default_closed").length;
    const appointmentSlots = slots.filter((s) => s.status === "appointment");
    const uniqueAppointmentIds = new Set(
      appointmentSlots.map((s) => s.appointmentId).filter(Boolean)
    );
    const appointmentCount =
      uniqueAppointmentIds.size > 0
        ? uniqueAppointmentIds.size
        : monthSummary[selectedDate]?.appointmentCount ?? appointmentSlots.length;

    const blockedCount = manualBlockCount + googleEventCount + defaultClosedCount;

    return {
      availableCount,
      manualBlockCount,
      googleEventCount,
      defaultClosedCount,
      blockedCount,
      appointmentCount,
      canBlockFullDay:
        availableCount > 0 || Boolean(dayDetail?.isFullDayUnlocked),
      canUnblockFullDay:
        manualBlockCount > 0 ||
        defaultClosedCount > 0 ||
        Boolean(dayDetail?.isFullDayBlocked),
    };
  }, [dayDetail, monthSummary, selectedDate]);

  const morningSlots = useMemo(
    () => (dayDetail?.slots || []).filter((s) => s.slot < "12:00"),
    [dayDetail]
  );

  const afternoonEveningSlots = useMemo(
    () => (dayDetail?.slots || []).filter((s) => s.slot >= "12:00"),
    [dayDetail]
  );

  const handleRequestFullDayBlock = () => {
    if (isFullDayMutating || busySlotKey !== null) return;
    if (dayStats.appointmentCount > 0) {
      setConfirmFullDayBlockOpen(true);
    } else {
      void executeFullDayAction("block");
    }
  };

  const selectedDayIsWeekend = Boolean(
    dayDetail?.isSaturday || dayDetail?.isSunday
  );

  return (
    <div className="min-h-dvh bg-surface text-on-surface flex flex-col box-border w-full max-w-full min-w-0 overflow-x-hidden pb-20 landscape:pb-8 lg:pl-64">
      <AppHeader currentTab="agendamentos" onTabChange={handleTabChange} />

      <main className="md4-main-content flex-1 min-w-0 w-full p-4 sm:p-5 md:p-6 lg:p-8 space-y-5 sm:space-y-6 box-border overflow-x-hidden max-lg:landscape:pt-3 max-lg:landscape:pl-20 max-lg:landscape:pr-5">
        {/* Cabeçalho Principal */}
        <section className="rounded-md-2xl bg-surface-container-lowest border border-outline p-4 sm:p-5 md:p-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div className="flex items-start gap-3.5 min-w-0">
              <div className="w-11 h-11 rounded-md-lg bg-primary text-on-primary flex items-center justify-center shrink-0">
                <CalendarOff className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h1 className="text-lg sm:text-xl md:text-2xl font-bold text-on-surface tracking-tight">
                  Bloqueio e Liberação de Agenda
                </h1>
                <p className="text-xs sm:text-sm text-on-surface-variant mt-1 leading-relaxed">
                  Bloqueie datas, horários pontuais ou libere dias excepcionais.
                  As alterações sincronizam automaticamente com o Google Calendar.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleSyncGoogleCalendar}
              disabled={isSyncingGoogle || isFullDayMutating}
              className="min-h-[44px] px-4 py-2.5 rounded-md-lg bg-primary text-on-primary text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 hover:opacity-95 active:scale-[0.99] transition-all cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed shrink-0"
            >
              <RefreshCw
                className={`w-4 h-4 shrink-0 ${
                  isSyncingGoogle ? "animate-spin" : ""
                }`}
              />
              <span>
                {isSyncingGoogle
                  ? "Sincronizando..."
                  : "Sincronizar Google Calendar"}
              </span>
            </button>
          </div>

          {statusBanner && (
            <div
              role="status"
              className={`mt-4 px-3.5 py-2.5 rounded-md-lg border flex items-center justify-between gap-3 text-xs sm:text-sm font-medium ${
                statusBanner.tone === "success"
                  ? "bg-success-container text-on-success-container border-success/30"
                  : statusBanner.tone === "warning"
                  ? "bg-warning-container text-on-warning-container border-warning/40"
                  : "bg-error-container text-on-error-container border-error/40"
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                {statusBanner.tone === "success" ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                ) : (
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                )}
                <span className="leading-snug">{statusBanner.text}</span>
              </div>
              <button
                type="button"
                onClick={() => setStatusBanner(null)}
                aria-label="Fechar aviso"
                className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-md-md hover:bg-surface-container-high/30 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}
        </section>

        {/* Grid Principal: Calendário (Esquerda) + Controle do Dia (Direita) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Coluna Esquerda: Calendário Mensal */}
          <section className="lg:col-span-5 rounded-md-2xl bg-surface-container-lowest border border-outline p-4 sm:p-5 space-y-4 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={handlePrevMonth}
                disabled={isLoadingMonth}
                aria-label="Mês anterior"
                className="min-h-[44px] min-w-[44px] rounded-md-lg border border-outline-variant bg-surface-container-low text-on-surface hover:bg-surface-container flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>

              <div className="text-center min-w-0 flex-1">
                <div className="flex items-center justify-center gap-2">
                  <h2 className="text-sm sm:text-base font-bold text-on-surface capitalize">
                    {MONTH_NAMES[viewMonth - 1]} {viewYear}
                  </h2>
                  {isLoadingMonth && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-primary shrink-0" />
                  )}
                </div>
                {selectedDate !== todayStr && (
                  <button
                    type="button"
                    onClick={handleJumpToToday}
                    className="mt-0.5 text-[11px] font-semibold text-primary hover:underline cursor-pointer"
                  >
                    Ir para hoje
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={handleNextMonth}
                disabled={isLoadingMonth}
                aria-label="Próximo mês"
                className="min-h-[44px] min-w-[44px] rounded-md-lg border border-outline-variant bg-surface-container-low text-on-surface hover:bg-surface-container flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            </div>

            {/* Cabeçalho Dias da Semana */}
            <div className="grid grid-cols-7 gap-1.5 text-center">
              {WEEKDAY_SHORT.map((wd, idx) => (
                <div
                  key={wd}
                  className={`py-1.5 text-[11px] font-bold uppercase tracking-wide ${
                    idx === 0
                      ? "text-on-surface-variant"
                      : "text-on-surface-variant"
                  }`}
                >
                  {wd}
                </div>
              ))}
            </div>

            {/* Células do Mês */}
            <div className="grid grid-cols-7 gap-1.5">
              {calendarCells.map((cell, idx) => {
                if (!cell.day || !cell.dateStr) {
                  return <div key={`empty-${idx}`} className="min-h-[44px]" />;
                }

                const dateStr = cell.dateStr;
                const summary = monthSummary[dateStr];
                const holidayName =
                  summary?.holidayName || getSalvadorHoliday(dateStr);
                const isSunday =
                  summary?.isSunday ??
                  new Date(
                    Date.UTC(viewYear, viewMonth - 1, cell.day, 12, 0, 0)
                  ).getUTCDay() === 0;
                const dayStatus =
                  summary?.dayStatus ??
                  (isSunday || holidayName ? "default_closed" : "open");

                const isSelected = selectedDate === dateStr;
                const isToday = dateStr === todayStr;

                let cellStyle =
                  "bg-surface-container-lowest border border-outline-variant text-on-surface hover:bg-surface-container";

                if (dayStatus === "full_block") {
                  cellStyle =
                    "bg-error-container text-on-error-container border border-error/40 hover:opacity-90";
                } else if (dayStatus === "default_closed") {
                  cellStyle =
                    "bg-surface-container text-on-surface-variant border border-dashed border-outline-variant hover:bg-surface-container-high";
                } else if (dayStatus === "exception_open") {
                  cellStyle =
                    "bg-primary-container text-on-primary-container border border-primary/40 hover:opacity-90";
                } else if (dayStatus === "partial_block") {
                  cellStyle =
                    "bg-surface-container-lowest border border-warning text-on-surface hover:bg-warning-container/40";
                }

                const tooltipParts: string[] = [];
                if (holidayName) {
                  tooltipParts.push(`Feriado (Salvador-BA): ${holidayName}`);
                } else if (isSunday) {
                  tooltipParts.push("Domingo (Bloqueado por padrão)");
                }
                if (dayStatus === "full_block") {
                  tooltipParts.push("Dia inteiro bloqueado");
                } else if (dayStatus === "partial_block") {
                  tooltipParts.push(
                    `Bloqueio parcial (${summary?.blockedCount || 0} bloqueado(s))`
                  );
                } else if (dayStatus === "exception_open") {
                  tooltipParts.push("Expediente excepcional liberado");
                }
                if (summary?.appointmentCount) {
                  tooltipParts.push(
                    `${summary.appointmentCount} consulta(s) agendada(s)`
                  );
                }

                return (
                  <button
                    key={dateStr}
                    type="button"
                    onClick={() => handleSelectDate(dateStr)}
                    title={
                      tooltipParts.length > 0
                        ? tooltipParts.join(" • ")
                        : formatDateHeading(dateStr)
                    }
                    aria-pressed={isSelected}
                    className={`relative min-h-[44px] rounded-md-lg flex flex-col items-center justify-center p-1 text-xs sm:text-sm font-semibold tabular-nums transition-all cursor-pointer ${cellStyle} ${
                      isSelected
                        ? "ring-2 ring-primary ring-offset-2 ring-offset-surface-container-lowest font-bold"
                        : ""
                    }`}
                  >
                    <span
                      className={
                        isToday
                          ? "underline decoration-primary decoration-2 underline-offset-2"
                          : ""
                      }
                    >
                      {cell.day}
                    </span>

                    {/* Indicadores compactos de status na base da célula */}
                    <span className="flex items-center justify-center gap-1 mt-0.5 h-1.5">
                      {dayStatus === "partial_block" && (
                        <span className="w-1.5 h-1.5 rounded-full bg-warning" />
                      )}
                      {dayStatus === "default_closed" && holidayName && (
                        <span className="w-1.5 h-1.5 rounded-full bg-on-surface-variant/60" />
                      )}
                      {dayStatus === "exception_open" && (
                        <span className="w-1.5 h-1.5 rounded-full bg-primary" />
                      )}
                      {(summary?.appointmentCount ?? 0) > 0 && (
                        <span className="w-1.5 h-1.5 rounded-full bg-primary" />
                      )}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Legenda Compacta */}
            <div className="pt-3 border-t border-outline-variant space-y-3">
              <div className="grid grid-cols-2 gap-2 text-[11px] text-on-surface-variant">
                <div className="flex items-center gap-2">
                  <span className="w-3.5 h-3.5 rounded-md-sm bg-surface-container-lowest border border-outline-variant shrink-0" />
                  <span>Aberto normal</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="w-3.5 h-3.5 rounded-md-sm bg-surface-container-lowest border border-warning flex items-center justify-center shrink-0">
                    <span className="w-1.5 h-1.5 rounded-full bg-warning" />
                  </span>
                  <span>Bloqueio parcial</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="w-3.5 h-3.5 rounded-md-sm bg-error-container border border-error/40 shrink-0" />
                  <span>Dia bloqueado</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="w-3.5 h-3.5 rounded-md-sm bg-surface-container border border-dashed border-outline-variant shrink-0" />
                  <span>Dom / Feriado (padrão)</span>
                </div>
                <div className="flex items-center gap-2 col-span-2">
                  <span className="w-3.5 h-3.5 rounded-md-sm bg-primary-container border border-primary/40 shrink-0" />
                  <span>Liberação excepcional (Dom, Feriado ou Manhã de Sáb)</span>
                </div>
              </div>

              <p className="text-[11px] text-on-surface-variant leading-relaxed bg-surface-container-low rounded-md-lg p-2.5 border border-outline-variant">
                Seg a Sex: 09h–20h • Sáb: 13h–18h (manhã 09h–12h bloqueada por
                padrão) • Dom e Feriados (Salvador-BA): bloqueados por padrão
              </p>
            </div>
          </section>

          {/* Coluna Direita: Controle do Dia Selecionado */}
          <section className="lg:col-span-7 rounded-md-2xl bg-surface-container-lowest border border-outline p-4 sm:p-5 md:p-6 space-y-5 min-w-0">
            {/* Cabeçalho do Dia Selecionado */}
            <div className="flex flex-col gap-3 pb-4 border-b border-outline-variant">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <Calendar className="w-4 h-4 text-primary shrink-0" />
                    <h2 className="text-base sm:text-lg font-bold text-on-surface tabular-nums">
                      {formatDateHeading(selectedDate)}
                    </h2>
                  </div>

                  {/* Contadores do dia */}
                  <p className="mt-1.5 text-xs sm:text-sm font-medium text-on-surface-variant tabular-nums">
                    <span className="text-primary font-semibold">
                      {dayStats.availableCount} livres
                    </span>{" "}
                    •{" "}
                    <span className="text-error font-semibold">
                      {dayStats.blockedCount} bloqueados
                    </span>{" "}
                    •{" "}
                    <span className="text-on-surface font-semibold">
                      {dayStats.appointmentCount} consultas
                    </span>
                  </p>
                </div>

                {isLoadingDay && (
                  <div className="flex items-center gap-1.5 text-xs text-on-surface-variant">
                    <Loader2 className="w-4 h-4 animate-spin text-primary" />
                    <span>Atualizando...</span>
                  </div>
                )}
              </div>

              {/* Badges Contextuais do Dia */}
              {dayDetail && (
                <div className="flex flex-wrap items-center gap-2">
                  {dayDetail.holidayName && (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md-md text-xs font-semibold bg-warning-container text-on-warning-container border border-warning/40">
                      <Info className="w-3.5 h-3.5 shrink-0" />
                      Feriado (Salvador-BA): {dayDetail.holidayName}
                    </span>
                  )}

                  {dayDetail.isSunday && (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md-md text-xs font-semibold bg-surface-container-high text-on-surface-variant border border-outline-variant">
                      Domingo (Bloqueado por padrão)
                    </span>
                  )}

                  {dayDetail.isSaturday && !dayDetail.holidayName && (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md-md text-xs font-semibold bg-surface-container-high text-on-surface-variant border border-outline-variant">
                      Sábado (Manhã 09h–12h bloqueada por padrão)
                    </span>
                  )}

                  {dayDetail.isFullDayBlocked && (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md-md text-xs font-semibold bg-error-container text-on-error-container border border-error/40">
                      <Lock className="w-3.5 h-3.5 shrink-0" />
                      Dia Inteiro Bloqueado
                    </span>
                  )}

                  {!dayDetail.isFullDayBlocked &&
                    (dayDetail.isFullDayUnlocked ||
                      ((dayDetail.isSunday || Boolean(dayDetail.holidayName)) &&
                        dayStats.availableCount > 0)) && (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md-md text-xs font-semibold bg-primary-container text-on-primary-container border border-primary/40">
                        <LockOpen className="w-3.5 h-3.5 shrink-0" />
                        Expediente Liberado
                      </span>
                    )}
                </div>
              )}
            </div>

            {/* Motivo Opcional + Ações em Massa para o Dia Inteiro */}
            <div className="space-y-3">
              <div>
                <label
                  htmlFor="availability-motivo"
                  className="block text-xs font-semibold text-on-surface-variant mb-1.5"
                >
                  Motivo (opcional — enviado ao evento no Google Calendar)
                </label>
                <input
                  id="availability-motivo"
                  type="text"
                  value={motivo}
                  onChange={(e) => setMotivo(e.target.value)}
                  maxLength={120}
                  placeholder='Ex.: "Férias", "Congresso", "Plantão extra"'
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-md-lg bg-surface-container-low border border-outline-variant text-sm text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-colors"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                {dayStats.canBlockFullDay && (
                  <button
                    type="button"
                    onClick={handleRequestFullDayBlock}
                    disabled={isFullDayMutating || busySlotKey !== null}
                    className="min-h-[44px] px-4 py-2.5 rounded-md-lg bg-error-container text-on-error-container border border-error/40 text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 hover:opacity-90 transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {isFullDayMutating ? (
                      <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    ) : (
                      <Lock className="w-4 h-4 shrink-0" />
                    )}
                    <span>Bloquear Dia Inteiro</span>
                  </button>
                )}

                {dayStats.canUnblockFullDay && (
                  <button
                    type="button"
                    onClick={() => void executeFullDayAction("unblock")}
                    disabled={isFullDayMutating || busySlotKey !== null}
                    className="min-h-[44px] px-4 py-2.5 rounded-md-lg bg-primary-container text-on-primary-container border border-primary/40 text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 hover:opacity-90 transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {isFullDayMutating ? (
                      <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    ) : (
                      <LockOpen className="w-4 h-4 shrink-0" />
                    )}
                    <span>Liberar Dia Inteiro</span>
                  </button>
                )}
              </div>
            </div>

            {/* Grade de Horários (30 em 30 minutos) */}
            {isLoadingDay && !dayDetail ? (
              <div className="py-12 flex flex-col items-center justify-center gap-2 text-on-surface-variant">
                <Loader2 className="w-6 h-6 animate-spin text-primary" />
                <span className="text-sm font-medium">
                  Carregando grade de horários...
                </span>
              </div>
            ) : dayDetail && dayDetail.slots.length > 0 ? (
              <div className="space-y-5">
                {/* Turno Manhã */}
                {morningSlots.length > 0 && (
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-on-surface-variant flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5" />
                        <span>Manhã (09:00–12:00)</span>
                      </h3>
                      {dayDetail.isSaturday && !dayDetail.holidayName && (
                        <span className="text-[11px] font-medium text-on-surface-variant">
                          Clique em um horário para liberar
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
                      {morningSlots.map((slotItem) => (
                        <SlotButton
                          key={slotItem.slot}
                          slotItem={slotItem}
                          isBusy={
                            isFullDayMutating || busySlotKey === slotItem.slot
                          }
                          disabled={
                            isFullDayMutating ||
                            (busySlotKey !== null &&
                              busySlotKey !== slotItem.slot)
                          }
                          onClick={() => handleSlotClick(slotItem)}
                        />
                      ))}
                    </div>
                  </div>
                )}

                {/* Turno Tarde–Noite */}
                {afternoonEveningSlots.length > 0 && (
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-on-surface-variant flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5" />
                        <span>
                          {selectedDayIsWeekend
                            ? "Tarde (13:00–18:00)"
                            : "Tarde–Noite (13:00–20:00)"}
                        </span>
                      </h3>
                      <span className="text-[11px] font-medium text-on-surface-variant">
                        Intervalo 12:00–13:00
                      </span>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
                      {afternoonEveningSlots.map((slotItem) => (
                        <SlotButton
                          key={slotItem.slot}
                          slotItem={slotItem}
                          isBusy={
                            isFullDayMutating || busySlotKey === slotItem.slot
                          }
                          disabled={
                            isFullDayMutating ||
                            (busySlotKey !== null &&
                              busySlotKey !== slotItem.slot)
                          }
                          onClick={() => handleSlotClick(slotItem)}
                        />
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="py-10 text-center rounded-md-lg bg-surface-container-low border border-outline-variant text-sm text-on-surface-variant">
                Nenhum horário gerenciável encontrado para esta data.
              </div>
            )}

            {/* Dica de Interação */}
            <div className="pt-3 border-t border-outline-variant text-[11px] text-on-surface-variant flex flex-wrap items-center gap-x-4 gap-y-1.5">
              <span>• Livre: clique para bloquear</span>
              <span>• Bloqueado / Padrão fechado: clique para liberar</span>
              <span>• Evento Google: clique para remover do Google Calendar</span>
            </div>
          </section>
        </div>
      </main>

      {/* Modal de Confirmação: Bloquear Dia Inteiro com Consultas Agendadas */}
      {confirmFullDayBlockOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-fullday-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-on-surface/50 backdrop-blur-xs"
        >
          <div className="w-full max-w-md max-h-[85dvh] overflow-y-auto rounded-md-2xl bg-surface-container-lowest border border-outline p-5 sm:p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-md-lg bg-warning-container text-on-warning-container flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3
                  id="confirm-fullday-title"
                  className="text-base font-bold text-on-surface"
                >
                  Confirmar bloqueio do dia inteiro?
                </h3>
                <p className="text-xs sm:text-sm text-on-surface-variant mt-1 leading-relaxed">
                  Existem{" "}
                  <strong className="text-on-surface tabular-nums">
                    {dayStats.appointmentCount} consulta(s) ativa(s)
                  </strong>{" "}
                  em {formatDateHeading(selectedDate)}. Bloquear o dia impedirá
                  novos agendamentos, mas{" "}
                  <strong className="text-on-surface">
                    não cancelará automaticamente
                  </strong>{" "}
                  as consultas já marcadas.
                </p>
              </div>
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setConfirmFullDayBlockOpen(false)}
                className="min-h-[44px] px-4 py-2 rounded-md-lg border border-outline-variant bg-surface-container-low text-on-surface text-sm font-semibold hover:bg-surface-container cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmFullDayBlockOpen(false);
                  void executeFullDayAction("block");
                }}
                className="min-h-[44px] px-4 py-2 rounded-md-lg bg-error text-on-error text-sm font-semibold hover:opacity-95 cursor-pointer"
              >
                Sim, bloquear dia inteiro
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Confirmação: Remover Evento Externo do Google Calendar */}
      {googleEventToDelete && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-gcal-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-on-surface/50 backdrop-blur-xs"
        >
          <div className="w-full max-w-md max-h-[85dvh] overflow-y-auto rounded-md-2xl bg-surface-container-lowest border border-outline p-5 sm:p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-md-lg bg-warning-container text-on-warning-container flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3
                  id="confirm-gcal-title"
                  className="text-base font-bold text-on-surface"
                >
                  Remover evento do Google Calendar?
                </h3>
                <p className="text-xs sm:text-sm text-on-surface-variant mt-1 leading-relaxed">
                  O horário{" "}
                  <strong className="text-on-surface tabular-nums">
                    {googleEventToDelete.label}
                  </strong>{" "}
                  está ocupado por um evento externo no Google Calendar:
                </p>
                <div className="mt-2.5 p-3 rounded-md-lg bg-warning-container/60 border border-warning/40 text-xs sm:text-sm font-semibold text-on-warning-container">
                  {googleEventToDelete.reason || "Compromisso no Google Calendar"}
                </div>
                <p className="text-xs text-on-surface-variant mt-2.5 leading-relaxed">
                  Ao confirmar, este evento será excluído diretamente da sua
                  agenda no Google Calendar para liberar o horário.
                </p>
              </div>
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setGoogleEventToDelete(null)}
                className="min-h-[44px] px-4 py-2 rounded-md-lg border border-outline-variant bg-surface-container-low text-on-surface text-sm font-semibold hover:bg-surface-container cursor-pointer"
              >
                Manter evento
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDeleteGoogleEvent()}
                className="min-h-[44px] px-4 py-2 rounded-md-lg bg-error text-on-error text-sm font-semibold hover:opacity-95 cursor-pointer"
              >
                Excluir do Google Calendar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

interface SlotButtonProps {
  slotItem: ManagedTimeSlot;
  isBusy: boolean;
  disabled: boolean;
  onClick: () => void;
}

function SlotButton({ slotItem, isBusy, disabled, onClick }: SlotButtonProps) {
  const isAppointment = slotItem.status === "appointment";

  let containerClass =
    "bg-surface-container-lowest border border-outline-variant text-on-surface hover:border-primary hover:bg-primary-container/30";
  let subtitle = "Livre";
  let IconComponent = Clock;
  let titleText = `Horário livre (${slotItem.label}) — clique para bloquear`;

  if (slotItem.status === "manual_block") {
    containerClass =
      "bg-error-container text-on-error-container border border-error/40 hover:opacity-90";
    subtitle = slotItem.reason || "Bloqueado";
    IconComponent = Lock;
    titleText = `Bloqueio manual: ${subtitle} — clique para liberar`;
  } else if (slotItem.status === "default_closed") {
    containerClass =
      "bg-surface-container text-on-surface-variant border border-dashed border-outline-variant hover:border-primary hover:bg-primary-container/25 hover:text-on-surface";
    subtitle = "Padrão fechado";
    IconComponent = CalendarOff;
    titleText = `${
      slotItem.reason || "Fechado por padrão"
    } — clique para liberar este horário`;
  } else if (slotItem.status === "appointment") {
    containerClass =
      "bg-primary-container text-on-primary-container border border-primary/35 cursor-not-allowed";
    subtitle = slotItem.reason || "Consulta";
    IconComponent = User;
    titleText = `Consulta agendada: ${subtitle}`;
  } else if (slotItem.status === "google_event") {
    containerClass =
      "bg-warning-container text-on-warning-container border border-warning/50 hover:opacity-90";
    subtitle = slotItem.reason || "Evento Google";
    IconComponent = CalendarCheck;
    titleText = `Evento externo no Google Calendar: ${subtitle} — clique para excluir`;
  }

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled || isAppointment}
      title={titleText}
      className={`min-h-[58px] w-full rounded-md-lg px-3 py-2 text-left flex flex-col justify-between gap-1 transition-all ${
        isAppointment ? "" : "cursor-pointer active:scale-[0.98]"
      } disabled:opacity-60 ${containerClass}`}
    >
      <div className="flex items-center justify-between gap-1.5 w-full">
        <span className="text-xs sm:text-sm font-bold tabular-nums leading-none">
          {slotItem.slot}
        </span>
        {isBusy ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
        ) : (
          <IconComponent className="w-3.5 h-3.5 shrink-0 opacity-85" />
        )}
      </div>
      <span className="text-[11px] font-medium truncate w-full leading-tight opacity-90">
        {subtitle}
      </span>
    </button>
  );
}
