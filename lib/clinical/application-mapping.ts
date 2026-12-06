import type { ApplicationMode, DadosAplicacao } from "@/types/clinical-record";

export const FACIAL_TOXIN_IDS = new Set<string>([
  "4c5213c8-5da1-45a9-842c-8d74c0afe6ea", // Toxina Botulínica (Face inteira + pescoço)
  "8c8706ff-d233-4e2d-bfeb-0c41ff9f1ee5", // Toxina Botulínica (Face Inteira)
  "979cfd2a-2340-431b-8519-bcb934aeaf76", // Toxina Botulínica (Terço Superior)
]);

export const PROFHILO_FACIAL_IDS = new Set<string>([
  "ca5e3e75-757b-4da7-8b62-769217f881b1", // Profhilo Facial - 1 Sessão
]);

export const APPLICATION_MUSCLES = [
  "Frontal",
  "Prócero",
  "Corrugador (esq.)",
  "Depressor do supercílio (esq.)",
  "Corrugador (dir.)",
  "Depressor do supercílio (dir.)",
  "Orbicular do olho (esq.)",
  "Orbicular do olho (dir.)",
  "Nasal (esq.)",
  "Nasal (dir.)",
  "Depressor do septo nasal",
  "Orbicular da boca",
  "Depressor ângulo boca (esq.)",
  "Depressor ângulo boca (dir.)",
  "Metoniano",
  "Platisma",
  "Masseter",
  "Temporal",
] as const;

export type ApplicationMuscleName = (typeof APPLICATION_MUSCLES)[number];

/**
 * Resolve o modo de aplicação facial a partir do procedimento_id e/ou nome do procedimento.
 * Retorna "toxina" para os 3 protocolos de Toxina Botulínica Facial,
 * "profhilo" para Profhilo Facial - 1 Sessão, ou null para os demais procedimentos.
 */
export function getApplicationMode(
  procedimentoId?: string | null,
  procedimentoNome?: string | null
): ApplicationMode | null {
  const cleanId = (procedimentoId || "").trim().toLowerCase();
  if (cleanId && FACIAL_TOXIN_IDS.has(cleanId)) return "toxina";
  if (cleanId && PROFHILO_FACIAL_IDS.has(cleanId)) return "profhilo";

  const norm = (procedimentoNome || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

  if (
    norm.includes("toxina botulinica") &&
    (norm.includes("face") || norm.includes("terco superior"))
  ) {
    return "toxina";
  }

  if (norm.includes("profhilo facial")) {
    return "profhilo";
  }

  return null;
}

export function parseUnitNumber(raw: number | string | null | undefined): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw === "number") {
    return Number.isFinite(raw) && raw >= 0 ? raw : null;
  }
  const normalized = String(raw).replace(",", ".").trim();
  if (!normalized) return null;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

export function calculateApplicationTotalUnits(
  musculos?: Record<string, number | string> | null
): number {
  if (!musculos) return 0;
  let sum = 0;
  for (const muscle of APPLICATION_MUSCLES) {
    const num = parseUnitNumber(musculos[muscle]);
    if (num !== null) {
      sum += num;
    }
  }
  return Math.round(sum * 100) / 100;
}

export function createEmptyDadosAplicacao(defaultDate = ""): DadosAplicacao {
  const musculos: Record<string, string> = {};
  for (const muscle of APPLICATION_MUSCLES) {
    musculos[muscle] = "";
  }
  return {
    produto: "",
    lote: "",
    reconstituicao_ml: "",
    data: defaultDate,
    vencimento: "",
    musculos,
    total_unidades: 0,
  };
}

export function hydrateDadosAplicacao(
  saved?: DadosAplicacao | null,
  fallbackDate = ""
): DadosAplicacao {
  const base = createEmptyDadosAplicacao(fallbackDate);
  if (!saved || typeof saved !== "object") {
    return base;
  }

  const hydratedMuscles: Record<string, string> = {};
  for (const muscle of APPLICATION_MUSCLES) {
    const val = saved.musculos?.[muscle];
    hydratedMuscles[muscle] =
      val !== undefined && val !== null && val !== "" ? String(val) : "";
  }

  const total = calculateApplicationTotalUnits(hydratedMuscles);

  return {
    produto: saved.produto ?? "",
    lote: saved.lote ?? "",
    reconstituicao_ml: saved.reconstituicao_ml ?? "",
    data: saved.data ?? fallbackDate,
    vencimento: saved.vencimento ?? "",
    musculos: hydratedMuscles,
    total_unidades: total,
  };
}

export function sanitizeDadosAplicacaoForSave(
  value: DadosAplicacao,
  mode: ApplicationMode
): DadosAplicacao {
  const cleanMuscles: Record<string, number> = {};
  for (const muscle of APPLICATION_MUSCLES) {
    const num = parseUnitNumber(value.musculos?.[muscle]);
    if (num !== null) {
      cleanMuscles[muscle] = num;
    }
  }

  const total = calculateApplicationTotalUnits(cleanMuscles);

  const payload: DadosAplicacao = {
    produto: (value.produto || "").trim(),
    lote: (value.lote || "").trim(),
    data: (value.data || "").trim(),
    vencimento: (value.vencimento || "").trim(),
    musculos: cleanMuscles,
    total_unidades: total,
  };

  if (mode === "toxina") {
    const recon = (value.reconstituicao_ml || "").trim();
    if (recon) {
      payload.reconstituicao_ml = recon;
    }
  }

  return payload;
}

export function formatApplicationDateValue(dateStr?: string | null): string {
  if (!dateStr) return "—";
  const clean = String(dateStr).trim();
  if (!clean) return "—";
  const datePart = clean.split("T")[0];
  const parts = datePart.split("-");
  if (parts.length === 3 && parts[0].length === 4) {
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }
  return clean;
}

export function getFilledApplicationMuscles(
  dados?: DadosAplicacao | null
): Array<{ muscle: ApplicationMuscleName; units: number }> {
  if (!dados?.musculos) return [];
  const items: Array<{ muscle: ApplicationMuscleName; units: number }> = [];
  for (const muscle of APPLICATION_MUSCLES) {
    const num = parseUnitNumber(dados.musculos[muscle]);
    if (num !== null && num > 0) {
      items.push({ muscle, units: num });
    }
  }
  return items;
}

export function hasAnyApplicationData(dados?: DadosAplicacao | null): boolean {
  if (!dados || typeof dados !== "object") return false;
  const hasProduct = Boolean(
    dados.produto?.trim() ||
      dados.lote?.trim() ||
      dados.reconstituicao_ml?.trim() ||
      dados.data?.trim() ||
      dados.vencimento?.trim()
  );
  const hasUnits = getFilledApplicationMuscles(dados).length > 0 || (dados.total_unidades ?? 0) > 0;
  return hasProduct || hasUnits;
}
