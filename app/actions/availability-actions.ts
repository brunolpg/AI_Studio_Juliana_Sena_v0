"use server";

import { revalidatePath } from "next/cache";
import {
  AuthGuardError,
  requireAuth,
  requireStaff,
  type ServerSupabaseClient,
} from "@/lib/auth/guards";
import {
  getHolidaysForMonth,
  getSalvadorHoliday,
} from "@/lib/utils/brazil-holidays";
import {
  calculateEndTime,
  getAllowedSlotsForDate,
  getDayOfWeekFromDateString,
  getManageableSlotsForDate,
  isSlotDefaultClosed,
} from "@/types/appointment";
import type {
  AgendaOverride,
  DayAvailabilityDetail,
  DayAvailabilityStatus,
  DayAvailabilitySummary,
  ManagedTimeSlot,
} from "@/types/availability";
import {
  createGoogleCalendarBlockEvent,
  deleteGoogleCalendarEvent,
  listGoogleCalendarEventsForDate,
  listGoogleCalendarEventsForRange,
  type GoogleCalendarApiEvent,
} from "@/lib/google-calendar/calendar-service";
import type { ActionResponse } from "@/types/client";

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

interface RawAppointmentSlotRow {
  id: string;
  data?: string;
  horario_inicio: string;
  horario_fim: string | null;
  status?: string;
  google_event_id?: string | null;
  pacientes?:
    | { nome?: string | null }
    | Array<{ nome?: string | null }>
    | null;
}

interface ClippedGoogleEvent {
  event: GoogleCalendarApiEvent;
  startTime: string;
  endTime: string;
}

function isValidDateString(dateStr: string): boolean {
  if (!DATE_REGEX.test(dateStr)) return false;
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

function normalizeTimeHHMM(timeStr?: string | null): string | null {
  if (!timeStr) return null;
  const trimmed = timeStr.trim();
  const match = trimmed.match(/^(\d{2}:\d{2})/);
  return match ? match[1] : null;
}

function timeToMinutes(timeStr: string): number {
  const [h, m] = timeStr.split(":").map(Number);
  return (isNaN(h) ? 0 : h) * 60 + (isNaN(m) ? 0 : m);
}

function hasOverlap(start1: string, end1: string, start2: string, end2: string): boolean {
  const s1 = timeToMinutes(start1);
  const e1 = timeToMinutes(end1);
  const s2 = timeToMinutes(start2);
  const e2 = timeToMinutes(end2);
  return s1 < e2 && e1 > s2;
}

function sanitizeMotivo(motivo?: string | null): string | null {
  if (!motivo) return null;
  const trimmed = motivo.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, 300);
}

function isClinicBlockGoogleEvent(evt: GoogleCalendarApiEvent): boolean {
  if (evt.extendedProperties?.private?.clinicaBlock === "true") return true;
  return (evt.summary || "").trim().startsWith("[Bloqueio]");
}

function stripBlockPrefix(summary?: string | null): string {
  const raw = (summary || "").trim();
  return raw.replace(/^\[Bloqueio\]\s*/i, "").trim();
}

