"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import {
  AuthGuardError,
  assertPatientAccess,
  requireAuth,
  requireStaff,
} from "@/lib/auth/guards";
import {
  safeOptionalStorageUrlOrPathSchema,
  safeStorageArraySchema,
  safeStorageUrlOrPathSchema,
} from "@/lib/validations/storage-url";
import {
  getAllowedSlotsForDate,
  getDayOfWeekFromDateString,
  getDayScheduleDescription,
  getManageableSlotsForDate,
  getTodaySaoPauloDateString,
  getDurationInMinutes,
  calculateEndTime,
  isSlotDefaultClosed,
  type Appointment,
  type AppointmentInput,
  type AppointmentFilter,
  type TimeSlot,
} from "@/types/appointment";
import type { AgendaOverride } from "@/types/availability";
import { getSalvadorHoliday } from "@/lib/utils/brazil-holidays";
import { createAppointmentSchema } from "@/lib/validations/appointment-schema";
import {
  createGoogleCalendarEvent,
  updateGoogleCalendarEvent,
  listGoogleCalendarEventsForDate,
  generateGoogleCalendarTemplateUrl,
  getGoogleCalendarCredentials,
} from "@/lib/google-calendar/calendar-service";
import { deleteAppointmentFromGoogle, performFullSync } from "@/lib/google-calendar/calendar-sync-service";
import { sendNewAppointmentAdminNotification } from "@/lib/notifications/appointment-notification";
import type { ActionResponse, PaginatedResult } from "@/types/client";
import type { UserRole } from "@/types/auth";

export interface AuthenticatedUserContext {
  user: any;
  role: UserRole;
  patientId: string | null;
}

export async function getAuthenticatedUserContext(
  existingSupabase?: NonNullable<Awaited<ReturnType<typeof createClient>>> | null
): Promise<AuthenticatedUserContext | null> {
  try {
    const ctx = await requireAuth(existingSupabase);
    return {
      user: ctx.user,
      role: ctx.role,
      patientId: ctx.patientId,
    };
  } catch {
    return null;
  }
}

function getTodayString(): string {
  return getTodaySaoPauloDateString();
}

/**
 * Utilitário e fallback seguro para geração da URL de template do Google Calendar.
 * Retorna uma URL formatada ou null sem nunca disparar exceção ou quebrar a execução.
 */
