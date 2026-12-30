import "server-only";
import type { AppointmentInput } from "@/types/appointment";
import crypto from "crypto";
import { decryptGoogleToken, encryptGoogleToken } from "@/lib/security/token-crypto";

export interface GoogleCalendarApiEvent {
  id: string;
  summary: string;
  status?: string;
  start: { dateTime?: string; date?: string };
  end: { dateTime?: string; date?: string };
  htmlLink?: string;
  extendedProperties?: {
    private?: Record<string, string>;
  };
  startTimeLocal?: string;
  endTimeLocal?: string;
}

import {
  buildGoogleCalendarAddEventUrl,
  generateGoogleCalendarTemplateUrl,
  type AppointmentCalendarSource,
  type GoogleCalendarEventInput,
} from "./calendar-url";

export {
  buildGoogleCalendarAddEventUrl,
  generateGoogleCalendarTemplateUrl,
  type AppointmentCalendarSource,
  type GoogleCalendarEventInput,
};

export interface GoogleCalendarEventResult {
  success: boolean;
  eventId: string | null;
  htmlLink: string | null;
  synced: boolean;
  isFallback: boolean;
  message: string;
}

export function getGoogleCalendarCredentials() {
  const calendarId = process.env.GOOGLE_CALENDAR_ID || process.env.NEXT_PUBLIC_GOOGLE_CALENDAR_ID || "";
  const apiKey = process.env.GOOGLE_CALENDAR_API_KEY || process.env.NEXT_PUBLIC_GOOGLE_CALENDAR_API_KEY || "";
  const clientId = process.env.GOOGLE_CLIENT_ID || process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID || "";
  const refreshToken = process.env.GOOGLE_REFRESH_TOKEN || "";
  const serviceAccountEmail = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL || "";
  const privateKey = process.env.GOOGLE_PRIVATE_KEY || "";

  return {
    calendarId,
    apiKey,
    clientId,
    refreshToken,
    serviceAccountEmail,
    privateKey,
    isConfigured: Boolean(calendarId && (apiKey || clientId || (serviceAccountEmail && privateKey))),
  };
}

function toIsoDateTime(dateStr: string, timeStr: string): string {
  return `${dateStr}T${timeStr}:00-03:00`;
}

function formatToBrasiliaTime(dateTimeStr?: string, dateStr?: string, defaultTime: string = "00:00"): string {
  if (dateTimeStr) {
    try {
      const date = new Date(dateTimeStr);
      const formatter = new Intl.DateTimeFormat("pt-BR", {
        timeZone: "America/Sao_Paulo",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      });
      const formatted = formatter.format(date);
      return formatted.startsWith("24:") ? `00:${formatted.slice(3)}` : formatted;
    } catch (e) {
      console.error("Error formatting date-time:", e);
    }
  }
  return defaultTime;
}

function formatToBrasiliaDate(dateTimeStr?: string): string | null {
  if (!dateTimeStr) return null;
  try {
    const date = new Date(dateTimeStr);
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Sao_Paulo",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(date);
  } catch {
    return null;
  }
}


async function refreshGoogleOAuthToken(refreshToken: string): Promise<string | null> {
  try {
    const clientId = process.env.GOOGLE_CLIENT_ID || process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
    if (!clientId || !clientSecret) {
      console.warn("[Google Calendar] Falha ao renovar token OAuth: GOOGLE_CLIENT_ID ou GOOGLE_CLIENT_SECRET ausentes.");
      return null;
    }

    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        grant_type: "refresh_token",
      }),
    });
    if (res.ok) {
      const data = await res.json();
      return data.access_token || null;
    }
    const errText = await res.text().catch(() => res.statusText);
    console.error(`[Google Calendar] Falha na renovação do refresh token: ${res.status}. Motivo: ${errText}`);
    return null;
  } catch (err) {
    console.error("[Google Calendar] Erro ao renovar token OAuth:", err);
    return null;
  }
}

/**
 * Gera um token de acesso para a conta de serviço Google assinado com RSA-SHA256
 */
