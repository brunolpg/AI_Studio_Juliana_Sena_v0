import { z } from "zod";
import {
  safeOptionalStorageUrlOrPathSchema,
  safeStorageArraySchema,
} from "@/lib/validations/storage-url";

/**
 * Schema Zod para agendamentos:
 * - Validação estrita de formato de data (AAAA-MM-DD) e horário (HH:MM)
 * - Regras dinâmicas de expediente, feriados (Salvador-BA), bloqueios e liberações
 *   são validadas no servidor via agenda_disponibilidade + Google Calendar.
 */
const appointmentBaseSchema = z.object({
  client_id: z
    .string()
    .min(1, { message: "Selecione um paciente para o agendamento." }),

  client_nome: z
    .string()
    .min(1, { message: "Nome do paciente é obrigatório." }),

  client_email: z
    .string()
    .email({ message: "Formato de e-mail inválido." })
    .or(z.literal(""))
    .optional(),

  client_telefone: z.string().optional(),

  data: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, { message: "Data deve estar no formato AAAA-MM-DD." }),

  horario_inicio: z
    .string()
    .regex(/^\d{2}:\d{2}$/, { message: "Horário deve estar no formato HH:MM." }),

  procedimento_id: z.string().uuid().optional(),
  procedimento: z
    .string()
    .trim()
    .min(2, { message: "O procedimento deve conter no mínimo 2 caracteres." })
    .max(150, { message: "O procedimento não pode exceder 150 caracteres." }),

  observacoes: z.string().trim().max(500, { message: "Observações não podem exceder 500 caracteres." }).optional(),

  horario_fim: z.string().optional(),

  comprovante_url: safeOptionalStorageUrlOrPathSchema,
  anexos_clinicos: safeStorageArraySchema.optional(),

  sync_google: z.boolean().default(false),
});

export function createAppointmentSchema(_isAdminOrProfessional = false) {
  return appointmentBaseSchema;
}

export const appointmentSchema = createAppointmentSchema(false);

export type AppointmentSchemaInput = z.infer<typeof appointmentBaseSchema>;

const appointmentUpdateBaseSchema = z.object({
  data: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, { message: "Data deve estar no formato AAAA-MM-DD." })
    .optional(),

  horario_inicio: z
    .string()
    .regex(/^\d{2}:\d{2}$/, { message: "Horário deve estar no formato HH:MM." })
    .optional(),

  procedimento: z
    .string()
    .trim()
    .min(2, { message: "O procedimento deve conter no mínimo 2 caracteres." })
    .max(150, { message: "O procedimento não pode exceder 150 caracteres." })
    .optional(),

  observacoes: z.string().trim().max(500).optional().nullable(),

  status: z.enum(["Confirmado", "Pendente", "Concluído", "Cancelado"]).optional(),
  comprovante_url: safeOptionalStorageUrlOrPathSchema,
  anexos_clinicos: safeStorageArraySchema.optional(),
});

export function createAppointmentUpdateSchema(_isAdminOrProfessional = false) {
  return appointmentUpdateBaseSchema;
}

export const appointmentUpdateSchema = createAppointmentUpdateSchema(false);
