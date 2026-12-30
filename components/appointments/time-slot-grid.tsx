"use client";

import React from "react";
import { Clock, Check, Ban, CalendarX, Lock, Sparkles } from "lucide-react";
import type { TimeSlot } from "@/types/appointment";
import {
  getDayScheduleDescription,
  getDurationInMinutes,
  formatDurationLabel,
} from "@/types/appointment";
import { getSalvadorHoliday } from "@/lib/utils/brazil-holidays";

interface TimeSlotGridProps {
  slots: TimeSlot[];
  selectedSlot: string | null;
  onSelectSlot: (slot: string) => void;
  isLoading?: boolean;
  dateStr?: string;
  duracao?: number;
  isAdminOrProfessional?: boolean;
  emptyMessage?: string | null;
}

export function TimeSlotGrid({
  slots,
  selectedSlot,
  onSelectSlot,
  isLoading = false,
  dateStr,
  duracao = 0.5,
  isAdminOrProfessional = false,
  emptyMessage = null,
}: TimeSlotGridProps) {
  const scheduleInfo = dateStr
    ? getDayScheduleDescription(dateStr, isAdminOrProfessional)
    : null;
  const holidayName = dateStr ? getSalvadorHoliday(dateStr) : null;

  const durationMinutes = getDurationInMinutes(duracao);
  const durationLabel = formatDurationLabel(durationMinutes);
  const requiredSlotsCount = Math.max(1, Math.ceil(durationMinutes / 30));

  if (isLoading) {
    return (
      <div className="space-y-2">
        <div className="h-4 w-40 bg-surface-container-high rounded-md-sm animate-pulse" />
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-2 lg:grid-cols-3 gap-2.5 py-1">
          {Array.from({ length: 9 }).map((_, i) => (
            <div
              key={i}
              className="min-h-[44px] rounded-md-lg bg-surface-container-high animate-pulse border border-outline-variant"
            />
          ))}
        </div>
      </div>
    );
  }

  // Sem horários disponíveis para a data (dia bloqueado, feriado ou sem expediente)
  if (slots.length === 0) {
    return (
      <div className="p-4 rounded-md-xl border border-warning/40 bg-warning-container/60 text-center space-y-2">
        <div className="w-9 h-9 rounded-full bg-warning-container text-on-warning-container mx-auto flex items-center justify-center">
          <CalendarX className="w-4 h-4" />
        </div>
        <div>
          <h4 className="text-xs font-bold text-on-warning-container">
            {holidayName
              ? `Feriado (Salvador-BA): ${holidayName}`
              : "Sem horários disponíveis nesta data"}
          </h4>
          <p className="text-[11px] text-on-warning-container/90 mt-1 leading-relaxed">
            {emptyMessage ? (
              emptyMessage
            ) : isAdminOrProfessional ? (
              <>
                A agenda desta data está fechada ou bloqueada. Selecione outra
                data ou libere horários em <strong>Bloqueio de Agenda</strong>.
              </>
            ) : (
              <>
                A Dra. Juliana atende normalmente às <strong>segundas</strong> e{" "}
                <strong>quintas</strong> (09h às 16h) e aos{" "}
                <strong>sábados</strong> (13h às 18h), exceto feriados em
                Salvador-BA e bloqueios pontuais. Selecione outra data no
                calendário.
              </>
            )}
          </p>
        </div>
      </div>
    );
  }

  const freeCount = slots.filter((s) => !s.isOccupied).length;
  const isExceptionalOpenDay = Boolean(
    (scheduleInfo && !scheduleInfo.isOpen) || holidayName
  );

  return (
    <div className="space-y-2.5">
      {/* Cabeçalho da grade de horários */}
      <div className="flex items-center justify-between gap-2 text-xs text-on-surface-variant">
        <span className="flex items-center gap-1.5 font-medium text-on-surface min-w-0">
          <Clock className="w-3.5 h-3.5 text-primary shrink-0" />
          <span className="truncate">
            {isExceptionalOpenDay
              ? `${scheduleInfo?.dayName || "Data"} (Expediente especial liberado)`
              : scheduleInfo
              ? `${scheduleInfo.dayName} (${scheduleInfo.hoursDescription.split("(")[0].trim()})`
              : "Intervalos de 30 minutos"}
          </span>
        </span>
        <span className="text-[11px] font-semibold text-on-primary-container bg-primary-container px-2.5 py-0.5 rounded-full border border-primary/25 shrink-0 tabular-nums">
          {freeCount} {freeCount === 1 ? "vaga livre" : "vagas livres"}
        </span>
      </div>

      {/* Grade com rolagem suave no mobile e telas landscape */}
      <div className="max-h-60 sm:max-h-72 landscape:max-h-48 overflow-y-auto overscroll-contain pr-1 scroll-smooth">
        {/* Botões com o horário de início em intervalos de 30m */}
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {slots.map((s, i) => {
            let exceedsShift = false;
            let hasOverlap = false;
            let hasGap = false;

            if (!s.isOccupied) {
              if (i + requiredSlotsCount > slots.length) {
                exceedsShift = true;
              } else {
                for (let offset = 0; offset < requiredSlotsCount; offset++) {
                  const checkIndex = i + offset;
                  if (slots[checkIndex].isOccupied) {
                    hasOverlap = true;
                    break;
                  }
                  if (
                    offset > 0 &&
                    slots[checkIndex].slot !== slots[checkIndex - 1].endSlot
                  ) {
                    hasGap = true;
                    break;
                  }
                }
              }
            }

            // Verifica se este slot específico faz parte da seleção contígua
            const isSelected =
              selectedSlot !== null &&
              (() => {
                const selIdx = slots.findIndex(
                  (slotObj) => slotObj.slot === selectedSlot
                );
                if (selIdx === -1) return false;
                return i >= selIdx && i < selIdx + requiredSlotsCount;
              })();

            // 1. Ocupado ou Bloqueado (consulta, bloqueio manual ou Google Calendar)
            if (s.isOccupied) {
              const isManualBlock = s.blockSource === "manual_block";
              const isGoogleEvent = s.blockSource === "google_event";
              const badgeLabel = isManualBlock
                ? "Bloqueado"
                : isGoogleEvent
                ? "Agenda"
                : "Ocupado";
              const tooltipText = isManualBlock
                ? s.occupiedPatientName
                  ? `Bloqueado: ${s.occupiedPatientName}`
                  : "Horário bloqueado na agenda"
                : isGoogleEvent
                ? s.occupiedPatientName
                  ? `Compromisso na agenda (${s.occupiedPatientName})`
                  : "Horário indisponível no Google Calendar"
                : `Horário ocupado${
                    s.occupiedPatientName ? ` (${s.occupiedPatientName})` : ""
                  }`;

              return (
                <div
                  key={s.slot}
                  className={`min-h-[44px] flex items-center justify-between px-3 py-2 rounded-md-lg border cursor-not-allowed select-none text-xs transition-colors ${
                    isManualBlock
                      ? "border-error/30 bg-error-container/50 text-on-error-container/80"
                      : "border-outline-variant bg-surface-container text-on-surface-variant"
                  }`}
                  title={tooltipText}
                >
                  <div className="flex items-center gap-1.5 tabular-nums">
                    {isManualBlock ? (
                      <Lock className="w-3 h-3 shrink-0" />
                    ) : (
                      <Ban className="w-3 h-3 shrink-0" />
                    )}
                    <span className="font-bold line-through">{s.slot}</span>
                  </div>
                  <span
                    className={`text-[9px] font-semibold uppercase px-2 py-0.5 rounded-full ${
                      isManualBlock
                        ? "bg-error-container text-on-error-container"
                        : "bg-surface-container-high text-on-surface-variant"
                    }`}
                  >
                    {badgeLabel}
                  </span>
                </div>
              );
            }

            // 2. Bloqueio Preventivo: excede o expediente
            if (exceedsShift) {
              return (
                <div
                  key={s.slot}
                  className="min-h-[44px] flex items-center justify-between px-3 py-2 rounded-md-lg border border-dashed border-error/40 bg-error-container/30 text-on-error-container/80 cursor-not-allowed select-none text-xs"
                  title={`Duração de ${durationLabel} ultrapassa o expediente`}
                >
                  <div className="flex items-center gap-1.5 tabular-nums opacity-70">
                    <Ban className="w-3.5 h-3.5 shrink-0" />
                    <span className="font-bold">{s.slot}</span>
                  </div>
                  <span className="text-[9px] font-semibold text-on-error-container bg-error-container/70 px-2 py-0.5 rounded-full">
                    Excede exp.
                  </span>
                </div>
              );
            }

            // 3. Bloqueio: cruza intervalo de almoço / intervalo de turno
            if (hasGap) {
              return (
                <div
                  key={s.slot}
                  className="min-h-[44px] flex items-center justify-between px-3 py-2 rounded-md-lg border border-dashed border-warning/50 bg-warning-container/35 text-on-warning-container/85 cursor-not-allowed select-none text-xs"
                  title={`Duração de ${durationLabel} cruza o intervalo de almoço.`}
                >
                  <div className="flex items-center gap-1.5 tabular-nums opacity-70">
                    <Ban className="w-3.5 h-3.5 shrink-0" />
                    <span className="font-bold">{s.slot}</span>
                  </div>
                  <span className="text-[9px] font-semibold text-on-warning-container bg-warning-container px-2 py-0.5 rounded-full">
                    Intervalo
                  </span>
                </div>
              );
            }

            // 4. Bloqueio: horários subsequentes ocupados
            if (hasOverlap) {
              return (
                <div
                  key={s.slot}
                  className="min-h-[44px] flex items-center justify-between px-3 py-2 rounded-md-lg border border-dashed border-warning/50 bg-warning-container/35 text-on-warning-container/85 cursor-not-allowed select-none text-xs"
                  title={`Requer ${durationLabel} livres contínuos, mas os horários seguintes estão ocupados.`}
                >
                  <div className="flex items-center gap-1.5 tabular-nums opacity-70">
                    <Ban className="w-3.5 h-3.5 shrink-0" />
                    <span className="font-bold">{s.slot}</span>
                  </div>
                  <span className="text-[9px] font-semibold text-on-warning-container bg-warning-container px-2 py-0.5 rounded-full">
                    Indisponível
                  </span>
                </div>
              );
            }

            // 5. Slot Disponível / Selecionado
            return (
              <button
                key={s.slot}
                type="button"
                onClick={() => onSelectSlot(s.slot)}
                className={`min-h-[44px] flex items-center justify-between px-3 py-2 rounded-md-lg border text-xs font-semibold transition-all cursor-pointer select-none ${
                  isSelected
                    ? "bg-primary border-primary text-on-primary ring-2 ring-primary/20"
                    : "bg-surface-container-lowest border-outline-variant text-on-surface hover:border-primary hover:bg-primary-container/30"
                }`}
              >
                <div className="flex items-center gap-1.5 tabular-nums">
                  <Clock
                    className={`w-3.5 h-3.5 shrink-0 ${
                      isSelected ? "text-on-primary" : "text-primary"
                    }`}
                  />
                  <span className="font-bold text-xs">{s.slot}</span>
                </div>

                {isSelected ? (
                  <div className="flex items-center gap-1 text-[10px] font-bold">
                    {selectedSlot === s.slot ? (
                      <>
                        <Check className="w-3.5 h-3.5 stroke-[3]" />
                        <span>Início</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-3 h-3" />
                        <span>Incluso</span>
                      </>
                    )}
                  </div>
                ) : (
                  <span className="text-[10px] font-semibold text-on-primary-container bg-primary-container px-2 py-0.5 rounded-full">
                    {durationLabel}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