async function getServiceAccountToken(email: string, privateKey: string): Promise<string | null> {
  try {
    const formattedKey = privateKey.replace(/\\n/g, "\n").replace(/^"|"$/g, "");
    
    // Header
    const header = {
      alg: "RS256",
      typ: "JWT"
    };
    
    // Claim set
    const now = Math.floor(Date.now() / 1000);
    const claimSet = {
      iss: email,
      scope: "https://www.googleapis.com/auth/calendar",
      aud: "https://oauth2.googleapis.com/token",
      exp: now + 3600,
      iat: now
    };
    
    const base64UrlEncode = (str: string) => {
      return Buffer.from(str)
        .toString("base64")
        .replace(/=/g, "")
        .replace(/\+/g, "-")
        .replace(/\//g, "_");
    };
    
    const encodedHeader = base64UrlEncode(JSON.stringify(header));
    const encodedClaimSet = base64UrlEncode(JSON.stringify(claimSet));
    
    const signatureInput = `${encodedHeader}.${encodedClaimSet}`;
    
    const signer = crypto.createSign("RSA-SHA256");
    signer.update(signatureInput);
    const signature = signer.sign(formattedKey, "base64")
      .replace(/=/g, "")
      .replace(/\+/g, "-")
      .replace(/\//g, "_");
      
    const jwt = `${signatureInput}.${signature}`;
    
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion: jwt
      })
    });
    
    if (res.ok) {
      const data = await res.json();
      return data.access_token || null;
    } else {
      const errorText = await res.text().catch(() => res.statusText);
      console.error("[Google Calendar] Falha na troca do token de Conta de Serviço:", res.status, errorText);
      return null;
    }
  } catch (err) {
    console.error("[Google Calendar] Exceção na geração do token da Conta de Serviço:", err);
    return null;
  }
}

/**
 * Obtém um token de acesso ativo (por Conta de Serviço ou Refresh Token OAuth)
 */
export async function getGoogleCalendarAccessToken(): Promise<string | null> {
  const creds = getGoogleCalendarCredentials();
  
  if (creds.serviceAccountEmail && creds.privateKey) {
    console.log("[Google Calendar] Usando conta de serviço para autenticação...");
    return await getServiceAccountToken(creds.serviceAccountEmail, creds.privateKey);
  }
  
  if (creds.refreshToken) {
    console.log("[Google Calendar] Usando refresh token para autenticação...");
    return await refreshGoogleOAuthToken(creds.refreshToken);
  }

  // Consulta tokens OAuth na tabela google_tokens do Supabase
  try {
    const { createClient } = await import("@/lib/supabase/server");
    const supabase = await createClient();
    if (supabase) {
      const { data: tokenRow } = await supabase
        .from("google_tokens")
        .select("user_id, access_token, refresh_token, expiry_date, calendar_id")
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (tokenRow) {
        const decryptedAccess = decryptGoogleToken(tokenRow.access_token);
        const decryptedRefresh = decryptGoogleToken(tokenRow.refresh_token);

        // Migração transparente de registros legados em texto claro para AES-256-GCM
        if (
          (decryptedAccess.isLegacyPlaintext || decryptedRefresh.isLegacyPlaintext) &&
          tokenRow.user_id
        ) {
          const migratePayload: Record<string, string> = {
            updated_at: new Date().toISOString(),
          };
          if (decryptedAccess.plaintext) {
            migratePayload.access_token = encryptGoogleToken(decryptedAccess.plaintext);
          }
          if (decryptedRefresh.plaintext) {
            migratePayload.refresh_token = encryptGoogleToken(decryptedRefresh.plaintext);
          }
          await supabase
            .from("google_tokens")
            .update(migratePayload)
            .eq("user_id", tokenRow.user_id);
        }

        if (
          decryptedAccess.plaintext &&
          tokenRow.expiry_date &&
          Number(tokenRow.expiry_date) > Date.now() + 60000
        ) {
          return decryptedAccess.plaintext;
        }
        if (decryptedRefresh.plaintext) {
          const refreshed = await refreshGoogleOAuthToken(decryptedRefresh.plaintext);
          if (refreshed) {
            if (tokenRow.user_id) {
              await supabase
                .from("google_tokens")
                .update({
                  access_token: encryptGoogleToken(refreshed),
                  expiry_date: Date.now() + 3600 * 1000,
                  updated_at: new Date().toISOString(),
                })
                .eq("user_id", tokenRow.user_id);
            }
            return refreshed;
          }
        }
      }
    }
  } catch (err) {
    console.warn("[Google Calendar] Aviso ao consultar google_tokens:", err);
  }
  
  return null;
}

