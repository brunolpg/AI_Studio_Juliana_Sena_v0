"use server";

import { revalidatePath } from "next/cache";
import { AuthGuardError, requireAuth, requireStaff, type ServerSupabaseClient } from "@/lib/auth/guards";
import { clientSchema, clientFilterSchema } from "@/lib/validations/client-schema";
import { calculateAge } from "@/lib/brazil-data";
import type {
  Client,
  ClientInput,
  ClientFilter,
  PaginatedResult,
  PendingAccountProfile,
  ActionResponse,
} from "@/types/client";

/**
 * Normaliza erros do Zod em um mapa chave/valor amigável
 */
function formatZodErrors(errors: unknown): Record<string, string[]> {
  if (typeof errors === "object" && errors !== null && "issues" in errors) {
    const issues = (errors as { issues: Array<{ path: (string | number)[]; message: string }> }).issues;
    const formatted: Record<string, string[]> = {};
    for (const issue of issues) {
      const key = issue.path[0] ? String(issue.path[0]) : "geral";
      if (!formatted[key]) {
        formatted[key] = [];
      }
      formatted[key].push(issue.message);
    }
    return formatted;
  }
  return { geral: ["Erro de validação nos dados fornecidos."] };
}

const PATIENT_LIST_COLUMNS = `
  id,
  user_id,
  cadastro_completo,
  nome,
  data_nascimento,
  idade,
  email,
  sexo,
  telefone,
  cpf,
  cep,
  logradouro,
  numero,
  complemento,
  estado,
  cidade,
  profissao,
  status,
  observacoes,
  created_at,
  updated_at,
  deleted_at
`;

const PATIENT_SELECTOR_COLUMNS = `
  id,
  user_id,
  cadastro_completo,
  nome,
  data_nascimento,
  idade,
  email,
  sexo,
  telefone,
  cpf,
  cep,
  logradouro,
  numero,
  complemento,
  estado,
  cidade,
  profissao,
  status,
  observacoes,
  created_at,
  updated_at,
  deleted_at
`;