function safeGenerateGoogleCalendarTemplateUrl(options: {
  patientName: string;
  patientEmail?: string;
  patientPhone?: string;
  procedimento: string;
  date: string;
  startTime: string;
  endTime: string;
  observacoes?: string | null;
}): string | null {
  try {
    if (typeof generateGoogleCalendarTemplateUrl === "function") {
      return generateGoogleCalendarTemplateUrl(options);
    }
  } catch (serviceErr) {
    console.warn("[safeGenerateGoogleCalendarTemplateUrl] Falha ao invocar generateGoogleCalendarTemplateUrl:", serviceErr);
  }

  // Fallback seguro direto na action (formato padrão Google Calendar render template)
  try {
    const startDateTime = new Date(`${options.date}T${options.startTime}:00-03:00`);
    const endDateTime = new Date(`${options.date}T${options.endTime}:00-03:00`);
    const formatToUtcCompact = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
    const startCompact = formatToUtcCompact(startDateTime);
    const endCompact = formatToUtcCompact(endDateTime);

    const summary = `Consulta: ${options.procedimento} - Dra. Juliana Sena`;
    const details = [
      `Profissional: Juliana Sena`,
      `Telefone: (71) 98661-2878`,
      `E-mail: julianasevieira@gmail.com`,
      `Procedimento: ${options.procedimento}`,
      options.observacoes ? `Observações: ${options.observacoes}` : "",
    ]
      .filter(Boolean)
      .join("\n");

    const location = "Clínica Dra. Juliana Sena - Salvador/BA";
    return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(
      summary
    )}&dates=${startCompact}/${endCompact}&details=${encodeURIComponent(details)}&location=${encodeURIComponent(
      location
    )}&ctz=America/Sao_Paulo`;
  } catch (fallbackErr) {
    console.warn("[safeGenerateGoogleCalendarTemplateUrl] Fallback direto de template URL falhou:", fallbackErr);
    return null;
  }
}

interface RawAppointmentRow {
  id: string;
  client_id: string;
  data: string;
  horario_inicio: string;
  horario_fim: string;
  procedimento: string;
  procedimento_id: string | null;
  observacoes: string | null;
  status: string;
  google_event_id: string | null;
  google_html_link: string | null;
  synced_with_google: boolean | null;
  created_at: string;
  updated_at: string;
  pacientes?: {
    id?: string;
    nome?: string;
    email?: string;
    telefone?: string;
    foto_perfil?: string;
    avatar_url?: string;
  } | Array<{
    id?: string;
    nome?: string;
    email?: string;
    telefone?: string;
    foto_perfil?: string;
    avatar_url?: string;
  }> | null;
}

function isImageAttachmentUrl(url: string): boolean {
  const cleanUrl = url.split("?")[0].split("#")[0].toLowerCase();
  return /\.(png|jpe?g|bmp|webp|gif)$/i.test(cleanUrl);
}

function mapRowToAppointment(
  row: RawAppointmentRow,
  profilesMap?: Map<string, string>,
  hidePatientPhotos = false
): Appointment {
  const patientData = Array.isArray(row.pacientes)
    ? row.pacientes[0]
    : row.pacientes;

  const email = (patientData?.email || "").toLowerCase().trim();
  const avatarFromProfile = !hidePatientPhotos && email && profilesMap ? profilesMap.get(email) : null;
  const resolvedAvatar = hidePatientPhotos
    ? null
    : (patientData as any)?.avatar_url || avatarFromProfile || patientData?.foto_perfil || null;

  return {
    id: row.id,
    client_id: row.client_id,
    client_nome: patientData?.nome || "Paciente Cadastrado",
    client_email: patientData?.email || "",
    client_telefone: patientData?.telefone || "",
    avatar_url: resolvedAvatar,
    patientPhoto: resolvedAvatar,
    data: row.data,
    horario_inicio: row.horario_inicio,
    horario_fim: row.horario_fim,
    procedimento: row.procedimento,
    procedimento_id: row.procedimento_id || null,
    observacoes: row.observacoes || null,
    status: row.status as Appointment["status"],
    status_pagamento: (row as any).status_pagamento || "Pendente",
    metodo_pagamento: (row as any).metodo_pagamento || null,
    comprovante_url: (row as any).comprovante_url || null,
    google_event_id: row.google_event_id || null,
    google_html_link: row.google_html_link || null,
    synced_with_google: Boolean(row.synced_with_google),
    created_at: row.created_at,
    updated_at: row.updated_at,
  } as any;
}

/**
 * 1. LISTAGEM COM BUSCA, FILTROS POR ABA E PAGINAÇÃO NO SUPABASE
 */
export async function getAppointmentsAction(
  filter: AppointmentFilter = {}
): Promise<ActionResponse<PaginatedResult<Appointment>>> {
  try {
    const authCtx = await requireAuth();
    const supabase = authCtx.supabase;

    const {
      search = "",
      tab = "proximos",
      page = 1,
      pageSize = 10,
      data: dateFilter,
      clientId: requestedClientId,
    } = filter;

    const isPatientRole = authCtx.role === "paciente";

    // 0. Isolamento Estrito de Segurança por Paciente:
    // Se o usuário autenticado possuir perfil/role 'paciente', nunca permita buscar todos os agendamentos sem essa restrição de ID do paciente.
    let targetClientId: string | null = null;
    if (isPatientRole) {
      targetClientId = authCtx.patientId || null;
      if (!targetClientId) {
        // Paciente logado sem ficha clínica associada não deve visualizar agendamentos de terceiros
        return {
          success: true,
          data: {
            data: [],
            total: 0,
            page: 1,
            pageSize,
            totalPages: 1,
            hasMore: false,
          },
        };
      }
    } else if (requestedClientId) {
      targetClientId = requestedClientId;
    }

    const todayStr = getTodayString();

    let query = supabase.from("appointments").select(
      `
        id,
        client_id,
        data,
        horario_inicio,
        horario_fim,
        procedimento,
        procedimento_id,
        observacoes,
        status,
        google_event_id,
        google_html_link,
        synced_with_google,
        created_at,
        updated_at,
        pacientes (
          id,
          nome,
          email,
          telefone
        )
      `,
      { count: "exact" }
    );

    // Aplica o filtro restritivo de paciente (appointments.client_id = paciente.id)
    if (targetClientId) {
      query = query.eq("client_id", targetClientId);
    }

    // 1. Filtros por Tab
    if (tab === "hoje") {
      query = query.eq("data", todayStr).neq("status", "Cancelado");
    } else if (tab === "proximos") {
      query = query
        .gte("data", todayStr)
        .not("status", "in", '("Cancelado","Concluído")');
    } else if (tab === "concluidos") {
      query = query.eq("status", "Concluído");
    } else if (tab === "cancelados") {
      query = query.eq("status", "Cancelado");
    }

    // 2. Filtro de data específica
    if (dateFilter) {
      query = query.eq("data", dateFilter);
    }

    // 3. Busca textual inteligente (procedimento, data ou paciente)
    if (search.trim()) {
      const term = search.trim();

      // Converte se for formato DD/MM/AAAA para AAAA-MM-DD
      let validDateIso: string | null = null;
      const ddmmyyyy = term.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
      if (ddmmyyyy) {
        validDateIso = `${ddmmyyyy[3]}-${ddmmyyyy[2].padStart(2, "0")}-${ddmmyyyy[1].padStart(2, "0")}`;
      } else if (/^\d{4}-\d{2}-\d{2}$/.test(term)) {
        validDateIso = term;
      }

      if (isPatientRole) {
        if (validDateIso) {
          query = query.or(`procedimento.ilike.%${term}%,data.eq.${validDateIso}`);
        } else {
          query = query.ilike("procedimento", `%${term}%`);
        }
      } else {
        const { data: matchedPatients } = await supabase
          .from("pacientes")
          .select("id")
          .is("deleted_at", null)
          .or(`nome.ilike.%${term}%,email.ilike.%${term}%,telefone.ilike.%${term}%,cpf.ilike.%${term}%`);

        const patientIds = matchedPatients?.map((p) => p.id) || [];
        const conditions: string[] = [`procedimento.ilike.%${term}%`];

        if (validDateIso) conditions.push(`data.eq.${validDateIso}`);
        if (patientIds.length > 0) conditions.push(`client_id.in.(${patientIds.join(",")})`);

        query = query.or(conditions.join(","));
      }
    }

    // 4. Ordenação
    if (tab === "proximos" || tab === "hoje") {
      query = query
        .order("data", { ascending: true })
        .order("horario_inicio", { ascending: true });
    } else {
      query = query
        .order("data", { ascending: false })
        .order("horario_inicio", { ascending: false });
    }

    // 5. Paginação via Range
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;
    query = query.range(from, to);

    const { data, error, count } = await query;

    if (error) {
      console.error("Erro Supabase getAppointmentsAction:", error);
      const isMissingTable =
        error.message?.includes("relation") || error.code === "42P01";

      return {
        success: false,
        message: isMissingTable
          ? "A tabela 'appointments' ainda não existe no seu banco de dados Supabase. Execute a migration SQL disponível na aba 'Entregáveis' no SQL Editor do Supabase."
          : `Falha ao consultar agendamentos no Supabase: ${error.message}`,
      };
    }

    const total = count ?? 0;
    const totalPages = Math.ceil(total / pageSize) || 1;
    const currentPage = Math.max(1, Math.min(page, totalPages));

    const isAdminRole = authCtx?.role === "administrador";
    const rows = (data as unknown as RawAppointmentRow[]) || [];
    const patientEmails = Array.from(
      new Set(
        rows
          .map((row) => {
            const p = Array.isArray(row.pacientes) ? row.pacientes[0] : row.pacientes;
            return p?.email?.toLowerCase().trim();
          })
          .filter((e): e is string => Boolean(e))
      )
    );

    const profilesMap = new Map<string, string>();
    if (!isAdminRole && patientEmails.length > 0) {
      try {
        const { data: profiles } = await supabase
          .from("profiles")
          .select("email, avatar_url")
          .in("email", patientEmails);

        if (profiles) {
          for (const pr of profiles) {
            if (pr.email && pr.avatar_url) {
              profilesMap.set(pr.email.toLowerCase().trim(), pr.avatar_url);
            }
          }
        }
      } catch (profErr) {
        console.warn("Falha ao buscar avatar_url em profiles:", profErr);
      }
    }

    const appointments = rows.map((row) => mapRowToAppointment(row, profilesMap, isAdminRole));

    return {
      success: true,
      data: {
        data: appointments,
        total,
        page: currentPage,
        pageSize,
        totalPages,
        hasMore: currentPage < totalPages,
      },
    };
  } catch (error) {
    if (error instanceof AuthGuardError) {
      return { success: false, message: error.message };
    }
    console.error("Erro inesperado ao listar agendamentos:", error);
    return {
      success: false,
      message: "Erro de conexão ao consultar a lista de agendamentos no banco de dados.",
    };
  }
}

export interface PatientSummary {
  id: string;
  nome: string;
  cpf: string;
  email: string | null;
  telefone: string | null;
  avatar_url?: string | null;
  foto_perfil?: string | null;
}

/**
 * Busca pacientes ativos diretamente na tabela 'pacientes' do Supabase para agendamento.
 * Sem dados mockados: se a tabela estiver vazia, retorna lista vazia.
 */
export async function getActivePatientsForSchedulingAction(): Promise<ActionResponse<PatientSummary[]>> {
  try {
    const authCtx = await requireStaff();
    const supabase = authCtx.supabase;

    const { data, error } = await supabase
      .from("pacientes")
      .select("id, nome, cpf, email, telefone")
      .is("deleted_at", null)
      .order("nome", { ascending: true });

    if (error) {
      console.error("Erro ao buscar pacientes no Supabase:", error.message);
      return {
        success: false,
        message: `Falha ao carregar pacientes: ${error.message}`,
        data: [],
      };
    }

    const isAdminRole = authCtx.isAdmin;

    const patientRows = (data as any[]) || [];
    const emails = Array.from(
      new Set(patientRows.map((p) => p.email?.toLowerCase().trim()).filter(Boolean))
    );

    const profilesMap = new Map<string, string>();
    if (!isAdminRole && emails.length > 0) {
      try {
        const { data: profiles } = await supabase
          .from("profiles")
          .select("email, avatar_url")
          .in("email", emails);

        if (profiles) {
          for (const pr of profiles) {
            if (pr.email && pr.avatar_url) {
              profilesMap.set(pr.email.toLowerCase().trim(), pr.avatar_url);
            }
          }
        }
      } catch (pErr) {
        console.warn("Falha ao buscar avatar_url em profiles para scheduling:", pErr);
      }
    }

    const enriched = patientRows.map((p) => {
      if (isAdminRole) {
        return {
          ...p,
          avatar_url: null,
          foto_perfil: null,
        };
      }
      const pEmail = (p.email || "").toLowerCase().trim();
      const avatar = p.avatar_url || profilesMap.get(pEmail) || p.foto_perfil || null;
      return {
        ...p,
        avatar_url: avatar,
        foto_perfil: p.foto_perfil || avatar,
      };
    });

    return {
      success: true,
      data: (enriched as PatientSummary[]) || [],
    };
  } catch (err) {
    if (err instanceof AuthGuardError) {
      return { success: false, message: err.message, data: [] };
    }
    console.error("Erro interno ao buscar pacientes no Supabase:", err);
    return {
      success: false,
      message: "Falha ao consultar pacientes no banco de dados.",
      data: [],
    };
  }
}

function normalizeTimeHHMM(timeStr?: string | null): string | null {
  if (!timeStr) return null;
  const match = timeStr.trim().match(/^(\d{2}:\d{2})/);
  return match ? match[1] : null;
}

function timeToMinutes(timeStr: string): number {
  if (!timeStr) return 0;
  const [h, m] = timeStr.split(":").map(Number);
  return (isNaN(h) ? 0 : h) * 60 + (isNaN(m) ? 0 : m);
}

function formatMinutesHHMM(totalMinutes: number): string {
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function hasOverlap(start1: string, end1: string, start2: string, end2: string): boolean {
  const s1 = timeToMinutes(start1);
  const e1 = timeToMinutes(end1);
  const s2 = timeToMinutes(start2);
  const e2 = timeToMinutes(end2);
  return s1 < e2 && e1 > s2;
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

function validateSlotRangeAgainstAvailableSlots(
  slots: TimeSlot[],
  startTime: string,
  endTime: string,
  unavailableFallbackMessage?: string
): { valid: boolean; message?: string } {
  if (!slots || slots.length === 0) {
    return {
      valid: false,
      message:
        unavailableFallbackMessage ||
        "Não há expediente disponível nesta data.",
    };
  }

  const startMin = timeToMinutes(startTime);
  const endMin = timeToMinutes(endTime);
  if (endMin <= startMin) {
    return {
      valid: false,
      message: "Intervalo de horário inválido para o procedimento.",
    };
  }

  const slotMap = new Map<string, TimeSlot>();
  for (const s of slots) {
    slotMap.set(s.slot, s);
  }

  if (!slotMap.has(startTime)) {
    return {
      valid: false,
      message: "Horário fora da grade de atendimento disponível para esta data.",
    };
  }

  for (let cursor = startMin; cursor < endMin; cursor += 30) {
    const slotKey = formatMinutesHHMM(cursor);
    const matchedSlot = slotMap.get(slotKey);

    if (!matchedSlot) {
      return {
        valid: false,
        message:
          "A duração do procedimento ultrapassa os horários disponíveis ou invade um período sem expediente.",
      };
    }

    if (matchedSlot.isOccupied) {
      if (matchedSlot.blockSource === "appointment") {
        return {
          valid: false,
          message: `O horário ${matchedSlot.slot} já está reservado para outro atendimento nesta data.`,
        };
      }
      if (matchedSlot.blockSource === "google_event") {
        return {
          valid: false,
          message: `O horário ${matchedSlot.slot} está bloqueado por um compromisso no Google Agenda.`,
        };
      }
      return {
        valid: false,
        message: `O horário ${matchedSlot.slot} está bloqueado na agenda.`,
      };
    }
  }

  return { valid: true };
}

/**
 * 2. CONSULTA HORÁRIOS DISPONÍVEIS NA GRADE DINÂMICA
 * - Considera slots padrão do perfil + liberações excepcionais em agenda_disponibilidade
 *   (manhã de sábado, domingos e feriados de Salvador-BA)
 * - Aplica bloqueios manuais, consultas ativas e eventos sobrepostos do Google Calendar
 */
export async function getTimeSlotsForDateAction(
  dateStr: string,
  options?: {
    excludeAppointmentId?: string;
    excludeGoogleEventId?: string | null;
    bypassCache?: boolean;
  }
): Promise<ActionResponse<TimeSlot[]>> {
  let isAdmin = false;
  try {
    const authCtx = await requireAuth();
    const supabase = authCtx.supabase;
    isAdmin = authCtx.isStaff;

    if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      return {
        success: true,
        data: [],
        message: "Data inválida. Utilize o formato AAAA-MM-DD.",
      };
    }

    const [dbRes, overridesRes, googleRes] = await Promise.all([
      supabase
        .from("appointments")
        .select(
          isAdmin
            ? `
                id,
                horario_inicio,
                horario_fim,
                status,
                client_id,
                google_event_id,
                pacientes (
                  nome
                )
              `
            : `
                id,
                horario_inicio,
                horario_fim,
                status,
                google_event_id
              `
        )
        .eq("data", dateStr)
        .neq("status", "Cancelado"),
      supabase
        .from("agenda_disponibilidade")
        .select(
          isAdmin
            ? "id, data, tipo, dia_inteiro, horario_inicio, horario_fim, motivo, google_event_id, synced_with_google, created_by, created_at, updated_at"
            : "id, data, tipo, dia_inteiro, horario_inicio, horario_fim, google_event_id, synced_with_google, created_by, created_at, updated_at"
        )
        .eq("data", dateStr),
      listGoogleCalendarEventsForDate(dateStr, Boolean(options?.bypassCache)),
    ]);

    let activeDbList: RawAppointmentRow[] = [];
    if (dbRes.error) {
      console.warn("Aviso ao buscar slots no Supabase:", dbRes.error.message);
    } else if (dbRes.data) {
      activeDbList = (dbRes.data as unknown as RawAppointmentRow[]).filter(
        (apt) => !options?.excludeAppointmentId || apt.id !== options.excludeAppointmentId
      );
    }

    const overrides: AgendaOverride[] = overridesRes.error
      ? []
      : (((overridesRes.data as unknown as AgendaOverride[] | null) || []).map((ov) => ({
          ...ov,
          motivo: isAdmin ? ov.motivo ?? null : null,
        })));

    if (overridesRes.error) {
      console.warn(
        "Aviso ao buscar agenda_disponibilidade no Supabase:",
        overridesRes.error.message
      );
    }

    const googleEvents = googleRes.events.filter(
      (evt) =>
        !options?.excludeGoogleEventId || evt.id !== options.excludeGoogleEventId
    );

    const dayOfWeek = getDayOfWeekFromDateString(dateStr);
    const isSunday = dayOfWeek === 0;
    const holidayName = getSalvadorHoliday(dateStr);
    const isDefaultClosedDay = isSunday || Boolean(holidayName);

    const blockOverrides = overrides.filter((o) => o.tipo === "bloqueio");
    const unlockOverrides = overrides.filter((o) => o.tipo === "liberacao");

    // Grade elegível: slots padrão do perfil (exceto domingo/feriado) + slots default_closed liberados
    const standardProfileSlots = isDefaultClosedDay
      ? []
      : getAllowedSlotsForDate(dateStr, isAdmin);

    const unlockedDefaultClosedSlots = getManageableSlotsForDate(dateStr).filter(
      (s) =>
        isSlotDefaultClosed(dateStr, s.slot) &&
        unlockOverrides.some((ov) => overrideCoversSlot(ov, s.slot, s.endSlot))
    );

    const eligibleSlotMap = new Map<
      string,
      { slot: string; endSlot: string; label: string }
    >();
    for (const s of [...standardProfileSlots, ...unlockedDefaultClosedSlots]) {
      eligibleSlotMap.set(s.slot, s);
    }

    const eligibleSlots = Array.from(eligibleSlotMap.values()).sort((a, b) =>
      a.slot.localeCompare(b.slot)
    );

    if (eligibleSlots.length === 0) {
      if (isSunday) {
        return {
          success: true,
          data: [],
          message: "Sem expediente aos domingos.",
        };
      }
      if (holidayName) {
        return {
          success: true,
          data: [],
          message: `Feriado em Salvador-BA (${holidayName}). Sem expediente nesta data.`,
        };
      }
      const schedule = getDayScheduleDescription(dateStr, isAdmin);
      return {
        success: true,
        data: [],
        message: isAdmin
          ? `Sem expediente (${schedule.dayName}). Atendimentos ocorrem de segunda a sexta (09h às 20h) e aos sábados (13h às 18h).`
          : `Sem expediente na ${schedule.dayName}. Atendimentos ocorrem exclusivamente às segundas, quintas (09h às 16h) e sábados (13h às 18h).`,
      };
    }

    const timeSlots: TimeSlot[] = eligibleSlots.map(({ slot, endSlot, label }) => {
      // 1. Verifica colisão com consultas ativas no Supabase
      const dbMatch = activeDbList.find((apt) => {
        const aptInicio = normalizeTimeHHMM(apt.horario_inicio) || apt.horario_inicio;
        const aptFim =
          normalizeTimeHHMM(apt.horario_fim) || calculateEndTime(aptInicio, 30);
        return hasOverlap(slot, endSlot, aptInicio, aptFim);
      });

      if (dbMatch) {
        const patientData = Array.isArray(dbMatch.pacientes)
          ? dbMatch.pacientes[0]
          : dbMatch.pacientes;

        return {
          slot,
          endSlot,
          label,
          isOccupied: true,
          blockSource: "appointment",
          occupiedPatientName: isAdmin
            ? patientData?.nome || "Consulta Agendada"
            : "Horário Ocupado",
        };
      }

      // 2. Verifica bloqueios manuais (dia inteiro ou parciais) em agenda_disponibilidade
      const blockMatch = blockOverrides.find((ov) =>
        overrideCoversSlot(ov, slot, endSlot)
      );

      if (blockMatch) {
        return {
          slot,
          endSlot,
          label,
          isOccupied: true,
          blockSource: "manual_block",
          occupiedPatientName: isAdmin
            ? blockMatch.motivo || "Horário Bloqueado"
            : "Horário Indisponível",
        };
      }

      // 3. Verifica colisão com qualquer evento da Google Calendar API
      const googleMatch = googleEvents.find((evt) => {
        const evtInicio = evt.startTimeLocal || "00:00";
        const evtFim = evt.endTimeLocal || "23:59";
        return hasOverlap(slot, endSlot, evtInicio, evtFim);
      });

      if (googleMatch) {
        const isClinicBlock =
          googleMatch.extendedProperties?.private?.clinicaBlock === "true" ||
          (googleMatch.summary || "").trim().startsWith("[Bloqueio]");

        return {
          slot,
          endSlot,
          label,
          isOccupied: true,
          blockSource: isClinicBlock ? "manual_block" : "google_event",
          occupiedPatientName: isAdmin
            ? googleMatch.summary || "Google Agenda"
            : "Horário Ocupado",
        };
      }

      return {
        slot,
        endSlot,
        label,
        isOccupied: false,
      };
    });

    return {
      success: true,
      data: timeSlots,
    };
  } catch (error) {
    if (error instanceof AuthGuardError) {
      return { success: false, message: error.message, data: [] };
    }
    console.error("Erro ao calcular time slots:", error);
    const holidayName = getSalvadorHoliday(dateStr);
    const isSunday = getDayOfWeekFromDateString(dateStr) === 0;
    const fallbackSlots =
      isSunday || holidayName
        ? []
        : getAllowedSlotsForDate(dateStr, isAdmin).map((s) => ({
            ...s,
            isOccupied: false,
          }));
    return {
      success: true,
      data: fallbackSlots,
      message: "Horários carregados em modo de contingência.",
    };
  }
}

/**
 * 2.1 FORÇA SINCRONIZAÇÃO COM GOOGLE CALENDAR (INCLUINDO google_tokens) E RECARREGA SLOTS
 */
export async function syncAndRefreshSlotsAction(
  dateStr: string
): Promise<ActionResponse<TimeSlot[]>> {
  try {
    const authCtx = await requireAuth();
    if (authCtx.isStaff) {
      try {
        await performFullSync();
      } catch (syncErr) {
        console.warn("[syncAndRefreshSlotsAction] Aviso na sincronização do Google Calendar:", syncErr);
      }
    }

    return await getTimeSlotsForDateAction(dateStr);
  } catch (err: any) {
    if (err instanceof AuthGuardError) {
      return { success: false, message: err.message, data: [] };
    }
    console.error("[syncAndRefreshSlotsAction] Erro:", err);
    return await getTimeSlotsForDateAction(dateStr);
  }
}

/**
 * 3. CRIAÇÃO DE AGENDAMENTO COM PERSISTÊNCIA NO SUPABASE E BLOQUEIO RÍGIDO DE CONFLITO
 */
export async function createAppointmentAction(
  input: AppointmentInput
): Promise<ActionResponse<Appointment>> {
  try {
    const authCtx = await requireAuth();
    const supabase = authCtx.supabase;
    const userRole = authCtx.role;
    const isStaff = authCtx.isStaff;

    // Para pacientes, força client_id estritamente para o paciente autenticado
    let resolvedClientId = input.client_id;
    if (userRole === "paciente") {
      if (!authCtx.patientId) {
        return {
          success: false,
          message: "Cadastro de paciente não vinculado a esta conta. Entre em contato com a clínica.",
        };
      }
      resolvedClientId = authCtx.patientId;
    }

    const sanitizedInput: AppointmentInput = {
      ...input,
      client_id: resolvedClientId,
    };

    // 0. Validação estrita via Zod Schema conforme o perfil autenticado
    const validationResult = createAppointmentSchema(isStaff).safeParse(sanitizedInput);
    if (!validationResult.success) {
      const firstErrorMessage =
        validationResult.error.issues[0]?.message ||
        "Por favor, verifique os dados informados.";
      return {
        success: false,
        message: firstErrorMessage,
      };
    }

    const receiptValidation = safeOptionalStorageUrlOrPathSchema.safeParse(
      input.comprovante_url
    );
    if (!receiptValidation.success) {
      return {
        success: false,
        message:
          receiptValidation.error.issues[0]?.message ||
          "URL ou caminho do comprovante inválido.",
      };
    }
    const validatedReceiptRef = receiptValidation.data;

    // Garante que o paciente alvo existe e está ativo (deleted_at IS NULL)
    const { data: activePatient } = await supabase
      .from("pacientes")
      .select("id, nome, email, telefone")
      .eq("id", resolvedClientId)
      .is("deleted_at", null)
      .maybeSingle();

    if (!activePatient) {
      return {
        success: false,
        message: "Paciente não encontrado ou inativo.",
      };
    }

    // Validação estrita de antecedência mínima de 2 dias corridos apenas para o perfil "paciente"
    if (userRole === "paciente") {
      const todayStr = getTodaySaoPauloDateString();
      const partsToday = todayStr.split("-").map(Number);
      const partsTarget = input.data.split("-").map(Number);

      const dToday = new Date(partsToday[0], partsToday[1] - 1, partsToday[2]);
      const dTarget = new Date(partsTarget[0], partsTarget[1] - 1, partsTarget[2]);

      const diffTime = dTarget.getTime() - dToday.getTime();
      const diffDays = Math.round(diffTime / (1000 * 60 * 60 * 24));

      if (diffDays < 2) {
        return {
          success: false,
          message: "Os agendamentos por pacientes devem ser feitos com no mínimo 2 dias de antecedência.",
        };
      }
    }

    // Busca duração e valor diretamente na tabela procedimentos do banco de dados
    let dbProc: { id: string; procedimento: string; duracao?: number | null; valor?: number | null } | null = null;
    if (input.procedimento_id) {
      const { data } = await supabase
        .from("procedimentos")
        .select("id, procedimento, duracao, valor")
        .eq("id", input.procedimento_id)
        .maybeSingle();
      dbProc = data;
    }
    if (!dbProc && input.procedimento) {
      const { data } = await supabase
        .from("procedimentos")
        .select("id, procedimento, duracao, valor")
        .ilike("procedimento", input.procedimento.trim())
        .maybeSingle();
      dbProc = data;
    }

    const matchedProc = PROCEDIMENTOS_CADASTRAIS.find(
      (p) => p.procedimento.toLowerCase().trim() === input.procedimento.toLowerCase().trim()
    );

    const duracaoHoras = dbProc?.duracao
      ? Number(dbProc.duracao)
      : matchedProc?.duracao
        ? Number(matchedProc.duracao)
        : 1;

    const dbProcedureValor =
      dbProc?.valor !== undefined && dbProc?.valor !== null && Number(dbProc.valor) > 0
        ? Number(dbProc.valor)
        : null;

    if (!isStaff && dbProcedureValor === null) {
      return {
        success: false,
        message: "Procedimento não encontrado na tabela oficial de valores da clínica.",
      };
    }

    const resolvedValorCobrado = isStaff
      ? (dbProcedureValor ?? (matchedProc?.valor ? Number(matchedProc.valor) : null))
      : dbProcedureValor;

    const resolvedProcedimentoId = dbProc?.id || input.procedimento_id || null;
    const resolvedProcedimentoNome = dbProc?.procedimento || input.procedimento;

    // Calcula horário fim com base na duração real do procedimento (suporte a slots de 30m)
    const calculated_horario_fim = calculateEndTime(
      input.horario_inicio,
      getDurationInMinutes(duracaoHoras)
    );
    const horario_fim = isStaff && input.horario_fim ? input.horario_fim : calculated_horario_fim;

    // 1. Validação dinâmica de disponibilidade real (expediente, feriados de Salvador-BA,
    //    liberações/bloqueios em agenda_disponibilidade, consultas ativas e Google Calendar)
    //    cobrindo toda a duração do procedimento (horario_inicio até horario_fim)
    const availabilityRes = await getTimeSlotsForDateAction(input.data, {
      bypassCache: true,
    });
    if (!availabilityRes.success) {
      return {
        success: false,
        message:
          availabilityRes.message ||
          "Não foi possível validar a disponibilidade para esta data.",
      };
    }

    const rangeValidation = validateSlotRangeAgainstAvailableSlots(
      availabilityRes.data || [],
      input.horario_inicio,
      horario_fim,
      availabilityRes.message
    );
    if (!rangeValidation.valid) {
      return {
        success: false,
        message:
          rangeValidation.message ||
          "Horário indisponível para o procedimento selecionado.",
      };
    }

    // 2. Defesa em profundidade: verificação de sobreposição de intervalo no Supabase
    const { data: dayAppointments } = await supabase
      .from("appointments")
      .select("id, horario_inicio, horario_fim")
      .eq("data", input.data)
      .neq("status", "Cancelado");

    const hasDbOverlap = (dayAppointments || []).some((apt) => {
      const aptStart = normalizeTimeHHMM(apt.horario_inicio) || apt.horario_inicio;
      const aptEnd = normalizeTimeHHMM(apt.horario_fim) || calculateEndTime(aptStart, 30);
      return hasOverlap(input.horario_inicio, horario_fim, aptStart, aptEnd);
    });

    if (hasDbOverlap) {
      return {
        success: false,
        message: `O intervalo ${input.horario_inicio} - ${horario_fim} já possui conflito com outro atendimento nesta data.`,
      };
    }

    let googleEventId: string | null = null;
    let googleHtmlLink: string | null = null;
    let syncedWithGoogle = false;

    const patientName = activePatient.nome || input.client_nome;
    const patientEmail = activePatient.email || input.client_email || "";
    const patientPhone = activePatient.telefone || input.client_telefone || "";

    // 4. Integração com a Google Calendar API (erros externos NUNCA impedem a inserção no Supabase)
    if (input.sync_google) {
      try {
        const gcalRes = await createGoogleCalendarEvent({
          patientName,
          patientEmail,
          patientPhone,
          procedimento: resolvedProcedimentoNome,
          procedimento_id: resolvedProcedimentoId,
          date: input.data,
          startTime: input.horario_inicio,
          endTime: horario_fim,
          observacoes: input.observacoes,
        });

        if (gcalRes) {
          googleEventId = gcalRes.eventId || null;
          googleHtmlLink = gcalRes.htmlLink || null;
          syncedWithGoogle = Boolean(gcalRes.synced);
        }
      } catch (gcalError) {
        console.warn("[createAppointmentAction] Falha externa ao sincronizar com Google Calendar (não-bloqueante):", gcalError);
        googleEventId = null;
        googleHtmlLink = null;
        syncedWithGoogle = false;
      }
    }

    // Se a sincronização não gerou link ou se sync_google for falso, gera o link de template de forma resiliente
    if (!googleHtmlLink) {
      try {
        googleHtmlLink = safeGenerateGoogleCalendarTemplateUrl({
          patientName,
          patientEmail,
          patientPhone,
          procedimento: resolvedProcedimentoNome,
          date: input.data,
          startTime: input.horario_inicio,
          endTime: horario_fim,
          observacoes: input.observacoes,
        });
      } catch (templateError) {
        console.warn("[createAppointmentAction] Falha não-bloqueante ao gerar link de template do Google Agenda:", templateError);
        googleHtmlLink = null;
      }
    }

    // Integridade financeira e de status:
    // Pacientes SEMPRE criam com status='Pendente', status_pagamento='Pendente',
    // valor_cobrado lido de procedimentos.valor e transacao_id ignorado.
    const resolvedStatus = isStaff ? "Confirmado" : "Pendente";
    const resolvedStatusPagamento = isStaff
      ? (input.status_pagamento || "Pendente")
      : "Pendente";

    const insertPayload: Record<string, unknown> = {
      client_id: resolvedClientId,
      data: input.data,
      horario_inicio: input.horario_inicio,
      horario_fim,
      procedimento: resolvedProcedimentoNome,
      procedimento_id: resolvedProcedimentoId,
      observacoes: input.observacoes || null,
      status: resolvedStatus,
      status_pagamento: resolvedStatusPagamento,
      metodo_pagamento: input.metodo_pagamento || "pix_manual",
      comprovante_url: validatedReceiptRef,
      valor_cobrado: resolvedValorCobrado,
      google_event_id: googleEventId,
      google_html_link: googleHtmlLink,
      synced_with_google: syncedWithGoogle,
    };

    // 5. Inserção definitiva na tabela appointments do Supabase
    const { data: inserted, error: insertError } = await supabase
      .from("appointments")
      .insert(insertPayload)
      .select(
        `
          id,
          client_id,
          data,
          horario_inicio,
          horario_fim,
          procedimento,
          procedimento_id,
          observacoes,
          status,
          status_pagamento,
          metodo_pagamento,
          comprovante_url,
          google_event_id,
          google_html_link,
          synced_with_google,
          created_at,
          updated_at,
          pacientes (
            id,
            nome,
            email,
            telefone
          )
        `
      )
      .single();

    if (insertError) {
      console.error("Erro Supabase createAppointmentAction:", insertError);
      return {
        success: false,
        message: `Erro ao gravar agendamento no Supabase: ${insertError.message}.`,
      };
    }

    const newAppointment = mapRowToAppointment(
      inserted as unknown as RawAppointmentRow,
      undefined,
      authCtx.isAdmin
    );

    // Dispara notificações administrativas em segundo plano (assíncrono / não-bloqueante)
    sendNewAppointmentAdminNotification({
      patientName: newAppointment.client_nome || patientName,
      patientEmail: newAppointment.client_email || patientEmail,
      patientPhone: newAppointment.client_telefone || patientPhone,
      data: input.data,
      horario_inicio: input.horario_inicio,
      horario_fim,
      procedimento: resolvedProcedimentoNome,
      valor: resolvedValorCobrado ?? undefined,
      observacoes: input.observacoes,
    }).catch((err) => {
      console.warn("[actions/appointment-actions] Notificação em 2º plano omitida:", err);
    });

    revalidatePath("/");
    revalidatePath("/appointments");
    revalidatePath("/disponibilidade");

    return {
      success: true,
      message: "Consulta agendada e persistida no Supabase com sucesso!",
      data: newAppointment,
    };
  } catch (error) {
    if (error instanceof AuthGuardError) {
      return { success: false, message: error.message };
    }
    console.error("Erro inesperado ao criar agendamento:", error);
    return {
      success: false,
      message: "Ocorreu um erro interno de conexão ao salvar o agendamento.",
    };
  }
}

/**
 * 4. CANCELAMENTO DE AGENDAMENTO NO SUPABASE E GOOGLE CALENDAR
 */
export async function cancelAppointmentAction(
  appointmentId: string
): Promise<ActionResponse<void>> {
  try {
    const authCtx = await requireStaff();
    const supabase = authCtx.supabase;

    // 1. Busca dados do agendamento para verificar existência e ID do evento Google
    const { data: current, error: getError } = await supabase
      .from("appointments")
      .select("id, status, google_event_id")
      .eq("id", appointmentId)
      .single();

    if (getError || !current) {
      return {
        success: false,
        message: "Agendamento não encontrado no banco de dados.",
      };
    }

    // 2. Antes de atualizar no banco, remove do Google Calendar se houver google_event_id
    if (current.google_event_id) {
      try {
        const googleRes = await deleteAppointmentFromGoogle(current.google_event_id);
        if (!googleRes.success) {
          console.warn(`[Google Calendar] Aviso ao excluir evento ${current.google_event_id} do Google Calendar:`, googleRes.message);
        }
      } catch (googleErr: any) {
        console.warn("[Google Calendar] Erro 404 ou falha de rede ao excluir evento do Google Calendar, prosseguindo com o cancelamento no Supabase:", googleErr);
      }
    }

    // 3. Atualiza o status para Cancelado diretamente no Supabase
    const { error: updateError } = await supabase
      .from("appointments")
      .update({
        status: "Cancelado",
        updated_at: new Date().toISOString(),
      })
      .eq("id", appointmentId);

    if (updateError) {
      console.error("Erro ao cancelar agendamento no Supabase:", updateError);
      return {
        success: false,
        message: `Falha ao cancelar agendamento: ${updateError.message}`,
      };
    }

    revalidatePath("/");

    return {
      success: true,
      message: "Agendamento cancelado com sucesso no Supabase.",
    };
  } catch (error) {
    if (error instanceof AuthGuardError) {
      return { success: false, message: error.message };
    }
    console.error("Erro inesperado ao cancelar agendamento:", error);
    return {
      success: false,
      message: "Falha de conexão ao cancelar o agendamento.",
    };
  }
}

/**
 * 5. ATUALIZAR HORÁRIO OU DADOS DO AGENDAMENTO NO SUPABASE E GOOGLE CALENDAR
 */
export async function updateAppointmentAction(
  appointmentId: string,
  updates: Partial<Pick<Appointment, "data" | "horario_inicio" | "procedimento" | "observacoes" | "status" | "anexos_clinicos" | "status_pagamento">>
): Promise<ActionResponse<Appointment>> {
  try {
    const authCtx = await requireAuth();
    const supabase = authCtx.supabase;
    const userRole = authCtx.role;
    const isStaff = authCtx.isStaff;

    if (!isStaff && updates.status === "Cancelado") {
      return {
        success: false,
        message: "Pacientes não têm permissão para cancelar agendamentos pelo portal. Favor entrar em contato diretamente com a clínica.",
      };
    }

    if (!isStaff && updates.status_pagamento !== undefined) {
      return {
        success: false,
        message: "Apenas a equipe da clínica pode alterar o status de pagamento.",
      };
    }

    // 1. Busca registro atual
    const { data: current, error: getError } = await supabase
      .from("appointments")
      .select(
        `
          id,
          client_id,
          data,
          horario_inicio,
          horario_fim,
          procedimento,
          procedimento_id,
          observacoes,
          status,
          anexos_clinicos,
          google_event_id,
          google_html_link,
          synced_with_google,
          created_at,
          updated_at,
          pacientes (
            id,
            nome,
            email,
            telefone
          )
        `
      )
      .eq("id", appointmentId)
      .single();

    if (getError || !current) {
      return {
        success: false,
        message: "Agendamento não encontrado no banco de dados.",
      };
    }

    // Anti-IDOR: paciente só pode atualizar agendamentos próprios
    await assertPatientAccess(current.client_id, supabase);

    const targetDate = updates.data || current.data;
    const targetStart = updates.horario_inicio || current.horario_inicio;

    // Validação estrita de antecedência mínima de 2 dias corridos apenas para pacientes ao reagendar (alteração de data)
    if (userRole === "paciente" && updates.data && updates.data !== current.data) {
      const todayStr = getTodaySaoPauloDateString();
      const partsToday = todayStr.split("-").map(Number);
      const partsTarget = updates.data.split("-").map(Number);

      const dToday = new Date(partsToday[0], partsToday[1] - 1, partsToday[2]);
      const dTarget = new Date(partsTarget[0], partsTarget[1] - 1, partsTarget[2]);

      const diffTime = dTarget.getTime() - dToday.getTime();
      const diffDays = Math.round(diffTime / (1000 * 60 * 60 * 24));

      if (diffDays < 2) {
        return {
          success: false,
          message: "Os agendamentos por pacientes devem ser feitos com no mínimo 2 dias de antecedência.",
        };
      }
    }

    const effectiveProcedimento = isStaff && updates.procedimento ? updates.procedimento : current.procedimento;

    let targetEnd = current.horario_fim;
    if (updates.horario_inicio || (isStaff && updates.procedimento)) {
      let dbProcDuracao: number | null = null;
      const { data: dbProc } = await supabase
        .from("procedimentos")
        .select("duracao")
        .ilike("procedimento", effectiveProcedimento.trim())
        .maybeSingle();

      if (dbProc?.duracao) {
        dbProcDuracao = Number(dbProc.duracao);
      }

      const matchedProc = PROCEDIMENTOS_CADASTRAIS.find(
        (p) => p.procedimento.toLowerCase().trim() === effectiveProcedimento.toLowerCase().trim()
      );
      const duracaoMinutos = getDurationInMinutes(dbProcDuracao ?? matchedProc?.duracao);

      const startSlot = updates.horario_inicio || current.horario_inicio;
      targetEnd = calculateEndTime(startSlot, duracaoMinutos);
    }

    // 2. Validação dinâmica de disponibilidade (expediente, feriados, bloqueios/liberações e Google Calendar)
    //    quando houver alteração de data, horário ou procedimento
    const isScheduleChanged =
      targetDate !== current.data ||
      targetStart !== current.horario_inicio ||
      targetEnd !== current.horario_fim;

    if (isScheduleChanged) {
      const availabilityRes = await getTimeSlotsForDateAction(targetDate, {
        excludeAppointmentId: appointmentId,
        excludeGoogleEventId: current.google_event_id,
        bypassCache: true,
      });

      if (!availabilityRes.success) {
        return {
          success: false,
          message:
            availabilityRes.message ||
            "Não foi possível validar a disponibilidade para a nova data/horário.",
        };
      }

      const rangeValidation = validateSlotRangeAgainstAvailableSlots(
        availabilityRes.data || [],
        targetStart,
        targetEnd,
        availabilityRes.message
      );
      if (!rangeValidation.valid) {
        return {
          success: false,
          message:
            rangeValidation.message ||
            `O horário ${targetStart} no dia ${targetDate} não está disponível.`,
        };
      }

      const { data: dayAppointments } = await supabase
        .from("appointments")
        .select("id, horario_inicio, horario_fim")
        .neq("id", appointmentId)
        .eq("data", targetDate)
        .neq("status", "Cancelado");

      const hasDbOverlap = (dayAppointments || []).some((apt) => {
        const aptStart = normalizeTimeHHMM(apt.horario_inicio) || apt.horario_inicio;
        const aptEnd = normalizeTimeHHMM(apt.horario_fim) || calculateEndTime(aptStart, 30);
        return hasOverlap(targetStart, targetEnd, aptStart, aptEnd);
      });

      if (hasDbOverlap) {
        return {
          success: false,
          message: `O horário ${targetStart} - ${targetEnd} no dia ${targetDate} já está ocupado.`,
        };
      }
    }

    // Allowlist estrita de campos atualizáveis (evita alteração de valores, transacao_id ou status_pagamento por paciente)
    const payloadToUpdate: Record<string, unknown> = {
      horario_fim: targetEnd,
      updated_at: new Date().toISOString(),
    };

    if (updates.data !== undefined) payloadToUpdate.data = updates.data;
    if (updates.horario_inicio !== undefined) payloadToUpdate.horario_inicio = updates.horario_inicio;
    if (updates.observacoes !== undefined) payloadToUpdate.observacoes = updates.observacoes;

    if (isStaff) {
      if (updates.procedimento !== undefined) payloadToUpdate.procedimento = updates.procedimento;
      if (updates.status !== undefined) payloadToUpdate.status = updates.status;
      if (updates.status_pagamento !== undefined) {
        payloadToUpdate.status_pagamento = updates.status_pagamento;
      }
    }

    if (updates.anexos_clinicos !== undefined) {
      const parsedAnexos = safeStorageArraySchema.safeParse(updates.anexos_clinicos);
      if (!parsedAnexos.success) {
        return {
          success: false,
          message:
            parsedAnexos.error.issues[0]?.message ||
            "URL ou caminho de anexo clínico inválido.",
        };
      }

      if (authCtx.isAdmin) {
        // Preserva fotos clínicas já anexadas e permite apenas documentos não-imagem pelo perfil administrador
        const existingImages = Array.isArray((current as any).anexos_clinicos)
          ? (current as any).anexos_clinicos.filter((u: string) => isImageAttachmentUrl(u))
          : [];
        const safeNonImageUpdates = parsedAnexos.data.filter(
          (u: string) => !isImageAttachmentUrl(u)
        );
        payloadToUpdate.anexos_clinicos = [...existingImages, ...safeNonImageUpdates];
      } else {
        payloadToUpdate.anexos_clinicos = parsedAnexos.data;
      }
    }

    // 3. Atualiza no Supabase
    const { data: updated, error: updateError } = await supabase
      .from("appointments")
      .update(payloadToUpdate)
      .eq("id", appointmentId)
      .select(
        `
          id,
          client_id,
          data,
          horario_inicio,
          horario_fim,
          procedimento,
          procedimento_id,
          observacoes,
          status,
          status_pagamento,
          metodo_pagamento,
          comprovante_url,
          google_event_id,
          google_html_link,
          synced_with_google,
          created_at,
          updated_at,
          pacientes (
            id,
            nome,
            email,
            telefone
          )
        `
      )
      .single();

    if (updateError) {
      console.error("Erro ao atualizar agendamento no Supabase:", updateError);
      return {
        success: false,
        message: `Falha ao atualizar agendamento: ${updateError.message}`,
      };
    }

    const mapped = mapRowToAppointment(
      updated as unknown as RawAppointmentRow,
      undefined,
      authCtx.isAdmin
    );

    // 4. Sincroniza atualização no Google Calendar se houver evento vinculado
    if (current.google_event_id) {
      try {
        const patientData = Array.isArray(current.pacientes)
          ? current.pacientes[0]
          : current.pacientes;

        const syncResult = await updateGoogleCalendarEvent(current.google_event_id, {
          patientName: patientData?.nome || "Paciente",
          patientEmail: patientData?.email || "",
          patientPhone: patientData?.telefone || "",
          procedimento: effectiveProcedimento,
          date: targetDate,
          startTime: targetStart,
          endTime: targetEnd,
          observacoes: updates.observacoes !== undefined ? updates.observacoes : current.observacoes,
        });

        // Atualiza o status de sincronização com base no resultado da API do Google Calendar
        if (syncResult && syncResult.synced !== current.synced_with_google) {
          console.log(`[Google Calendar Sync] Atualizando synced_with_google para ${syncResult.synced} no Supabase após alteração.`);
          await supabase
            .from("appointments")
            .update({ synced_with_google: syncResult.synced })
            .eq("id", appointmentId);

          // Atualiza a resposta de retorno para refletir o estado de sincronização correto
          mapped.synced_with_google = syncResult.synced;
        }
      } catch (syncErr) {
        console.warn("[updateAppointmentAction] Falha não-bloqueante na sincronização com o Google Calendar:", syncErr);
      }
    }

    revalidatePath("/");
    revalidatePath("/appointments");
    revalidatePath("/disponibilidade");

    return {
      success: true,
      message: "Agendamento atualizado com sucesso no Supabase.",
      data: mapped,
    };
  } catch (error) {
    if (error instanceof AuthGuardError) {
      return { success: false, message: error.message };
    }
    console.error("Erro inesperado ao atualizar agendamento:", error);
    return {
      success: false,
      message: "Falha ao atualizar o agendamento no banco de dados.",
    };
  }
}

/**
 * 6. INFORMAÇÕES DO STATUS DE INTEGRAÇÃO COM O GOOGLE CALENDAR
 */
export async function getCalendarIntegrationStatusAction() {
  const creds = getGoogleCalendarCredentials();
  return {
    isConfigured: creds.isConfigured,
    calendarId: creds.calendarId,
    hasApiKey: Boolean(creds.apiKey),
    hasClientId: Boolean(creds.clientId),
  };
}

/**
 * 7. LISTAGEM DINÂMICA DE PROCEDIMENTOS DO SUPABASE (COM FALLBACK SEGURO PARA MOCK LOCAL)
 */
import { PROCEDIMENTOS_CADASTRAIS, type Procedimento } from "@/lib/procedimentos-mock";

export async function getProcedimentosAction(): Promise<ActionResponse<Procedimento[]>> {
  try {
    const supabase = await createClient();
    if (!supabase) {
      console.warn("[getProcedimentosAction] Supabase não configurado. Retornando dados cadastrais mockados de contingência.");
      return {
        success: true,
        message: "Dados carregados da lista de contingência local.",
        data: PROCEDIMENTOS_CADASTRAIS,
      };
    }

    const { data, error } = await supabase
      .from("procedimentos")
      .select("*")
      .order("categoria", { ascending: true })
      .order("procedimento", { ascending: true });

    if (error) {
      console.warn(`[getProcedimentosAction] Erro ao buscar da tabela 'procedimentos' (${error.message}). Utilizando fallback cadastral.`);
      return {
        success: true,
        message: "Dados carregados da lista de contingência local.",
        data: PROCEDIMENTOS_CADASTRAIS,
      };
    }

    return {
      success: true,
      message: "Procedimentos carregados com sucesso do Supabase.",
      data: data as Procedimento[],
    };
  } catch (error) {
    console.warn("[getProcedimentosAction] Exceção na busca de procedimentos. Utilizando fallback cadastral:", error);
    return {
      success: true,
      message: "Dados carregados da lista de contingência local.",
      data: PROCEDIMENTOS_CADASTRAIS,
    };
  }
}

export async function updateAppointmentReceiptAction({
  appointmentId,
  receiptUrl,
}: {
  appointmentId: string;
  receiptUrl: string;
}) {
  try {
    const authCtx = await requireAuth();
    const supabase = authCtx.supabase;

    const parsedReceipt = safeStorageUrlOrPathSchema.safeParse(receiptUrl);
    if (!parsedReceipt.success) {
      return {
        success: false,
        message:
          parsedReceipt.error.issues[0]?.message ||
          "URL ou caminho do comprovante inválido.",
      };
    }

    const { data: apt, error: aptErr } = await supabase
      .from("appointments")
      .select("id, client_id")
      .eq("id", appointmentId)
      .maybeSingle();

    if (aptErr || !apt) {
      return { success: false, message: "Agendamento não encontrado." };
    }

    await assertPatientAccess(apt.client_id, supabase);

    const { error } = await supabase
      .from("appointments")
      .update({
        comprovante_url: parsedReceipt.data,
        status_pagamento: "Em Análise",
        updated_at: new Date().toISOString(),
      })
      .eq("id", appointmentId);

    if (error) return { success: false, message: error.message };
    revalidatePath("/agendamentos");
    return { success: true, message: "Recibo enviado com sucesso!" };
  } catch (err) {
    if (err instanceof AuthGuardError) {
      return { success: false, message: err.message };
    }
    return { success: false, message: "Erro ao atualizar comprovante do agendamento." };
  }
}

export async function addAppointmentAttachmentsAction({
  appointmentId,
  newAttachmentUrls,
}: {
  appointmentId: string;
  newAttachmentUrls: string[];
}) {
  try {
    const authCtx = await requireAuth();
    const supabase = authCtx.supabase;

    const parsedUrls = safeStorageArraySchema.safeParse(newAttachmentUrls);
    if (!parsedUrls.success) {
      return {
        success: false,
        message:
          parsedUrls.error.issues[0]?.message ||
          "URL ou caminho de anexo inválido.",
      };
    }

    // 1. Busca os anexos atuais e verifica posse
    const { data: current, error: fetchErr } = await supabase
      .from("appointments")
      .select("client_id, anexos_clinicos")
      .eq("id", appointmentId)
      .single();

    if (fetchErr || !current) {
      return { success: false, message: fetchErr?.message || "Agendamento não encontrado." };
    }

    await assertPatientAccess(current.client_id, supabase);

    const filteredAttachmentUrls = authCtx.isAdmin
      ? parsedUrls.data.filter((u) => !isImageAttachmentUrl(u))
      : parsedUrls.data;

    if (authCtx.isAdmin && filteredAttachmentUrls.length === 0 && parsedUrls.data.length > 0) {
      return {
        success: false,
        message: "Acesso às fotos de pacientes restrito ao profissional de saúde.",
      };
    }

    const currentList: string[] = current?.anexos_clinicos || [];
    if (currentList.length + filteredAttachmentUrls.length > 3) {
      return { success: false, message: "O limite máximo é de 3 arquivos por agendamento." };
    }

    const updatedList = [...currentList, ...filteredAttachmentUrls];

    const { error: updateErr } = await supabase
      .from("appointments")
      .update({
        anexos_clinicos: updatedList,
        updated_at: new Date().toISOString(),
      })
      .eq("id", appointmentId);

    if (updateErr) return { success: false, message: updateErr.message };

    revalidatePath("/paciente");
    revalidatePath("/agendamentos");
    return { success: true, data: updatedList, message: "Arquivos anexados com sucesso!" };
  } catch (err) {
    if (err instanceof AuthGuardError) {
      return { success: false, message: err.message };
    }
    return { success: false, message: "Erro ao anexar arquivos ao agendamento." };
  }
}

/**
 * 8. GERAÇÃO DINÂMICA DE CHECKOUT INFINITEPAY BASEADA NO PROCEDIMENTO
 */
export async function getInfinitePayCheckoutLinkAction(
  appointmentId: string
): Promise<ActionResponse<{ checkoutUrl: string; valor: number }>> {
  try {
    const authCtx = await requireAuth();
    const supabase = authCtx.supabase;

    const { data: appointment, error: appError } = await supabase
      .from("appointments")
      .select(`
        id,
        client_id,
        procedimento,
        procedimento_id,
        valor_cobrado,
        pacientes (
          nome,
          email,
          telefone
        )
      `)
      .eq("id", appointmentId)
      .single();

    if (appError || !appointment) {
      return { success: false, message: "Agendamento não encontrado no banco de dados." };
    }

    await assertPatientAccess(appointment.client_id, supabase);

    // Busca dinâmica do valor do procedimento vinculado
    let procedurePrice: number | null = null;

    if (appointment.valor_cobrado && Number(appointment.valor_cobrado) > 0) {
      procedurePrice = Number(appointment.valor_cobrado);
    } else {
      if (appointment.procedimento_id) {
        const { data: procById } = await supabase
          .from("procedimentos")
          .select("valor, procedimento")
          .eq("id", appointment.procedimento_id)
          .maybeSingle();

        if (procById?.valor && Number(procById.valor) > 0) {
          procedurePrice = Number(procById.valor);
        }
      }

      if (!procedurePrice && appointment.procedimento) {
        const { data: procByName } = await supabase
          .from("procedimentos")
          .select("valor, procedimento")
          .ilike("procedimento", appointment.procedimento.trim())
          .maybeSingle();

        if (procByName?.valor && Number(procByName.valor) > 0) {
          procedurePrice = Number(procByName.valor);
        }
      }

      if (!procedurePrice && appointment.procedimento) {
        const fallbackProc = PROCEDIMENTOS_CADASTRAIS.find(
          (p) => p.procedimento.toLowerCase().trim() === appointment.procedimento.toLowerCase().trim()
        );
        if (fallbackProc?.valor) {
          procedurePrice = Number(fallbackProc.valor);
        }
      }
    }

    const amountNumber = procedurePrice && procedurePrice > 0 ? procedurePrice : 200;
    const priceInCents = Math.round(amountNumber * 100);

    const handle = process.env.INFINITEPAY_HANDLE || "juliana-sena-rgl";
    const appUrl = process.env.NEXT_PUBLIC_APP_URL || "https://drajulianasena.vercel.app";

    const rawPhone = (appointment.pacientes as any)?.telefone || "";
    const cleanPhone = rawPhone.replace(/\D/g, "");
    const phoneWithCountry = cleanPhone.startsWith("55") ? cleanPhone : `55${cleanPhone}`;

    const payload = {
      handle,
      order_nsu: appointment.id,
      items: [
        {
          quantity: 1,
          price: priceInCents,
          description: appointment.procedimento || "Consulta / Procedimento Estético",
        },
      ],
      customer: {
        name: (appointment.pacientes as any)?.nome || "Paciente",
        email: (appointment.pacientes as any)?.email || undefined,
        phone_number: phoneWithCountry.length >= 10 ? phoneWithCountry : undefined,
      },
      redirect_url: `${appUrl}/paciente?payment_status=success&id=${appointment.id}`,
      webhook_url: `${appUrl}/api/webhooks/infinitepay`,
    };

    const response = await fetch("https://api.checkout.infinitepay.io/links", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    const data = await response.json();
    if (!response.ok || !data.url) {
      return { success: false, message: data.message || "Erro ao gerar checkout na InfinitePay." };
    }

    return {
      success: true,
      message: "Link de pagamento InfinitePay gerado com sucesso!",
      data: {
        checkoutUrl: data.url,
        valor: amountNumber,
      },
    };
  } catch (err: any) {
    console.error("[getInfinitePayCheckoutLinkAction] Erro:", err);
    return { success: false, message: err.message || "Erro interno ao gerar link de pagamento." };
  }
}