export async function listGoogleCalendarEventsForDate(
  dateStr: string,
  bypassCache = false
): Promise<{ events: GoogleCalendarApiEvent[]; isConfigured: boolean; fetchOk?: boolean }> {
  const creds = getGoogleCalendarCredentials();
  const accessToken = await getGoogleCalendarAccessToken();
  const calendarId = creds.calendarId || "primary";

  if (!creds.isConfigured && !accessToken) {
    return { events: [], isConfigured: false, fetchOk: false };
  }
  try {
    const timeMin = `${dateStr}T00:00:00-03:00`;
    const timeMax = `${dateStr}T23:59:59-03:00`;
    const fetchCacheOptions: RequestInit & { next?: { revalidate: number } } = bypassCache
      ? { cache: "no-store" }
      : { next: { revalidate: 30 } };

    let res: Response;

    if (accessToken) {
      const url = new URL(
        `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`
      );
      url.searchParams.set("timeMin", timeMin);
      url.searchParams.set("timeMax", timeMax);
      url.searchParams.set("singleEvents", "true");
      url.searchParams.set("orderBy", "startTime");

      res = await fetch(url.toString(), {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        ...fetchCacheOptions,
      });
    } else {
      const url = new URL(
        `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(creds.calendarId)}/events`
      );
      url.searchParams.set("key", creds.apiKey);
      url.searchParams.set("timeMin", timeMin);
      url.searchParams.set("timeMax", timeMax);
      url.searchParams.set("singleEvents", "true");
      url.searchParams.set("orderBy", "startTime");

      res = await fetch(url.toString(), {
        method: "GET",
        headers: { "Content-Type": "application/json" },
        ...fetchCacheOptions,
      });
    }

    if (!res.ok) {
      const errorText = await res.text().catch(() => res.statusText);
      console.warn(`[Google Calendar] Falha na consulta de eventos (Status ${res.status}): ${errorText}`);
      return { events: [], isConfigured: true, fetchOk: false };
    }
    const data = await res.json();
    const items: GoogleCalendarApiEvent[] = data.items || [];

    const processedEvents = items
      .filter((evt) => {
        if (evt.status === "cancelled") return false;
        // Evita vazamento de eventos dia-inteiro do dia seguinte devido à diferença UTC/-03:00
        if (evt.start?.date && !evt.start?.dateTime) {
          const startsOnOrBefore = evt.start.date <= dateStr;
          const endsAfter = !evt.end?.date || evt.end.date > dateStr;
          return startsOnOrBefore && endsAfter;
        }
        return true;
      })
      .map((evt) => {
        let startTimeLocal = "00:00";
        let endTimeLocal = "23:59";

        if (evt.start?.dateTime) {
          const startDateSp = formatToBrasiliaDate(evt.start.dateTime);
          startTimeLocal =
            startDateSp && startDateSp < dateStr
              ? "00:00"
              : formatToBrasiliaTime(evt.start.dateTime, undefined, "00:00");
        } else if (evt.start?.date) {
          startTimeLocal = "00:00";
        }

        if (evt.end?.dateTime) {
          const endDateSp = formatToBrasiliaDate(evt.end.dateTime);
          endTimeLocal =
            endDateSp && endDateSp > dateStr
              ? "23:59"
              : formatToBrasiliaTime(evt.end.dateTime, undefined, "23:59");
        } else if (evt.end?.date) {
          endTimeLocal = "23:59";
        }

        return {
          ...evt,
          startTimeLocal,
          endTimeLocal,
        };
      })
      .filter((evt) => {
        // Ignora eventos que encerraram exatamente à meia-noite (00:00) do dia alvo vindos do dia anterior
        if (evt.start?.dateTime && evt.end?.dateTime) {
          const startDateSp = formatToBrasiliaDate(evt.start.dateTime);
          const endDateSp = formatToBrasiliaDate(evt.end.dateTime);
          if (startDateSp && startDateSp < dateStr && endDateSp === dateStr && evt.endTimeLocal === "00:00") {
            return false;
          }
          if (startDateSp && startDateSp > dateStr) {
            return false;
          }
          if (endDateSp && endDateSp < dateStr) {
            return false;
          }
        }
        return true;
      });

    return { events: processedEvents, isConfigured: true, fetchOk: true };
  } catch (error) {
    console.error("[Google Calendar] Erro ao consultar eventos:", error);
    return { events: [], isConfigured: true, fetchOk: false };
  }
}

