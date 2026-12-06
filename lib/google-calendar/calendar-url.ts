/**
 * Utilitário client-safe para geração de links e templates do Google Agenda.
 * Não contém nenhuma dependência de servidor (crypto, next/headers, supabase/server).
 */

export interface GoogleCalendarEventInput {
  patientName: string;
  patientEmail?: string;
  patientPhone?: string;
  procedimento: string;
  date: string; // YYYY-MM-DD
  startTime: string; // HH:MM
  endTime: string; // HH:MM
  observacoes?: string | null;
}

export interface AppointmentCalendarSource {
  data: string;
  horario_inicio: string;
  horario_fim?: string | null;
  procedimento: string;
  observacoes?: string | null;
  client_nome?: string | null;
  client_email?: string | null;
  client_telefone?: string | null;
}

function normalizeTimeHHMM(time?: string | null, fallback = "09:00"): string {
  if (!time) return fallback;
  const match = time.trim().match(/^(\d{1,2}):(\d{2})/);
  if (!match) return fallback;
  return `${match[1].padStart(2, "0")}:${match[2]}`;
}

function addMinutesHHMM(time: string, minutesToAdd: number): string {
  const [hours, minutes] = normalizeTimeHHMM(time).split(":").map(Number);
  const totalMinutes = hours * 60 + minutes + minutesToAdd;
  const endHours = Math.floor(totalMinutes / 60) % 24;
  const endMinutes = totalMinutes % 60;
  return `${String(endHours).padStart(2, "0")}:${String(endMinutes).padStart(2, "0")}`;
}

export function generateGoogleCalendarTemplateUrl(input: GoogleCalendarEventInput): string {
  const startTime = normalizeTimeHHMM(input.startTime, "09:00");
  const endTime = normalizeTimeHHMM(input.endTime, addMinutesHHMM(startTime, 30));

  // Converte a data e hora local de Brasília/Bahia (GMT-3) para o objeto Date UTC real
  const startDateTime = new Date(`${input.date}T${startTime}:00-03:00`);
  const endDateTime = new Date(`${input.date}T${endTime}:00-03:00`);

  if (Number.isNaN(startDateTime.getTime()) || Number.isNaN(endDateTime.getTime())) {
    return "";
  }

  // Formata para o padrão UTC (YYYYMMDDTHHMMSSZ) somando o offset correto para UTC
  const formatToUtcCompact = (d: Date) => {
    return d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  };

  const startCompact = formatToUtcCompact(startDateTime);
  const endCompact = formatToUtcCompact(endDateTime);

  const summary = `Consulta: ${input.procedimento} - Dra. Juliana Sena`;
  const details = [
    `Profissional: Juliana Sena`,
    `Telefone: (71) 98661-2878`,
    `E-mail: julianasevieira@gmail.com`,
    `Procedimento: ${input.procedimento}`,
    input.observacoes ? `Observações: ${input.observacoes}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const location = "Clínica Dra. Juliana Sena - Salvador/BA";
  return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(
    summary
  )}&dates=${startCompact}/${endCompact}&details=${encodeURIComponent(details)}&location=${encodeURIComponent(
    location
  )}&ctz=America/Sao_Paulo`;
}

export function buildGoogleCalendarAddEventUrl(
  appointment: AppointmentCalendarSource
): string {
  const startTime = normalizeTimeHHMM(appointment.horario_inicio, "09:00");
  const endTime = appointment.horario_fim
    ? normalizeTimeHHMM(appointment.horario_fim, addMinutesHHMM(startTime, 30))
    : addMinutesHHMM(startTime, 30);

  return generateGoogleCalendarTemplateUrl({
    patientName: appointment.client_nome || "Paciente",
    patientEmail: appointment.client_email || undefined,
    patientPhone: appointment.client_telefone || undefined,
    procedimento: appointment.procedimento || "Consulta",
    date: appointment.data,
    startTime,
    endTime,
    observacoes: appointment.observacoes,
  });
}
