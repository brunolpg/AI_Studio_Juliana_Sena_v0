"use client";

import React, { useEffect, useState } from "react";
import {
  X,
  Plus,
  Trash2,
  ArrowUp,
  ArrowDown,
  HeartHandshake,
  AlertTriangle,
  AlertCircle,
  CheckCircle2,
  Calendar,
  Loader2,
  Save,
} from "lucide-react";
import {
  getHomeCareCatalogAndFormulas,
  saveHomeCareModelo,
  deleteHomeCareModelo,
} from "@/app/actions/home-care";
import { useToast } from "@/components/ui/toast";
import type {
  HomeCareModelo,
  HomeCareTopico,
  SaveHomeCareModeloInput,
} from "@/types/home-care";

export interface HomeCareFormulaOption {
  id: string;
  nome: string;
  posologia?: string | null;
  via?: string;
}

interface HomeCareModeloModalProps {
  isOpen: boolean;
  onClose: () => void;
  modelos: HomeCareModelo[];
  initialModeloId?: string | null;
  topicosCatalogo: HomeCareTopico[];
  formulas: HomeCareFormulaOption[];
  onSaved: (modelo: HomeCareModelo, topicosAtualizados?: HomeCareTopico[]) => void;
  onCatalogUpdated?: (topicos: HomeCareTopico[]) => void;
  onDeleted?: (id: string) => void;
}

interface DraftTopicoItem {
  localId: string;
  topico_id?: string | null;
  titulo: string;
  texto: string;
}

interface DraftCronogramaItem {
  localId: string;
  dia_inicio: number;
  dia_fim: number | null;
  fase_titulo: string;
  formula_id: string;
  nome_formula: string;
  posologia: string;
  objetivo_clinico: string;
}

function normalizeDiaFim(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed =
    typeof value === "number" ? value : Number(String(value).trim());
  if (!Number.isInteger(parsed) || parsed < 1) return null;
  return parsed;
}

const DEFAULT_TITULO_PROTOCOLO =
  "Protocolo de Cuidados & Orientações";
const DEFAULT_ATENCAO_CRITICA_TITULO = "ATENÇÃO CRÍTICA — CUIDADOS";
const DEFAULT_ATENCAO_CRITICA_TEXTO =
  "O resultado do procedimento estético depende diretamente da adesão ao cronograma domiciliar. Não remova crostas/casquinhas, evite exposição solar direta sem proteção e utilize exclusivamente os produtos recomendados pela profissional.";

function createLocalId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function buildEmptyTopico(): DraftTopicoItem {
  return {
    localId: createLocalId(),
    topico_id: null,
    titulo: "",
    texto: "",
  };
}

function buildDefaultCuidados(): DraftTopicoItem[] {
  return [
    {
      localId: createLocalId(),
      topico_id: null,
      titulo: "",
      texto: "",
    },
  ];
}