export async function listGoogleCalendarEventsForRange(
  startDateStr: string,
  endDateStr: string,
  bypassCache = false
): Promise<{ events: GoogleCalendarApiEvent[]; isConfigured: boolean; fetchOk?: boolean }> {
  const creds = getGoogleCalendarCredentials();
  const accessToken = await getGoogleCalendarAccessToken();
  const calendarId = creds.calendarId || "primary";

  if (!creds.isConfigured && !accessToken) {
    return { events: [], isConfigured: false, fetchOk: false };
  }

  try {
    const timeMin = `${startDateStr}T00:00:00-03:00`;
    const timeMax = `${endDateStr}T23:59:59-03:00`;
    const fetchCacheOptions: RequestInit & { next?: { revalidate: number } } = bypassCache
      ? { cache: "no-store" }
      : { next: { revalidate: 30 } };

    const allItems: GoogleCalendarApiEvent[] = [];
    let pageToken: string | undefined;
    let pageCount = 0;

    do {
      const targetCalendarId = accessToken ? calendarId : creds.calendarId;
      const url = new URL(
        `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(targetCalendarId)}/events`
      );
      if (!accessToken) {
        url.searchParams.set("key", creds.apiKey);
      }
      url.searchParams.set("timeMin", timeMin);
      url.searchParams.set("timeMax", timeMax);
      url.searchParams.set("singleEvents", "true");
      url.searchParams.set("orderBy", "startTime");
      url.searchParams.set("maxResults", "2500");
      if (pageToken) {
        url.searchParams.set("pageToken", pageToken);
      }

      const res = await fetch(url.toString(), {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        },
        ...fetchCacheOptions,
      });

      if (!res.ok) {
        const errorText = await res.text().catch(() => res.statusText);
        console.warn(`[Google Calendar] Falha na consulta em lote (Status ${res.status}): ${errorText}`);
        return { events: [], isConfigured: true, fetchOk: false };
      }

      const data = await res.json();
      const items: GoogleCalendarApiEvent[] = data.items || [];
      allItems.push(...items);
      pageToken = data.nextPageToken || undefined;
      pageCount++;
    } while (pageToken && pageCount < 5);

    const processedEvents = allItems
      .filter((evt) => evt.status !== "cancelled")
      .map((evt) => {
        const startTimeLocal = evt.start?.dateTime
          ? formatToBrasiliaTime(evt.start.dateTime, undefined, "00:00")
          : "00:00";
        const endTimeLocal = evt.end?.dateTime
          ? formatToBrasiliaTime(evt.end.dateTime, undefined, "23:59")
          : "23:59";

        return {
          ...evt,
          startTimeLocal,
          endTimeLocal,
        };
      });

    return { events: processedEvents, isConfigured: true, fetchOk: true };
  } catch (error) {
    console.error("[Google Calendar] Erro ao consultar eventos em lote:", error);
    return { events: [], isConfigured: true, fetchOk: false };
  }
}

export interface GoogleCalendarBlockEventInput {
  date: string; // YYYY-MM-DD
  startTime: string; // HH:MM
  endTime: string; // HH:MM
  motivo?: string | null;
  isFullDay?: boolean;
}

