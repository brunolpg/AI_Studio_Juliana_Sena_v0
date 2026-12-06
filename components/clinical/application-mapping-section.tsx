"use client";

import React from "react";
import { Syringe } from "lucide-react";
import type { ApplicationMode, DadosAplicacao } from "@/types/clinical-record";
import {
  APPLICATION_MUSCLES,
  calculateApplicationTotalUnits,
} from "@/lib/clinical/application-mapping";

interface ApplicationMappingSectionProps {
  mode: ApplicationMode;
  value: DadosAplicacao;
  onChange: (next: DadosAplicacao) => void;
  sectionNumber?: number;
}

export function ApplicationMappingSection({
  mode,
  value,
  onChange,
  sectionNumber = 5,
}: ApplicationMappingSectionProps) {
  const isToxina = mode === "toxina";
  const totalUnidades = calculateApplicationTotalUnits(value.musculos);

  const handleFieldChange = (
    field: "produto" | "lote" | "reconstituicao_ml" | "data" | "vencimento",
    rawValue: string
  ) => {
    onChange({
      ...value,
      [field]: rawValue,
      total_unidades: totalUnidades,
    });
  };

  const handleMuscleChange = (muscle: string, rawValue: string) => {
    if (rawValue !== "" && Number(rawValue) < 0) return;

    const nextMusculos = {
      ...(value.musculos || {}),
      [muscle]: rawValue,
    };

    onChange({
      ...value,
      musculos: nextMusculos,
      total_unidades: calculateApplicationTotalUnits(nextMusculos),
    });
  };

  const formattedTotal = Number.isInteger(totalUnidades)
    ? String(totalUnidades)
    : totalUnidades.toLocaleString("pt-BR", {
        minimumFractionDigits: 0,
        maximumFractionDigits: 2,
      });

  return (
    <div className="space-y-3 pt-4 border-t border-outline-variant">
      {/* Cabeçalho da Seção no padrão do modal */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
        <label className="text-xs font-bold text-on-surface flex items-center gap-1.5">
          <Syringe className="w-3.5 h-3.5 text-primary shrink-0" />
          <span>{sectionNumber}. Aplicação</span>
        </label>
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-[10px] text-on-surface-variant font-normal">
            {isToxina
              ? "Mapeamento facial de Toxina Botulínica"
              : "Mapeamento facial de Profhilo"}
          </span>
          {totalUnidades > 0 && (
            <span className="text-[10px] px-2.5 py-0.5 rounded-full font-semibold bg-primary-container text-on-primary-container border border-outline-variant">
              Total: {formattedTotal} U
            </span>
          )}
        </div>
      </div>

      {/* Container principal responsivo: 1 coluna mobile, 2 colunas tablet/desktop */}
      <div className="p-4 sm:p-5 rounded-md-2xl bg-surface-container border border-outline-variant grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-5 items-start">
        {/* Coluna Esquerda: Mapa Anatômico + Dados do Produto */}
        <div className="space-y-4">
          {/* Ilustração Anatômica */}
          <div className="p-4 rounded-md-lg bg-surface-container-lowest border border-outline-variant flex flex-col items-center justify-center">
            <img
              src="/images/rosto-aplicacao.png"
              alt="Mapa Anatômico Facial"
              className="w-full max-w-[340px] mx-auto object-contain rounded-md-md"
            />
            <span className="mt-2 text-[11px] font-medium text-on-surface-variant text-center">
              Mapa Anatômico Facial — Pontos de Aplicação
            </span>
          </div>

          {/* Card de Dados do Produto */}
          <div className="p-4 rounded-md-lg bg-surface-container-lowest border border-outline-variant space-y-3">
            <h4 className="text-xs font-bold text-on-surface tracking-wide uppercase">
              Dados do Produto
            </h4>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Produto */}
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-on-surface-variant mb-1">
                  Produto
                </label>
                <input
                  type="text"
                  placeholder={
                    isToxina
                      ? "Ex: Botox, Dysport, Xeomin..."
                      : "Ex: Profhilo (IBSA)..."
                  }
                  value={value.produto || ""}
                  onChange={(e) => handleFieldChange("produto", e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 text-xs rounded-md-md border border-outline-variant bg-surface-container text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-all"
                />
              </div>

              {/* Nº lote */}
              <div className={isToxina ? "" : "sm:col-span-2"}>
                <label className="block text-xs font-semibold text-on-surface-variant mb-1">
                  Nº lote
                </label>
                <input
                  type="text"
                  placeholder="Ex: C5421A"
                  value={value.lote || ""}
                  onChange={(e) => handleFieldChange("lote", e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 text-xs rounded-md-md border border-outline-variant bg-surface-container text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-all"
                />
              </div>

              {/* Reconstituição (ml) - EXCLUSIVO para Toxina Botulínica */}
              {isToxina && (
                <div>
                  <label className="block text-xs font-semibold text-on-surface-variant mb-1">
                    Reconstituição (ml)
                  </label>
                  <div className="relative flex items-center">
                    <input
                      type="number"
                      min={0}
                      step="any"
                      inputMode="decimal"
                      placeholder="Ex: 2.0"
                      value={value.reconstituicao_ml || ""}
                      onChange={(e) =>
                        handleFieldChange("reconstituicao_ml", e.target.value)
                      }
                      className="w-full min-h-[44px] pl-3 pr-10 py-2 text-xs rounded-md-md border border-outline-variant bg-surface-container text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-all"
                    />
                    <span className="absolute right-3 text-xs font-semibold text-on-surface-variant pointer-events-none select-none">
                      ml
                    </span>
                  </div>
                </div>
              )}

              {/* Data */}
              <div>
                <label className="block text-xs font-semibold text-on-surface-variant mb-1">
                  Data
                </label>
                <input
                  type="date"
                  value={value.data || ""}
                  onChange={(e) => handleFieldChange("data", e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 text-xs rounded-md-md border border-outline-variant bg-surface-container text-on-surface focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-all"
                />
              </div>

              {/* Venc. */}
              <div>
                <label className="block text-xs font-semibold text-on-surface-variant mb-1">
                  Venc.
                </label>
                <input
                  type="text"
                  placeholder="MM/AAAA"
                  value={value.vencimento || ""}
                  onChange={(e) =>
                    handleFieldChange("vencimento", e.target.value)
                  }
                  className="w-full min-h-[44px] px-3 py-2 text-xs rounded-md-md border border-outline-variant bg-surface-container text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-all"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Coluna Direita: Tabela de Músculos e Unidades */}
        <div className="rounded-md-lg bg-surface-container-lowest border border-outline-variant overflow-hidden">
          <div className="overflow-x-auto scrollbar-none">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-surface-container-high border-b border-outline-variant">
                  <th className="text-left font-bold text-on-surface py-2.5 px-3">
                    Músculo
                  </th>
                  <th className="text-right font-bold text-on-surface py-2.5 px-3 w-28 sm:w-32">
                    Unidades
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline-variant">
                {APPLICATION_MUSCLES.map((muscle) => {
                  const rawVal = value.musculos?.[muscle] ?? "";
                  return (
                    <tr
                      key={muscle}
                      className="hover:bg-surface-container transition-colors"
                    >
                      <td className="py-1.5 px-3 font-medium text-on-surface">
                        {muscle}
                      </td>
                      <td className="py-1.5 px-3 text-right">
                        <input
                          type="number"
                          min={0}
                          step="any"
                          inputMode="decimal"
                          placeholder="0"
                          aria-label={`Unidades para ${muscle}`}
                          value={rawVal}
                          onChange={(e) =>
                            handleMuscleChange(muscle, e.target.value)
                          }
                          className="w-full min-h-[44px] min-w-[72px] px-2.5 py-1.5 text-xs text-right font-semibold rounded-md-md border border-outline-variant bg-surface-container text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-all"
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="bg-primary-container border-t border-outline">
                  <td className="py-3 px-3 font-bold text-on-primary-container text-xs uppercase tracking-wide">
                    Total de unidades
                  </td>
                  <td className="py-3 px-3 text-right font-extrabold text-on-primary-container text-sm tabular-nums">
                    {formattedTotal}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
