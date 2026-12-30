import { isSalvadorHoliday } from "@/lib/utils/brazil-holidays";

export type AppointmentStatus = "Confirmado" | "Pendente" | "Concluído" | "Cancelado";

export interface Appointment {
  id: string;
  client_id: string;
  client_nome: string;
  client_email: string;
  client_telefone: string;
  avatar_url?: string | null;
  patientPhoto?: string | null;
  data: string; // YYYY-MM-DD
  horario_inicio: string; // "08:00"
  horario_fim: string; // "09:00"
  procedimento: string;
  procedimento_id?: string | null;
  observacoes?: string | null;
  status: AppointmentStatus;
  google_event_id?: string | null;
  google_html_link?: string | null;
  synced_with_google: boolean;
  status_pagamento?: string | null;
  metodo_pagamento?: string | null;
  comprovante_url?: string | null;
  anexos_clinicos?: string[];
  valor_cobrado?: number | null;
  created_at: string;
  updated_at: string;
}

export interface AppointmentInput {
  client_id: string;
  client_nome: string;
  client_email?: string;
  client_telefone?: string;
  data: string;
  horario_inicio: string;
  horario_fim?: string;
  procedimento: string;
  procedimento_id?: string;
  observacoes?: string;
  sync_google: boolean;
  status_pagamento?: string;
  metodo_pagamento?: string;
  comprovante_url?: string | null;
}

export type AppointmentFilterTab = "todos" | "hoje" | "proximos" | "concluidos" | "cancelados";

export interface AppointmentFilter {
  search?: string;
  tab?: AppointmentFilterTab;
  page?: number;
  pageSize?: number;
  data?: string;
  clientId?: string;
}

export interface TimeSlot {
  slot: string; // "09:00"
  endSlot: string; // "10:00"
  label: string; // "09:00 - 10:00"
  isOccupied: boolean;
  occupiedPatientName?: string;
  blockSource?: "appointment" | "manual_block" | "google_event" | "default_closed";
}

/**
 * Dias da semana permitidos para agendamento com a Dra. Juliana Sena:
 * 1 = Segunda-feira (09:00 às 16:00, sessões de 30m)
 * 4 = Quinta-feira  (09:00 às 16:00, sessões de 30m)
 * 6 = Sábado        (13:00 às 18:00, sessões de 30m)
 */
export const ALLOWED_APPOINTMENT_DAYS = [1, 4, 6] as const;
export type AllowedDayOfWeek = typeof ALLOWED_APPOINTMENT_DAYS[number];

/**
 * Dias da semana permitidos para agendamento administrativo/profissional:
 * 1 = Segunda a 5 = Sexta (09:00 às 20:00, sessões de 30m)
 * 6 = Sábado (13:00 às 18:00, sessões de 30m)
 */
export const ALLOWED_ADMIN_APPOINTMENT_DAYS = [1, 2, 3, 4, 5, 6] as const;
export type AllowedAdminDayOfWeek = typeof ALLOWED_ADMIN_APPOINTMENT_DAYS[number];

/**
 * Grade de Segundas e Quintas-feiras (Portal do Paciente): 09:00 às 16:00 (intervalos de 30m)
 */
export const MONDAY_THURSDAY_SLOTS: Array<{ slot: string; endSlot: string; label: string }> = [
  { slot: "09:00", endSlot: "09:30", label: "09:00 - 09:30" },
  { slot: "09:30", endSlot: "10:00", label: "09:30 - 10:00" },
  { slot: "10:00", endSlot: "10:30", label: "10:00 - 10:30" },
  { slot: "10:30", endSlot: "11:00", label: "10:30 - 11:00" },
  { slot: "11:00", endSlot: "11:30", label: "11:00 - 11:30" },
  { slot: "11:30", endSlot: "12:00", label: "11:30 - 12:00" },
  { slot: "13:00", endSlot: "13:30", label: "13:00 - 13:30" },
  { slot: "13:30", endSlot: "14:00", label: "13:30 - 14:00" },
  { slot: "14:00", endSlot: "14:30", label: "14:00 - 14:30" },
  { slot: "14:30", endSlot: "15:00", label: "14:30 - 15:00" },
  { slot: "15:00", endSlot: "15:30", label: "15:00 - 15:30" },
  { slot: "15:30", endSlot: "16:00", label: "15:30 - 16:00" },
];