export async function createGoogleCalendarBlockEvent(
  input: GoogleCalendarBlockEventInput
): Promise<GoogleCalendarEventResult> {
  const creds = getGoogleCalendarCredentials();
  const accessToken = await getGoogleCalendarAccessToken();
  const calendarId = creds.calendarId || "primary";

  if (!creds.isConfigured && !accessToken) {
    return {
      success: true,
      eventId: null,
      htmlLink: null,
      synced: false,
      isFallback: true,
      message: "Bloqueio salvo localmente. Google Calendar não configurado.",
    };
  }

  try {
    const trimmedMotivo = input.motivo?.trim();
    const summary = trimmedMotivo
      ? `[Bloqueio] ${trimmedMotivo}`
      : "[Bloqueio] Agenda Indisponível";
    const description = trimmedMotivo
      ? `Bloqueio de agenda registrado pela clínica.\nMotivo: ${trimmedMotivo}`
      : "Bloqueio de agenda registrado pela clínica.";

    const eventPayload = {
      summary,
      description,
      start: {
        dateTime: toIsoDateTime(input.date, input.startTime),
        timeZone: "America/Sao_Paulo",
      },
      end: {
        dateTime: toIsoDateTime(input.date, input.endTime),
        timeZone: "America/Sao_Paulo",
      },
      extendedProperties: {
        private: {
          clinicaBlock: "true",
          blockScope: input.isFullDay ? "day" : "slot",
        },
      },
    };

    const targetCalendarId = accessToken ? calendarId : creds.calendarId;
    let url = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(
      targetCalendarId
    )}/events`;
    if (!accessToken) {
      url += `?key=${creds.apiKey}`;
    }

    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: JSON.stringify(eventPayload),
    });

    if (res.ok) {
      const data = await res.json();
      if (data && data.id) {
        return {
          success: true,
          eventId: data.id,
          htmlLink: data.htmlLink || null,
          synced: true,
          isFallback: false,
          message: "Bloqueio sincronizado com sucesso no Google Calendar.",
        };
      }
    }

    const errorDetails = await res.text().catch(() => res.statusText);
    console.error(`[Google Calendar] Falha ao criar bloqueio (Status ${res.status}): ${errorDetails}`);
    return {
      success: false,
      eventId: null,
      htmlLink: null,
      synced: false,
      isFallback: true,
      message: `Falha na API do Google Calendar (Status ${res.status}): ${errorDetails}`,
    };
  } catch (error) {
    console.error("[Google Calendar] Exceção ao criar evento de bloqueio:", error);
    return {
      success: false,
      eventId: null,
      htmlLink: null,
      synced: false,
      isFallback: true,
      message: `Erro ao criar bloqueio no Google Calendar: ${(error as Error).message}`,
    };
  }
}

/**
 * Criação de evento na Google Calendar API.
 * Correção crítica: synced é TRUE APENAS se a API retornar status 200/201 E um event.id válido.
 * Se houver falha, erro de rede ou token expirado, synced permanece FALSE e o erro é registrado detalhadamente.
 */
export async function createGoogleCalendarEvent(
  input: GoogleCalendarEventInput
): Promise<GoogleCalendarEventResult> {
  const creds = getGoogleCalendarCredentials();
  let directLink: string | null = null;
  try {
    directLink = generateGoogleCalendarTemplateUrl(input);
  } catch (urlErr) {
    console.warn("[Google Calendar] Falha não-bloqueante ao gerar directLink de template:", urlErr);
  }

  if (!creds.isConfigured) {
    console.warn("[Google Calendar] API não configurada. Sincronização automática não realizada (synced: false).");
    return {
      success: true,
      eventId: null,
      htmlLink: directLink,
      synced: false,
      isFallback: true,
      message: "Agendamento registrado. Google Calendar não configurado para sincronização automática.",
    };
  }

  try {
    const summary = `Consulta: ${input.procedimento} - ${input.patientName}`;
    const description = [
      `Paciente: ${input.patientName}`,
      `Telefone: ${input.patientPhone || "Não informado"}`,
      `E-mail: ${input.patientEmail || "Não informado"}`,
      `Procedimento: ${input.procedimento}`,
      input.observacoes ? `Observações: ${input.observacoes}` : "",
    ]
      .filter(Boolean)
      .join("\n");

    const eventPayload: any = {
      summary,
      description,
      start: {
        dateTime: toIsoDateTime(input.date, input.startTime),
        timeZone: "America/Sao_Paulo",
      },
      end: {
        dateTime: toIsoDateTime(input.date, input.endTime),
        timeZone: "America/Sao_Paulo",
      },
    };

    // Obter token de acesso válido (Service Account ou Refresh Token OAuth)
    const accessToken = await getGoogleCalendarAccessToken();
    
    let url = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(
      creds.calendarId
    )}/events`;
    if (!accessToken) {
      url += `?key=${creds.apiKey}`;
    }

    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: JSON.stringify(eventPayload),
    });

    if (res.ok) {
      const data = await res.json();
      if (data && data.id) {
        console.log(`[Google Calendar] Evento criado com sucesso. ID: ${data.id}`);
        return {
          success: true,
          eventId: data.id,
          htmlLink: data.htmlLink || directLink,
          synced: true, // Confirmado sucesso na API
          isFallback: false,
          message: "Evento sincronizado com sucesso na Google Calendar API.",
        };
      }
    }

    const errorDetails = await res.text().catch(() => res.statusText);
    console.error(`[Google Calendar] FALHA NA SINCRONIZAÇÃO. Status: ${res.status}. Motivo: ${errorDetails}`);
    return {
      success: false,
      eventId: null,
      htmlLink: directLink,
      synced: false, // Mantido estritamente false na falha
      isFallback: true,
      message: `Falha na API do Google Calendar (Status ${res.status}): ${errorDetails}`,
    };
  } catch (error) {
    console.error("[Google Calendar] EXCEÇÃO CRÍTICA AO CRIAR EVENTO:", error);
    return {
      success: false,
      eventId: null,
      htmlLink: directLink,
      synced: false, // Mantido estritamente false na exceção
      isFallback: true,
      message: `Erro de rede ou exceção ao sincronizar: ${(error as Error).message}`,
    };
  }
}

