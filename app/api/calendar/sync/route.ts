import { NextResponse } from "next/server";
import { AuthGuardError, requireStaff } from "@/lib/auth/guards";
import { performFullSync } from "@/lib/google-calendar/calendar-sync-service";

export async function POST() {
  try {
    await requireStaff();
  } catch (err) {
    if (err instanceof AuthGuardError) {
      return NextResponse.json({ success: false, message: err.message }, { status: err.status });
    }
    return NextResponse.json({ success: false, message: "Não autorizado." }, { status: 401 });
  }

  try {
    const result = await performFullSync();
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      {
        success: false,
        sent: 0,
        imported: 0,
        errors: 1,
        message: (err as Error).message || "Erro interno na sincronização",
      },
      { status: 500 }
    );
  }
}