/**
 * Grade de Segunda a Sexta-feira (Administrador/Profissional): 09:00 às 20:00 (intervalos de 30m, pausa 12:00-13:00)
 */
export const WEEKDAY_ADMIN_SLOTS: Array<{ slot: string; endSlot: string; label: string }> = [
  ...MONDAY_THURSDAY_SLOTS,
  { slot: "16:00", endSlot: "16:30", label: "16:00 - 16:30" },
  { slot: "16:30", endSlot: "17:00", label: "16:30 - 17:00" },
  { slot: "17:00", endSlot: "17:30", label: "17:00 - 17:30" },
  { slot: "17:30", endSlot: "18:00", label: "17:30 - 18:00" },
  { slot: "18:00", endSlot: "18:30", label: "18:00 - 18:30" },
  { slot: "18:30", endSlot: "19:00", label: "18:30 - 19:00" },
  { slot: "19:00", endSlot: "19:30", label: "19:00 - 19:30" },
  { slot: "19:30", endSlot: "20:00", label: "19:30 - 20:00" },
];

/**
 * Grade da manhã de Sábado (fechada por padrão, gerenciável para liberação excepcional): 09:00 às 12:00 (intervalos de 30m)
 */
export const SATURDAY_MORNING_SLOTS: Array<{ slot: string; endSlot: string; label: string }> = [
  { slot: "09:00", endSlot: "09:30", label: "09:00 - 09:30" },
  { slot: "09:30", endSlot: "10:00", label: "09:30 - 10:00" },
  { slot: "10:00", endSlot: "10:30", label: "10:00 - 10:30" },
  { slot: "10:30", endSlot: "11:00", label: "10:30 - 11:00" },
  { slot: "11:00", endSlot: "11:30", label: "11:00 - 11:30" },
  { slot: "11:30", endSlot: "12:00", label: "11:30 - 12:00" },
];

/**
 * Grade de Sábados: 13:00 às 18:00 (intervalos de 30m)
 */
export const SATURDAY_SLOTS: Array<{ slot: string; endSlot: string; label: string }> = [
  { slot: "13:00", endSlot: "13:30", label: "13:00 - 13:30" },
  { slot: "13:30", endSlot: "14:00", label: "13:30 - 14:00" },
  { slot: "14:00", endSlot: "14:30", label: "14:00 - 14:30" },
  { slot: "14:30", endSlot: "15:00", label: "14:30 - 15:00" },
  { slot: "15:00", endSlot: "15:30", label: "15:00 - 15:30" },
  { slot: "15:30", endSlot: "16:00", label: "15:30 - 16:00" },
  { slot: "16:00", endSlot: "16:30", label: "16:00 - 16:30" },
  { slot: "16:30", endSlot: "17:00", label: "16:30 - 17:00" },
  { slot: "17:00", endSlot: "17:30", label: "17:00 - 17:30" },
  { slot: "17:30", endSlot: "18:00", label: "17:30 - 18:00" },
];

/**
 * Grade gerenciável para Sábados e Domingos: 09:00–12:00 e 13:00–18:00 (pausa 12:00–13:00)
 */
export const WEEKEND_MANAGEABLE_SLOTS: Array<{ slot: string; endSlot: string; label: string }> = [
  ...SATURDAY_MORNING_SLOTS,
  ...SATURDAY_SLOTS,
];

/**
 * Normaliza a duração em minutos:
 * - Se <= 8, interpreta como horas (ex: 0.5 -> 30, 1 -> 60, 2 -> 120)
 * - Se > 8, interpreta como minutos (ex: 30, 45, 60, 90)
 * - Padrão: 30 minutos
 */
export function getDurationInMinutes(duracao?: number | string | null): number {
  if (duracao === undefined || duracao === null || duracao === "") return 30;
  const num = Number(duracao);
  if (isNaN(num) || num <= 0) return 30;
  if (num <= 8) {
    return Math.round(num * 60);
  }
  return Math.round(num);
}

/**
 * Formata minutos em string amigável (ex: 30 -> "30m", 60 -> "1h", 90 -> "1h30m", 120 -> "2h")
 */
export function formatDurationLabel(minutes: number): string {
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  if (remainingMinutes === 0) return `${hours}h`;
  return `${hours}h${remainingMinutes}m`;
}

/**
 * Calcula o horário de término HH:MM a partir do horário de início e duração em minutos
 */
