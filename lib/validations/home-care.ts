import { z } from "zod";

export const homeCareGrupoEnum = z.enum(["CUIDADOS", "RECOMENDACOES", "ATENCAO_CRITICA"]);
export const homeCareStatusEnum = z.enum(["Ativo", "Concluído", "Cancelado"]);

export const topicoItemSchema = z.object({
  topico_id: z.string().uuid().optional().nullable(),
  titulo: z.string().trim().min(2, "Título deve conter ao menos 2 caracteres"),
  texto: z.string().trim().min(3, "Texto explicativo deve conter ao menos 3 caracteres"),
  ordem: z.number().int().optional(),
});

export const cronogramaItemSchema = z
  .object({
    ordem: z.number().int().optional(),
    dia_inicio: z
      .number({ invalid_type_error: "Dia de início deve ser um número" })
      .int()
      .min(1, "O dia inicial deve ser >= 1"),
    dia_fim: z
      .number({ invalid_type_error: "Dia final deve ser um número" })
      .int()
      .min(1, "O dia final deve ser >= 1")
      .optional()
      .nullable(),
    fase_titulo: z.string().trim().optional().nullable(),
    formula_id: z.string().uuid().optional().nullable(),
    nome_formula: z.string().trim().min(1, "O nome do produto/fórmula é obrigatório"),
    posologia: z.string().trim().min(1, "A posologia e frequência são obrigatórias"),
    objetivo_clinico: z.string().trim().min(1, "O objetivo clínico é obrigatório"),
  })
  .refine((data) => data.dia_fim == null || data.dia_fim >= data.dia_inicio, {
    message: "O dia final deve ser maior ou igual ao dia inicial",
    path: ["dia_fim"],
  });

export const modeloCronogramaItemSchema = z
  .object({
    ordem: z.number().int().optional(),
    dia_inicio: z
      .number({ invalid_type_error: "Dia de início deve ser um número" })
      .int()
      .min(1, "O dia inicial deve ser >= 1"),
    dia_fim: z
      .number({ invalid_type_error: "Dia final deve ser um número" })
      .int()
      .min(1, "O dia final deve ser >= 1")
      .optional()
      .nullable(),
    fase_titulo: z.string().trim().optional().nullable(),
    formula_id: z.string().uuid().optional().nullable(),
    nome_formula: z.string().trim().optional().nullable(),
    posologia: z.string().trim().optional().nullable(),
    objetivo_clinico: z.string().trim().optional().nullable(),
  })
  .refine((data) => data.dia_fim == null || data.dia_fim >= data.dia_inicio, {
    message: "O dia final deve ser maior ou igual ao dia inicial",
    path: ["dia_fim"],
  });

export const homeCareRastreabilidadeSchema = z.object({
  produto_marca: z.string().trim().default(""),
  apresentacao_reconstituicao: z.string().trim().default(""),
  lote: z.string().trim().default(""),
  data_validade: z.string().trim().default(""),
  registro_anvisa: z.string().trim().default(""),
});

export const homeCareFichaSchema = z
  .object({
    id: z.string().uuid().optional(),
    paciente_id: z.string().uuid("Paciente é obrigatório"),
    appointment_id: z.string().uuid().optional().nullable(),
    titulo_protocolo: z
      .string()
      .trim()
      .min(3, "O título do protocolo deve ter pelo menos 3 caracteres"),
    data_home_care: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Data deve estar no formato AAAA-MM-DD"),
    incluir_atencao_critica: z.boolean().default(true),
    atencao_critica_titulo: z.string().trim().optional().nullable(),
    atencao_critica_texto: z.string().trim().optional().nullable(),
    incluir_recomendacoes: z.boolean().default(false),
    incluir_rastreabilidade: z.boolean().default(false),
    rastreabilidade: homeCareRastreabilidadeSchema.optional().nullable(),
    status: homeCareStatusEnum.default("Ativo"),
    profissional: z.string().optional().default("Dra. Juliana Sena"),
    cuidados: z
      .array(topicoItemSchema)
      .min(1, "É obrigatório incluir ao menos 1 item no grupo de Cuidados"),
    cronograma: z.array(cronogramaItemSchema).default([]),
    recomendacoes: z.array(topicoItemSchema).optional().default([]),
  })
  .superRefine((data, ctx) => {
    if (!data.incluir_rastreabilidade) return;
    if (!data.rastreabilidade?.produto_marca?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Informe o Produto / Marca Comercial para a rastreabilidade.",
        path: ["rastreabilidade", "produto_marca"],
      });
    }
    if (!data.rastreabilidade?.lote?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Informe o Lote do produto para a rastreabilidade.",
        path: ["rastreabilidade", "lote"],
      });
    }
  });

export const homeCareModeloSchema = z.object({
  id: z.string().uuid().optional(),
  nome: z
    .string()
    .trim()
    .min(2, "O nome do modelo deve ter pelo menos 2 caracteres"),
  titulo_protocolo: z
    .string()
    .trim()
    .min(3, "O título do protocolo deve ter pelo menos 3 caracteres"),
  incluir_atencao_critica: z.boolean().default(true),
  atencao_critica_topico_id: z.string().uuid().optional().nullable(),
  atencao_critica_titulo: z.string().trim().optional().nullable(),
  atencao_critica_texto: z.string().trim().optional().nullable(),
  incluir_recomendacoes: z.boolean().default(false),
  cuidados: z
    .array(topicoItemSchema)
    .min(1, "É obrigatório incluir ao menos 1 item no grupo de Cuidados"),
  cronograma: z.array(modeloCronogramaItemSchema).default([]),
  recomendacoes: z.array(topicoItemSchema).optional().default([]),
  profissional: z.string().trim().optional().nullable().default("Dra. Juliana Sena"),
});

export type TopicoItemInput = z.infer<typeof topicoItemSchema>;
export type CronogramaItemInput = z.infer<typeof cronogramaItemSchema>;
export type ModeloCronogramaItemInput = z.infer<typeof modeloCronogramaItemSchema>;
export type HomeCareRastreabilidadeInput = z.infer<typeof homeCareRastreabilidadeSchema>;
export type HomeCareFichaInput = z.infer<typeof homeCareFichaSchema>;
export type HomeCareModeloInput = z.infer<typeof homeCareModeloSchema>;