export function HomeCareModeloModal({
  isOpen,
  onClose,
  modelos,
  initialModeloId = null,
  topicosCatalogo,
  formulas,
  onSaved,
  onCatalogUpdated,
  onDeleted,
}: HomeCareModeloModalProps) {
  const { toast } = useToast();

  const [selectedModeloId, setSelectedModeloId] = useState<string>("");
  const [nome, setNome] = useState<string>("");
  const [tituloProtocolo, setTituloProtocolo] = useState<string>(
    DEFAULT_TITULO_PROTOCOLO
  );
  const [incluirAtencaoCritica, setIncluirAtencaoCritica] =
    useState<boolean>(true);
  const [atencaoCriticaTitulo, setAtencaoCriticaTitulo] = useState<string>(
    DEFAULT_ATENCAO_CRITICA_TITULO
  );
  const [atencaoCriticaTexto, setAtencaoCriticaTexto] = useState<string>(
    DEFAULT_ATENCAO_CRITICA_TEXTO
  );
  const [selectedAtencaoCatalogoId, setSelectedAtencaoCatalogoId] =
    useState<string>("");
  const [incluirRecomendacoes, setIncluirRecomendacoes] =
    useState<boolean>(false);

  const [cuidados, setCuidados] = useState<DraftTopicoItem[]>(
    buildDefaultCuidados()
  );
  const [cronograma, setCronograma] = useState<DraftCronogramaItem[]>([]);
  const [recomendacoes, setRecomendacoes] = useState<DraftTopicoItem[]>([]);

  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);
  const [confirmingDelete, setConfirmingDelete] = useState<boolean>(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const loadModeloIntoForm = (modelo: HomeCareModelo | null) => {
    setFormError(null);
    setSuccessMsg(null);
    setConfirmingDelete(false);
    setSelectedAtencaoCatalogoId("");

    if (!modelo) {
      setSelectedModeloId("");
      setNome("");
      setTituloProtocolo(DEFAULT_TITULO_PROTOCOLO);
      setIncluirAtencaoCritica(true);
      setAtencaoCriticaTitulo(DEFAULT_ATENCAO_CRITICA_TITULO);
      setAtencaoCriticaTexto(DEFAULT_ATENCAO_CRITICA_TEXTO);
      setIncluirRecomendacoes(false);
      setCuidados(buildDefaultCuidados());
      setCronograma([]);
      setRecomendacoes([]);
      return;
    }

    setSelectedModeloId(modelo.id);
    setNome(modelo.nome || "");
    setTituloProtocolo(modelo.titulo_protocolo || DEFAULT_TITULO_PROTOCOLO);
    setIncluirAtencaoCritica(modelo.incluir_atencao_critica !== false);
    const resolvedAtencaoTitulo =
      modelo.atencao_critica_titulo || DEFAULT_ATENCAO_CRITICA_TITULO;
    setAtencaoCriticaTitulo(resolvedAtencaoTitulo);
    setAtencaoCriticaTexto(modelo.atencao_critica_texto || "");
    const matchedAtencao =
      modelo.incluir_atencao_critica !== false && resolvedAtencaoTitulo.trim()
        ? topicosCatalogo.find(
            (t) =>
              t.grupo === "ATENCAO_CRITICA" &&
              t.titulo.trim().toLowerCase() ===
                resolvedAtencaoTitulo.trim().toLowerCase()
          )
        : undefined;
    setSelectedAtencaoCatalogoId(matchedAtencao?.id || "");
    setIncluirRecomendacoes(Boolean(modelo.incluir_recomendacoes));

    if (Array.isArray(modelo.cuidados) && modelo.cuidados.length > 0) {
      setCuidados(
        [...modelo.cuidados]
          .sort((a, b) => (a.ordem ?? 0) - (b.ordem ?? 0))
          .map((c) => ({
            localId: createLocalId(),
            topico_id: c.topico_id || null,
            titulo: c.titulo || "",
            texto: c.texto || "",
          }))
      );
    } else {
      setCuidados(buildDefaultCuidados());
    }

    if (Array.isArray(modelo.cronograma) && modelo.cronograma.length > 0) {
      setCronograma(
        [...modelo.cronograma]
          .sort((a, b) => (a.ordem ?? 0) - (b.ordem ?? 0))
          .map((cr) => ({
            localId: createLocalId(),
            dia_inicio: Number(cr.dia_inicio) || 1,
            dia_fim: normalizeDiaFim(cr.dia_fim),
            fase_titulo: cr.fase_titulo || "",
            formula_id: cr.formula_id || "",
            nome_formula: cr.nome_formula || "",
            posologia: cr.posologia || "",
            objetivo_clinico: cr.objetivo_clinico || "",
          }))
      );
    } else {
      setCronograma([]);
    }

    if (
      Array.isArray(modelo.recomendacoes) &&
      modelo.recomendacoes.length > 0
    ) {
      setRecomendacoes(
        [...modelo.recomendacoes]
          .sort((a, b) => (a.ordem ?? 0) - (b.ordem ?? 0))
          .map((r) => ({
            localId: createLocalId(),
            topico_id: r.topico_id || null,
            titulo: r.titulo || "",
            texto: r.texto || "",
          }))
      );
    } else {
      setRecomendacoes([]);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    if (initialModeloId) {
      const found = modelos.find((m) => m.id === initialModeloId) || null;
      loadModeloIntoForm(found);
    } else {
      loadModeloIntoForm(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, initialModeloId]);

  if (!isOpen) return null;

  const isBusy = isSaving || isDeleting;
  const topicosAtencao = topicosCatalogo.filter(
    (t) => t.grupo === "ATENCAO_CRITICA"
  );
  const topicosCuidados = topicosCatalogo.filter((t) => t.grupo === "CUIDADOS");
  const topicosRecomendacoes = topicosCatalogo.filter(
    (t) => t.grupo === "RECOMENDACOES"
  );

  const handleSelectModeloChange = (value: string) => {
    if (!value) {
      loadModeloIntoForm(null);
      return;
    }
    const found = modelos.find((m) => m.id === value) || null;
    loadModeloIntoForm(found);
  };

  // --- Cuidados ---
  const handleAddCuidado = () => {
    setCuidados((prev) => [...prev, buildEmptyTopico()]);
  };

  const handleRemoveCuidado = (localId: string) => {
    setCuidados((prev) => {
      if (prev.length <= 1) return prev;
      return prev.filter((item) => item.localId !== localId);
    });
  };

  const handleMoveCuidado = (index: number, direction: "up" | "down") => {
    setCuidados((prev) => {
      const targetIndex = direction === "up" ? index - 1 : index + 1;
      if (targetIndex < 0 || targetIndex >= prev.length) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(index, 1);
      copy.splice(targetIndex, 0, moved);
      return copy;
    });
  };

  const handleSelectCuidadoCatalogo = (localId: string, topicoId: string) => {
    if (!topicoId) {
      setCuidados((prev) =>
        prev.map((item) =>
          item.localId === localId ? { ...item, topico_id: null } : item
        )
      );
      return;
    }
    const found = topicosCatalogo.find((t) => t.id === topicoId);
    if (!found) return;
    setCuidados((prev) =>
      prev.map((item) =>
        item.localId === localId
          ? {
              ...item,
              topico_id: found.id,
              titulo: found.titulo,
              texto: found.texto,
            }
          : item
      )
    );
  };

  const handleUpdateCuidadoField = (
    localId: string,
    field: "titulo" | "texto",
    value: string
  ) => {
    setCuidados((prev) =>
      prev.map((item) =>
        item.localId === localId ? { ...item, [field]: value } : item
      )
    );
  };

  // --- Cronograma ---
  const handleAddCronograma = () => {
    setCronograma((prev) => {
      const lastItem = prev[prev.length - 1];
      const nextStart = lastItem
        ? (lastItem.dia_fim ?? lastItem.dia_inicio) + 1
        : 1;
      return [
        ...prev,
        {
          localId: createLocalId(),
          dia_inicio: nextStart,
          dia_fim: null,
          fase_titulo: prev.length === 0 ? "Fase Inicial de Conforto" : "",
          formula_id: "",
          nome_formula: "",
          posologia: "",
          objetivo_clinico: "",
        },
      ];
    });
  };

  const handleRemoveCronograma = (localId: string) => {
    setCronograma((prev) => prev.filter((item) => item.localId !== localId));
  };

  const handleClearCronograma = () => {
    setCronograma([]);
  };

  const handleMoveCronograma = (index: number, direction: "up" | "down") => {
    setCronograma((prev) => {
      const targetIndex = direction === "up" ? index - 1 : index + 1;
      if (targetIndex < 0 || targetIndex >= prev.length) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(index, 1);
      copy.splice(targetIndex, 0, moved);
      return copy;
    });
  };

  const handleSelectFormula = (localId: string, formulaId: string) => {
    if (!formulaId) {
      setCronograma((prev) =>
        prev.map((item) =>
          item.localId === localId ? { ...item, formula_id: "" } : item
        )
      );
      return;
    }
    const formula = formulas.find((f) => f.id === formulaId);
    if (!formula) return;
    setCronograma((prev) =>
      prev.map((item) =>
        item.localId === localId
          ? {
              ...item,
              formula_id: formula.id,
              nome_formula: formula.nome,
              posologia: formula.posologia || item.posologia,
            }
          : item
      )
    );
  };

  const handleUpdateCronogramaField = <K extends keyof DraftCronogramaItem>(
    localId: string,
    field: K,
    value: DraftCronogramaItem[K]
  ) => {
    setCronograma((prev) =>
      prev.map((item) =>
        item.localId === localId ? { ...item, [field]: value } : item
      )
    );
  };

  // --- Recomendações ---
  const handleToggleRecomendacoes = (checked: boolean) => {
    setIncluirRecomendacoes(checked);
    if (checked && recomendacoes.length === 0) {
      setRecomendacoes([buildEmptyTopico()]);
    }
  };

  const handleAddRecomendacao = () => {
    setRecomendacoes((prev) => [...prev, buildEmptyTopico()]);
  };

  const handleRemoveRecomendacao = (localId: string) => {
    setRecomendacoes((prev) => prev.filter((item) => item.localId !== localId));
  };

  const handleMoveRecomendacao = (index: number, direction: "up" | "down") => {
    setRecomendacoes((prev) => {
      const targetIndex = direction === "up" ? index - 1 : index + 1;
      if (targetIndex < 0 || targetIndex >= prev.length) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(index, 1);
      copy.splice(targetIndex, 0, moved);
      return copy;
    });
  };

  const handleSelectRecomendacaoCatalogo = (
    localId: string,
    topicoId: string
  ) => {
    if (!topicoId) {
      setRecomendacoes((prev) =>
        prev.map((item) =>
          item.localId === localId ? { ...item, topico_id: null } : item
        )
      );
      return;
    }
    const found = topicosCatalogo.find((t) => t.id === topicoId);
    if (!found) return;
    setRecomendacoes((prev) =>
      prev.map((item) =>
        item.localId === localId
          ? {
              ...item,
              topico_id: found.id,
              titulo: found.titulo,
              texto: found.texto,
            }
          : item
      )
    );
  };

  const handleUpdateRecomendacaoField = (
    localId: string,
    field: "titulo" | "texto",
    value: string
  ) => {
    setRecomendacoes((prev) =>
      prev.map((item) =>
        item.localId === localId ? { ...item, [field]: value } : item
      )
    );
  };

  // --- Excluir modelo ---
  const handleConfirmDelete = async () => {
    if (!selectedModeloId) return;
    setFormError(null);
    setSuccessMsg(null);

    try {
      setIsDeleting(true);
      const deletingId = selectedModeloId;
      const res = await deleteHomeCareModelo(deletingId);
      if (!res.success) {
        const msg = res.error || "Não foi possível excluir o modelo.";
        setFormError(msg);
        toast({
          type: "error",
          title: "Erro ao excluir modelo",
          description: msg,
        });
        return;
      }

      toast({
        type: "success",
        title: "Modelo excluído",
        description: "O modelo de Cuidados & Orientações foi removido da lista.",
      });
      onDeleted?.(deletingId);
      loadModeloIntoForm(null);
      setSuccessMsg("Modelo excluído com sucesso.");
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : "Erro inesperado ao excluir modelo de Cuidados & Orientações.";
      setFormError(msg);
      toast({
        type: "error",
        title: "Erro inesperado",
        description: msg,
      });
    } finally {
      setIsDeleting(false);
      setConfirmingDelete(false);
    }
  };

  // --- Salvar modelo ---
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSuccessMsg(null);

    if (nome.trim().length < 2) {
      setFormError("O nome do modelo deve conter ao menos 2 caracteres.");
      return;
    }

    if (tituloProtocolo.trim().length < 3) {
      setFormError("O título do protocolo deve conter ao menos 3 caracteres.");
      return;
    }

    if (incluirAtencaoCritica) {
      if (!atencaoCriticaTitulo.trim()) {
        setFormError("Informe o título da Atenção Crítica.");
        return;
      }
      if (!atencaoCriticaTexto.trim()) {
        setFormError("Informe o texto da Atenção Crítica.");
        return;
      }
    }

    if (cuidados.length === 0) {
      setFormError("Adicione ao menos 1 cuidado no Grupo 1.");
      return;
    }

    for (let i = 0; i < cuidados.length; i++) {
      if (cuidados[i].titulo.trim().length < 2) {
        setFormError(`Informe o título do Cuidado ${i + 1} (mín. 2 caracteres).`);
        return;
      }
      if (cuidados[i].texto.trim().length < 3) {
        setFormError(`Informe o texto do Cuidado ${i + 1} (mín. 3 caracteres).`);
        return;
      }
    }

    for (let i = 0; i < cronograma.length; i++) {
      const cr = cronograma[i];
      if (!Number.isInteger(Number(cr.dia_inicio)) || Number(cr.dia_inicio) < 1) {
        setFormError(
          `Na etapa ${i + 1} do cronograma, informe um Dia Inicial válido (>= 1).`
        );
        return;
      }
      const diaFimNormalizado = normalizeDiaFim(cr.dia_fim);
      if (diaFimNormalizado !== null && diaFimNormalizado < cr.dia_inicio) {
        setFormError(
          `Na etapa ${i + 1} do cronograma, o Dia Final deve ser maior ou igual ao Dia Inicial.`
        );
        return;
      }
      if (cr.objetivo_clinico.trim().length < 2) {
        setFormError(
          `Na etapa ${i + 1} do cronograma, informe o objetivo clínico (mín. 2 caracteres).`
        );
        return;
      }
    }

    const validRecomendacoes = incluirRecomendacoes
      ? recomendacoes.filter((r) => r.titulo.trim() || r.texto.trim())
      : [];

    if (incluirRecomendacoes) {
      for (let i = 0; i < validRecomendacoes.length; i++) {
        if (validRecomendacoes[i].titulo.trim().length < 2) {
          setFormError(
            `Informe o título da Recomendação ${i + 1} (mín. 2 caracteres).`
          );
          return;
        }
        if (validRecomendacoes[i].texto.trim().length < 3) {
          setFormError(
            `Informe o texto da Recomendação ${i + 1} (mín. 3 caracteres).`
          );
          return;
        }
      }
    }

    const payload: SaveHomeCareModeloInput = {
      id: selectedModeloId || undefined,
      nome: nome.trim(),
      titulo_protocolo: tituloProtocolo.trim(),
      incluir_atencao_critica: incluirAtencaoCritica,
      atencao_critica_topico_id: incluirAtencaoCritica
        ? selectedAtencaoCatalogoId || null
        : null,
      atencao_critica_titulo: incluirAtencaoCritica
        ? atencaoCriticaTitulo.trim()
        : null,
      atencao_critica_texto: incluirAtencaoCritica
        ? atencaoCriticaTexto.trim()
        : null,
      incluir_recomendacoes: incluirRecomendacoes,
      cuidados: cuidados.map((c, idx) => ({
        topico_id: c.topico_id || null,
        titulo: c.titulo.trim(),
        texto: c.texto.trim(),
        ordem: idx + 1,
      })),
      cronograma: cronograma.map((cr, idx) => ({
        ordem: idx + 1,
        dia_inicio: Number(cr.dia_inicio),
        dia_fim: normalizeDiaFim(cr.dia_fim),
        fase_titulo: cr.fase_titulo.trim() || null,
        formula_id: cr.formula_id || null,
        nome_formula: cr.nome_formula.trim() || null,
        posologia: cr.posologia.trim() || null,
        objetivo_clinico: cr.objetivo_clinico.trim(),
      })),
      recomendacoes: validRecomendacoes.map((r, idx) => ({
        topico_id: r.topico_id || null,
        titulo: r.titulo.trim(),
        texto: r.texto.trim(),
        ordem: idx + 1,
      })),
    };

    try {
      setIsSaving(true);
      const res = await saveHomeCareModelo(payload);

      if (!res.success || !res.data) {
        const msg =
          res.error || "Não foi possível salvar o modelo de Cuidados & Orientações.";
        setFormError(msg);
        toast({
          type: "error",
          title: "Erro ao salvar modelo",
          description: msg,
        });
        return;
      }

      const modeloSalvo = res.data;
      const isUpdate = Boolean(selectedModeloId);

      setSelectedModeloId(modeloSalvo.id);

      if (
        Array.isArray(modeloSalvo.cuidados) &&
        modeloSalvo.cuidados.length > 0
      ) {
        const sortedCuidados = [...modeloSalvo.cuidados].sort(
          (a, b) => (a.ordem ?? 0) - (b.ordem ?? 0)
        );
        setCuidados((prev) =>
          sortedCuidados.map((c, idx) => ({
            localId: prev[idx]?.localId || createLocalId(),
            topico_id: c.topico_id || null,
            titulo: c.titulo || "",
            texto: c.texto || "",
          }))
        );
      }

      if (incluirRecomendacoes && Array.isArray(modeloSalvo.recomendacoes)) {
        const sortedRecomendacoes = [...modeloSalvo.recomendacoes].sort(
          (a, b) => (a.ordem ?? 0) - (b.ordem ?? 0)
        );
        setRecomendacoes((prev) =>
          sortedRecomendacoes.map((r, idx) => ({
            localId: prev[idx]?.localId || createLocalId(),
            topico_id: r.topico_id || null,
            titulo: r.titulo || "",
            texto: r.texto || "",
          }))
        );
      }

      if (incluirAtencaoCritica && res.atencaoCriticaTopicoId) {
        setSelectedAtencaoCatalogoId(res.atencaoCriticaTopicoId);
      }

      let updatedTopicos = res.topicos;
      if (Array.isArray(updatedTopicos)) {
        onCatalogUpdated?.(updatedTopicos);
      } else {
        try {
          const catRes = await getHomeCareCatalogAndFormulas();
          updatedTopicos = catRes.topicos || [];
          onCatalogUpdated?.(updatedTopicos);
        } catch (catErr) {
          console.warn(
            "Aviso ao recarregar catálogo após salvar modelo:",
            catErr
          );
        }
      }

      setSuccessMsg(
        isUpdate
          ? "Modelo atualizado com sucesso!"
          : "Modelo criado com sucesso!"
      );
      toast({
        type: "success",
        title: isUpdate ? "Modelo atualizado!" : "Modelo criado com sucesso!",
        description: `O modelo "${modeloSalvo.nome}" já está disponível para uso.`,
      });

      onSaved(modeloSalvo, updatedTopicos);
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : "Erro inesperado ao salvar modelo de Cuidados & Orientações.";
      setFormError(msg);
      toast({
        type: "error",
        title: "Erro inesperado",
        description: msg,
      });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[1000000] flex items-center justify-center p-3 sm:p-4 bg-on-surface/50 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="home-care-modelo-modal-title"
    >
      <div className="w-full max-w-4xl max-h-[85dvh] flex flex-col bg-surface-container-lowest rounded-md-2xl border border-outline-variant shadow-2xl overflow-hidden animate-in zoom-in-95 duration-150">
        {/* Cabeçalho */}
        <div className="flex items-center justify-between gap-3 p-4 sm:p-5 border-b border-outline-variant bg-surface-container-low shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-md-md bg-primary-container text-on-primary-container flex items-center justify-center shrink-0">
              <HeartHandshake className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3
                id="home-care-modelo-modal-title"
                className="text-sm sm:text-base font-bold text-on-surface truncate"
              >
                Modelos de Cuidados & Orientações
              </h3>
              <p className="text-xs text-on-surface-variant truncate">
                Crie ou edite modelos reutilizáveis de cuidados pré e pós-procedimento
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={isBusy}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-md-full text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high transition-colors cursor-pointer shrink-0 disabled:opacity-50"
            aria-label="Fechar modal de modelos de Cuidados & Orientações"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Corpo Rolável */}
        <form
          id="home-care-modelo-form"
          onSubmit={handleSubmit}
          className="flex-1 overflow-y-auto p-4 sm:p-5 md:p-6 space-y-5"
        >
          {formError && (
            <div className="p-3.5 rounded-md-md bg-error-container text-on-error-container border border-error/30 text-xs font-medium flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-error" />
              <span>{formError}</span>
            </div>
          )}

          {successMsg && (
            <div className="p-3.5 rounded-md-md bg-success-container text-on-success-container border border-success/30 text-xs font-medium flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-success" />
              <span>{successMsg}</span>
            </div>
          )}

          {/* Card Superior — Seleção e Identificação */}
          <div className="p-4 sm:p-5 rounded-md-lg bg-surface-container-low border border-outline-variant space-y-4">
            {/* Linha 1: MODELO SELECIONADO + NOME DO MODELO * */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5 min-w-0">
                <label
                  htmlFor="home-care-modelo-selector"
                  className="text-xs font-bold text-on-surface uppercase tracking-wider block"
                >
                  MODELO SELECIONADO
                </label>
                <select
                  id="home-care-modelo-selector"
                  value={selectedModeloId}
                  onChange={(e) => handleSelectModeloChange(e.target.value)}
                  disabled={isBusy}
                  className="w-full min-h-[44px] px-3.5 py-2 text-xs sm:text-sm rounded-md-md border border-outline-variant bg-surface-container-lowest text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
                >
                  <option value="">+ Criar novo modelo</option>
                  {modelos.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.nome}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5 min-w-0">
                <label
                  htmlFor="home-care-modelo-nome"
                  className="text-xs font-bold text-on-surface uppercase tracking-wider block"
                >
                  NOME DO MODELO *
                </label>
                <input
                  id="home-care-modelo-nome"
                  type="text"
                  value={nome}
                  onChange={(e) => setNome(e.target.value)}
                  placeholder="Ex: Pré-Procedimento Laser, Pós-Microagulhamento"
                  required
                  className="w-full min-h-[44px] px-3.5 py-2 text-xs sm:text-sm rounded-md-md border border-outline-variant bg-surface-container-lowest text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
                />
              </div>
            </div>

            {/* Linha 2: TÍTULO DO PROTOCOLO * + Checkbox Recomendações */}
            <div className="space-y-3">
              <div className="space-y-1.5">
                <label
                  htmlFor="home-care-modelo-titulo-protocolo"
                  className="text-xs font-bold text-on-surface uppercase tracking-wider block"
                >
                  TÍTULO DO PROTOCOLO *
                </label>
                <input
                  id="home-care-modelo-titulo-protocolo"
                  type="text"
                  value={tituloProtocolo}
                  onChange={(e) => setTituloProtocolo(e.target.value)}
                  placeholder="Ex: Protocolo de Cuidados & Orientações"
                  required
                  className="w-full min-h-[44px] px-3.5 py-2 text-xs sm:text-sm rounded-md-md border border-outline-variant bg-surface-container-lowest text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
                />
              </div>

              <div className="pt-2 border-t border-outline-variant/60">
                <label
                  htmlFor="home-care-modelo-incluir-recomendacoes"
                  className="inline-flex items-center gap-2.5 min-h-[44px] cursor-pointer select-none"
                >
                  <input
                    id="home-care-modelo-incluir-recomendacoes"
                    type="checkbox"
                    checked={incluirRecomendacoes}
                    onChange={(e) =>
                      handleToggleRecomendacoes(e.target.checked)
                    }
                    className="w-4 h-4 accent-primary rounded-md-sm border-outline cursor-pointer"
                  />
                  <span className="text-xs font-bold text-warning">
                    Incluir Bloco de Recomendações Complementares
                  </span>
                </label>
              </div>
            </div>
          </div>

          {/* ATENÇÃO CRÍTICA — CUIDADOS */}
          {!incluirAtencaoCritica ? (
            <div className="p-4 rounded-md-lg border border-dashed border-warning/60 bg-warning-container/40 flex items-center justify-between flex-wrap gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-md-md bg-warning-container text-on-warning-container flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <span className="text-xs font-bold text-on-surface block">
                    Atenção Crítica (Opcional)
                  </span>
                  <span className="text-[11px] text-on-surface-variant block">
                    Destacar aviso de risco e cuidados imediatos no topo do relatório
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIncluirAtencaoCritica(true)}
                className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 rounded-md-full text-xs font-semibold bg-primary-container text-on-primary-container hover:opacity-90 transition-opacity cursor-pointer shrink-0"
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span>Adicionar Atenção Crítica</span>
              </button>
            </div>
          ) : (
            <div className="p-4 sm:p-5 rounded-md-lg border-2 border-warning/60 bg-warning-container/40 space-y-3.5">
              <div className="flex items-center justify-between flex-wrap gap-2 pb-2.5 border-b border-warning/30">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-md-md bg-warning-container text-on-warning-container flex items-center justify-center shrink-0">
                    <AlertTriangle className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <span className="text-xs font-bold text-on-warning-container uppercase tracking-wider block">
                      ATENÇÃO CRÍTICA — CUIDADOS
                    </span>
                    <span className="text-[11px] text-on-surface-variant block">
                      Banner destacado na primeira seção do relatório impresso
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  {topicosAtencao.length > 0 && (
                    <select
                      value={selectedAtencaoCatalogoId}
                      onChange={(e) => {
                        const tId = e.target.value;
                        setSelectedAtencaoCatalogoId(tId);
                        const found = topicosAtencao.find(
                          (item) => item.id === tId
                        );
                        if (found) {
                          setAtencaoCriticaTitulo(found.titulo);
                          setAtencaoCriticaTexto(found.texto);
                        }
                      }}
                      aria-label="Carregar Atenção Crítica do catálogo"
                      className="min-h-[44px] text-xs px-3 py-2 rounded-md-md border border-warning/50 bg-surface-container-lowest text-on-surface max-w-[240px] truncate"
                    >
                      <option value="">Carregar do catálogo...</option>
                      {topicosAtencao.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.titulo}
                        </option>
                      ))}
                    </select>
                  )}

                  <button
                    type="button"
                    onClick={() => setIncluirAtencaoCritica(false)}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3.5 text-xs font-semibold text-on-error-container bg-error-container hover:opacity-90 rounded-md-md border border-error/30 transition-opacity cursor-pointer"
                    title="Ocultar Atenção Crítica deste modelo"
                  >
                    <Trash2 className="w-4 h-4 shrink-0" />
                    <span>Remover Bloco</span>
                  </button>
                </div>
              </div>

              <div className="space-y-3">
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-on-surface">
                    Título da Atenção Crítica *
                  </label>
                  <input
                    type="text"
                    value={atencaoCriticaTitulo}
                    onChange={(e) => setAtencaoCriticaTitulo(e.target.value)}
                    placeholder="Ex: ATENÇÃO CRÍTICA — CUIDADOS"
                    required={incluirAtencaoCritica}
                    className="w-full min-h-[44px] px-3.5 py-2 rounded-md-md border text-xs sm:text-sm font-bold bg-surface-container-lowest border-outline-variant text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-on-surface">
                    Texto da Atenção Crítica *
                  </label>
                  <textarea
                    rows={3}
                    value={atencaoCriticaTexto}
                    onChange={(e) => setAtencaoCriticaTexto(e.target.value)}
                    placeholder="Descreva as orientações de risco, restrições e sinais de alerta imediatos..."
                    required={incluirAtencaoCritica}
                    className="w-full px-3.5 py-2.5 rounded-md-md border text-xs sm:text-sm bg-surface-container-lowest border-outline-variant text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary leading-relaxed resize-y"
                  />
                </div>
              </div>
            </div>
          )}

          {/* GRUPO 1: CUIDADOS */}
          <div className="space-y-3.5">
            <div className="flex items-center justify-between flex-wrap gap-2 pb-2 border-b border-outline-variant">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-md-full bg-primary shrink-0" />
                <h4 className="text-xs sm:text-sm font-bold text-on-surface uppercase tracking-wider">
                  Grupo 1: Cuidados ({cuidados.length})
                </h4>
              </div>
              <button
                type="button"
                onClick={handleAddCuidado}
                className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 rounded-md-full text-xs font-semibold bg-primary text-on-primary hover:opacity-95 transition-opacity cursor-pointer shrink-0"
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span>Adicionar Cuidado</span>
              </button>
            </div>

            <div className="space-y-3.5">
              {cuidados.map((item, idx) => (
                <div
                  key={item.localId}
                  className="p-4 rounded-md-lg bg-surface-container-low border border-outline-variant space-y-3"
                >
                  <div className="flex items-center justify-between flex-wrap gap-2 pb-2 border-b border-outline-variant/70">
                    <div className="flex items-center gap-2 min-w-0 flex-1 flex-wrap">
                      <span className="w-7 h-7 rounded-md-full bg-primary-container text-on-primary-container font-bold text-xs flex items-center justify-center shrink-0">
                        {idx + 1}
                      </span>

                      {topicosCuidados.length > 0 && (
                        <select
                          value={item.topico_id || ""}
                          onChange={(e) =>
                            handleSelectCuidadoCatalogo(
                              item.localId,
                              e.target.value
                            )
                          }
                          aria-label={`Carregar cuidado ${idx + 1} do catálogo`}
                          className="min-h-[44px] text-xs px-3 py-2 rounded-md-md border border-outline-variant bg-surface-container-lowest text-on-surface max-w-[260px] truncate"
                        >
                          <option value="">Carregar do Catálogo...</option>
                          {topicosCuidados.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.titulo}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleMoveCuidado(idx, "up")}
                        disabled={idx === 0}
                        className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-md-full text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high disabled:opacity-35 cursor-pointer transition-colors"
                        title="Mover cuidado para cima"
                        aria-label={`Mover cuidado ${idx + 1} para cima`}
                      >
                        <ArrowUp className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleMoveCuidado(idx, "down")}
                        disabled={idx === cuidados.length - 1}
                        className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-md-full text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high disabled:opacity-35 cursor-pointer transition-colors"
                        title="Mover cuidado para baixo"
                        aria-label={`Mover cuidado ${idx + 1} para baixo`}
                      >
                        <ArrowDown className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRemoveCuidado(item.localId)}
                        disabled={cuidados.length <= 1}
                        className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-md-full text-on-surface-variant hover:text-error hover:bg-error-container disabled:opacity-35 cursor-pointer transition-colors"
                        title="Remover cuidado"
                        aria-label={`Remover cuidado ${idx + 1}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <div className="space-y-2.5">
                    <div className="space-y-1">
                      <label className="text-xs font-semibold text-on-surface block">
                        Título *
                      </label>
                      <input
                        type="text"
                        value={item.titulo}
                        onChange={(e) =>
                          handleUpdateCuidadoField(
                            item.localId,
                            "titulo",
                            e.target.value
                          )
                        }
                        placeholder="Ex: Limpeza Suave e Higienização"
                        required
                        className="w-full min-h-[44px] px-3.5 py-2 rounded-md-md border text-xs sm:text-sm font-semibold bg-surface-container-lowest border-outline-variant text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="text-xs font-semibold text-on-surface block">
                        Texto *
                      </label>
                      <textarea
                        rows={2}
                        value={item.texto}
                        onChange={(e) =>
                          handleUpdateCuidadoField(
                            item.localId,
                            "texto",
                            e.target.value
                          )
                        }
                        placeholder="Instruções detalhadas do cuidado para o paciente..."
                        required
                        className="w-full px-3.5 py-2.5 rounded-md-md border text-xs sm:text-sm bg-surface-container-lowest border-outline-variant text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary leading-relaxed resize-y"
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* CRONOGRAMA (OPCIONAL) */}
          <div className="space-y-3.5 pt-1">
            <div className="flex items-center justify-between flex-wrap gap-2 pb-2 border-b border-outline-variant">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-md-full bg-success shrink-0" />
                <h4 className="text-xs sm:text-sm font-bold text-on-surface uppercase tracking-wider">
                  Cronograma{" "}
                  {cronograma.length > 0
                    ? `(${cronograma.length} ${
                        cronograma.length === 1 ? "etapa" : "etapas"
                      })`
                    : "(Opcional)"}
                </h4>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                {cronograma.length > 0 && (
                  <button
                    type="button"
                    onClick={handleClearCronograma}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3.5 rounded-md-full text-xs font-semibold text-on-error-container bg-error-container hover:opacity-90 border border-error/30 transition-opacity cursor-pointer"
                    title="Remover todas as etapas do cronograma"
                  >
                    <Trash2 className="w-3.5 h-3.5 shrink-0" />
                    <span>Excluir Cronograma</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleAddCronograma}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 rounded-md-full text-xs font-semibold bg-primary text-on-primary hover:opacity-95 transition-opacity cursor-pointer shrink-0"
                >
                  <Plus className="w-4 h-4 shrink-0" />
                  <span>Adicionar Etapa</span>
                </button>
              </div>
            </div>

            {cronograma.length === 0 ? (
              <div className="p-4 sm:p-5 rounded-md-lg border border-dashed border-outline-variant bg-surface-container-low flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-md-md bg-surface-container text-on-surface-variant flex items-center justify-center shrink-0">
                    <Calendar className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <span className="text-xs font-bold text-on-surface block">
                      Nenhuma etapa de cronograma cadastrada neste modelo
                    </span>
                    <span className="text-[11px] text-on-surface-variant block">
                      Adicione etapas sequenciais por dias, fases ou orientações se este protocolo incluir cronograma.
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleAddCronograma}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 rounded-md-full text-xs font-semibold bg-primary-container text-on-primary-container hover:opacity-90 transition-opacity cursor-pointer shrink-0"
                >
                  <Plus className="w-4 h-4 shrink-0" />
                  <span>Adicionar Cronograma</span>
                </button>
              </div>
            ) : (
              <div className="space-y-3.5">
                {cronograma.map((item, idx) => (
                  <div
                    key={item.localId}
                    className="p-4 rounded-md-lg bg-surface-container-low border border-outline-variant space-y-3"
                  >
                    <div className="flex items-center justify-between flex-wrap gap-2 pb-2 border-b border-outline-variant/70">
                      <div className="flex items-center gap-2 min-w-0 flex-wrap">
                        <span className="w-7 h-7 rounded-md-full bg-success-container text-on-success-container font-bold text-xs flex items-center justify-center shrink-0">
                          {idx + 1}
                        </span>
                        <span className="text-xs font-bold text-on-surface">
                          Etapa {idx + 1}
                        </span>

                        {formulas.length > 0 && (
                          <select
                            value={item.formula_id || ""}
                            onChange={(e) =>
                              handleSelectFormula(item.localId, e.target.value)
                            }
                            aria-label={`Carregar fórmula magistral para etapa ${idx + 1}`}
                            className="min-h-[44px] text-xs px-3 py-2 rounded-md-md border border-outline-variant bg-surface-container-lowest text-on-surface max-w-[240px] truncate"
                          >
                            <option value="">Carregar Fórmula...</option>
                            {formulas.map((f) => (
                              <option key={f.id} value={f.id}>
                                {f.nome}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleMoveCronograma(idx, "up")}
                          disabled={idx === 0}
                          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-md-full text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high disabled:opacity-35 cursor-pointer transition-colors"
                          title="Mover etapa para cima"
                          aria-label={`Mover etapa ${idx + 1} para cima`}
                        >
                          <ArrowUp className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleMoveCronograma(idx, "down")}
                          disabled={idx === cronograma.length - 1}
                          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-md-full text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high disabled:opacity-35 cursor-pointer transition-colors"
                          title="Mover etapa para baixo"
                          aria-label={`Mover etapa ${idx + 1} para baixo`}
                        >
                          <ArrowDown className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveCronograma(item.localId)}
                          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-md-full text-on-surface-variant hover:text-error hover:bg-error-container cursor-pointer transition-colors"
                          title="Remover etapa"
                          aria-label={`Remover etapa ${idx + 1}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="space-y-1">
                        <label className="text-xs font-semibold text-on-surface block">
                          Dia Inicial *
                        </label>
                        <input
                          type="number"
                          min={1}
                          value={item.dia_inicio}
                          onChange={(e) =>
                            handleUpdateCronogramaField(
                              item.localId,
                              "dia_inicio",
                              parseInt(e.target.value, 10) || 1
                            )
                          }
                          required
                          className="w-full min-h-[44px] px-3 py-2 rounded-md-md border text-xs sm:text-sm bg-surface-container-lowest border-outline-variant text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="text-xs font-semibold text-on-surface block">
                          Dia Final (Opcional)
                        </label>
                        <input
                          type="number"
                          min={1}
                          value={item.dia_fim ?? ""}
                          onChange={(e) => {
                            const raw = e.target.value.trim();
                            if (!raw) {
                              handleUpdateCronogramaField(
                                item.localId,
                                "dia_fim",
                                null
                              );
                              return;
                            }
                            const parsed = Number.parseInt(raw, 10);
                            handleUpdateCronogramaField(
                              item.localId,
                              "dia_fim",
                              Number.isNaN(parsed) ? null : parsed
                            );
                          }}
                          placeholder="Opcional"
                          className="w-full min-h-[44px] px-3 py-2 rounded-md-md border text-xs sm:text-sm bg-surface-container-lowest border-outline-variant text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="text-xs font-semibold text-on-surface block">
                          Título da Fase (Opcional)
                        </label>
                        <input
                          type="text"
                          value={item.fase_titulo}
                          onChange={(e) =>
                            handleUpdateCronogramaField(
                              item.localId,
                              "fase_titulo",
                              e.target.value
                            )
                          }
                          placeholder="Ex: Fase de Barreira"
                          className="w-full min-h-[44px] px-3 py-2 rounded-md-md border text-xs sm:text-sm bg-surface-container-lowest border-outline-variant text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
                        />
                      </div>
                    </div>

                    <div className="space-y-2.5">
                      <div className="space-y-1">
                        <label className="text-xs font-semibold text-on-surface block">
                          Nome do Produto / Fórmula (Opcional)
                        </label>
                        <input
                          type="text"
                          value={item.nome_formula}
                          onChange={(e) =>
                            handleUpdateCronogramaField(
                              item.localId,
                              "nome_formula",
                              e.target.value
                            )
                          }
                          placeholder="Ex: Bálsamo Regenerador Dérmico 30g"
                          className="w-full min-h-[44px] px-3.5 py-2 rounded-md-md border text-xs sm:text-sm font-semibold bg-surface-container-lowest border-outline-variant text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="text-xs font-semibold text-on-surface block">
                          Posologia e Frequência (Opcional)
                        </label>
                        <input
                          type="text"
                          value={item.posologia}
                          onChange={(e) =>
                            handleUpdateCronogramaField(
                              item.localId,
                              "posologia",
                              e.target.value
                            )
                          }
                          placeholder="Ex: Aplicar camada fina 3x ao dia (manhã, tarde e noite)"
                          className="w-full min-h-[44px] px-3.5 py-2 rounded-md-md border text-xs sm:text-sm bg-surface-container-lowest border-outline-variant text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="text-xs font-semibold text-on-surface block">
                          Objetivo Clínico *
                        </label>
                        <input
                          type="text"
                          value={item.objetivo_clinico}
                          onChange={(e) =>
                            handleUpdateCronogramaField(
                              item.localId,
                              "objetivo_clinico",
                              e.target.value
                            )
                          }
                          placeholder="Ex: Promover reepitelização acelerada e restaurar a barreira cutânea"
                          required
                          className="w-full min-h-[44px] px-3.5 py-2 rounded-md-md border text-xs sm:text-sm bg-surface-container-lowest border-outline-variant text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* RECOMENDAÇÕES COMPLEMENTARES (CONDICIONAL AO CHECKBOX) */}
          {incluirRecomendacoes && (
            <div className="space-y-3.5 pt-1">
              <div className="flex items-center justify-between flex-wrap gap-2 pb-2 border-b border-outline-variant">
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-md-full bg-warning shrink-0" />
                  <h4 className="text-xs sm:text-sm font-bold text-on-surface uppercase tracking-wider">
                    Recomendações Complementares ({recomendacoes.length})
                  </h4>
                </div>
                <button
                  type="button"
                  onClick={handleAddRecomendacao}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 rounded-md-full text-xs font-semibold bg-primary text-on-primary hover:opacity-95 transition-opacity cursor-pointer shrink-0"
                >
                  <Plus className="w-4 h-4 shrink-0" />
                  <span>Adicionar Recomendação</span>
                </button>
              </div>

              {recomendacoes.length === 0 ? (
                <div className="p-4 rounded-md-lg border border-dashed border-outline-variant bg-surface-container-low text-center text-xs text-on-surface-variant">
                  Nenhuma recomendação adicionada. Clique em &ldquo;Adicionar Recomendação&rdquo; para incluir itens.
                </div>
              ) : (
                <div className="space-y-3.5">
                  {recomendacoes.map((item, idx) => (
                    <div
                      key={item.localId}
                      className="p-4 rounded-md-lg bg-surface-container-low border border-outline-variant space-y-3"
                    >
                      <div className="flex items-center justify-between flex-wrap gap-2 pb-2 border-b border-outline-variant/70">
                        <div className="flex items-center gap-2 min-w-0 flex-1 flex-wrap">
                          <span className="w-7 h-7 rounded-md-full bg-warning-container text-on-warning-container font-bold text-xs flex items-center justify-center shrink-0">
                            {idx + 1}
                          </span>

                          {topicosRecomendacoes.length > 0 && (
                            <select
                              value={item.topico_id || ""}
                              onChange={(e) =>
                                handleSelectRecomendacaoCatalogo(
                                  item.localId,
                                  e.target.value
                                )
                              }
                              aria-label={`Carregar recomendação ${idx + 1} do catálogo`}
                              className="min-h-[44px] text-xs px-3 py-2 rounded-md-md border border-outline-variant bg-surface-container-lowest text-on-surface max-w-[260px] truncate"
                            >
                              <option value="">Carregar do Catálogo...</option>
                              {topicosRecomendacoes.map((t) => (
                                <option key={t.id} value={t.id}>
                                  {t.titulo}
                                </option>
                              ))}
                            </select>
                          )}
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleMoveRecomendacao(idx, "up")}
                            disabled={idx === 0}
                            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-md-full text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high disabled:opacity-35 cursor-pointer transition-colors"
                            title="Mover recomendação para cima"
                            aria-label={`Mover recomendação ${idx + 1} para cima`}
                          >
                            <ArrowUp className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleMoveRecomendacao(idx, "down")}
                            disabled={idx === recomendacoes.length - 1}
                            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-md-full text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high disabled:opacity-35 cursor-pointer transition-colors"
                            title="Mover recomendação para baixo"
                            aria-label={`Mover recomendação ${idx + 1} para baixo`}
                          >
                            <ArrowDown className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              handleRemoveRecomendacao(item.localId)
                            }
                            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-md-full text-on-surface-variant hover:text-error hover:bg-error-container cursor-pointer transition-colors"
                            title="Remover recomendação"
                            aria-label={`Remover recomendação ${idx + 1}`}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      <div className="space-y-2.5">
                        <div className="space-y-1">
                          <label className="text-xs font-semibold text-on-surface block">
                            Título *
                          </label>
                          <input
                            type="text"
                            value={item.titulo}
                            onChange={(e) =>
                              handleUpdateRecomendacaoField(
                                item.localId,
                                "titulo",
                                e.target.value
                              )
                            }
                            placeholder="Ex: Não puxar crostas ou casquinhas"
                            required={incluirRecomendacoes}
                            className="w-full min-h-[44px] px-3.5 py-2 rounded-md-md border text-xs sm:text-sm font-semibold bg-surface-container-lowest border-outline-variant text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
                          />
                        </div>

                        <div className="space-y-1">
                          <label className="text-xs font-semibold text-on-surface block">
                            Texto *
                          </label>
                          <textarea
                            rows={2}
                            value={item.texto}
                            onChange={(e) =>
                              handleUpdateRecomendacaoField(
                                item.localId,
                                "texto",
                                e.target.value
                              )
                            }
                            placeholder="Instruções da recomendação complementar..."
                            required={incluirRecomendacoes}
                            className="w-full px-3.5 py-2.5 rounded-md-md border text-xs sm:text-sm bg-surface-container-lowest border-outline-variant text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary leading-relaxed resize-y"
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </form>

        {/* Rodapé Fixo */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 p-4 sm:p-5 border-t border-outline-variant bg-surface-container-low shrink-0">
          {/* Esquerda: Excluir modelo (apenas em modo edição) */}
          <div className="flex items-center gap-2 flex-wrap">
            {selectedModeloId &&
              (confirmingDelete ? (
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-semibold text-error">
                    Confirmar exclusão?
                  </span>
                  <button
                    type="button"
                    onClick={handleConfirmDelete}
                    disabled={isBusy}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 rounded-md-full text-xs font-semibold bg-error text-on-error hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-50"
                  >
                    {isDeleting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                        <span>Excluindo...</span>
                      </>
                    ) : (
                      <>
                        <Trash2 className="w-4 h-4 shrink-0" />
                        <span>Excluir</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmingDelete(false)}
                    disabled={isBusy}
                    className="min-h-[44px] px-3.5 rounded-md-full text-xs font-semibold text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high transition-colors cursor-pointer disabled:opacity-50"
                  >
                    Manter
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmingDelete(true)}
                  disabled={isBusy}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 rounded-md-full text-xs font-semibold text-error hover:bg-error-container hover:text-on-error-container transition-colors cursor-pointer disabled:opacity-50"
                >
                  <Trash2 className="w-4 h-4 shrink-0" />
                  <span>Excluir modelo</span>
                </button>
              ))}
          </div>

          {/* Direita: Cancelar e Salvar */}
          <div className="flex items-center gap-2.5 ml-auto">
            <button
              type="button"
              onClick={onClose}
              disabled={isBusy}
              className="min-h-[44px] px-5 rounded-md-full text-xs font-semibold text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high transition-colors cursor-pointer disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              form="home-care-modelo-form"
              disabled={isBusy}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-6 rounded-md-full text-xs font-semibold bg-primary text-on-primary hover:opacity-95 shadow-xs transition-all cursor-pointer disabled:opacity-50"
            >
              {isSaving ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  <span>Salvando...</span>
                </>
              ) : (
                <>
                  <Save className="w-4 h-4 shrink-0" />
                  <span>Salvar</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