export function calculateEndTime(startTime: string, durationMinutes: number = 30): string {
  if (!startTime) return "";
  const [h, m] = startTime.split(":").map(Number);
  if (isNaN(h) || isNaN(m)) return "";
  const totalMinutes = h * 60 + m + durationMinutes;
  const endH = Math.floor(totalMinutes / 60);
  const endM = totalMinutes % 60;
  return `${String(endH).padStart(2, "0")}:${String(endM).padStart(2, "0")}`;
}

/**
 * Fallback para compatibilidade geral
 */
export const STANDARD_TIME_SLOTS = MONDAY_THURSDAY_SLOTS;

export function getTodaySaoPauloDateString(): string {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return formatter.format(new Date());
}

export function getMinSelectableAppointmentDateString(): string {
  const todayStr = getTodaySaoPauloDateString();
  const [year, month, day] = todayStr.split("-").map(Number);
  const dateObj = new Date(year, month - 1, day);
  dateObj.setDate(dateObj.getDate() + 2);
  
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, "0");
  const d = String(dateObj.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Mapeia o dia da semana a partir de uma data YYYY-MM-DD com proteção estrita contra desvios de fuso horário UTC.
 * 0 = Domingo, 1 = Segunda, 2 = Terça, 3 = Quarta, 4 = Quinta, 5 = Sexta, 6 = Sábado.
 */
export function getDayOfWeekFromDateString(dateStr: string): number {
  if (!dateStr) return -1;
  const parts = dateStr.split("-").map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return -1;
  const [year, month, day] = parts;
  // Meio-dia (12:00) previne qualquer deslocamento causado por horário de verão ou timezones UTC
  const d = new Date(year, month - 1, day, 12, 0, 0);
  return d.getDay();
}

/**
 * Verifica se a data informada cai em um dia de atendimento permitido
 * - Paciente (padrão): Segunda, Quinta ou Sábado
 * - Administrador/Profissional: Segunda a Sábado
 */
export function isAllowedAppointmentDay(
  dateStr: string,
  isAdminOrProfessional = false
): boolean {
  const dayOfWeek = getDayOfWeekFromDateString(dateStr);
  if (isAdminOrProfessional) {
    return ALLOWED_ADMIN_APPOINTMENT_DAYS.includes(dayOfWeek as AllowedAdminDayOfWeek);
  }
  return ALLOWED_APPOINTMENT_DAYS.includes(dayOfWeek as AllowedDayOfWeek);
}

/**
 * Retorna a grade de slots configurada para o dia da semana
 */
export function getTimeSlotsForDayOfWeek(
  dayOfWeek: number,
  isAdminOrProfessional = false
): Array<{ slot: string; endSlot: string; label: string }> {
  if (isAdminOrProfessional) {
    if (dayOfWeek >= 1 && dayOfWeek <= 5) {
      return WEEKDAY_ADMIN_SLOTS;
    }
    if (dayOfWeek === 6) {
      return SATURDAY_SLOTS;
    }
    return [];
  }
  if (dayOfWeek === 1 || dayOfWeek === 4) {
    return MONDAY_THURSDAY_SLOTS;
  }
  if (dayOfWeek === 6) {
    return SATURDAY_SLOTS;
  }
  return [];
}

/**
 * Retorna os slots padrão permitidos para uma data específica YYYY-MM-DD
 */
export function getAllowedSlotsForDate(
  dateStr: string,
  isAdminOrProfessional = false
): Array<{ slot: string; endSlot: string; label: string }> {
  const dayOfWeek = getDayOfWeekFromDateString(dateStr);
  return getTimeSlotsForDayOfWeek(dayOfWeek, isAdminOrProfessional);
}

/**
 * Retorna a lista de horários de início válidos para a data (ex: ["09:00", "09:30", ...])
 */
export function getAllowedStartTimesForDate(
  dateStr: string,
  isAdminOrProfessional = false
): string[] {
  return getAllowedSlotsForDate(dateStr, isAdminOrProfessional).map((s) => s.slot);
}

/**
 * Retorna a grade completa gerenciável para uma data YYYY-MM-DD:
 * - Seg a Sex: WEEKDAY_ADMIN_SLOTS (09:00–12:00 e 13:00–20:00)
 * - Sábado e Domingo: WEEKEND_MANAGEABLE_SLOTS (09:00–12:00 e 13:00–18:00)
 */
export function getManageableSlotsForDate(
  dateStr: string
): Array<{ slot: string; endSlot: string; label: string }> {
  const dayOfWeek = getDayOfWeekFromDateString(dateStr);
  if (dayOfWeek >= 1 && dayOfWeek <= 5) {
    return WEEKDAY_ADMIN_SLOTS;
  }
  if (dayOfWeek === 0 || dayOfWeek === 6) {
    return WEEKEND_MANAGEABLE_SLOTS;
  }
  return [];
}

/**
 * Indica se o slot pertence a um período fechado por padrão:
 * - Domingo (dayOfWeek === 0)
 * - Feriado em Salvador-BA (isSalvadorHoliday)
 * - Manhã de sábado (dayOfWeek === 6 e slot < "12:00")
 */
export function isSlotDefaultClosed(dateStr: string, slot: string): boolean {
  const dayOfWeek = getDayOfWeekFromDateString(dateStr);
  if (dayOfWeek === 0) return true;
  if (isSalvadorHoliday(dateStr)) return true;
  if (dayOfWeek === 6 && slot < "12:00") return true;
  return false;
}

/**
 * Retorna a próxima data válida a partir de uma data de referência
 */
export function getNextAllowedAppointmentDate(
  startDateStr?: string,
  isAdminOrProfessional = false
): string {
  const now = startDateStr ? new Date(startDateStr + "T12:00:00") : new Date();
  let cursor = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0, 0);

  for (let i = 0; i < 14; i++) {
    const dayOfWeek = cursor.getDay();
    const isAllowed = isAdminOrProfessional
      ? ALLOWED_ADMIN_APPOINTMENT_DAYS.includes(dayOfWeek as AllowedAdminDayOfWeek)
      : ALLOWED_APPOINTMENT_DAYS.includes(dayOfWeek as AllowedDayOfWeek);
    if (isAllowed) {
      const year = cursor.getFullYear();
      const month = String(cursor.getMonth() + 1).padStart(2, "0");
      const day = String(cursor.getDate()).padStart(2, "0");
      return `${year}-${month}-${day}`;
    }
    cursor.setDate(cursor.getDate() + 1);
  }

  return startDateStr || "";
}