function formatDateTimeToSaoPauloParts(isoStr: string): { date: string; time: string } | null {
  try {
    const d = new Date(isoStr);
    if (isNaN(d.getTime())) return null;
    const date = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Sao_Paulo",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(d);
    const rawTime = new Intl.DateTimeFormat("pt-BR", {
      timeZone: "America/Sao_Paulo",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(d);
    const time = rawTime.startsWith("24:") ? `00:${rawTime.slice(3)}` : rawTime;
    return { date, time };
  } catch {
    return null;
  }
}

function clipGoogleEventsForDate(
  events: GoogleCalendarApiEvent[],
  dateStr: string
): ClippedGoogleEvent[] {
  const result: ClippedGoogleEvent[] = [];

  for (const evt of events) {
    if (evt.status === "cancelled") continue;

    if (evt.start?.date && !evt.start?.dateTime) {
      const startDate = evt.start.date;
      const endDate = evt.end?.date;
      const overlapsDay = startDate <= dateStr && (!endDate || endDate > dateStr);
      if (overlapsDay) {
        result.push({ event: evt, startTime: "00:00", endTime: "23:59" });
      }
      continue;
    }

    if (evt.start?.dateTime) {
      const startParts = formatDateTimeToSaoPauloParts(evt.start.dateTime);
      const endParts = evt.end?.dateTime
        ? formatDateTimeToSaoPauloParts(evt.end.dateTime)
        : null;

      if (!startParts) continue;

      const endDate = endParts?.date ?? startParts.date;
      const endTime = endParts?.time ?? "23:59";

      if (startParts.date > dateStr || endDate < dateStr) continue;
      if (startParts.date < dateStr && endDate === dateStr && endTime === "00:00") continue;

      const clippedStart = startParts.date < dateStr ? "00:00" : startParts.time;
      const clippedEnd = endDate > dateStr ? "23:59" : endTime;

      if (timeToMinutes(clippedStart) < timeToMinutes(clippedEnd)) {
        result.push({ event: evt, startTime: clippedStart, endTime: clippedEnd });
      }
      continue;
    }

    if (evt.startTimeLocal && evt.endTimeLocal) {
      result.push({
        event: evt,
        startTime: evt.startTimeLocal,
        endTime: evt.endTimeLocal,
      });
    }
  }

  return result;
}

function overrideCoversSlot(
  override: AgendaOverride,
  slot: string,
  endSlot: string
): boolean {
  if (override.dia_inteiro) return true;
  const start = normalizeTimeHHMM(override.horario_inicio);
  const end = normalizeTimeHHMM(override.horario_fim);
  if (!start || !end) return false;
  return hasOverlap(slot, endSlot, start, end);
}

function getPatientNameFromRow(row: RawAppointmentSlotRow): string | undefined {
  const patient = Array.isArray(row.pacientes) ? row.pacientes[0] : row.pacientes;
  return patient?.nome || undefined;
}

function evaluateManagedSlotsForDate(params: {
  dateStr: string;
  baseSlots: Array<{ slot: string; endSlot: string; label: string }>;
  appointments: RawAppointmentSlotRow[];
  overrides: AgendaOverride[];
  clippedGoogleEvents: ClippedGoogleEvent[];
  holidayName: string | null;
  includeDetails: boolean;
}): ManagedTimeSlot[] {
  const {
    dateStr,
    baseSlots,
    appointments,
    overrides,
    clippedGoogleEvents,
    holidayName,
    includeDetails,
  } = params;

  const dayOfWeek = getDayOfWeekFromDateString(dateStr);
  const isSunday = dayOfWeek === 0;

  const blockOverrides = overrides.filter((o) => o.tipo === "bloqueio");
  const unlockOverrides = overrides.filter((o) => o.tipo === "liberacao");

  const overrideByGoogleId = new Map<string, AgendaOverride>();
  for (const ov of overrides) {
    if (ov.google_event_id) {
      overrideByGoogleId.set(ov.google_event_id, ov);
    }
  }

  const linkedAppointmentGoogleIds = new Set<string>(
    appointments
      .map((a) => a.google_event_id)
      .filter((id): id is string => Boolean(id))
  );

  return baseSlots.map(({ slot, endSlot, label }) => {
    const isDefaultClosedSlot = isSlotDefaultClosed(dateStr, slot);

    // 1. Consultas ativas sempre bloqueiam
    const aptMatch = appointments.find((apt) => {
      const start = normalizeTimeHHMM(apt.horario_inicio) || apt.horario_inicio;
      const end =
        normalizeTimeHHMM(apt.horario_fim) || calculateEndTime(start, 30);
      return hasOverlap(slot, endSlot, start, end);
    });

    if (aptMatch) {
      const patientName = getPatientNameFromRow(aptMatch);
      return {
        slot,
        endSlot,
        label,
        status: "appointment",
        isDefaultClosedSlot,
        appointmentId: aptMatch.id,
        googleEventId: aptMatch.google_event_id || undefined,
        reason: includeDetails ? patientName || "Consulta Agendada" : undefined,
      };
    }

    // 2. Eventos ativos no Google Calendar em sobreposição
    const googleMatch = clippedGoogleEvents.find((ge) =>
      hasOverlap(slot, endSlot, ge.startTime, ge.endTime)
    );

    if (googleMatch) {
      const evt = googleMatch.event;
      const linkedOverride = evt.id ? overrideByGoogleId.get(evt.id) : undefined;
      const isClinicBlock = Boolean(linkedOverride) || isClinicBlockGoogleEvent(evt);

      if (isClinicBlock) {
        return {
          slot,
          endSlot,
          label,
          status: "manual_block",
          isDefaultClosedSlot,
          overrideId: linkedOverride?.id,
          googleEventId: evt.id,
          reason: includeDetails
            ? linkedOverride?.motivo || stripBlockPrefix(evt.summary) || "Bloqueio manual"
            : undefined,
        };
      }

      if (!evt.id || !linkedAppointmentGoogleIds.has(evt.id)) {
        return {
          slot,
          endSlot,
          label,
          status: "google_event",
          isDefaultClosedSlot,
          googleEventId: evt.id,
          reason: includeDetails ? evt.summary || "Evento no Google Agenda" : undefined,
        };
      }
    }

    // 2b. Bloqueios manuais locais no Supabase (ex.: sem Google Calendar configurado ou falha transitória)
    const manualBlockMatch = blockOverrides.find((ov) =>
      overrideCoversSlot(ov, slot, endSlot)
    );

    if (manualBlockMatch) {
      return {
        slot,
        endSlot,
        label,
        status: "manual_block",
        isDefaultClosedSlot,
        overrideId: manualBlockMatch.id,
        googleEventId: manualBlockMatch.google_event_id || undefined,
        reason: includeDetails ? manualBlockMatch.motivo || "Bloqueio manual" : undefined,
      };
    }

    // 3. Slots fechados por padrão (Domingo, feriado de Salvador-BA ou manhã de sábado)
    if (isDefaultClosedSlot) {
      const unlockMatch = unlockOverrides.find((ov) =>
        overrideCoversSlot(ov, slot, endSlot)
      );

      if (unlockMatch) {
        return {
          slot,
          endSlot,
          label,
          status: "available",
          isDefaultClosedSlot,
          overrideId: unlockMatch.id,
          reason: includeDetails ? unlockMatch.motivo || undefined : undefined,
        };
      }

      return {
        slot,
        endSlot,
        label,
        status: "default_closed",
        isDefaultClosedSlot,
        reason:
          holidayName ||
          (isSunday ? "Domingo (sem expediente)" : "Manhã de sábado (sem expediente padrão)"),
      };
    }

    return {
      slot,
      endSlot,
      label,
      status: "available",
      isDefaultClosedSlot,
    };
  });
}

async function reconcileObsoleteDayBlocks(
  supabase: ServerSupabaseClient,
  overrides: AgendaOverride[],
  googleEvents: GoogleCalendarApiEvent[],
  canReconcile: boolean
): Promise<AgendaOverride[]> {
  if (!canReconcile) return overrides;

  const activeGoogleIds = new Set(
    googleEvents.map((e) => e.id).filter((id): id is string => Boolean(id))
  );

  const obsoleteIds = overrides
    .filter(
      (ov) =>
        ov.tipo === "bloqueio" &&
        ov.synced_with_google === true &&
        Boolean(ov.google_event_id) &&
        !activeGoogleIds.has(ov.google_event_id!)
    )
    .map((ov) => ov.id);

  if (obsoleteIds.length === 0) return overrides;

  const { error } = await supabase
    .from("agenda_disponibilidade")
    .delete()
    .in("id", obsoleteIds);

  if (error) {
    console.warn(
      "[availability-actions] Falha ao reconciliar bloqueios obsoletos:",
      error.message
    );
    return overrides;
  }

  const obsoleteSet = new Set(obsoleteIds);
  return overrides.filter((ov) => !obsoleteSet.has(ov.id));
}

function groupContiguousSlots(
  slots: Array<{ slot: string; endSlot: string }>
): Array<{ start: string; end: string }> {
  if (slots.length === 0) return [];
  const sorted = [...slots].sort((a, b) => a.slot.localeCompare(b.slot));
  const ranges: Array<{ start: string; end: string }> = [];

  let currentStart = sorted[0].slot;
  let currentEnd = sorted[0].endSlot;

  for (let i = 1; i < sorted.length; i++) {
    const item = sorted[i];
    if (item.slot === currentEnd) {
      currentEnd = item.endSlot;
    } else {
      ranges.push({ start: currentStart, end: currentEnd });
      currentStart = item.slot;
      currentEnd = item.endSlot;
    }
  }
  ranges.push({ start: currentStart, end: currentEnd });
  return ranges;
}

function revalidateAvailabilityPaths() {
  revalidatePath("/disponibilidade");
  revalidatePath("/appointments");
  revalidatePath("/");
}

/**
 * 1. RESUMO MENSAL DE DISPONIBILIDADE (Staff ou Paciente)
 */
export async function getMonthAvailabilitySummaryAction(
  year: number,
  month: number,
  mode?: "staff" | "patient",
  bypassCache = false
): Promise<ActionResponse<Record<string, DayAvailabilitySummary>>> {
  try {
    const authCtx = await requireAuth();
    const supabase = authCtx.supabase;

    if (!Number.isInteger(year) || year < 2000 || year > 2100) {
      return { success: false, message: "Ano inválido." };
    }
    if (!Number.isInteger(month) || month < 1 || month > 12) {
      return { success: false, message: "Mês inválido (use 1 a 12)." };
    }

    // Pacientes nunca podem elevar o modo para 'staff'
    const effectiveMode: "staff" | "patient" = authCtx.isStaff
      ? mode ?? "staff"
      : "patient";
    const includeDetails = effectiveMode === "staff";

    const monthPadded = String(month).padStart(2, "0");
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const startDateStr = `${year}-${monthPadded}-01`;
    const endDateStr = `${year}-${monthPadded}-${String(lastDay).padStart(2, "0")}`;

    const [aptsRes, overridesRes, googleRes] = await Promise.all([
      supabase
        .from("appointments")
        .select("id, data, horario_inicio, horario_fim, status, google_event_id")
        .gte("data", startDateStr)
        .lte("data", endDateStr)
        .neq("status", "Cancelado"),
      supabase
        .from("agenda_disponibilidade")
        .select(
          includeDetails
            ? "id, data, tipo, dia_inteiro, horario_inicio, horario_fim, motivo, google_event_id, synced_with_google, created_by, created_at, updated_at"
            : "id, data, tipo, dia_inteiro, horario_inicio, horario_fim, google_event_id, synced_with_google, created_by, created_at, updated_at"
        )
        .gte("data", startDateStr)
        .lte("data", endDateStr),
      listGoogleCalendarEventsForRange(startDateStr, endDateStr, bypassCache),
    ]);

    if (aptsRes.error) {
      console.warn(
        "[getMonthAvailabilitySummaryAction] Aviso ao consultar appointments:",
        aptsRes.error.message
      );
    }
    if (overridesRes.error) {
      console.warn(
        "[getMonthAvailabilitySummaryAction] Aviso ao consultar agenda_disponibilidade:",
        overridesRes.error.message
      );
    }

    const appointmentsByDate = new Map<string, RawAppointmentSlotRow[]>();
    for (const apt of ((aptsRes.data as unknown as RawAppointmentSlotRow[] | null) || [])) {
      if (!apt.data) continue;
      const list = appointmentsByDate.get(apt.data) || [];
      list.push(apt);
      appointmentsByDate.set(apt.data, list);
    }

    const overridesByDate = new Map<string, AgendaOverride[]>();
    for (const ov of ((overridesRes.data as unknown as AgendaOverride[] | null) || [])) {
      const normalizedOv: AgendaOverride = {
        ...ov,
        motivo: includeDetails ? ov.motivo ?? null : null,
      };
      const list = overridesByDate.get(ov.data) || [];
      list.push(normalizedOv);
      overridesByDate.set(ov.data, list);
    }

    const holidaysMap = getHolidaysForMonth(year, month);
    const summaryMap: Record<string, DayAvailabilitySummary> = {};

    for (let day = 1; day <= lastDay; day++) {
      const dateStr = `${year}-${monthPadded}-${String(day).padStart(2, "0")}`;
      const dayOfWeek = getDayOfWeekFromDateString(dateStr);
      const isSunday = dayOfWeek === 0;
      const isSaturday = dayOfWeek === 6;
      const holidayName = holidaysMap[dateStr];
      const isDefaultClosedDay = isSunday || Boolean(holidayName);

      const dayAppointments = appointmentsByDate.get(dateStr) || [];
      const dayOverrides = overridesByDate.get(dateStr) || [];
      const clippedGoogleEvents = clipGoogleEventsForDate(googleRes.events, dateStr);

      let baseSlots: Array<{ slot: string; endSlot: string; label: string }>;
      if (effectiveMode === "staff") {
        baseSlots = getManageableSlotsForDate(dateStr);
      } else {
        const standardPatientSlots = isDefaultClosedDay
          ? []
          : getAllowedSlotsForDate(dateStr, false);
        const unlockOverrides = dayOverrides.filter((o) => o.tipo === "liberacao");
        const unlockedDefaultClosed = getManageableSlotsForDate(dateStr).filter(
          (s) =>
            isSlotDefaultClosed(dateStr, s.slot) &&
            unlockOverrides.some((ov) => overrideCoversSlot(ov, s.slot, s.endSlot))
        );
        const mergedMap = new Map<
          string,
          { slot: string; endSlot: string; label: string }
        >();
        for (const s of [...standardPatientSlots, ...unlockedDefaultClosed]) {
          mergedMap.set(s.slot, s);
        }
        baseSlots = Array.from(mergedMap.values()).sort((a, b) =>
          a.slot.localeCompare(b.slot)
        );
      }

      const evaluatedSlots = evaluateManagedSlotsForDate({
        dateStr,
        baseSlots,
        appointments: dayAppointments,
        overrides: dayOverrides,
        clippedGoogleEvents,
        holidayName: holidayName ?? null,
        includeDetails,
      });

      const availableCount = evaluatedSlots.filter(
        (s) => s.status === "available"
      ).length;
      const blockedCount = evaluatedSlots.filter(
        (s) => s.status === "manual_block" || s.status === "google_event"
      ).length;
      const appointmentCount = dayAppointments.length;

      const hasFullDayBlock = dayOverrides.some(
        (o) => o.tipo === "bloqueio" && o.dia_inteiro
      );
      const hasUnlockedDefaultClosed = evaluatedSlots.some(
        (s) =>
          s.isDefaultClosedSlot &&
          (s.status === "available" || s.status === "appointment")
      );

      let dayStatus: DayAvailabilityStatus;

      if (isDefaultClosedDay) {
        if (availableCount > 0 || appointmentCount > 0) {
          dayStatus = "exception_open";
        } else if (blockedCount > 0 || hasFullDayBlock) {
          dayStatus = "full_block";
        } else {
          dayStatus = "default_closed";
        }
      } else if (effectiveMode === "patient" && baseSlots.length === 0) {
        dayStatus = "default_closed";
      } else {
        if (availableCount === 0 && (hasFullDayBlock || blockedCount > 0)) {
          dayStatus = "full_block";
        } else if (blockedCount > 0) {
          dayStatus = "partial_block";
        } else if (isSaturday && hasUnlockedDefaultClosed) {
          dayStatus = "exception_open";
        } else {
          dayStatus = "open";
        }
      }

      summaryMap[dateStr] = {
        date: dateStr,
        dayStatus,
        ...(holidayName ? { holidayName } : {}),
        isSunday,
        blockedCount,
        availableCount,
        appointmentCount,
      };
    }

    return {
      success: true,
      data: summaryMap,
    };
  } catch (error) {
    if (error instanceof AuthGuardError) {
      return { success: false, message: error.message };
    }
    console.error("[getMonthAvailabilitySummaryAction] Erro inesperado:", error);
    return {
      success: false,
      message: "Falha ao carregar o resumo mensal de disponibilidade.",
    };
  }
}

/**
 * 2. DETALHAMENTO DIÁRIO DE DISPONIBILIDADE (Staff)
 */
export async function getDayAvailabilityDetailAction(
  dateStr: string,
  bypassCache = true
): Promise<ActionResponse<DayAvailabilityDetail>> {
  try {
    const authCtx = await requireStaff();
    const supabase = authCtx.supabase;

    if (!isValidDateString(dateStr)) {
      return {
        success: false,
        message: "Data inválida. Utilize o formato AAAA-MM-DD.",
      };
    }

    const [aptsRes, overridesRes, googleRes] = await Promise.all([
      supabase
        .from("appointments")
        .select(
          `
            id,
            horario_inicio,
            horario_fim,
            status,
            google_event_id,
            pacientes (
              nome
            )
          `
        )
        .eq("data", dateStr)
        .neq("status", "Cancelado"),
      supabase
        .from("agenda_disponibilidade")
        .select("*")
        .eq("data", dateStr)
        .order("created_at", { ascending: true }),
      listGoogleCalendarEventsForDate(dateStr, bypassCache),
    ]);

    if (aptsRes.error) {
      console.warn(
        "[getDayAvailabilityDetailAction] Aviso ao consultar appointments:",
        aptsRes.error.message
      );
    }
    if (overridesRes.error) {
      return {
        success: false,
        message: `Falha ao consultar disponibilidade no Supabase: ${overridesRes.error.message}`,
      };
    }

    const rawOverrides = (overridesRes.data as AgendaOverride[]) || [];
    const reconciledOverrides = await reconcileObsoleteDayBlocks(
      supabase,
      rawOverrides,
      googleRes.events,
      Boolean(bypassCache && googleRes.isConfigured && googleRes.fetchOk)
    );

    const dayOfWeek = getDayOfWeekFromDateString(dateStr);
    const isSunday = dayOfWeek === 0;
    const isSaturday = dayOfWeek === 6;
    const holidayName = getSalvadorHoliday(dateStr);
    const manageableSlots = getManageableSlotsForDate(dateStr);
    const clippedGoogleEvents = clipGoogleEventsForDate(googleRes.events, dateStr);

    const slots = evaluateManagedSlotsForDate({
      dateStr,
      baseSlots: manageableSlots,
      appointments: (aptsRes.data as unknown as RawAppointmentSlotRow[]) || [],
      overrides: reconciledOverrides,
      clippedGoogleEvents,
      holidayName,
      includeDetails: true,
    });

    const defaultClosedSlots = slots.filter((s) => s.isDefaultClosedSlot);
    const defaultOpenSlots = slots.filter((s) => !s.isDefaultClosedSlot);

    const isFullDayBlocked =
      reconciledOverrides.some((o) => o.tipo === "bloqueio" && o.dia_inteiro) ||
      (defaultOpenSlots.length > 0 &&
        defaultOpenSlots.every(
          (s) => s.status === "manual_block" || s.status === "google_event"
        ));

    const isFullDayUnlocked =
      reconciledOverrides.some((o) => o.tipo === "liberacao" && o.dia_inteiro) ||
      (defaultClosedSlots.length > 0 &&
        defaultClosedSlots.every(
          (s) => s.status === "available" || s.status === "appointment"
        ));

    return {
      success: true,
      data: {
        date: dateStr,
        isSunday,
        isSaturday,
        holidayName,
        isFullDayBlocked,
        isFullDayUnlocked,
        slots,
      },
    };
  } catch (error) {
    if (error instanceof AuthGuardError) {
      return { success: false, message: error.message };
    }
    console.error("[getDayAvailabilityDetailAction] Erro inesperado:", error);
    return {
      success: false,
      message: "Falha ao carregar os detalhes de disponibilidade do dia.",
    };
  }
}

export interface ToggleSlotAvailabilityInput {
  date: string;
  slot: string;
  endSlot: string;
  action: "block" | "unblock";
  motivo?: string;
  allowDeleteExternalGoogleEvent?: boolean;
}

/**
 * 3. BLOQUEAR OU DESBLOQUEAR UM SLOT INDIVIDUAL (Staff)
 */
export async function toggleSlotAvailabilityAction(
  input: ToggleSlotAvailabilityInput
): Promise<ActionResponse<void>> {
  try {
    const authCtx = await requireStaff();
    const supabase = authCtx.supabase;

    const {
      date,
      slot,
      endSlot,
      action,
      motivo,
      allowDeleteExternalGoogleEvent = false,
    } = input;

    if (!isValidDateString(date)) {
      return { success: false, message: "Data inválida (use AAAA-MM-DD)." };
    }
    if (!TIME_REGEX.test(slot) || !TIME_REGEX.test(endSlot) || timeToMinutes(slot) >= timeToMinutes(endSlot)) {
      return { success: false, message: "Intervalo de horário inválido." };
    }
    if (action !== "block" && action !== "unblock") {
      return { success: false, message: "Ação inválida." };
    }

    const manageableSlots = getManageableSlotsForDate(date);
    const validTargetSlot = manageableSlots.find(
      (s) => s.slot === slot && s.endSlot === endSlot
    );
    if (!validTargetSlot) {
      return {
        success: false,
        message: "Horário fora da grade gerenciável para esta data.",
      };
    }

    const cleanMotivo = sanitizeMotivo(motivo);
    const defaultClosed = isSlotDefaultClosed(date, slot);
    const dayOfWeek = getDayOfWeekFromDateString(date);
    const isSaturday = dayOfWeek === 6;

    if (action === "block") {
      // Impede sobrescrever slot com consulta ativa
      const { data: activeApts, error: aptErr } = await supabase
        .from("appointments")
        .select("id, horario_inicio, horario_fim")
        .eq("data", date)
        .neq("status", "Cancelado");

      if (aptErr) {
        return {
          success: false,
          message: `Falha ao validar consultas existentes: ${aptErr.message}`,
        };
      }

      const conflictingApt = (activeApts || []).find((apt) => {
        const aptStart = normalizeTimeHHMM(apt.horario_inicio) || apt.horario_inicio;
        const aptEnd = normalizeTimeHHMM(apt.horario_fim) || calculateEndTime(aptStart, 30);
        return hasOverlap(slot, endSlot, aptStart, aptEnd);
      });

      if (conflictingApt) {
        return {
          success: false,
          message: "Não é possível bloquear este horário pois existe uma consulta ativa agendada.",
        };
      }

      if (defaultClosed) {
        // Retorna o slot default-closed ao estado padrão sem criar evento no Google Calendar
        const { data: unlockRows, error: unlockErr } = await supabase
          .from("agenda_disponibilidade")
          .select("*")
          .eq("data", date)
          .eq("tipo", "liberacao");

        if (unlockErr) {
          return {
            success: false,
            message: `Falha ao consultar liberações: ${unlockErr.message}`,
          };
        }

        const affectedUnlocks = ((unlockRows as AgendaOverride[]) || []).filter((ov) =>
          overrideCoversSlot(ov, slot, endSlot)
        );

        if (affectedUnlocks.length === 0) {
          revalidateAvailabilityPaths();
          return {
            success: true,
            message: "Horário já está no bloqueio padrão do expediente.",
          };
        }

        const defaultClosedManageable = manageableSlots.filter((s) =>
          isSlotDefaultClosed(date, s.slot)
        );

        const remainingUnlockedSlots = defaultClosedManageable.filter(
          (s) =>
            s.slot !== slot &&
            affectedUnlocks.some((ov) => overrideCoversSlot(ov, s.slot, s.endSlot))
        );

        const { error: delErr } = await supabase
          .from("agenda_disponibilidade")
          .delete()
          .in(
            "id",
            affectedUnlocks.map((o) => o.id)
          );

        if (delErr) {
          return {
            success: false,
            message: `Falha ao atualizar liberação: ${delErr.message}`,
          };
        }

        const remainingRanges = groupContiguousSlots(remainingUnlockedSlots);
        if (remainingRanges.length > 0) {
          const preservedMotivo = affectedUnlocks[0]?.motivo ?? null;
          const rowsToInsert = remainingRanges.map((range) => ({
            data: date,
            tipo: "liberacao" as const,
            dia_inteiro: false,
            horario_inicio: range.start,
            horario_fim: range.end,
            motivo: preservedMotivo,
            google_event_id: null,
            synced_with_google: false,
            created_by: authCtx.user.id,
          }));

          const { error: insErr } = await supabase
            .from("agenda_disponibilidade")
            .insert(rowsToInsert);

          if (insErr) {
            return {
              success: false,
              message: `Falha ao recriar liberações parciais: ${insErr.message}`,
            };
          }
        }

        revalidateAvailabilityPaths();
        return {
          success: true,
          message: "Horário retornado ao fechamento padrão do expediente.",
        };
      }

      // Slot aberto por padrão (seg–sex útil ou tarde de sábado): cria evento no Google Calendar e insere bloqueio
      const { data: existingBlocks } = await supabase
        .from("agenda_disponibilidade")
        .select("*")
        .eq("data", date)
        .eq("tipo", "bloqueio");

      const alreadyBlocked = ((existingBlocks as AgendaOverride[]) || []).some((ov) =>
        overrideCoversSlot(ov, slot, endSlot)
      );

      if (alreadyBlocked) {
        revalidateAvailabilityPaths();
        return { success: true, message: "Horário já está bloqueado." };
      }

      const gcalRes = await createGoogleCalendarBlockEvent({
        date,
        startTime: slot,
        endTime: endSlot,
        motivo: cleanMotivo,
        isFullDay: false,
      });

      const { error: insertErr } = await supabase
        .from("agenda_disponibilidade")
        .insert({
          data: date,
          tipo: "bloqueio",
          dia_inteiro: false,
          horario_inicio: slot,
          horario_fim: endSlot,
          motivo: cleanMotivo,
          google_event_id: gcalRes.eventId,
          synced_with_google: Boolean(gcalRes.synced),
          created_by: authCtx.user.id,
        });

      if (insertErr) {
        if (gcalRes.eventId) {
          await deleteGoogleCalendarEvent(gcalRes.eventId);
        }
        return {
          success: false,
          message: `Falha ao salvar bloqueio no Supabase: ${insertErr.message}`,
        };
      }

      revalidateAvailabilityPaths();
      return {
        success: true,
        message: gcalRes.synced
          ? "Horário bloqueado e sincronizado com o Google Calendar."
          : "Horário bloqueado no sistema.",
      };
    }

    // action === "unblock"
    const { data: dayOverridesData, error: fetchErr } = await supabase
      .from("agenda_disponibilidade")
      .select("*")
      .eq("data", date);

    if (fetchErr) {
      return {
        success: false,
        message: `Falha ao consultar registros do dia: ${fetchErr.message}`,
      };
    }

    const dayOverrides = (dayOverridesData as AgendaOverride[]) || [];
    const affectedBlocks = dayOverrides.filter(
      (ov) => ov.tipo === "bloqueio" && overrideCoversSlot(ov, slot, endSlot)
    );
    const deletedGoogleIds = new Set<string>();

    // Remove bloqueios afetados e recria até 2 faixas contínuas remanescentes (antes e depois do slot)
    for (const block of affectedBlocks) {
      if (block.google_event_id) {
        await deleteGoogleCalendarEvent(block.google_event_id);
        deletedGoogleIds.add(block.google_event_id);
      }

      const { error: delErr } = await supabase
        .from("agenda_disponibilidade")
        .delete()
        .eq("id", block.id);

      if (delErr) {
        return {
          success: false,
          message: `Falha ao remover bloqueio anterior: ${delErr.message}`,
        };
      }

      const effStart = block.dia_inteiro
        ? normalizeTimeHHMM(block.horario_inicio) || (isSaturday ? "13:00" : "09:00")
        : normalizeTimeHHMM(block.horario_inicio);
      const effEnd = block.dia_inteiro
        ? normalizeTimeHHMM(block.horario_fim) || (isSaturday ? "18:00" : "20:00")
        : normalizeTimeHHMM(block.horario_fim);

      if (effStart && effEnd) {
        const candidateSlots = defaultClosed
          ? manageableSlots
          : manageableSlots.filter((s) => !isSlotDefaultClosed(date, s.slot));

        const effStartMin = timeToMinutes(effStart);
        const effEndMin = timeToMinutes(effEnd);
        const slotStartMin = timeToMinutes(slot);
        const slotEndMin = timeToMinutes(endSlot);

        const beforeSlots = candidateSlots.filter((s) => {
          const sStart = timeToMinutes(s.slot);
          const sEnd = timeToMinutes(s.endSlot);
          return sStart >= effStartMin && sEnd <= slotStartMin;
        });

        const afterSlots = candidateSlots.filter((s) => {
          const sStart = timeToMinutes(s.slot);
          const sEnd = timeToMinutes(s.endSlot);
          return sStart >= slotEndMin && sEnd <= effEndMin;
        });

        const remainingSegments: Array<{ start: string; end: string }> = [];
        if (beforeSlots.length > 0) {
          remainingSegments.push({
            start: beforeSlots[0].slot,
            end: beforeSlots[beforeSlots.length - 1].endSlot,
          });
        }
        if (afterSlots.length > 0) {
          remainingSegments.push({
            start: afterSlots[0].slot,
            end: afterSlots[afterSlots.length - 1].endSlot,
          });
        }

        for (const seg of remainingSegments) {
          const segGcal = await createGoogleCalendarBlockEvent({
            date,
            startTime: seg.start,
            endTime: seg.end,
            motivo: block.motivo,
            isFullDay: false,
          });

          const { error: reInsErr } = await supabase
            .from("agenda_disponibilidade")
            .insert({
              data: date,
              tipo: "bloqueio",
              dia_inteiro: false,
              horario_inicio: seg.start,
              horario_fim: seg.end,
              motivo: block.motivo,
              google_event_id: segGcal.eventId,
              synced_with_google: Boolean(segGcal.synced),
              created_by: authCtx.user.id,
            });

          if (reInsErr) {
            console.error(
              "[toggleSlotAvailabilityAction] Erro ao recriar faixa remanescente:",
              reInsErr.message
            );
          }
        }
      }
    }

    // Verifica eventos sobrepostos no Google Calendar (bloqueios órfãos ou eventos externos)
    const googleRes = await listGoogleCalendarEventsForDate(date, true);
    const clippedGoogleEvents = clipGoogleEventsForDate(googleRes.events, date);
    const overlappingGoogleEvents = clippedGoogleEvents.filter(
      (ge) =>
        hasOverlap(slot, endSlot, ge.startTime, ge.endTime) &&
        (!ge.event.id || !deletedGoogleIds.has(ge.event.id))
    );

    if (overlappingGoogleEvents.length > 0) {
      const { data: activeApts } = await supabase
        .from("appointments")
        .select("google_event_id")
        .eq("data", date)
        .neq("status", "Cancelado")
        .not("google_event_id", "is", null);

      const linkedAptGoogleIds = new Set(
        (activeApts || [])
          .map((a) => a.google_event_id)
          .filter((id): id is string => Boolean(id))
      );

      for (const ge of overlappingGoogleEvents) {
        const evt = ge.event;
        if (!evt.id) continue;

        if (isClinicBlockGoogleEvent(evt)) {
          await deleteGoogleCalendarEvent(evt.id);
          continue;
        }

        if (allowDeleteExternalGoogleEvent) {
          if (linkedAptGoogleIds.has(evt.id)) {
            return {
              success: false,
              message:
                "Este evento do Google Calendar está vinculado a uma consulta ativa e não pode ser removido.",
            };
          }
          const deleted = await deleteGoogleCalendarEvent(evt.id);
          if (!deleted) {
            return {
              success: false,
              message: "Não foi possível remover o evento externo no Google Calendar.",
            };
          }
        }
      }
    }

    // Se o slot for fechado por padrão (manhã de sábado, domingo ou feriado), registra liberação
    if (defaultClosed) {
      const alreadyUnlocked = dayOverrides.some(
        (ov) => ov.tipo === "liberacao" && overrideCoversSlot(ov, slot, endSlot)
      );

      if (!alreadyUnlocked) {
        const { error: unlockInsErr } = await supabase
          .from("agenda_disponibilidade")
          .insert({
            data: date,
            tipo: "liberacao",
            dia_inteiro: false,
            horario_inicio: slot,
            horario_fim: endSlot,
            motivo: cleanMotivo,
            google_event_id: null,
            synced_with_google: false,
            created_by: authCtx.user.id,
          });

        if (unlockInsErr) {
          return {
            success: false,
            message: `Falha ao registrar liberação do horário: ${unlockInsErr.message}`,
          };
        }
      }
    }

    revalidateAvailabilityPaths();
    return {
      success: true,
      message: "Horário liberado com sucesso.",
    };
  } catch (error) {
    if (error instanceof AuthGuardError) {
      return { success: false, message: error.message };
    }
    console.error("[toggleSlotAvailabilityAction] Erro inesperado:", error);
    return {
      success: false,
      message: "Falha ao atualizar a disponibilidade do horário.",
    };
  }
}

export interface ToggleFullDayAvailabilityInput {
  date: string;
  action: "block" | "unblock";
  motivo?: string;
}

/**
 * 4. BLOQUEAR OU LIBERAR O DIA INTEIRO (Staff)
 */
export async function toggleFullDayAvailabilityAction(
  input: ToggleFullDayAvailabilityInput
): Promise<ActionResponse<{ existingAppointmentsCount?: number }>> {
  try {
    const authCtx = await requireStaff();
    const supabase = authCtx.supabase;

    const { date, action, motivo } = input;

    if (!isValidDateString(date)) {
      return { success: false, message: "Data inválida (use AAAA-MM-DD)." };
    }
    if (action !== "block" && action !== "unblock") {
      return { success: false, message: "Ação inválida." };
    }

    const cleanMotivo = sanitizeMotivo(motivo);
    const dayOfWeek = getDayOfWeekFromDateString(date);
    const isSunday = dayOfWeek === 0;
    const isSaturday = dayOfWeek === 6;
    const holidayName = getSalvadorHoliday(date);
    const isDefaultClosedDay = isSunday || Boolean(holidayName);

    const [overridesRes, activeAptsRes] = await Promise.all([
      supabase
        .from("agenda_disponibilidade")
        .select("*")
        .eq("data", date),
      supabase
        .from("appointments")
        .select("id", { count: "exact", head: true })
        .eq("data", date)
        .neq("status", "Cancelado"),
    ]);

    if (overridesRes.error) {
      return {
        success: false,
        message: `Falha ao consultar disponibilidade do dia: ${overridesRes.error.message}`,
      };
    }

    const existingOverrides = (overridesRes.data as AgendaOverride[]) || [];
    const existingAppointmentsCount = activeAptsRes.count ?? 0;

    if (action === "block") {
      // Remove eventos antigos no Google Calendar vinculados aos bloqueios da data
      for (const ov of existingOverrides) {
        if (ov.google_event_id) {
          await deleteGoogleCalendarEvent(ov.google_event_id);
        }
      }

      // Limpa todas as liberações e bloqueios parciais antigos da data
      if (existingOverrides.length > 0) {
        const { error: delAllErr } = await supabase
          .from("agenda_disponibilidade")
          .delete()
          .eq("data", date);

        if (delAllErr) {
          return {
            success: false,
            message: `Falha ao limpar registros anteriores do dia: ${delAllErr.message}`,
          };
        }
      }

      // Em Domingo ou Feriado de Salvador-BA, basta voltar ao bloqueio padrão (sem evento Google)
      if (isDefaultClosedDay) {
        revalidateAvailabilityPaths();
        const warningSuffix =
          existingAppointmentsCount > 0
            ? ` Atenção: existem ${existingAppointmentsCount} consulta(s) ativa(s) neste dia que não foram canceladas automaticamente.`
            : "";
        return {
          success: true,
          data: { existingAppointmentsCount },
          message: `Dia retornado ao fechamento padrão.${warningSuffix}`,
        };
      }

      // Seg–Sex útil ou Sábado normal: 1 único evento no Google Calendar cobrindo todo o expediente aberto
      const startTime = isSaturday ? "13:00" : "09:00";
      const endTime = isSaturday ? "18:00" : "20:00";

      const gcalRes = await createGoogleCalendarBlockEvent({
        date,
        startTime,
        endTime,
        motivo: cleanMotivo,
        isFullDay: true,
      });

      const { error: insErr } = await supabase
        .from("agenda_disponibilidade")
        .insert({
          data: date,
          tipo: "bloqueio",
          dia_inteiro: true,
          horario_inicio: startTime,
          horario_fim: endTime,
          motivo: cleanMotivo,
          google_event_id: gcalRes.eventId,
          synced_with_google: Boolean(gcalRes.synced),
          created_by: authCtx.user.id,
        });

      if (insErr) {
        if (gcalRes.eventId) {
          await deleteGoogleCalendarEvent(gcalRes.eventId);
        }
        return {
          success: false,
          message: `Falha ao registrar bloqueio do dia inteiro: ${insErr.message}`,
        };
      }

      revalidateAvailabilityPaths();
      const warningSuffix =
        existingAppointmentsCount > 0
          ? ` Atenção: existem ${existingAppointmentsCount} consulta(s) ativa(s) neste dia que não foram canceladas automaticamente.`
          : "";
      return {
        success: true,
        data: { existingAppointmentsCount },
        message: `${
          gcalRes.synced
            ? "Dia inteiro bloqueado e sincronizado com o Google Calendar."
            : "Dia inteiro bloqueado no sistema."
        }${warningSuffix}`,
      };
    }

    // action === "unblock"
    const blockOverrides = existingOverrides.filter((o) => o.tipo === "bloqueio");
    for (const ov of blockOverrides) {
      if (ov.google_event_id) {
        await deleteGoogleCalendarEvent(ov.google_event_id);
      }
    }

    if (blockOverrides.length > 0) {
      const { error: delBlocksErr } = await supabase
        .from("agenda_disponibilidade")
        .delete()
        .eq("data", date)
        .eq("tipo", "bloqueio");

      if (delBlocksErr) {
        return {
          success: false,
          message: `Falha ao remover bloqueios do dia: ${delBlocksErr.message}`,
        };
      }
    }

    // Em Domingo, Feriado de Salvador-BA ou Sábado (libera também a manhã 09:00–12:00 de uma só vez)
    if (isDefaultClosedDay || isSaturday) {
      const { error: delUnlocksErr } = await supabase
        .from("agenda_disponibilidade")
        .delete()
        .eq("data", date)
        .eq("tipo", "liberacao");

      if (delUnlocksErr) {
        return {
          success: false,
          message: `Falha ao limpar liberações parciais do dia: ${delUnlocksErr.message}`,
        };
      }

      const { error: insUnlockErr } = await supabase
        .from("agenda_disponibilidade")
        .insert({
          data: date,
          tipo: "liberacao",
          dia_inteiro: true,
          horario_inicio: null,
          horario_fim: null,
          motivo: cleanMotivo,
          google_event_id: null,
          synced_with_google: false,
          created_by: authCtx.user.id,
        });

      if (insUnlockErr) {
        return {
          success: false,
          message: `Falha ao liberar o dia inteiro: ${insUnlockErr.message}`,
        };
      }
    }

    revalidateAvailabilityPaths();
    return {
      success: true,
      data: { existingAppointmentsCount },
      message: "Dia inteiro liberado com sucesso.",
    };
  } catch (error) {
    if (error instanceof AuthGuardError) {
      return { success: false, message: error.message };
    }
    console.error("[toggleFullDayAvailabilityAction] Erro inesperado:", error);
    return {
      success: false,
      message: "Falha ao atualizar a disponibilidade do dia inteiro.",
    };
  }
}
