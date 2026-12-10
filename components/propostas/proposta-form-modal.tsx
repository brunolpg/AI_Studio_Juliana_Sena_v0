"use client";

import React, { useState, useEffect, useRef, useMemo } from "react";
import {
  X,
  Sparkles,
  Plus,
  Trash2,
  Calendar,
  Layers,
  CreditCard,
  FileText,
  Loader2,
  Save,
  HelpCircle,
  Clock,
  DollarSign,
  ChevronDown,
  Search,
} from "lucide-react";
import type {
  Proposta,
  PropostaInput,
  OpcaoProposta,
  ProcedimentoProposta,
  EtapaCronograma,
  TopicoProposta,
  FormaPagamentoProposta,
} from "@/types/proposta";
import { saveProposta } from "@/app/actions/propostas-actions";
import { useToast } from "@/components/ui/toast";
import {
  PROCEDIMENTOS_CADASTRAIS,
  PROCEDIMENTO_CATEGORIES,
  type Procedimento,
} from "@/lib/procedimentos-mock";
import { getSupabaseClient } from "@/lib/supabase/client";

interface ProcedimentoComboboxProps {
  valueId: string;
  valueName: string;
  onSelect: (proc: Procedimento) => void;
  procedimentos: Procedimento[];
}

function ProcedimentoCombobox({
  valueId,
  valueName,
  onSelect,
  procedimentos,
}: ProcedimentoComboboxProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState(valueName || "");
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setSearchTerm(valueName || "");
  }, [valueName]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
        setSearchTerm(valueName || "");
      }
    }
    if (isOpen) {
      document.addEventListener("mousedown", handleClickOutside);
    }
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [isOpen, valueName]);

  const filtered = useMemo(() => {
    if (!searchTerm.trim()) return procedimentos;
    const term = searchTerm.toLowerCase();
    return procedimentos.filter(
      (p) =>
        p.procedimento?.toLowerCase().includes(term) ||
        (p.categoria && p.categoria.toLowerCase().includes(term))
    );
  }, [procedimentos, searchTerm]);

  return (
    <div ref={containerRef} className="relative w-full">
      <div className="relative flex items-center">
        <Search className="w-3.5 h-3.5 text-on-surface-variant absolute left-2.5 pointer-events-none" />
        <input
          ref={inputRef}
          type="text"
          value={searchTerm}
          onChange={(e) => {
            setSearchTerm(e.target.value);
            if (!isOpen) setIsOpen(true);
          }}
          onFocus={() => setIsOpen(true)}
          placeholder="Buscar procedimento por nome ou categoria..."
          className="w-full pl-8 pr-16 py-1.5 text-xs rounded-md-md border border-outline-variant bg-surface-container text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:ring-1.5 focus:ring-primary transition-all"
        />
        <div className="absolute right-1.5 flex items-center gap-0.5">
          {searchTerm && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setSearchTerm("");
                inputRef.current?.focus();
                setIsOpen(true);
              }}
              className="p-1 text-on-surface-variant hover:text-on-surface rounded-md transition-colors"
              title="Limpar busca"
            >
              <X className="w-3 h-3" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setIsOpen(!isOpen)}
            className="p-1 text-on-surface-variant hover:text-on-surface rounded-md transition-colors"
          >
            <ChevronDown className={`w-3.5 h-3.5 transition-transform duration-200 ${isOpen ? "rotate-180" : ""}`} />
          </button>
        </div>
      </div>

      {isOpen && (
        <div className="absolute left-0 right-0 top-full mt-1.5 max-h-56 overflow-y-auto rounded-md-md border border-outline-variant bg-surface-container shadow-xl z-50 divide-y divide-outline-variant/30">
          {filtered.length === 0 ? (
            <div className="p-3 text-center text-xs text-on-surface-variant">
              Nenhum procedimento encontrado para &quot;{searchTerm}&quot;
            </div>
          ) : (
            filtered.map((proc) => {
              const isSelected = proc.id === valueId;
              return (
                <button
                  key={proc.id}
                  type="button"
                  onClick={() => {
                    onSelect(proc);
                    setSearchTerm(proc.procedimento);
                    setIsOpen(false);
                  }}
                  className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 hover:bg-primary-container/30 transition-colors cursor-pointer ${
                    isSelected
                      ? "bg-primary-container/50 text-on-primary-container font-semibold"
                      : "text-on-surface"
                  }`}
                >
                  <div className="flex-1 min-w-0">
                    <div className="font-medium truncate">{proc.procedimento}</div>
                    <div className="text-[10px] text-on-surface-variant flex items-center gap-1.5 mt-0.5">
                      <span className="px-1.5 py-0.2 rounded-sm bg-surface-container-high text-on-surface-variant">
                        {proc.categoria}
                      </span>
                      {proc.duracao && <span>• {proc.duracao}h</span>}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <span className="font-mono font-bold text-primary">
                      R$ {proc.valor.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}

interface PropostaModelo {
  id: string;
  titulo: string;
  objetivo?: string;
  opcoes?: OpcaoProposta[];
  cronograma?: {
    titulo?: string;
    etapas?: EtapaCronograma[];
  };
  topicos?: TopicoProposta[];
  profissional?: string;
}

interface TituloPropostaComboboxProps {
  value: string;
  onChange: (value: string) => void;
  onSelectModelo: (modelo: PropostaModelo) => void;
  catalogo: PropostaModelo[];
}

function TituloPropostaCombobox({
  value,
  onChange,
  onSelectModelo,
  catalogo,
}: TituloPropostaComboboxProps) {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setIsOpen(false);
      }
    }
    if (isOpen) {
      document.addEventListener("mousedown", handleClickOutside);
      document.addEventListener("keydown", handleKeyDown);
    }
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen]);

  const filtered = useMemo(() => {
    if (!catalogo || catalogo.length === 0) return [];
    if (!value.trim()) return catalogo;
    const term = value.toLowerCase();
    return catalogo.filter(
      (p) =>
        p.titulo?.toLowerCase().includes(term) ||
        (p.objetivo && p.objetivo.toLowerCase().includes(term))
    );
  }, [catalogo, value]);

  return (
    <div ref={containerRef} className="relative w-full">
      <div className="relative flex items-center">
        <Search className="w-3.5 h-3.5 text-on-surface-variant absolute left-3 pointer-events-none" />
        <input
          ref={inputRef}
          type="text"
          required
          value={value}
          onChange={(e) => {
            onChange(e.target.value);
            if (!isOpen) setIsOpen(true);
          }}
          onFocus={() => {
            if (catalogo.length > 0) setIsOpen(true);
          }}
          placeholder="Ex: Protocolo Rejuvenescimento Facial 2026"
          className="w-full pl-9 pr-16 py-2.5 text-xs sm:text-sm rounded-md-md border border-outline-variant bg-surface-container text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:ring-2 focus:ring-primary transition-all"
        />
        <div className="absolute right-2 flex items-center gap-0.5">
          {value && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onChange("");
                inputRef.current?.focus();
                setIsOpen(true);
              }}
              className="p-1 text-on-surface-variant hover:text-on-surface rounded-md transition-colors cursor-pointer"
              title="Limpar título"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          {catalogo.length > 0 && (
            <button
              type="button"
              onClick={() => setIsOpen(!isOpen)}
              className="p-1 text-on-surface-variant hover:text-on-surface rounded-md transition-colors cursor-pointer"
              title="Modelos salvos no banco"
            >
              <ChevronDown className={`w-3.5 h-3.5 transition-transform duration-200 ${isOpen ? "rotate-180" : ""}`} />
            </button>
          )}
        </div>
      </div>

      {isOpen && catalogo.length > 0 && (
        <div className="absolute left-0 right-0 top-full mt-1.5 max-h-56 overflow-y-auto rounded-md-md border border-outline-variant bg-surface-container shadow-xl z-50 divide-y divide-outline-variant/30">
          {filtered.length === 0 ? (
            <div className="p-3 text-center text-xs text-on-surface-variant">
              Nenhuma proposta encontrada para &quot;{value}&quot;
            </div>
          ) : (
            filtered.map((modelo) => (
              <button
                key={modelo.id}
                type="button"
                onClick={() => {
                  onSelectModelo(modelo);
                  setIsOpen(false);
                }}
                className="w-full px-3.5 py-2.5 text-left text-xs flex flex-col gap-1 hover:bg-primary-container/30 transition-colors cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-on-surface truncate">{modelo.titulo}</span>
                  {modelo.opcoes && (
                    <span className="shrink-0 text-[10px] font-medium px-1.5 py-0.5 rounded-sm bg-surface-container-high text-on-surface-variant">
                      {modelo.opcoes.length} {modelo.opcoes.length === 1 ? "opção" : "opções"}
                    </span>
                  )}
                </div>
                {modelo.objetivo && (
                  <p className="text-[11px] text-on-surface-variant line-clamp-1">
                    {modelo.objetivo}
                  </p>
                )}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}

interface PropostaFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  pacienteId: string;
  propostaToEdit?: Proposta | null;
  onSaved: (proposta: Proposta) => void;
  patientData?: {
    nome?: string;
    email?: string;
    telefone?: string;
  };
}

export function PropostaFormModal({
  isOpen,
  onClose,
  pacienteId,
  propostaToEdit,
  onSaved,
  patientData,
}: PropostaFormModalProps) {
  const { toast } = useToast();
  const [isSaving, setIsSaving] = useState(false);

  // Form states
  const [titulo, setTitulo] = useState("");
  const [objetivo, setObjetivo] = useState("");
  const [profissional, setProfissional] = useState("Dra. Juliana Sena");
  const [opcoes, setOpcoes] = useState<OpcaoProposta[]>([]);
  const [cronogramaTitulo, setCronogramaTitulo] = useState("Cronograma Clínico Inicial");
  const [etapas, setEtapas] = useState<EtapaCronograma[]>([]);
  const [topicos, setTopicos] = useState<TopicoProposta[]>([]);
  const [procedimentosList, setProcedimentosList] = useState<Procedimento[]>(PROCEDIMENTOS_CADASTRAIS);
  const [catalogoPropostas, setCatalogoPropostas] = useState<PropostaModelo[]>([]);

  // Busca procedimentos e modelos de propostas do banco em tempo real
  useEffect(() => {
    async function loadDbData() {
      try {
        const supabase = getSupabaseClient();
        if (supabase) {
          const { data, error } = await supabase
            .from("procedimentos")
            .select("id, procedimento, categoria, valor, duracao, descricao")
            .order("procedimento", { ascending: true });
          if (data && data.length > 0 && !error) {
            setProcedimentosList(data as Procedimento[]);
          }

          const { data: propData, error: propError } = await supabase
            .from("propostas")
            .select("id, titulo, objetivo, opcoes, cronograma, topicos, profissional")
            .order("created_at", { ascending: false });

          if (propData && propData.length > 0 && !propError) {
            const seen = new Set<string>();
            const uniquePropostas: PropostaModelo[] = [];
            for (const p of propData) {
              const norm = (p.titulo || "").trim().toLowerCase();
              if (norm && !seen.has(norm)) {
                seen.add(norm);
                uniquePropostas.push(p as unknown as PropostaModelo);
              }
            }
            setCatalogoPropostas(uniquePropostas);
          }
        }
      } catch {
        // mantém fallbacks
      }
    }
    loadDbData();
  }, []);

  // Preenchimento automático ao selecionar modelo de proposta pré-existente
  const handleSelectModelo = (modelo: PropostaModelo) => {
    if (modelo.titulo) setTitulo(modelo.titulo);
    if (modelo.objetivo) setObjetivo(modelo.objetivo);

    if (modelo.opcoes && Array.isArray(modelo.opcoes) && modelo.opcoes.length > 0) {
      const clonedOpcoes: OpcaoProposta[] = modelo.opcoes.map((opc) => ({
        ...opc,
        id: crypto.randomUUID(),
        procedimentos: Array.isArray(opc.procedimentos)
          ? opc.procedimentos.map((proc) => ({ ...proc }))
          : [],
        formas_pagamento: Array.isArray(opc.formas_pagamento)
          ? opc.formas_pagamento.map((fp) => ({ ...fp }))
          : [],
      }));
      setOpcoes(clonedOpcoes);
    }

    if (modelo.cronograma) {
      if (modelo.cronograma.titulo) {
        setCronogramaTitulo(modelo.cronograma.titulo);
      }
      if (Array.isArray(modelo.cronograma.etapas) && modelo.cronograma.etapas.length > 0) {
        setEtapas(
          modelo.cronograma.etapas.map((etapa) => ({
            ...etapa,
            id: crypto.randomUUID(),
          }))
        );
      }
    }

    if (modelo.topicos && Array.isArray(modelo.topicos) && modelo.topicos.length > 0) {
      setTopicos(
        modelo.topicos.map((topico) => ({
          ...topico,
          id: crypto.randomUUID(),
        }))
      );
    }

    if (!propostaToEdit && modelo.profissional) {
      setProfissional(modelo.profissional);
    }

    toast({
      type: "success",
      title: "Modelo Carregado",
      description: "Dados da proposta carregados com sucesso",
    });
  };

  // Inicializa ou reseta formulário
  useEffect(() => {
    if (!isOpen) return;

    if (propostaToEdit) {
      setTitulo(propostaToEdit.titulo || "");
      setObjetivo(propostaToEdit.objetivo || "");
      setProfissional(propostaToEdit.profissional || "Dra. Juliana Sena");
      setOpcoes(
        propostaToEdit.opcoes && propostaToEdit.opcoes.length > 0
          ? (JSON.parse(JSON.stringify(propostaToEdit.opcoes)) as OpcaoProposta[]).map((opc) => ({
              ...opc,
              id: opc.id || crypto.randomUUID(),
              procedimentos: Array.isArray(opc.procedimentos) ? opc.procedimentos : [],
              formas_pagamento: Array.isArray(opc.formas_pagamento)
                ? opc.formas_pagamento.map((fp) => ({ ...fp }))
                : [],
            }))
          : [createDefaultOpcao(1)]
      );
      setCronogramaTitulo(
        propostaToEdit.cronograma?.titulo || "Cronograma Clínico Inicial"
      );
      setEtapas(
        propostaToEdit.cronograma?.etapas && propostaToEdit.cronograma.etapas.length > 0
          ? JSON.parse(JSON.stringify(propostaToEdit.cronograma.etapas))
          : []
      );
      setTopicos(
        propostaToEdit.topicos && propostaToEdit.topicos.length > 0
          ? JSON.parse(JSON.stringify(propostaToEdit.topicos))
          : []
      );
    } else {
      // Criação nova com valores padrão
      setTitulo("");
      setObjetivo("");
      setProfissional("Dra. Juliana Sena");
      setOpcoes([createDefaultOpcao(1)]);
      setCronogramaTitulo("Cronograma Clínico Inicial");
      setEtapas([
        {
          id: crypto.randomUUID(),
          tipo_data: "unica",
          data: new Date().toISOString().split("T")[0],
          desc_etapa: "Avaliação inicial e alinhamento do protocolo",
        },
      ]);
      setTopicos([
        {
          id: crypto.randomUUID(),
          titulo: "Orientações Gerais do Tratamento",
          texto:
            "Recomenda-se ingestão hídrica adequada e uso diário de protetor solar FPS 50+. Evitar exposição solar direta nos primeiros dias após os procedimentos.",
        },
      ]);
    }
  }, [isOpen, propostaToEdit]);

  if (!isOpen) return null;

  // Função auxiliar para criar opção padrão
  function createDefaultOpcao(numero: number): OpcaoProposta {
    const defaultProc = PROCEDIMENTOS_CADASTRAIS[0] || {
      id: "p1",
      procedimento: "Consulta Estética",
      valor: 200,
    };

    return {
      id: crypto.randomUUID(),
      titulo: `Opção #${numero}: Protocolo Personalizado`,
      descricao: "Combinação personalizada de procedimentos de alto rendimento.",
      beneficios: "Resultados progressivos, naturais e duradouros com mínima intervenção.",
      procedimentos: [
        {
          procedimento_id: defaultProc.id,
          nome_procedimento: defaultProc.procedimento,
          num_sessoes: 1,
          valor_sessao: defaultProc.valor,
          total: defaultProc.valor,
        },
      ],
      formas_pagamento: [
        { tipo: "a_vista", desconto: 10 },
        { tipo: "parcelado", num_parcelas: 10 },
      ],
    };
  }

  // Adicionar Opção
  const handleAddOpcao = () => {
    const nextNum = opcoes.length + 1;
    setOpcoes([...opcoes, createDefaultOpcao(nextNum)]);
  };

  // Remover Opção
  const handleRemoveOpcao = (opcaoIndex: number) => {
    if (opcoes.length <= 1) {
      toast({
        type: "warning",
        title: "Opção obrigatória",
        description: "A proposta precisa ter ao menos uma opção de protocolo.",
      });
      return;
    }
    const updated = opcoes.filter((_, idx) => idx !== opcaoIndex);
    setOpcoes(updated);
  };

  // Atualizar campo de opção
  const handleUpdateOpcaoField = (
    index: number,
    field: keyof OpcaoProposta,
    value: any
  ) => {
    const updated = [...opcoes];
    updated[index] = { ...updated[index], [field]: value };
    setOpcoes(updated);
  };

  // Gerenciamento de procedimentos dentro de uma opção
  const handleAddProcedimento = (opcaoIndex: number) => {
    const defaultProc = PROCEDIMENTOS_CADASTRAIS[0] || {
      id: "p1",
      procedimento: "Consulta Estética",
      valor: 200,
    };
    const updated = [...opcoes];
    updated[opcaoIndex].procedimentos.push({
      procedimento_id: defaultProc.id,
      nome_procedimento: defaultProc.procedimento,
      num_sessoes: 1,
      valor_sessao: defaultProc.valor,
      total: defaultProc.valor,
    });
    setOpcoes(updated);
  };

  const handleRemoveProcedimento = (opcaoIndex: number, procIndex: number) => {
    const updated = [...opcoes];
    if (updated[opcaoIndex].procedimentos.length <= 1) {
      toast({
        type: "warning",
        title: "Procedimento obrigatório",
        description: "Cada opção precisa ter ao menos um procedimento cadastrado.",
      });
      return;
    }
    updated[opcaoIndex].procedimentos.splice(procIndex, 1);
    setOpcoes(updated);
  };

  const handleSelectProcedimento = (
    opcaoIndex: number,
    procIndex: number,
    selectedProc: Procedimento
  ) => {
    const updated = [...opcoes];
    const proc = updated[opcaoIndex].procedimentos[procIndex];
    proc.procedimento_id = selectedProc.id;
    proc.nome_procedimento = selectedProc.procedimento;
    proc.valor_sessao = selectedProc.valor;
    proc.total = (proc.num_sessoes || 1) * selectedProc.valor;
    setOpcoes(updated);
  };

  const handleUpdateProcValue = (
    opcaoIndex: number,
    procIndex: number,
    field: "num_sessoes" | "valor_sessao",
    val: number
  ) => {
    const updated = [...opcoes];
    const proc = updated[opcaoIndex].procedimentos[procIndex];
    if (field === "num_sessoes") {
      proc.num_sessoes = Math.max(1, val);
    } else {
      proc.valor_sessao = Math.max(0, val);
    }
    proc.total = proc.num_sessoes * proc.valor_sessao;
    setOpcoes(updated);
  };

  // Auxiliares de formatação e gerenciamento de formas de pagamento por opção
  const formatCurrencyBRL = (value: number) =>
    (Number.isFinite(value) ? value : 0).toLocaleString("pt-BR", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });

  const getFormaPagamento = (
    opcao: OpcaoProposta,
    tipo: "a_vista" | "parcelado"
  ): FormaPagamentoProposta | undefined => {
    return (opcao.formas_pagamento || []).find((fp) => fp.tipo === tipo);
  };

  const toggleFormaPagamento = (
    opcaoId: string,
    tipo: "a_vista" | "parcelado"
  ) => {
    const target = opcoes.find((opc) => opc.id === opcaoId);
    if (!target) return;

    const currentFormas = Array.isArray(target.formas_pagamento)
      ? target.formas_pagamento
      : [];
    const exists = currentFormas.some((fp) => fp.tipo === tipo);

    if (exists && currentFormas.length <= 1) {
      toast({
        type: "warning",
        title: "Condição obrigatória",
        description: "Mantenha ao menos uma condição de pagamento ativa nesta opção.",
      });
      return;
    }

    setOpcoes((prev) =>
      prev.map((opc) => {
        if (opc.id !== opcaoId) return opc;
        const formas = Array.isArray(opc.formas_pagamento)
          ? [...opc.formas_pagamento]
          : [];

        if (exists) {
          return {
            ...opc,
            formas_pagamento: formas.filter((fp) => fp.tipo !== tipo),
          };
        }

        const novaForma: FormaPagamentoProposta =
          tipo === "a_vista"
            ? { tipo: "a_vista", desconto: 10 }
            : { tipo: "parcelado", num_parcelas: 10 };

        return {
          ...opc,
          formas_pagamento:
            tipo === "a_vista" ? [novaForma, ...formas] : [...formas, novaForma],
        };
      })
    );
  };

  const updateDescontoAVista = (opcaoId: string, desconto: number) => {
    const clamped = Number.isFinite(desconto)
      ? Math.min(100, Math.max(0, desconto))
      : 0;

    setOpcoes((prev) =>
      prev.map((opc) => {
        if (opc.id !== opcaoId) return opc;
        const formas = Array.isArray(opc.formas_pagamento)
          ? opc.formas_pagamento
          : [];
        const hasAVista = formas.some((fp) => fp.tipo === "a_vista");
        const nextFormas: FormaPagamentoProposta[] = hasAVista
          ? formas.map((fp) =>
              fp.tipo === "a_vista" ? { ...fp, desconto: clamped } : fp
            )
          : [{ tipo: "a_vista", desconto: clamped }, ...formas];

        return {
          ...opc,
          formas_pagamento: nextFormas,
        };
      })
    );
  };

  const updateNumParcelas = (opcaoId: string, numParcelas: number) => {
    const clamped = Number.isFinite(numParcelas)
      ? Math.min(12, Math.max(1, Math.round(numParcelas)))
      : 1;

    setOpcoes((prev) =>
      prev.map((opc) => {
        if (opc.id !== opcaoId) return opc;
        const formas = Array.isArray(opc.formas_pagamento)
          ? opc.formas_pagamento
          : [];
        const hasParcelado = formas.some((fp) => fp.tipo === "parcelado");
        const nextFormas: FormaPagamentoProposta[] = hasParcelado
          ? formas.map((fp) =>
              fp.tipo === "parcelado" ? { ...fp, num_parcelas: clamped } : fp
            )
          : [...formas, { tipo: "parcelado", num_parcelas: clamped }];

        return {
          ...opc,
          formas_pagamento: nextFormas,
        };
      })
    );
  };

  const sanitizeFormasPagamento = (
    formas?: FormaPagamentoProposta[]
  ): FormaPagamentoProposta[] => {
    if (!Array.isArray(formas) || formas.length === 0) {
      return [{ tipo: "a_vista", desconto: 0 }];
    }
    return formas.map((fp) => {
      if (fp.tipo === "a_vista") {
        const raw = Number(fp.desconto);
        const desconto = Number.isFinite(raw)
          ? Math.min(100, Math.max(0, Math.round(raw * 100) / 100))
          : 0;
        return { tipo: "a_vista", desconto };
      }
      const rawParcelas = Number(fp.num_parcelas);
      const num_parcelas = Number.isFinite(rawParcelas)
        ? Math.min(12, Math.max(1, Math.round(rawParcelas)))
        : 1;
      return { tipo: "parcelado", num_parcelas };
    });
  };

  // Gerenciamento de Cronograma
  const handleAddEtapa = () => {
    setEtapas([
      ...etapas,
      {
        id: crypto.randomUUID(),
        tipo_data: "unica",
        data: new Date().toISOString().split("T")[0],
        desc_etapa: "Nova sessão clínica do protocolo",
      },
    ]);
  };

  const handleRemoveEtapa = (index: number) => {
    setEtapas(etapas.filter((_, idx) => idx !== index));
  };

  const handleUpdateEtapa = (index: number, field: keyof EtapaCronograma, value: any) => {
    const updated = [...etapas];
    updated[index] = { ...updated[index], [field]: value };
    setEtapas(updated);
  };

  // Gerenciamento de Tópicos
  const handleAddTopico = () => {
    setTopicos([
      ...topicos,
      {
        id: crypto.randomUUID(),
        titulo: "Nova Orientação",
        texto: "Descreva recomendações, cuidados específicos ou observações adicionais.",
      },
    ]);
  };

  const handleRemoveTopico = (index: number) => {
    setTopicos(topicos.filter((_, idx) => idx !== index));
  };

  const handleUpdateTopico = (index: number, field: keyof TopicoProposta, value: string) => {
    const updated = [...topicos];
    updated[index] = { ...updated[index], [field]: value };
    setTopicos(updated);
  };

  // Submissão
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!titulo.trim()) {
      toast({
        type: "warning",
        title: "Título obrigatório",
        description: "Dê um nome para identificar a proposta (ex: Protocolo Harmonização Facial).",
      });
      return;
    }

    if (opcoes.length === 0) {
      toast({
        type: "warning",
        title: "Opção obrigatória",
        description: "Adicione ao menos uma opção de protocolo à proposta.",
      });
      return;
    }

    for (let i = 0; i < opcoes.length; i++) {
      if (!opcoes[i].procedimentos || opcoes[i].procedimentos.length === 0) {
        toast({
          type: "warning",
          title: "Procedimentos ausentes",
          description: `A ${opcoes[i].titulo || `Opção #${i + 1}`} não possui procedimentos cadastrados.`,
        });
        return;
      }
    }

    setIsSaving(true);
    try {
      const sanitizedOpcoes: OpcaoProposta[] = opcoes.map((opc) => ({
        ...opc,
        formas_pagamento: sanitizeFormasPagamento(opc.formas_pagamento),
      }));

      const input: PropostaInput = {
        paciente_id: pacienteId,
        titulo: titulo.trim(),
        objetivo: objetivo.trim(),
        profissional: profissional.trim() || "Dra. Juliana Sena",
        status: propostaToEdit?.status || "Ativo",
        opcoes: sanitizedOpcoes,
        cronograma: {
          titulo: cronogramaTitulo.trim() || "Cronograma Clínico Inicial",
          etapas,
        },
        topicos,
      };

      const res = await saveProposta(input, propostaToEdit?.id);

      if (res.success && res.data) {
        toast({
          type: "success",
          title: "Proposta Salva!",
          description: "O planejamento clínico foi gerado e assinado digitalmente com SHA-256.",
        });
        onSaved(res.data);
        onClose();
      } else {
        throw new Error(res.error || "Erro ao salvar proposta.");
      }
    } catch (err: any) {
      toast({
        type: "error",
        title: "Falha ao salvar",
        description: err.message || "Tente novamente mais tarde.",
      });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-200"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-4xl max-h-[92vh] bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden animate-in zoom-in-95 duration-200">
        {/* Header */}
        <div className="shrink-0 p-5 sm:p-6 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-teal-100 dark:bg-teal-950/70 text-teal-700 dark:text-teal-300 flex items-center justify-center shrink-0">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100">
                {propostaToEdit ? "Editar Proposta de Planejamento" : "Nova Proposta de Planejamento"}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Paciente: <span className="font-semibold text-slate-700 dark:text-slate-300">{patientData?.nome || "Paciente"}</span>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-full text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-6">
          {/* Informações Básicas */}
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-4">
              <div className="w-full col-span-full">
                <label className="block text-xs font-bold uppercase tracking-wider text-on-surface-variant mb-1.5">
                  Título da Proposta *
                </label>
                <TituloPropostaCombobox
                  value={titulo}
                  onChange={(val) => setTitulo(val)}
                  onSelectModelo={handleSelectModelo}
                  catalogo={catalogoPropostas}
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-1.5">
                Objetivo Clínico do Plano
              </label>
              <textarea
                value={objetivo}
                onChange={(e) => setObjetivo(e.target.value)}
                placeholder="Ex: Estímulo de neocologênese, hidratação profunda e redução de rugas dinâmicas periorbitárias..."
                rows={2}
                className="w-full px-3.5 py-2.5 text-xs sm:text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-500"
              />
            </div>
          </div>

          {/* Opções de Protocolo */}
          <div className="space-y-4 pt-4 border-t border-slate-100 dark:border-slate-800">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-teal-600" />
                  Opções de Tratamento & Investimento ({opcoes.length})
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Crie uma ou mais alternativas de protocolo clínico para o paciente.
                </p>
              </div>

              <button
                type="button"
                onClick={handleAddOpcao}
                className="inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-full text-xs font-semibold leading-none bg-primary text-on-primary hover:bg-primary/90 active:scale-[0.98] transition-all cursor-pointer shadow-xs md-state-layer shrink-0 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span>Adicionar Opção</span>
              </button>
            </div>

            <div className="space-y-5">
              {opcoes.map((opcao, oIdx) => {
                const totalOpcao = opcao.procedimentos.reduce(
                  (acc, p) => acc + (p.total || p.num_sessoes * p.valor_sessao),
                  0
                );

                return (
                  <div
                    key={opcao.id || oIdx}
                    className="p-4 sm:p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40 space-y-4"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex-1">
                        <input
                          type="text"
                          value={opcao.titulo}
                          onChange={(e) =>
                            handleUpdateOpcaoField(oIdx, "titulo", e.target.value)
                          }
                          placeholder={`Opção #${oIdx + 1}: Nome do Protocolo`}
                          className="w-full font-bold text-sm sm:text-base text-slate-900 dark:text-slate-100 bg-transparent border-b border-dashed border-slate-300 dark:border-slate-700 pb-1 focus:outline-none focus:border-teal-500"
                        />
                      </div>

                      {opcoes.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleRemoveOpcao(oIdx)}
                          className="p-2 rounded-xl text-error hover:bg-error-container transition-colors cursor-pointer"
                          title="Remover esta opção"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                          Descrição da Opção
                        </label>
                        <input
                          type="text"
                          value={opcao.descricao}
                          onChange={(e) =>
                            handleUpdateOpcaoField(oIdx, "descricao", e.target.value)
                          }
                          placeholder="Ex: Protocolo padrão com foco em textura facial..."
                          className="w-full px-3 py-1.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-teal-500"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                          Benefícios Esperados
                        </label>
                        <input
                          type="text"
                          value={opcao.beneficios || ""}
                          onChange={(e) =>
                            handleUpdateOpcaoField(oIdx, "beneficios", e.target.value)
                          }
                          placeholder="Ex: Melhora na elasticidade e luminosidade imediata..."
                          className="w-full px-3 py-1.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-teal-500"
                        />
                      </div>
                    </div>

                    {/* Procedimentos da Opção */}
                    <div className="space-y-2 pt-2 border-t border-slate-200/80 dark:border-slate-700/80">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                          Procedimentos Inclusos
                        </span>
                        <button
                          type="button"
                          onClick={() => handleAddProcedimento(oIdx)}
                          className="inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-full text-xs font-semibold leading-none bg-primary-container text-on-primary-container hover:bg-primary-container/80 active:scale-[0.98] transition-all cursor-pointer shadow-xs md-state-layer shrink-0 whitespace-nowrap"
                        >
                          <Plus className="w-3.5 h-3.5 shrink-0" />
                          <span>Adicionar Procedimento</span>
                        </button>
                      </div>

                      <div className="space-y-2">
                        {opcao.procedimentos.map((proc, pIdx) => (
                          <div
                            key={proc.procedimento_id || pIdx}
                            className="flex flex-wrap sm:flex-nowrap items-center gap-2 p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                          >
                            <div className="flex-1 min-w-[200px]">
                              <ProcedimentoCombobox
                                valueId={proc.procedimento_id}
                                valueName={proc.nome_procedimento}
                                onSelect={(selected) =>
                                  handleSelectProcedimento(oIdx, pIdx, selected)
                                }
                                procedimentos={procedimentosList}
                              />
                            </div>

                            <div className="flex items-center gap-2">
                              <div className="w-20">
                                <label className="block text-[9px] uppercase font-bold text-slate-400 dark:text-slate-500 mb-0.5">
                                  Sessões
                                </label>
                                <input
                                  type="number"
                                  min={1}
                                  step={1}
                                  value={proc.num_sessoes}
                                  onChange={(e) => {
                                    const val = Math.max(1, parseInt(e.target.value, 10) || 1);
                                    handleUpdateProcValue(oIdx, pIdx, "num_sessoes", val);
                                  }}
                                  className="w-full px-2 py-1.5 text-xs text-center font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1.5 focus:ring-teal-500"
                                />
                              </div>

                              <div className="w-28">
                                <label className="block text-[9px] uppercase font-bold text-slate-400 dark:text-slate-500 mb-0.5">
                                  Valor/Sessão (R$)
                                </label>
                                <input
                                  type="number"
                                  min={0}
                                  step="10"
                                  value={proc.valor_sessao}
                                  onChange={(e) =>
                                    handleUpdateProcValue(
                                      oIdx,
                                      pIdx,
                                      "valor_sessao",
                                      parseFloat(e.target.value) || 0
                                    )
                                  }
                                  className="w-full px-2 py-1.5 text-xs text-right font-mono rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1.5 focus:ring-teal-500"
                                />
                              </div>

                              <div className="w-24 text-right">
                                <span className="block text-[9px] uppercase font-bold text-slate-400 dark:text-slate-500 mb-0.5">
                                  Subtotal
                                </span>
                                <span className="text-xs font-bold text-slate-800 dark:text-slate-200 font-mono">
                                  R$ {(proc.total || proc.num_sessoes * proc.valor_sessao).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
                                </span>
                              </div>

                              <button
                                type="button"
                                onClick={() => handleRemoveProcedimento(oIdx, pIdx)}
                                className="p-2 rounded-xl text-error hover:bg-error-container transition-colors cursor-pointer"
                                title="Remover procedimento"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>

                      <div className="flex justify-end pt-2">
                        <span className="text-xs font-semibold text-on-surface-variant">
                          Total da Opção:{" "}
                          <strong className="text-primary font-mono text-sm ml-1">
                            R$ {formatCurrencyBRL(totalOpcao)}
                          </strong>
                        </span>
                      </div>
                    </div>

                    {/* Condições de Pagamento */}
                    {(() => {
                      const aVistaConfig = getFormaPagamento(opcao, "a_vista");
                      const parceladoConfig = getFormaPagamento(opcao, "parcelado");
                      const isAVistaAtivo = Boolean(aVistaConfig);
                      const isParceladoAtivo = Boolean(parceladoConfig);
                      const descontoAVista = aVistaConfig?.desconto ?? 0;
                      const valorAVista = totalOpcao * (1 - descontoAVista / 100);
                      const economiaAVista = Math.max(0, totalOpcao - valorAVista);
                      const numParcelas = Math.min(
                        12,
                        Math.max(1, Math.round(parceladoConfig?.num_parcelas ?? 1))
                      );
                      const valorParcela = totalOpcao / numParcelas;

                      return (
                        <div className="space-y-3 pt-3 border-t border-outline-variant">
                          <div className="flex items-center justify-between gap-2">
                            <h4 className="text-[11px] font-bold uppercase tracking-wider text-on-surface-variant flex items-center gap-1.5">
                              <CreditCard className="w-3.5 h-3.5 text-primary shrink-0" />
                              <span>CONDIÇÕES DE PAGAMENTO</span>
                            </h4>
                            <span className="text-[11px] text-on-surface-variant">
                              Configure desconto e parcelamento
                            </span>
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            {/* Cartão 1 — Pagamento à Vista */}
                            <div
                              className={`p-3.5 rounded-md-lg border transition-colors space-y-3 ${
                                isAVistaAtivo
                                  ? "border-primary/40 bg-surface-container-lowest"
                                  : "border-outline-variant bg-surface-container/60 opacity-75"
                              }`}
                            >
                              <label className="flex items-center justify-between gap-3 min-h-[44px] cursor-pointer select-none">
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <input
                                    type="checkbox"
                                    checked={isAVistaAtivo}
                                    onChange={() =>
                                      toggleFormaPagamento(opcao.id, "a_vista")
                                    }
                                    className="h-4 w-4 rounded-sm border border-outline accent-primary cursor-pointer shrink-0"
                                  />
                                  <div className="min-w-0">
                                    <span className="block text-xs font-bold text-on-surface">
                                      À Vista
                                    </span>
                                    <span className="block text-[11px] text-on-surface-variant">
                                      Pix, dinheiro ou transferência
                                    </span>
                                  </div>
                                </div>
                                <span
                                  className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md-full shrink-0 ${
                                    isAVistaAtivo
                                      ? "bg-primary-container text-on-primary-container"
                                      : "bg-surface-container-high text-on-surface-variant"
                                  }`}
                                >
                                  {isAVistaAtivo ? "Ativo" : "Inativo"}
                                </span>
                              </label>

                              {isAVistaAtivo && (
                                <div className="space-y-2.5 pt-2 border-t border-outline-variant/60">
                                  <div>
                                    <label className="block text-[11px] font-semibold text-on-surface-variant mb-1">
                                      Desconto (%)
                                    </label>
                                    <input
                                      type="number"
                                      min={0}
                                      max={100}
                                      step="0.5"
                                      value={descontoAVista}
                                      onChange={(e) => {
                                        const raw = e.target.value.trim();
                                        if (raw === "") {
                                          updateDescontoAVista(opcao.id, 0);
                                          return;
                                        }
                                        const parsed = parseFloat(
                                          raw.replace(",", ".")
                                        );
                                        updateDescontoAVista(
                                          opcao.id,
                                          Number.isNaN(parsed) ? 0 : parsed
                                        );
                                      }}
                                      placeholder="0"
                                      className="w-full min-h-[44px] px-3 py-2 text-xs sm:text-sm font-mono font-semibold rounded-md-md border border-outline-variant bg-surface-container text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:ring-2 focus:ring-primary transition-all"
                                    />
                                  </div>

                                  <div className="p-2.5 rounded-md-md bg-surface-container flex flex-wrap items-center justify-between gap-2">
                                    <div className="text-xs text-on-surface-variant">
                                      Valor à vista:{" "}
                                      <strong className="font-mono font-bold text-on-surface">
                                        R$ {formatCurrencyBRL(valorAVista)}
                                      </strong>
                                    </div>
                                    {descontoAVista > 0 && (
                                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md-full bg-success-container text-on-success-container font-mono">
                                        Economia: R$ {formatCurrencyBRL(economiaAVista)}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              )}
                            </div>

                            {/* Cartão 2 — Pagamento Parcelado */}
                            <div
                              className={`p-3.5 rounded-md-lg border transition-colors space-y-3 ${
                                isParceladoAtivo
                                  ? "border-primary/40 bg-surface-container-lowest"
                                  : "border-outline-variant bg-surface-container/60 opacity-75"
                              }`}
                            >
                              <label className="flex items-center justify-between gap-3 min-h-[44px] cursor-pointer select-none">
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <input
                                    type="checkbox"
                                    checked={isParceladoAtivo}
                                    onChange={() =>
                                      toggleFormaPagamento(opcao.id, "parcelado")
                                    }
                                    className="h-4 w-4 rounded-sm border border-outline accent-primary cursor-pointer shrink-0"
                                  />
                                  <div className="min-w-0">
                                    <span className="block text-xs font-bold text-on-surface">
                                      Parcelado
                                    </span>
                                    <span className="block text-[11px] text-on-surface-variant">
                                      Cartão de crédito sem juros
                                    </span>
                                  </div>
                                </div>
                                <span
                                  className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md-full shrink-0 ${
                                    isParceladoAtivo
                                      ? "bg-primary-container text-on-primary-container"
                                      : "bg-surface-container-high text-on-surface-variant"
                                  }`}
                                >
                                  {isParceladoAtivo ? "Ativo" : "Inativo"}
                                </span>
                              </label>

                              {isParceladoAtivo && (
                                <div className="space-y-2.5 pt-2 border-t border-outline-variant/60">
                                  <div>
                                    <label className="block text-[11px] font-semibold text-on-surface-variant mb-1">
                                      Nº de Parcelas (1 a 12x)
                                    </label>
                                    <select
                                      value={numParcelas}
                                      onChange={(e) => {
                                        const parsed = parseInt(e.target.value, 10);
                                        updateNumParcelas(
                                          opcao.id,
                                          Number.isNaN(parsed) ? 1 : parsed
                                        );
                                      }}
                                      className="w-full min-h-[44px] px-3 py-2 text-xs sm:text-sm font-semibold rounded-md-md border border-outline-variant bg-surface-container text-on-surface focus:outline-none focus:ring-2 focus:ring-primary transition-all cursor-pointer"
                                    >
                                      {Array.from({ length: 12 }, (_, idx) => idx + 1).map(
                                        (parcela) => (
                                          <option key={parcela} value={parcela}>
                                            {parcela}x sem juros
                                          </option>
                                        )
                                      )}
                                    </select>
                                  </div>

                                  <div className="p-2.5 rounded-md-md bg-surface-container text-xs text-on-surface-variant">
                                    <strong className="font-mono font-bold text-on-surface">
                                      {numParcelas}x de R$ {formatCurrencyBRL(valorParcela)}
                                    </strong>{" "}
                                    sem juros
                                  </div>
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Cronograma Clínico */}
          <div className="space-y-4 pt-4 border-t border-slate-100 dark:border-slate-800">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-teal-600" />
                  Cronograma Clínico Sugerido
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Defina datas pontuais ou períodos de acompanhamento para as etapas do plano.
                </p>
              </div>

              <button
                type="button"
                onClick={handleAddEtapa}
                className="inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-full text-xs font-semibold leading-none bg-primary text-on-primary hover:bg-primary/90 active:scale-[0.98] transition-all cursor-pointer shadow-xs md-state-layer shrink-0 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span>Adicionar Etapa</span>
              </button>
            </div>

            <div className="space-y-3">
              {etapas.map((etapa, eIdx) => (
                <div
                  key={etapa.id || eIdx}
                  className="flex flex-wrap sm:flex-nowrap items-center gap-3 p-3 rounded-xl bg-slate-50/60 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800"
                >
                  <div className="w-28 shrink-0">
                    <select
                      value={etapa.tipo_data}
                      onChange={(e) =>
                        handleUpdateEtapa(eIdx, "tipo_data", e.target.value as any)
                      }
                      className="w-full p-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200"
                    >
                      <option value="unica">Data Única</option>
                      <option value="periodo">Período</option>
                    </select>
                  </div>

                  {etapa.tipo_data === "periodo" ? (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <input
                        type="date"
                        value={etapa.data_inicio || ""}
                        onChange={(e) => handleUpdateEtapa(eIdx, "data_inicio", e.target.value)}
                        className="p-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200"
                      />
                      <span className="text-xs text-slate-400">até</span>
                      <input
                        type="date"
                        value={etapa.data_fim || ""}
                        onChange={(e) => handleUpdateEtapa(eIdx, "data_fim", e.target.value)}
                        className="p-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200"
                      />
                    </div>
                  ) : (
                    <div className="shrink-0">
                      <input
                        type="date"
                        value={etapa.data || ""}
                        onChange={(e) => handleUpdateEtapa(eIdx, "data", e.target.value)}
                        className="p-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200"
                      />
                    </div>
                  )}

                  <div className="flex-1 min-w-[200px]">
                    <input
                      type="text"
                      value={etapa.desc_etapa}
                      onChange={(e) => handleUpdateEtapa(eIdx, "desc_etapa", e.target.value)}
                      placeholder="Descrição da sessão ou entrega clínica..."
                      className="w-full p-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200"
                    />
                  </div>

                  <button
                    type="button"
                    onClick={() => handleRemoveEtapa(eIdx)}
                    className="p-2 rounded-xl text-error hover:bg-error-container transition-colors cursor-pointer"
                    title="Remover etapa"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Tópicos e Orientações Adicionais */}
          <div className="space-y-4 pt-4 border-t border-slate-100 dark:border-slate-800">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                  <FileText className="w-3.5 h-3.5 text-teal-600" />
                  Tópicos & Orientações Adicionais
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Orientações de cuidados, esclarecimentos e condutas personalizadas.
                </p>
              </div>

              <button
                type="button"
                onClick={handleAddTopico}
                className="inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-full text-xs font-semibold leading-none bg-primary text-on-primary hover:bg-primary/90 active:scale-[0.98] transition-all cursor-pointer shadow-xs md-state-layer shrink-0 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span>Adicionar Tópico</span>
              </button>
            </div>

            <div className="space-y-3">
              {topicos.map((topico, tIdx) => (
                <div
                  key={topico.id || tIdx}
                  className="p-3.5 rounded-xl bg-slate-50/60 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <input
                      type="text"
                      value={topico.titulo}
                      onChange={(e) => handleUpdateTopico(tIdx, "titulo", e.target.value)}
                      placeholder="Título do Tópico..."
                      className="font-bold text-xs text-slate-800 dark:text-slate-200 bg-transparent border-b border-dashed border-slate-300 dark:border-slate-700 pb-0.5 focus:outline-none flex-1"
                    />
                    <button
                      type="button"
                      onClick={() => handleRemoveTopico(tIdx)}
                      className="p-2 rounded-xl text-error hover:bg-error-container transition-colors cursor-pointer"
                      title="Remover tópico"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <textarea
                    rows={2}
                    value={topico.texto}
                    onChange={(e) => handleUpdateTopico(tIdx, "texto", e.target.value)}
                    placeholder="Instruções ou orientações detalhadas..."
                    className="w-full p-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 focus:outline-none"
                  />
                </div>
              ))}
            </div>
          </div>
        </form>

        {/* Modal Footer */}
        <div className="shrink-0 p-4 sm:p-5 border-t border-outline-variant bg-surface-container-low flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            className="px-5 py-2 text-xs font-semibold text-on-surface-variant hover:bg-surface-container-high rounded-full cursor-pointer transition-colors md-state-layer"
          >
            Cancelar
          </button>

          <button
            type="button"
            onClick={handleSubmit}
            disabled={isSaving}
            className="flex items-center gap-2 px-6 py-2 text-xs font-semibold text-on-primary bg-primary hover:bg-primary/90 active:scale-[0.98] rounded-full shadow-xs transition-all disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer md-state-layer"
          >
            {isSaving ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Salvando & Assinando...</span>
              </>
            ) : (
              <>
                <Save className="w-4 h-4" />
                <span>{propostaToEdit ? "Salvar Alterações" : "Salvar & Gerar Proposta"}</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
