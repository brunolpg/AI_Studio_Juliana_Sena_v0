import "server-only";
import { NextResponse } from "next/server";
import { AuthGuardError, requireStaff } from "@/lib/auth/guards";

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function jsonError(status: number, message: string) {
  return NextResponse.json({ success: false, message }, { status, headers: { "Cache-Control": "no-store" } });
}

/**
 * Receitas (baixar PDF / anexar assinada / notificar) são permitidas ao profissional de saúde e ao administrador.
 */
export async function denyUnlessStaff(): Promise<NextResponse | null> {
  try {
    await requireStaff();
    return null;
  } catch (err) {
    if (err instanceof AuthGuardError) {
      return jsonError(err.status, err.message);
    }
    return jsonError(401, "Sessão expirada. Faça login novamente.");
  }
}

