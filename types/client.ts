import { z } from "zod";
import { clientSchema, clientFilterSchema, GenderEnum, StatusEnum } from "@/lib/validations/client-schema";

/**
 * Tipos fundamentais inferidos a partir dos Enums do Zod
 */
export type Gender = z.infer<typeof GenderEnum>;
export type ClientStatus = z.infer<typeof StatusEnum>;

/**
 * 2. Tipagem TypeScript inferida diretamente do Zod para o formulário / payload de entrada
 */
export type ClientInput = z.infer<typeof clientSchema>;

/**
 * Tipagem de formulário bruto (antes da conversão/validação estrita)
 */
export type ClientFormRawValues = Omit<ClientInput, "idade"> & {
  idade: number | string;
};

type NullableClientFields =
  | "data_nascimento"
  | "idade"
  | "sexo"
  | "telefone"
  | "cpf"
  | "logradouro"
  | "numero"
  | "estado"
  | "cidade";

/**
 * Tipagem completa da entidade Cliente/Paciente persistida no banco de dados (Supabase PostgreSQL)
 * Contém colunas geradas pelo banco, campos opcionais para pré-cadastros e metadados de controle.
 */
export interface Client extends Omit<ClientInput, NullableClientFields> {
  id: string; // UUID v4 gerado pelo PostgreSQL
  user_id?: string | null; // Vínculo com auth.users / public.profiles
  cadastro_completo?: boolean; // Sincronizado por trigger no banco
  data_nascimento: string | null;
  idade: number | null;
  sexo: Gender | null;
  telefone: string | null;
  cpf: string | null;
  logradouro: string | null;
  numero: string | null;
  estado: string | null;
  cidade: string | null;
  foto_perfil?: string | null; // Foto de perfil em Base64 ou URL
  avatar_url?: string | null; // URL da foto de perfil vinculada
  created_at: string; // Timestamp ISO 8601 de criação
  updated_at: string; // Timestamp ISO 8601 atualizado via trigger
  deleted_at: string | null; // Timestamp de soft delete (NULL se ativo no sistema)
}

/**
 * Conta registrada em public.profiles (role = 'paciente') ainda sem linha em public.pacientes
 */
export interface PendingAccountProfile {
  id: string;
  nome: string;
  email: string;
  avatar_url?: string | null;
  created_at: string;
}

/**
 * Tipagem inferida para filtros de consulta e paginação
 */
export type ClientFilter = z.infer<typeof clientFilterSchema>;

/**
 * Estrutura padronizada para retornos paginados de listagem
 */
export interface PaginatedResult<T> {
  data: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  hasMore: boolean;
}

/**
 * Estrutura padronizada de resposta para Server Actions (Success / Error)
 */
export interface ActionResponse<T = void> {
  success: boolean;
  message?: string;
  data?: T;
  errors?: Record<string, string[]>;
}
