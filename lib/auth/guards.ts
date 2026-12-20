import "server-only";

import type { User as SupabaseAuthUser } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import type { UserRole } from "@/types/auth";

export type ServerSupabaseClient = NonNullable<
  Awaited<ReturnType<typeof createClient>>
>;

export interface ProfileRecord {
  id: string;
  nome?: string | null;
  role?: string | null;
  avatar_url?: string | null;
}

export interface AuthContext {
  supabase: ServerSupabaseClient;
  user: SupabaseAuthUser;
  profile: ProfileRecord | null;
  role: UserRole;
  patientId: string | null;
  isStaff: boolean;
  isAdmin: boolean;
}

export class AuthGuardError extends Error {
  readonly status: 401 | 403 | 500;
  readonly code: "UNAUTHENTICATED" | "FORBIDDEN" | "DB_UNAVAILABLE" | "INVALID_ID";

  constructor(
    message: string,
    status: 401 | 403 | 500,
    code: "UNAUTHENTICATED" | "FORBIDDEN" | "DB_UNAVAILABLE" | "INVALID_ID"
  ) {
    super(message);
    this.name = "AuthGuardError";
    this.status = status;
    this.code = code;
  }
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function normalizeProfileRole(rawRole: unknown): UserRole {
  const normalized = String(rawRole || "").toLowerCase().trim();
  if (normalized === "profissional") return "profissional";
  if (normalized === "administrador" || normalized === "admin") {
    return "administrador";
  }
  return "paciente";
}

export function isStaffRole(role: UserRole): boolean {
  return role === "profissional" || role === "administrador";
}

/**
 * Valida sessão real via supabase.auth.getUser() (nunca getSession()),
 * resolve role exclusivamente a partir de public.profiles.role e, para pacientes,
 * resolve patientId estritamente por pacientes.user_id = user.id AND deleted_at IS NULL.
 */
export async function requireAuth(
  existingSupabase?: ServerSupabaseClient | null
): Promise<AuthContext> {
  const supabase = existingSupabase ?? (await createClient());
  if (!supabase) {
    throw new AuthGuardError(
      "Banco de dados não disponível.",
      500,
      "DB_UNAVAILABLE"
    );
  }

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    throw new AuthGuardError(
      "Não autenticado. Faça login para continuar.",
      401,
      "UNAUTHENTICATED"
    );
  }

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("id, nome, role, avatar_url")
    .eq("id", user.id)
    .maybeSingle();

  if (profileError) {
    console.warn("[guards] Aviso ao consultar public.profiles:", profileError.message);
  }

  const role: UserRole = normalizeProfileRole(profile?.role);
  const isStaff = isStaffRole(role);
  const isAdmin = role === "administrador";

  let patientId: string | null = null;
  if (role === "paciente") {
    const { data: paciente } = await supabase
      .from("pacientes")
      .select("id")
      .eq("user_id", user.id)
      .is("deleted_at", null)
      .maybeSingle();

    patientId = paciente?.id ?? null;
  }

  return {
    supabase,
    user,
    profile: (profile as ProfileRecord | null) ?? null,
    role,
    patientId,
    isStaff,
    isAdmin,
  };
}

/**
 * Exige perfil de staff clínico/administrativo (profissional ou administrador).
 */
export async function requireStaff(
  existingSupabase?: ServerSupabaseClient | null
): Promise<AuthContext> {
  const ctx = await requireAuth(existingSupabase);
  if (!ctx.isStaff) {
    throw new AuthGuardError(
      "Acesso restrito ao profissional de saúde ou administrador.",
      403,
      "FORBIDDEN"
    );
  }
  return ctx;
}

/**
 * Exige perfil estritamente administrador.
 */
export async function requireAdmin(
  existingSupabase?: ServerSupabaseClient | null
): Promise<AuthContext> {
  const ctx = await requireAuth(existingSupabase);
  if (!ctx.isAdmin) {
    throw new AuthGuardError(
      "Acesso restrito ao administrador.",
      403,
      "FORBIDDEN"
    );
  }
  return ctx;
}

/**
 * Permite acesso se o usuário for staff OU se for paciente acessando seu próprio registro.
 */
export async function assertPatientAccess(
  targetPatientId: string,
  existingSupabase?: ServerSupabaseClient | null
): Promise<AuthContext> {
  const cleanId = String(targetPatientId || "").trim();
  if (!cleanId || !UUID_REGEX.test(cleanId)) {
    throw new AuthGuardError(
      "Identificador do paciente inválido.",
      403,
      "INVALID_ID"
    );
  }

  const ctx = await requireAuth(existingSupabase);
  if (ctx.isStaff) {
    return ctx;
  }

  if (ctx.role === "paciente" && ctx.patientId && ctx.patientId === cleanId) {
    return ctx;
  }

  throw new AuthGuardError(
    "Acesso negado ao prontuário ou dados deste paciente.",
    403,
    "FORBIDDEN"
  );
}
