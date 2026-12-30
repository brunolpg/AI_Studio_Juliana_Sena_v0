export type AgendaOverrideType = "bloqueio" | "liberacao";

export interface AgendaOverride {
  id: string;
  data: string; // YYYY-MM-DD
  tipo: AgendaOverrideType;
  dia_inteiro: boolean;
  horario_inicio: string | null; // HH:MM
  horario_fim: string | null; // HH:MM
  motivo: string | null;
  google_event_id: string | null;
  synced_with_google: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export type SlotAvailabilityStatus =
  | "available"
  | "manual_block"
  | "appointment"
  | "google_event"
  | "default_closed";

export interface ManagedTimeSlot {
  slot: string;
  endSlot: string;
  label: string;
  status: SlotAvailabilityStatus;
  isDefaultClosedSlot: boolean;
  reason?: string;
  overrideId?: string;
  googleEventId?: string;
  appointmentId?: string;
}

export type DayAvailabilityStatus =
  | "open"
  | "partial_block"
  | "full_block"
  | "default_closed"
  | "exception_open";

export interface DayAvailabilitySummary {
  date: string;
  dayStatus: DayAvailabilityStatus;
  holidayName?: string;
  isSunday: boolean;
  blockedCount: number;
  availableCount: number;
  appointmentCount: number;
}

export interface DayAvailabilityDetail {
  date: string;
  isSunday: boolean;
  isSaturday: boolean;
  holidayName: string | null;
  isFullDayBlocked: boolean;
  isFullDayUnlocked: boolean;
  slots: ManagedTimeSlot[];
}
