"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Calendar as CalendarIcon,
  AlertCircle,
  Info,
  Loader2,
} from "lucide-react";
import {
  ALLOWED_APPOINTMENT_DAYS,
  ALLOWED_ADMIN_APPOINTMENT_DAYS,
  getTodaySaoPauloDateString,
} from "@/types/appointment";
import type { DayAvailabilitySummary } from "@/types/availability";
import { getMonthAvailabilitySummaryAction } from "@/app/actions/availability-actions";
import { getSalvadorHoliday } from "@/lib/utils/brazil-holidays";

interface AppointmentCalendarPickerProps {
  selectedDate: string; // YYYY-MM-DD
  onSelectDate: (date: string) => void;
  minDate?: string;
  isAdminOrProfessional?: boolean;
  refreshTrigger?: number;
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

const WEEKDAY_CONFIG = [
  { label: "Dom", day: 0 },
  { label: "Seg", day: 1 },
  { label: "Ter", day: 2 },
  { label: "Qua", day: 3 },
  { label: "Qui", day: 4 },
  { label: "Sex", day: 5 },
  { label: "Sáb", day: 6 },
];

function parseYearMonth(dateStr: string): { year: number; month: number } {
  const parts = dateStr.split("-").map(Number);
  if (parts.length === 3 && parts[0] && parts[1]) {
    return { year: parts[0], month: parts[1] - 1 };
  }
  const today = getTodaySaoPauloDateString().split("-").map(Number);
  return { year: today[0], month: today[1] - 1 };
}

export function AppointmentCalendarPicker({
  selectedDate,
  onSelectDate,
  minDate,
  isAdminOrProfessional = false,
  refreshTrigger = 0,
}: AppointmentCalendarPickerProps) {
  const todayStr = getTodaySaoPauloDateString();
  const initialYM = parseYearMonth(selectedDate || todayStr);

  const [currentYear, setCurrentYear] = useState<number>(initialYM.year);
  const [currentMonth, setCurrentMonth] = useState<number>(initialYM.month); // 0..11
  const [monthSummary, setMonthSummary] = useState<
    Record<string, DayAvailabilitySummary>
  >({});
  const [isLoadingMonth, setIsLoadingMonth] = useState<boolean>(false);
  const lastRefreshRef = useRef<number>(refreshTrigger);

  // Carrega resumo dinâmico do mês (feriados Salvador-BA, bloqueios manuais, liberações e Google Calendar)
  useEffect(() => {
    let isMounted = true;
    const isExplicitRefresh = refreshTrigger !== lastRefreshRef.current;
    lastRefreshRef.current = refreshTrigger;

    async function loadMonthAvailability() {
      setIsLoadingMonth(true);
      try {
        const res = await getMonthAvailabilitySummaryAction(
          currentYear,
          currentMonth + 1,
          isAdminOrProfessional ? "staff" : "patient",
          isExplicitRefresh
        );
        if (isMounted && res.success && res.data) {
          setMonthSummary(res.data);
        }
      } catch (err) {
        console.error("[AppointmentCalendarPicker] Erro ao carregar disponibilidade do mês:", err);
      } finally {
        if (isMounted) setIsLoadingMonth(false);
      }
    }

    void loadMonthAvailability();

    return () => {
      isMounted = false;
    };
  }, [currentYear, currentMonth, isAdminOrProfessional, refreshTrigger]);

  // Primeiro dia do mês e total de dias (UTC meio-dia evita desvios de fuso)
  const firstDayOfMonth = new Date(
    Date.UTC(currentYear, currentMonth, 1, 12, 0, 0)
  ).getUTCDay();
  const daysInMonth = new Date(
    Date.UTC(currentYear, currentMonth + 1, 0, 12, 0, 0)
  ).getUTCDate();
  const daysInPrevMonth = new Date(
    Date.UTC(currentYear, currentMonth, 0, 12, 0, 0)
  ).getUTCDate();

  // Verificação de desabilitação do mês anterior para pacientes
  const minYM = parseYearMonth(minDate || todayStr);
  const isPrevMonthDisabled =
    !isAdminOrProfessional &&
    (currentYear < minYM.year ||
      (currentYear === minYM.year && currentMonth <= minYM.month));

  const handlePrevMonth = () => {
    if (isPrevMonthDisabled) return;
    if (currentMonth === 0) {
      setCurrentMonth(11);
      setCurrentYear((y) => y - 1);
    } else {
      setCurrentMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (currentMonth === 11) {
      setCurrentMonth(0);
      setCurrentYear((y) => y + 1);
    } else {
      setCurrentMonth((m) => m + 1);
    }
  };

  const handleSelectDay = (day: number) => {
    const formatted = `${currentYear}-${String(currentMonth + 1).padStart(
      2,
      "0"
    )}-${String(day).padStart(2, "0")}`;
    onSelectDate(formatted);
  };

  const allowedDays: readonly number[] = isAdminOrProfessional
    ? ALLOWED_ADMIN_APPOINTMENT_DAYS
    : ALLOWED_APPOINTMENT_DAYS;

  const selectedSummary = selectedDate ? monthSummary[selectedDate] : undefined;
  const selectedHoliday = selectedDate
    ? selectedSummary?.holidayName || getSalvadorHoliday(selectedDate)
    : null;
  const isSelectedUnavailable = Boolean(
    selectedSummary &&
      (selectedSummary.dayStatus === "full_block" ||
        selectedSummary.dayStatus === "default_closed")
  );

  return (
    <div className="bg-surface-container-lowest p-4 rounded-md-2xl border border-outline select-none space-y-3">
      {/* Cabeçalho do Mês */}
      <div className="flex items-center justify-between px-1">
        <div className="flex items-center gap-2 min-w-0">
          <CalendarIcon className="w-4 h-4 text-primary shrink-0" />
          <span className="text-xs sm:text-sm font-bold text-on-surface truncate">
            {MONTH_NAMES[currentMonth]} {currentYear}
          </span>
          {isLoadingMonth && (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-primary shrink-0" />
          )}
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handlePrevMonth}
            disabled={isPrevMonthDisabled}
            className={`min-h-[36px] min-w-[36px] flex items-center justify-center rounded-full transition-colors ${
              isPrevMonthDisabled
                ? "text-on-surface-variant/40 cursor-not-allowed"
                : "hover:bg-surface-container text-on-surface-variant cursor-pointer"
            }`}
            title={
              isPrevMonthDisabled
                ? "Navegação retroativa bloqueada para pacientes"
                : "Mês anterior"
            }
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={handleNextMonth}
            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-full hover:bg-surface-container text-on-surface-variant transition-colors cursor-pointer"
            title="Próximo mês"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Dias da semana com destaque visual para os dias de expediente padrão */}
      <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-semibold mb-1">
        {WEEKDAY_CONFIG.map((w) => {
          const isDayAllowed = allowedDays.includes(w.day);
          return (
            <div
              key={w.day}
              className={`py-1 rounded-full transition-colors ${
                isDayAllowed
                  ? "text-on-primary-container font-bold bg-primary-container/60"
                  : "text-on-surface-variant"
              }`}
              title={
                isDayAllowed
                  ? "Dia com expediente clínico padrão"
                  : "Sem expediente padrão (pode abrir em liberações excepcionais)"
              }
            >
              {w.label}
            </div>
          );
        })}
      </div>

      {/* Grade de dias */}
      <div className="grid grid-cols-7 gap-1 text-xs">
        {/* Espaços do mês anterior */}
        {Array.from({ length: firstDayOfMonth }).map((_, idx) => {
          const prevDay = daysInPrevMonth - firstDayOfMonth + idx + 1;
          return (
            <div
              key={`prev-${idx}`}
              className="h-9 flex items-center justify-center text-on-surface-variant/35 text-[11px] tabular-nums"
            >
              {prevDay}
            </div>
          );
        })}

        {/* Dias do mês atual */}
        {Array.from({ length: daysInMonth }).map((_, idx) => {
          const day = idx + 1;
          const dayStr = `${currentYear}-${String(currentMonth + 1).padStart(
            2,
            "0"
          )}-${String(day).padStart(2, "0")}`;

          const dayOfWeek = new Date(
            Date.UTC(currentYear, currentMonth, day, 12, 0, 0)
          ).getUTCDay();
          const isAllowedDay = allowedDays.includes(dayOfWeek);
          const summary = monthSummary[dayStr];
          const holidayName =
            summary?.holidayName || getSalvadorHoliday(dayStr);

          const isSelected = selectedDate === dayStr;
          const isToday = todayStr === dayStr;
          const isPast =
            !isAdminOrProfessional && minDate ? dayStr < minDate : false;

          const dayStatus = summary?.dayStatus;
          const isExceptionOpen = dayStatus === "exception_open";
          const isFullBlock = dayStatus === "full_block";
          const isDefaultClosed = summary
            ? dayStatus === "default_closed"
            : !isAllowedDay || Boolean(holidayName);
          const isPartialBlock = dayStatus === "partial_block";

          const isUnavailable = isFullBlock || isDefaultClosed;
          const isDisabled = isPast || (isUnavailable && !isExceptionOpen);

          let tooltip = "Clique para selecionar este dia";
          if (isPast) {
            tooltip = "Data anterior ao prazo mínimo de agendamento.";
          } else if (isExceptionOpen) {
            tooltip = holidayName
              ? `Expediente especial liberado (${holidayName})`
              : "Expediente excepcional liberado — clique para selecionar";
          } else if (isFullBlock) {
            tooltip = holidayName
              ? `Indisponível — Feriado (Salvador-BA): ${holidayName}`
              : "Agenda bloqueada para esta data.";
          } else if (isDefaultClosed) {
            tooltip = holidayName
              ? `Feriado (Salvador-BA): ${holidayName}`
              : dayOfWeek === 0
              ? "Domingo — sem expediente."
              : isAdminOrProfessional
              ? "Sem expediente nesta data."
              : "Atendimentos padrão às segundas, quintas e sábados.";
          } else if (isPartialBlock) {
            tooltip = "Alguns horários bloqueados — clique para ver vagas disponíveis";
          } else if (isSelected) {
            tooltip = "Data selecionada";
          }

          let dayClasses =
            "text-on-surface font-medium hover:bg-surface-container cursor-pointer";

          if (isSelected) {
            dayClasses =
              "bg-primary text-on-primary font-bold z-10 cursor-pointer";
          } else if (isPast) {
            dayClasses =
              "text-on-surface-variant/35 cursor-not-allowed bg-transparent";
          } else if (isFullBlock) {
            dayClasses =
              "bg-error-container/70 text-on-error-container/80 cursor-not-allowed line-through";
          } else if (isDefaultClosed) {
            dayClasses =
              "bg-surface-container/60 text-on-surface-variant/55 cursor-not-allowed";
          } else if (isExceptionOpen) {
            dayClasses =
              "bg-primary-container text-on-primary-container border border-primary/40 font-semibold hover:opacity-90 cursor-pointer";
          } else if (isPartialBlock) {
            dayClasses =
              "bg-surface-container-lowest border border-warning text-on-surface font-medium hover:bg-warning-container/40 cursor-pointer";
          } else if (isToday) {
            dayClasses =
              "border border-primary text-primary font-bold bg-primary-container/40 hover:bg-primary-container cursor-pointer";
          }

          return (
            <button
              key={`day-${day}`}
              type="button"
              disabled={isDisabled}
              onClick={() => handleSelectDay(day)}
              title={tooltip}
              className={`h-9 w-9 mx-auto rounded-full flex items-center justify-center text-xs tabular-nums transition-all relative ${dayClasses}`}
            >
              {day}
              {!isSelected && isPartialBlock && !isDisabled && (
                <span className="w-1.5 h-1.5 bg-warning rounded-full absolute bottom-1" />
              )}
              {!isSelected && isToday && !isPartialBlock && !isDisabled && (
                <span className="w-1 h-1 bg-primary rounded-full absolute bottom-1" />
              )}
              {!isSelected && isDefaultClosed && holidayName && !isPast && (
                <span className="w-1 h-1 bg-on-surface-variant/60 rounded-full absolute bottom-1" />
              )}
            </button>
          );
        })}
      </div>

      {/* Alerta dinâmico se a data selecionada estiver fechada/bloqueada */}
      {isSelectedUnavailable && (
        <div className="p-2.5 rounded-md-lg bg-warning-container border border-warning/40 text-[11px] text-on-warning-container flex items-start gap-2">
          <AlertCircle className="w-3.5 h-3.5 text-warning shrink-0 mt-0.5" />
          <span>
            {selectedSummary?.dayStatus === "full_block"
              ? "Esta data está com a agenda bloqueada. Escolha outro dia disponível."
              : selectedHoliday
              ? `Feriado em Salvador-BA (${selectedHoliday}) — sem expediente padrão.`
              : isAdminOrProfessional
              ? "Sem expediente padrão nesta data. Você pode liberar horários em Bloqueio de Agenda."
              : "Sem horários disponíveis nesta data. Selecione um dia habilitado no calendário."}
          </span>
        </div>
      )}

      {/* Legenda de expediente */}
      <div className="pt-2 border-t border-outline-variant flex items-start gap-1.5 text-[10px] text-on-surface-variant">
        <Info className="w-3.5 h-3.5 text-primary shrink-0 mt-0.5" />
        <span className="leading-snug">
          {isAdminOrProfessional
            ? "Expediente padrão: Seg a Sex (09h–20h) • Sáb (13h–18h) • Feriados (Salvador-BA) e bloqueios sincronizados em tempo real."
            : "Expediente padrão: Seg e Qui (09h–16h) • Sáb (13h–18h) • Feriados (Salvador-BA) e bloqueios atualizados em tempo real."}
        </span>
      </div>
    </div>
  );
}
