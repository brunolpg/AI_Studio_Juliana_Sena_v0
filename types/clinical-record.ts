export type EvolutionType = string;

export interface VitalSigns {
  pressaoArterial?: string; // ex: "120/80"
  frequenciaCardiaca?: number; // bpm
  hidratacaoCutanea?: number; // %
  oleosidadeSebo?: number; // %
  indiceElasticidade?: number; // Escala 1 a 5 (ou legado %)
  elasticidade?: number; // Escala 1 a 5
  temperatura?: number; // °C
  peso?: number; // kg
  imc?: number; // Mantido para referência geral, se necessário
}

export type ApplicationMode = "toxina" | "profhilo";

export interface DadosAplicacao {
  produto?: string;
  lote?: string;
  reconstituicao_ml?: string;
  data?: string;
  vencimento?: string;
  musculos: Record<string, number | string>;
  total_unidades: number;
}

export interface ClinicalEvolution {
  id: string;
  client_id: string;
  data: string; // YYYY-MM-DD ou ISO
  horario: string; // "14:30"
  tipo: EvolutionType;
  tipo_atendimento?: string;
  status?: "Ativo" | "Concluído" | "Cancelado" | string;
  procedimento_id?: string;
  appointment_id?: string | null;
  exames_anexos?: string[];
  fotos_paciente?: string[];
  profissional: string;
  especialidade: string;
  subjetivo: string; // Queixas, sintomas relatados pelo paciente
  objetivo: string; // Exame físico e achados clínicos
  sinaisVitais?: VitalSigns;
  avaliacao: string; // Hipótese diagnóstica, diagnóstico fechado
  plano: string; // Conduta terapêutica, prescrições, orientações
  dados_aplicacao?: DadosAplicacao | null;
  prescricoes_ids?: string[]; // IDs de public.prescricoes vinculadas
  home_care_ficha_id?: string | null; // ID da ficha de Home Care vinculada
  home_care_ficha?: {
    id: string;
    titulo_protocolo: string;
    data_home_care: string;
    status?: string;
    payload_hash?: string;
    incluir_atencao_critica?: boolean;
    atencao_critica_titulo?: string | null;
    atencao_critica_texto?: string | null;
  } | null;
  prescricoes_detalhes?: Array<{
    id: string;
    data_prescricao: string;
    status: string;
    formulas: string[];
  }>;
  payload_canonico?: string;
  payload_hash?: string;
  assinatura?: string;
  algoritmo?: string;
  assinado_em?: string;
  created_at: string;
}

export interface MedicalHistory {
  alergias: string[];
  comorbidades: string[];
  medicamentosUsoContinuo: string[];
  acompanhamentoMedico?: string[];
  isotretinoina6Meses?: boolean;
  lesoesDetalhes?: string;
  implantesDispositivos?: string[];
  ingestaoAgua?: string;
  qualidadeSono?: string;
  funcionamentoIntestino?: string;
  fotosAreaTratada?: string[];
  tipoSanguineo: "A+" | "A-" | "B+" | "B-" | "AB+" | "AB-" | "O+" | "O-" | "Não informado";
  historicoCirurgico: string;
  historicoFamiliar: string;
  habitosVida: {
    tabagismo: "Não fuma" | "Fumante" | "Ex-fumante";
    etilismo: "Não consome" | "Consumo social" | "Consumo frequente";
    atividadeFisica: "Sedentário" | "Moderada (1-3x/sem)" | "Intensa (4-7x/sem)";
  };
  observacoesGerais?: string;
  updated_at?: string;
}

export interface PrescriptionItemSnapshot {
  nome_formula?: string;
  via?: string;
  veiculo?: string | null;
  dosagem?: number | string | null;
  dosagem_unidade?: string | null;
  tipo_veiculo?: string | null;
  posologia?: string | null;
  duracao?: string | number | null;
  orient_paciente?: string | null;
  orient_farmacia?: string | null;
  componentes_snapshot?: Array<{
    nome: string;
    quantidade?: number | string;
    unidade?: string;
  }>;
}

export interface PrescriptionItem {
  id: string; // ID da tabela prescricoes
  prescricao_id?: string;
  item_id?: string;
  client_id: string;
  data: string;
  data_prescricao?: string;
  medicamento: string;
  nome_formula?: string;
  dosagem: string;
  via: "Oral" | "Tópico" | "oral" | "tópico";
  posologia: string;
  duracao: string;
  ativo: boolean;
  status?: string;
  justificativa_suspensao?: string | null;
  data_suspensao?: string | null;
  instrucoes?: string;
  orient_paciente?: string;
  orient_farmacia?: string;
  componentes?: Array<{
    nome: string;
    quantidade?: number | string;
    unidade?: string;
  }>;
  item?: PrescriptionItemSnapshot;
  /** URL do PDF assinado (ICP-Brasil), quando já anexado */
  pdf_assinado_url?: string | null;
  data_assinatura?: string | null;
}

export interface ClinicalNote {
  id: string;
  paciente_id: string;
  profissional_id?: string | null;
  profissional: string;
  conteudo: string;
  status: "Ativo" | "Arquivado";
  nota_origem_id?: string | null;
  motivo_arquivamento?: string | null;
  arquivado_em?: string | null;
  payload_hash: string;
  assinatura?: string;
  algoritmo: string;
  assinado_em: string;
  created_at: string;
  updated_at: string;
}

export interface PatientClinicalRecord {
  client_id: string;
  medicalHistory: MedicalHistory;
  evolutions: ClinicalEvolution[];
  prescriptions: PrescriptionItem[];
  clinicalNotes?: ClinicalNote[];
}