export async function deleteGoogleCalendarEvent(eventId: string): Promise<boolean> {
  const creds = getGoogleCalendarCredentials();
  if (!eventId || eventId.startsWith("cal_")) {
    return true;
  }
  const accessToken = await getGoogleCalendarAccessToken();
  if (!creds.isConfigured && !accessToken) {
    return true;
  }
  try {
    const calendarId = creds.calendarId || "primary";
    let res: Response;

    if (accessToken) {
      const url = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(
        calendarId
      )}/events/${encodeURIComponent(eventId)}`;
      res = await fetch(url, {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      });
    } else {
      const url = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(
        creds.calendarId
      )}/events/${encodeURIComponent(eventId)}?key=${creds.apiKey}`;
      res = await fetch(url, { method: "DELETE" });
    }

    if (!res.ok && res.status !== 404 && res.status !== 410) {
      const errorText = await res.text().catch(() => res.statusText);
      console.warn(`[Google Calendar] Falha ao excluir evento no Google Agenda (Status ${res.status}): ${errorText}`);
    }
    return res.ok || res.status === 404 || res.status === 410;
  } catch (error) {
    console.warn("[Google Calendar] Exceção ao excluir evento no Google Agenda:", error);
    return false;
  }
}

export async function updateGoogleCalendarEvent(
  eventId: string,
  input: GoogleCalendarEventInput
): Promise<GoogleCalendarEventResult> {
  const creds = getGoogleCalendarCredentials();
  let directLink: string | null = null;
  try {
    directLink = generateGoogleCalendarTemplateUrl(input);
  } catch (urlErr) {
    console.warn("[Google Calendar] Falha não-bloqueante ao gerar directLink de template em update:", urlErr);
  }

  if (!creds.isConfigured || !eventId || eventId.startsWith("cal_")) {
    return {
      success: true,
      eventId: eventId || null,
      htmlLink: directLink,
      synced: false,
      isFallback: true,
      message: "Atualização registrada sem sincronização automática com API.",
    };
  }

  try {
    const summary = `Consulta: ${input.procedimento} - ${input.patientName}`;
    const description = [
      `Paciente: ${input.patientName}`,
      `Telefone: ${input.patientPhone || "Não informado"}`,
      `E-mail: ${input.patientEmail || "Não informado"}`,
      `Procedimento: ${input.procedimento}`,
      input.observacoes ? `Observações: ${input.observacoes}` : "",
    ]
      .filter(Boolean)
      .join("\n");

    const eventPayload: any = {
      summary,
      description,
      start: {
        dateTime: toIsoDateTime(input.date, input.startTime),
        timeZone: "America/Sao_Paulo",
      },
      end: {
        dateTime: toIsoDateTime(input.date, input.endTime),
        timeZone: "America/Sao_Paulo",
      },
    };

    const accessToken = await getGoogleCalendarAccessToken();
    let url = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(
      creds.calendarId
    )}/events/${encodeURIComponent(eventId)}`;
    if (!accessToken) {
      url += `?key=${creds.apiKey}`;
    }

    const res = await fetch(url, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: JSON.stringify(eventPayload),
    });

    if (res.ok) {
      const data = await res.json();
      if (data && data.id) {
        return {
          success: true,
          eventId: data.id,
          htmlLink: data.htmlLink || directLink,
          synced: true,
          isFallback: false,
          message: "Evento atualizado com sucesso no Google Agenda.",
        };
      }
    }

    const errorDetails = await res.text().catch(() => res.statusText);
    console.error(`[Google Calendar] FALHA NA ATUALIZAÇÃO DO EVENTO. Status: ${res.status}. Motivo: ${errorDetails}`);
    return {
      success: false,
      eventId,
      htmlLink: directLink,
      synced: false,
      isFallback: true,
      message: `Falha ao atualizar no Google Calendar: ${errorDetails}`,
    };
  } catch (error) {
    console.error("[Google Calendar] EXCEÇÃO AO ATUALIZAR EVENTO:", error);
    return {
      success: false,
      eventId,
      htmlLink: directLink,
      synced: false,
      isFallback: true,
      message: `Erro ao atualizar evento: ${(error as Error).message}`,
    };
  }
}
