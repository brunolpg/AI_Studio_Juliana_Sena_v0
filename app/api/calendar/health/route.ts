import { NextResponse } from "next/server";
import { AuthGuardError, requireAuth } from "@/lib/auth/guards";
import { getServiceAccountCalendar } from "@/lib/google-calendar/calendar-sync-service";

export async function GET() {
  let ctx: Awaited<ReturnType<typeof requireAuth>>;
  try {
    ctx = await requireAuth();
  } catch (err) {
    if (err instanceof AuthGuardError) {
      return NextResponse.json({ healthy: false, message: err.message }, { status: err.status });
    }
    return NextResponse.json({ healthy: false, message: "Usuário não autenticado." }, { status: 401 });
  }

  const userRole = ctx.role;
  const canManageCalendar = ctx.isStaff;

  const { calendar, calendarId, status, message } = getServiceAccountCalendar();
  if (!calendar) {
    return NextResponse.json({
      healthy: false,
      status,
      message,
      canManageCalendar,
      userRole,
    });
  }

  try {
    const meta = await calendar.calendars.get({ calendarId });
    const summary = meta.data.summary || "Agenda da Dra. Juliana";

    return NextResponse.json({
      healthy: true,
      status: "connected",
      calendarSummary: summary,
      timeZone: meta.data.timeZone || "America/Sao_Paulo",
      canManageCalendar,
      userRole,
      message: `Conectado à agenda ${summary}`,
    });
  } catch (err) {
    const code = (err as { code?: number }).code;
    const noAccess = code === 403 || code === 404;
    return NextResponse.json({
      healthy: false,
      status: noAccess ? "no_access" : "error",
      canManageCalendar,
      userRole,
      message: noAccess
        ? "A conta de serviço não tem acesso a esta agenda. Compartilhe a agenda com ela (permissão: Fazer alterações nos eventos) e confira o GOOGLE_CALENDAR_ID."
        : `Erro ao acessar a agenda: ${(err as Error).message}`,
    });
  }
}