/**
 * Fornece metadados informativos para a interface sobre o expediente do dia
 */
export function getDayScheduleDescription(
  dateStr: string,
  isAdminOrProfessional = false
): {
  isOpen: boolean;
  dayName: string;
  hoursDescription: string;
} {
  const dayOfWeek = getDayOfWeekFromDateString(dateStr);
  const dayNames = [
    "Domingo",
    "Segunda-feira",
    "Terça-feira",
    "Quarta-feira",
    "Quinta-feira",
    "Sexta-feira",
    "Sábado",
  ];

  if (isAdminOrProfessional) {
    if (dayOfWeek >= 1 && dayOfWeek <= 5) {
      return {
        isOpen: true,
        dayName: dayNames[dayOfWeek],
        hoursDescription: "09:00 às 20:00 (sessões de 30 em 30 min)",
      };
    }
    if (dayOfWeek === 6) {
      return {
        isOpen: true,
        dayName: "Sábado",
        hoursDescription: "13:00 às 18:00 (sessões de 30 em 30 min)",
      };
    }
    return {
      isOpen: false,
      dayName: dayNames[dayOfWeek] || "Dia",
      hoursDescription:
        "Sem expediente aos domingos. Atendimentos de segunda a sexta (09h às 20h) e sábados (13h às 18h).",
    };
  }

  switch (dayOfWeek) {
    case 1:
      return {
        isOpen: true,
        dayName: "Segunda-feira",
        hoursDescription: "09:00 às 16:00 (sessões de 30 em 30 min)",
      };
    case 4:
      return {
        isOpen: true,
        dayName: "Quinta-feira",
        hoursDescription: "09:00 às 16:00 (sessões de 30 em 30 min)",
      };
    case 6:
      return {
        isOpen: true,
        dayName: "Sábado",
        hoursDescription: "13:00 às 18:00 (sessões de 30 em 30 min)",
      };
    default:
      return {
        isOpen: false,
        dayName: dayNames[dayOfWeek] || "Dia",
        hoursDescription: "Sem expediente. Atendimentos apenas segundas, quintas e sábados.",
      };
  }
}

export interface GoogleCalendarConfig {
  hasCredentials: boolean;
  calendarId: string;
  hasClientId: boolean;
  hasApiKey: boolean;
}
