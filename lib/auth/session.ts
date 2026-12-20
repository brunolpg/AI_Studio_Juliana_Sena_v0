import "server-only";

import {
  AuthGuardError,
  assertPatientAccess,
  requireAuth as requireAuthContext,
  requireStaff,
  type AuthContext,
  type ServerSupabaseClient,
} from "@/lib/auth/guards";
import type { User, UserRole } from "@/types/auth";

export const SESSION_COOKIE_NAME = "sb-auth-token";

function getRoleLabel(role: UserRole | string): string {
  const normalized = String(role || "").toLowerCase().trim();
  switch (normalized) {
    case "administrador":
    case "admin":
      return "Administrador(a)";
    case "profissional":
      return "Profissional";
    case "paciente":
    default:
      return "Paciente";
  }
}

export async function setSessionCookie(_token: string): Promise<void> {
  // Gerenciado nativamente pelo Supabase Auth
}

export async function removeSessionCookie(): Promise<void> {
  // Gerenciado nativamente pelo Supabase Auth
}

function mapContextToSessionUser(ctx: AuthContext): User {
  const name =
    ctx.profile?.nome ||
    ctx.user.user_metadata?.full_name ||
    ctx.user.user_metadata?.nome ||
    ctx.user.email?.split("@")[0] ||
    "Usuário";

  return {
    id: ctx.user.id,
    name,
    email: ctx.user.email || "",
    role: ctx.role,
    roleLabel: getRoleLabel(ctx.role),
    avatar: ctx.profile?.avatar_url || ctx.user.user_metadata?.avatar_url,
    created_at: ctx.user.created_at,
    profile: ctx.profile
      ? {
          id: ctx.profile.id,
          nome: ctx.profile.nome ?? name,
          role: ctx.role,
          avatar_url: ctx.profile.avatar_url ?? undefined,
        }
      : {
          id: ctx.user.id,
          nome: name,
          role: ctx.role,
          avatar_url: ctx.user.user_metadata?.avatar_url,
        },
  };
}

export async function getSession(
  existingSupabase?: ServerSupabaseClient | null
): Promise<User | null> {
  try {
    const ctx = await requireAuthContext(existingSupabase);
    return mapContextToSessionUser(ctx);
  } catch {
    return null;
  }
}

export const PROFISSIONAL_ONLY_ERROR =
  "Acesso restrito ao profissional de saúde ou administrador.";

export async function requireAuth(): Promise<User> {
  const ctx = await requireAuthContext();
  return mapContextToSessionUser(ctx);
}

export async function requireProfissionalAccess(): Promise<
  | { authorized: true; user: User; supabase: ServerSupabaseClient }
  | { authorized: false; message: string }
> {
  try {
    const ctx = await requireStaff();
    return {
      authorized: true,
      user: mapContextToSessionUser(ctx),
      supabase: ctx.supabase,
    };
  } catch (err) {
    if (err instanceof AuthGuardError) {
      return { authorized: false, message: err.message };
    }
    return { authorized: false, message: PROFISSIONAL_ONLY_ERROR };
  }
}

export async function verifyProfissionalOrOwnPaciente(pacienteId: string): Promise<
  | {
      authorized: true;
      user: User;
      isProfissional: boolean;
      supabase: ServerSupabaseClient;
    }
  | { authorized: false; message: string }
> {
  try {
    const ctx = await assertPatientAccess(pacienteId);
    return {
      authorized: true,
      user: mapContextToSessionUser(ctx),
      isProfissional: ctx.isStaff,
      supabase: ctx.supabase,
    };
  } catch (err) {
    if (err instanceof AuthGuardError) {
      return { authorized: false, message: err.message };
    }
    return { authorized: false, message: PROFISSIONAL_ONLY_ERROR };
  }
}