function sanitizePostgrestSearch(raw: string): string {
  return raw
    .trim()
    .replace(/[%_(),]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function formatSupabasePatientError(error: { code?: string; message?: string; hint?: string }, context: string): string {
  const code = error.code || "";
  const msg = error.message || "Erro desconhecido";
  const isRlsOrPermission =
    code === "42501" ||
    code === "PGRST301" ||
    /row-level security|permission denied|insufficient_privilege|not allowed|jwt/i.test(msg);

  if (isRlsOrPermission) {
    return `Permissão/RLS negada ao ${context} (${code || "RLS"}): ${msg}. Verifique as políticas SELECT de public.pacientes para o perfil profissional/administrador.`;
  }

  return `Erro ao ${context}: ${msg}${code ? ` (${code})` : ""}`;
}

async function resolveStaffClientContext(): Promise<
  | {
      authorized: true;
      db: ServerSupabaseClient;
      isAdminRole: boolean;
    }
  | { authorized: false; message: string }
> {
  try {
    const ctx = await requireStaff();
    return {
      authorized: true,
      db: ctx.supabase,
      isAdminRole: ctx.isAdmin,
    };
  } catch (err) {
    if (err instanceof AuthGuardError) {
      return { authorized: false, message: err.message };
    }
    return { authorized: false, message: "Não foi possível validar sua sessão." };
  }
}

async function enrichPatientsWithProfileAvatars(
  db: ServerSupabaseClient,
  rows: Client[],
  isAdminRole: boolean
): Promise<Client[]> {
  if (isAdminRole || rows.length === 0) {
    return rows.map((c) => ({
      ...c,
      avatar_url: null,
      foto_perfil: null,
    }));
  }

  const emails = Array.from(
    new Set(rows.map((c) => c.email?.toLowerCase().trim()).filter((e): e is string => Boolean(e)))
  );

  const profilesMap = new Map<string, string>();
  if (emails.length > 0) {
    try {
      const { data: profiles } = await db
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
    } catch (profErr) {
      console.warn("Falha ao buscar avatar_url em profiles:", profErr);
    }
  }

  return rows.map((c) => {
    const email = (c.email || "").toLowerCase().trim();
    const avatar = c.avatar_url || profilesMap.get(email) || null;
    return {
      ...c,
      avatar_url: avatar,
      foto_perfil: undefined,
    };
  });
}

/**
 * 1. LISTAGEM COM BUSCA EM TEMPO REAL, FILTROS POR STATUS E PAGINAÇÃO
 */
export async function getClientsAction(
  rawFilters: Partial<ClientFilter>
): Promise<ActionResponse<PaginatedResult<Client>>> {
  try {
    const filterParsed = clientFilterSchema.safeParse(rawFilters);
    if (!filterParsed.success) {
      return {
        success: false,
        message: "Filtros inválidos",
        errors: formatZodErrors(filterParsed.error),
      };
    }

    const auth = await resolveStaffClientContext();
    if (!auth.authorized) {
      return {
        success: false,
        message: auth.message,
      };
    }

    const { db, isAdminRole } = auth;
    const { search, status, page, pageSize, sortBy, sortOrder } = filterParsed.data;

    let query = db.from("pacientes").select(PATIENT_LIST_COLUMNS, { count: "exact" });

    // Filtro de Soft Delete e Status (sempre deleted_at IS NULL exceto na Lixeira)
    if (status === "excluidos") {
      query = query.not("deleted_at", "is", null);
    } else if (status === "incompletos") {
      query = query.is("deleted_at", null).eq("cadastro_completo", false);
    } else {
      query = query.is("deleted_at", null);
      if (status === "Ativo" || status === "Inativo") {
        query = query.eq("status", status);
      }
    }

    // Busca textual em tempo real (Nome, CPF, E-mail ou Cidade)
    const sanitizedTerm = sanitizePostgrestSearch(search || "");
    if (sanitizedTerm.length > 0) {
      query = query.or(
        `nome.ilike.%${sanitizedTerm}%,cpf.ilike.%${sanitizedTerm}%,email.ilike.%${sanitizedTerm}%,cidade.ilike.%${sanitizedTerm}%`
      );
    }

    // Ordenação e paginação
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;
    query = query.order(sortBy, { ascending: sortOrder === "asc" }).range(from, to);

    const { data, error, count } = await query;

    if (error) {
      console.error("Erro Supabase getClientsAction:", error);
      return {
        success: false,
        message: formatSupabasePatientError(error, "listar pacientes"),
      };
    }

    const total = count ?? 0;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const clientRows = (data as unknown as Client[]) || [];
    const enrichedClients = await enrichPatientsWithProfileAvatars(db, clientRows, isAdminRole);

    return {
      success: true,
      data: {
        data: enrichedClients,
        total,
        page,
        pageSize,
        totalPages,
        hasMore: page < totalPages,
      },
    };
  } catch (error) {
    console.error("Erro inesperado em getClientsAction:", error);
    return {
      success: false,
      message: `Ocorreu um erro interno ao listar pacientes: ${(error as Error).message}`,
    };
  }
}

/**
 * 1B. LISTAGEM ENXUTA DE PACIENTES ATIVOS PARA SELETOR DE PRONTUÁRIOS
 * Sem select("*") e sem carregar blobs base64 de foto_perfil.
 */
export async function getActivePatientsForSelectorAction(): Promise<ActionResponse<Client[]>> {
  try {
    const auth = await resolveStaffClientContext();
    if (!auth.authorized) {
      return {
        success: false,
        message: auth.message,
      };
    }

    const { db, isAdminRole } = auth;

    const { data, error } = await db
      .from("pacientes")
      .select(PATIENT_SELECTOR_COLUMNS)
      .is("deleted_at", null)
      .order("nome", { ascending: true });

    if (error) {
      console.error("Erro Supabase getActivePatientsForSelectorAction:", error);
      return {
        success: false,
        message: formatSupabasePatientError(error, "carregar lista de pacientes para prontuários"),
      };
    }

    const rows = (data as unknown as Client[]) || [];
    const enriched = await enrichPatientsWithProfileAvatars(db, rows, isAdminRole);

    return {
      success: true,
      data: enriched,
    };
  } catch (error) {
    console.error("Erro inesperado em getActivePatientsForSelectorAction:", error);
    return {
      success: false,
      message: `Falha ao carregar lista de pacientes: ${(error as Error).message}`,
    };
  }
}

/**
 * 2. BUSCA POR ID (inclui foto_perfil sob demanda para edição no perfil profissional)
 */
export async function getClientByIdAction(id: string): Promise<ActionResponse<Client>> {
  try {
    const auth = await resolveStaffClientContext();
    if (!auth.authorized) {
      return {
        success: false,
        message: auth.message,
      };
    }

    const { db, isAdminRole } = auth;
    const columns = isAdminRole
      ? PATIENT_LIST_COLUMNS
      : `${PATIENT_LIST_COLUMNS}, foto_perfil`;

    const { data, error } = await db
      .from("pacientes")
      .select(columns)
      .eq("id", id)
      .is("deleted_at", null)
      .single();

    if (error) {
      console.error("Erro Supabase getClientByIdAction:", error);
      return {
        success: false,
        message: formatSupabasePatientError(error, "buscar dados do paciente"),
      };
    }

    if (!data) {
      return {
        success: false,
        message: "Cliente/Paciente não encontrado no banco de dados.",
      };
    }

    const clientData = data as unknown as Client;

    return {
      success: true,
      data: isAdminRole
        ? { ...clientData, avatar_url: null, foto_perfil: null }
        : clientData,
    };
  } catch (error) {
    return {
      success: false,
      message: `Erro ao buscar paciente: ${(error as Error).message}`,
    };
  }
}

/**
 * 3. CRIAÇÃO DE PACIENTE COM VALIDAÇÃO ZOD E CÁLCULO SEGURO DE IDADE
 */
export async function createClientAction(
  rawInput: unknown
): Promise<ActionResponse<Client>> {
  try {
    // 0. Verificação de autorização baseada em sessão JWT (profissional ou administrador)
    const auth = await resolveStaffClientContext();
    if (!auth.authorized) {
      return {
        success: false,
        message: auth.message,
      };
    }

    // 1. Validação estrita dos dados recebidos via Zod
    const validationResult = clientSchema.safeParse(rawInput);
    if (!validationResult.success) {
      return {
        success: false,
        message: "Por favor, corrija os erros no formulário antes de salvar.",
        errors: formatZodErrors(validationResult.error),
      };
    }

    const validData: ClientInput = validationResult.data;

    // 2. Garantia de integridade no servidor: recalcula a idade a partir da data de nascimento
    const calculatedAge = calculateAge(validData.data_nascimento);
    if (calculatedAge === null) {
      return {
        success: false,
        message: "Data de nascimento inválida.",
        errors: { data_nascimento: ["Não foi possível calcular a idade do paciente."] },
      };
    }
    validData.idade = calculatedAge;

    const { db, isAdminRole } = auth;

    // Verifica duplicidade de CPF ativo
    const { data: existingCpf } = await db
      .from("pacientes")
      .select("id")
      .eq("cpf", validData.cpf)
      .is("deleted_at", null)
      .maybeSingle();

    if (existingCpf) {
      return {
        success: false,
        message: "Já existe um paciente ativo cadastrado com este CPF.",
        errors: { cpf: ["Este CPF já está registrado para outro paciente ativo."] },
      };
    }

    const insertPayload = isAdminRole
      ? { ...validData, foto_perfil: null, deleted_at: null }
      : { ...validData, foto_perfil: validData.foto_perfil ?? null, deleted_at: null };

    const { data, error } = await db
      .from("pacientes")
      .insert([insertPayload])
      .select(PATIENT_LIST_COLUMNS)
      .single();

    if (error) {
      console.error("Erro Supabase createClient:", error);
      return {
        success: false,
        message: formatSupabasePatientError(error, "salvar paciente"),
      };
    }

    revalidatePath("/");
    const createdClient = data as unknown as Client;
    return {
      success: true,
      message: "Paciente cadastrado com sucesso!",
      data: isAdminRole
        ? { ...createdClient, avatar_url: null, foto_perfil: null }
        : createdClient,
    };
  } catch (error) {
    console.error("Erro em createClientAction:", error);
    return {
      success: false,
      message: `Erro interno do servidor: ${(error as Error).message}`,
    };
  }
}

/**
 * 4. ATUALIZAÇÃO DE PACIENTE (EDIÇÃO COMPLETA)
 */
export async function updateClientAction(
  id: string,
  rawInput: unknown
): Promise<ActionResponse<Client>> {
  try {
    if (!id) {
      return { success: false, message: "ID do paciente é obrigatório." };
    }

    // 0. Verificação de autorização baseada em sessão JWT (profissional ou administrador)
    const auth = await resolveStaffClientContext();
    if (!auth.authorized) {
      return {
        success: false,
        message: auth.message,
      };
    }

    // Validação Zod
    const validationResult = clientSchema.safeParse(rawInput);
    if (!validationResult.success) {
      return {
        success: false,
        message: "Verifique os erros nos campos informados.",
        errors: formatZodErrors(validationResult.error),
      };
    }

    const validData: ClientInput = validationResult.data;

    // Recalcula idade no servidor
    const calculatedAge = calculateAge(validData.data_nascimento);
    if (calculatedAge === null) {
      return {
        success: false,
        message: "Data de nascimento inválida.",
        errors: { data_nascimento: ["Não foi possível calcular a idade."] },
      };
    }
    validData.idade = calculatedAge;

    const { db, isAdminRole } = auth;

    // Verifica duplicidade de CPF com outro paciente ativo
    const { data: existingCpf } = await db
      .from("pacientes")
      .select("id")
      .eq("cpf", validData.cpf)
      .neq("id", id)
      .is("deleted_at", null)
      .maybeSingle();

    if (existingCpf) {
      return {
        success: false,
        message: "Este CPF já está cadastrado para outro paciente.",
        errors: { cpf: ["CPF já em uso por outro cadastro."] },
      };
    }

    const { foto_perfil, ...validDataWithoutPhoto } = validData;
    const shouldUpdatePhoto = !isAdminRole && foto_perfil !== undefined;
    const updatePayload = shouldUpdatePhoto
      ? { ...validDataWithoutPhoto, foto_perfil, updated_at: new Date().toISOString() }
      : { ...validDataWithoutPhoto, updated_at: new Date().toISOString() };

    const { data, error } = await db
      .from("pacientes")
      .update(updatePayload)
      .eq("id", id)
      .is("deleted_at", null)
      .select(PATIENT_LIST_COLUMNS)
      .single();

    if (error) {
      return {
        success: false,
        message: formatSupabasePatientError(error, "atualizar paciente"),
      };
    }

    revalidatePath("/");
    const updatedClient = data as unknown as Client;
    return {
      success: true,
      message: "Dados do paciente atualizados com sucesso!",
      data: isAdminRole
        ? { ...updatedClient, avatar_url: null, foto_perfil: null }
        : updatedClient,
    };
  } catch (error) {
    return {
      success: false,
      message: `Erro ao atualizar paciente: ${(error as Error).message}`,
    };
  }
}

/**
 * 5. EXCLUSÃO LÓGICA (SOFT DELETE)
 * Atualiza o campo deleted_at com a data/hora atual e inativa o status,
 * preservando o histórico de dados e auditoria no PostgreSQL.
 */
export async function softDeleteClientAction(id: string): Promise<ActionResponse<void>> {
  try {
    if (!id) {
      return { success: false, message: "ID do paciente é obrigatório." };
    }

    const auth = await resolveStaffClientContext();
    if (!auth.authorized) {
      return {
        success: false,
        message: auth.message,
      };
    }

    const now = new Date().toISOString();
    const { error } = await auth.db
      .from("pacientes")
      .update({
        deleted_at: now,
        status: "Inativo",
        updated_at: now,
      })
      .eq("id", id)
      .is("deleted_at", null);

    if (error) {
      return {
        success: false,
        message: formatSupabasePatientError(error, "inativar paciente"),
      };
    }

    revalidatePath("/");
    return {
      success: true,
      message: "Paciente movido para a lixeira com sucesso!",
    };
  } catch (error) {
    return {
      success: false,
      message: `Falha na exclusão lógica: ${(error as Error).message}`,
    };
  }
}

/**
 * 6. RESTAURAÇÃO DE PACIENTE EXCLUÍDO
 */
export async function restoreClientAction(id: string): Promise<ActionResponse<void>> {
  try {
    const auth = await resolveStaffClientContext();
    if (!auth.authorized) {
      return {
        success: false,
        message: auth.message,
      };
    }

    const now = new Date().toISOString();
    const { error } = await auth.db
      .from("pacientes")
      .update({
        deleted_at: null,
        status: "Ativo",
        updated_at: now,
      })
      .eq("id", id);

    if (error) {
      return {
        success: false,
        message: formatSupabasePatientError(error, "restaurar paciente"),
      };
    }

    revalidatePath("/");
    return {
      success: true,
      message: "Paciente restaurado com sucesso!",
    };
  } catch (error) {
    return {
      success: false,
      message: `Erro ao restaurar: ${(error as Error).message}`,
    };
  }
}

/**
 * 7. EXCLUSÃO DEFINITIVA (HARD DELETE)
 */
export async function permanentDeleteClientAction(id: string): Promise<ActionResponse<void>> {
  try {
    const auth = await resolveStaffClientContext();
    if (!auth.authorized) {
      return {
        success: false,
        message: auth.message,
      };
    }

    const { error } = await auth.db.from("pacientes").delete().eq("id", id);
    if (error) {
      return {
        success: false,
        message: formatSupabasePatientError(error, "excluir paciente permanentemente"),
      };
    }

    revalidatePath("/");
    return {
      success: true,
      message: "Registro excluído permanentemente do banco de dados.",
    };
  } catch (error) {
    return {
      success: false,
      message: `Erro ao excluir permanentemente: ${(error as Error).message}`,
    };
  }
}

/**
 * 8. CONTAS DE PACIENTES SEM FICHA EM public.pacientes (REDE DE SEGURANÇA PARA STAFF)
 */
export async function getPendingAccountProfilesAction(): Promise<
  ActionResponse<PendingAccountProfile[]>
> {
  try {
    const auth = await resolveStaffClientContext();
    if (!auth.authorized) {
      return {
        success: false,
        message: auth.message,
      };
    }

    const { db, isAdminRole } = auth;

    const [profilesRes, patientsRes] = await Promise.all([
      db
        .from("profiles")
        .select("id, nome, email, avatar_url, created_at")
        .eq("role", "paciente")
        .order("created_at", { ascending: false }),
      db
        .from("pacientes")
        .select("user_id, email")
        .is("deleted_at", null),
    ]);

    if (profilesRes.error) {
      console.error("Erro Supabase getPendingAccountProfilesAction (profiles):", profilesRes.error);
      return {
        success: false,
        message: formatSupabasePatientError(profilesRes.error, "consultar contas de pacientes"),
      };
    }

    if (patientsRes.error) {
      console.error("Erro Supabase getPendingAccountProfilesAction (pacientes):", patientsRes.error);
      return {
        success: false,
        message: formatSupabasePatientError(patientsRes.error, "cruzar fichas de pacientes"),
      };
    }

    const existingUserIds = new Set<string>();
    const existingEmails = new Set<string>();

    for (const row of patientsRes.data ?? []) {
      if (row.user_id) {
        existingUserIds.add(String(row.user_id));
      }
      if (row.email) {
        existingEmails.add(String(row.email).toLowerCase().trim());
      }
    }

    const pendingProfiles: PendingAccountProfile[] = [];
    for (const pr of profilesRes.data ?? []) {
      const normalizedEmail = String(pr.email || "").toLowerCase().trim();
      const hasById = existingUserIds.has(String(pr.id));
      const hasByEmail = normalizedEmail.length > 0 && existingEmails.has(normalizedEmail);

      if (!hasById && !hasByEmail) {
        pendingProfiles.push({
          id: String(pr.id),
          nome: String(pr.nome || normalizedEmail.split("@")[0] || "Paciente"),
          email: normalizedEmail,
          avatar_url: isAdminRole ? null : (pr.avatar_url ?? null),
          created_at: String(pr.created_at || new Date().toISOString()),
        });
      }
    }

    return {
      success: true,
      data: pendingProfiles,
    };
  } catch (error) {
    console.error("Erro inesperado em getPendingAccountProfilesAction:", error);
    return {
      success: false,
      message: "Não foi possível verificar contas pendentes de ficha.",
    };
  }
}

export interface OwnPatientProfileResult {
  patient: Client | null;
  profile: {
    id: string;
    nome: string;
    email: string;
    avatar_url: string | null;
  };
}

/**
 * 9. PORTAL DO PACIENTE: CONSULTA A PRÓPRIA FICHA CADASTRAL (EXIGE APENAS requireAuth)
 */
export async function getOwnPatientProfileAction(): Promise<
  ActionResponse<OwnPatientProfileResult>
> {
  try {
    const ctx = await requireAuth();
    const { supabase: db, user, profile } = ctx;

    const fallbackEmail = (user.email || "").toLowerCase().trim();
    const fallbackName = String(
      profile?.nome ||
        user.user_metadata?.nome ||
        user.user_metadata?.full_name ||
        user.user_metadata?.name ||
        ""
    ).trim();

    const { data, error } = await db
      .from("pacientes")
      .select(`${PATIENT_LIST_COLUMNS}, foto_perfil`)
      .eq("user_id", user.id)
      .is("deleted_at", null)
      .maybeSingle();

    if (error) {
      console.error("Erro Supabase getOwnPatientProfileAction:", error);
      return {
        success: false,
        message: "Não foi possível consultar sua ficha cadastral.",
      };
    }

    const patient = (data as unknown as Client | null) ?? null;

    return {
      success: true,
      data: {
        patient,
        profile: {
          id: user.id,
          nome: fallbackName || patient?.nome || "",
          email: fallbackEmail || patient?.email || "",
          avatar_url: profile?.avatar_url ?? null,
        },
      },
    };
  } catch (error) {
    if (error instanceof AuthGuardError) {
      return { success: false, message: error.message };
    }
    console.error("Erro inesperado em getOwnPatientProfileAction:", error);
    return {
      success: false,
      message: "Não foi possível carregar os dados do seu perfil.",
    };
  }
}

/**
 * 10. PORTAL DO PACIENTE: COMPLETA OU CRIA A PRÓPRIA FICHA CADASTRAL (EXIGE APENAS requireAuth)
 */
export async function completeOwnPatientProfileAction(
  rawInput: unknown
): Promise<ActionResponse<Client>> {
  try {
    const ctx = await requireAuth();
    const { supabase: db, user } = ctx;

    const authenticatedEmail = (user.email || "").toLowerCase().trim();
    if (!authenticatedEmail) {
      return {
        success: false,
        message: "Sua conta autenticada não possui um e-mail válido vinculado.",
      };
    }

    if (typeof rawInput !== "object" || rawInput === null) {
      return {
        success: false,
        message: "Dados cadastrais inválidos.",
      };
    }

    const rawRecord = rawInput as Record<string, unknown>;
    const rawBirthDate = typeof rawRecord.data_nascimento === "string" ? rawRecord.data_nascimento : "";
    const preCalculatedAge = calculateAge(rawBirthDate);

    // Força e-mail da conta autenticada e impede manipulação de status/role/user_id
    const sanitizedInput = {
      ...rawRecord,
      email: authenticatedEmail,
      idade: preCalculatedAge ?? rawRecord.idade,
      status: "Ativo" as const,
    };

    const validationResult = clientSchema.safeParse(sanitizedInput);
    if (!validationResult.success) {
      return {
        success: false,
        message: "Por favor, revise e corrija os campos obrigatórios antes de continuar.",
        errors: formatZodErrors(validationResult.error),
      };
    }

    const validData: ClientInput = validationResult.data;

    // Recalcula idade estritamente no servidor
    const calculatedAge = calculateAge(validData.data_nascimento);
    if (calculatedAge === null) {
      return {
        success: false,
        message: "Data de nascimento inválida.",
        errors: { data_nascimento: ["Não foi possível calcular a idade a partir da data informada."] },
      };
    }
    validData.idade = calculatedAge;

    // Verifica se já existe pré-cadastro para o próprio usuário autenticado
    const { data: ownExisting, error: ownLookupError } = await db
      .from("pacientes")
      .select("id, user_id")
      .eq("user_id", user.id)
      .is("deleted_at", null)
      .maybeSingle();

    if (ownLookupError) {
      console.error("Erro ao verificar pré-cadastro em completeOwnPatientProfileAction:", ownLookupError);
      return {
        success: false,
        message: "Não foi possível verificar seu cadastro atual. Tente novamente.",
      };
    }

    // Verifica duplicidade de CPF ativo desconsiderando o próprio user_id
    const { data: existingCpfRows } = await db
      .from("pacientes")
      .select("id, user_id")
      .eq("cpf", validData.cpf)
      .is("deleted_at", null);

    const conflictingCpf = (existingCpfRows ?? []).find(
      (row) => row.user_id !== user.id
    );

    if (conflictingCpf) {
      return {
        success: false,
        message: "Já existe um paciente ativo cadastrado com este CPF.",
        errors: { cpf: ["Este CPF já está registrado para outro paciente ativo."] },
      };
    }

    const now = new Date().toISOString();
    let savedRow: unknown = null;
    let saveError: { code?: string; message?: string; hint?: string } | null = null;

    if (ownExisting?.id) {
      // Atualiza pré-cadastro existente preservando e-mail da conta autenticada e sem alterar role ou status
      const updatePayload = {
        nome: validData.nome,
        data_nascimento: validData.data_nascimento,
        idade: validData.idade,
        email: authenticatedEmail,
        sexo: validData.sexo,
        telefone: validData.telefone,
        cpf: validData.cpf,
        cep: validData.cep ?? null,
        logradouro: validData.logradouro,
        numero: validData.numero,
        complemento: validData.complemento ?? null,
        estado: validData.estado,
        cidade: validData.cidade,
        profissao: validData.profissao ?? null,
        observacoes: validData.observacoes ?? null,
        updated_at: now,
      };

      const { data, error } = await db
        .from("pacientes")
        .update(updatePayload)
        .eq("id", ownExisting.id)
        .eq("user_id", user.id)
        .is("deleted_at", null)
        .select(`${PATIENT_LIST_COLUMNS}, foto_perfil`)
        .single();

      savedRow = data;
      saveError = error;
    } else {
      // Insere nova ficha vinculada ao usuário autenticado
      const insertPayload = {
        user_id: user.id,
        nome: validData.nome,
        data_nascimento: validData.data_nascimento,
        idade: validData.idade,
        email: authenticatedEmail,
        sexo: validData.sexo,
        telefone: validData.telefone,
        cpf: validData.cpf,
        cep: validData.cep ?? null,
        logradouro: validData.logradouro,
        numero: validData.numero,
        complemento: validData.complemento ?? null,
        estado: validData.estado,
        cidade: validData.cidade,
        profissao: validData.profissao ?? null,
        observacoes: validData.observacoes ?? null,
        status: "Ativo" as const,
        origem_cadastro: "site",
        deleted_at: null,
        foto_perfil: validData.foto_perfil ?? null,
      };

      const { data, error } = await db
        .from("pacientes")
        .insert([insertPayload])
        .select(`${PATIENT_LIST_COLUMNS}, foto_perfil`)
        .single();

      savedRow = data;
      saveError = error;
    }

    if (saveError) {
      console.error("Erro Supabase completeOwnPatientProfileAction:", saveError);
      if (saveError.code === "23505" && /cpf/i.test(saveError.message || "")) {
        return {
          success: false,
          message: "Já existe um paciente ativo cadastrado com este CPF.",
          errors: { cpf: ["Este CPF já está registrado para outro paciente ativo."] },
        };
      }
      return {
        success: false,
        message: "Não foi possível salvar seus dados cadastrais. Verifique as informações e tente novamente.",
      };
    }

    revalidatePath("/");
    revalidatePath("/patients");

    return {
      success: true,
      message: "Cadastro concluído com sucesso! Seus agendamentos foram liberados.",
      data: savedRow as Client,
    };
  } catch (error) {
    if (error instanceof AuthGuardError) {
      return { success: false, message: error.message };
    }
    console.error("Erro inesperado em completeOwnPatientProfileAction:", error);
    return {
      success: false,
      message: "Ocorreu um erro interno ao salvar seu cadastro.",
    };
  }
}
