"use client";

import React, { useState, useEffect, useMemo, useRef } from "react";
import {
  X,
  Plus,
  Trash2,
  Calendar,
  Sparkles,
  HeartHandshake,
  Clock,
  Pill,
  BookOpen,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Loader2,
  ShieldCheck,
  ChevronDown,
  Search,
  Check,
} from "lucide-react";
import {
  getHomeCareCatalogAndFormulas,
  getHomeCareModelos,
  getPatientAppointments,
  saveHomeCareFicha,
} from "@/app/actions/home-care";
import type {
  HomeCareTopico,
  HomeCareFichaCompleta,
  HomeCareModelo,
  HomeCareRastreabilidade,
  SaveHomeCareFichaInput,
  HomeCareStatus,
} from "@/types/home-care";
import { HomeCareModeloModal } from "./home-care-modelo-modal";

const DEFAULT_ATENCAO_CRITICA_TITULO = "ATENÇÃO CRÍTICA — CUIDADOS";

const EMPTY_RASTREABILIDADE: HomeCareRastreabilidade = {
  produto_marca: "",
  apresentacao_reconstituicao: "",
  lote: "",
  data_validade: "",
  registro_anvisa: "",
};

interface HomeCareModalProps {
  isOpen: boolean;
  onClose: () => void;
  pacienteId?: string;
  pacienteNome?: string;
  initialAppointmentId?: string;
  initialData?: HomeCareFichaCompleta | null;
  onSuccess?: (newFichaId?: string) => void;
  zIndex?: string;
}

interface CuidadoFormItem {
  id?: string;
  topico_id?: string;
  titulo: string;
  texto: string;
}

interface CronogramaFormItem {
  id?: string;
  dia_inicio: number;
  dia_fim: number | null;
  fase_titulo?: string;
  formula_id?: string;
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

function getTodayISODate(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function HomeCareModal({
  isOpen,
  onClose,
  pacienteId,
  pacienteNome,
  initialAppointmentId,
  initialData,
  onSuccess,
  zIndex = "z-[999999]",
}: HomeCareModalProps) {
  const [loading, setLoading] = useState(false);
  const [initLoading, setInitLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Catálogos auxiliares
  const [topicosCatalogo, setTopicosCatalogo] = useState<HomeCareTopico[]>([]);
  const [formulasCatalogo, setFormulasCatalogo] = useState<any[]>([]);
  const [appointments, setAppointments] = useState<any[]>([]);
  const [loadingAppointments, setLoadingAppointments] = useState(false);

  // Modelos de Home Care (Seletor pesquisável + modal preparado)
  const modeloComboboxRef = useRef<HTMLDivElement>(null);
  const [modelos, setModelos] = useState<HomeCareModelo[]>([]);
  const [selectedModeloId, setSelectedModeloId] = useState<string>("");
  const [modeloSearchQuery, setModeloSearchQuery] = useState<string>("");
  const [isModeloComboboxOpen, setIsModeloComboboxOpen] = useState<boolean>(false);
  const [isModeloModalOpen, setIsModeloModalOpen] = useState<boolean>(false);

  // Estados do formulário
  const [tituloProtocolo, setTituloProtocolo] = useState("");
  const [appointmentId, setAppointmentId] = useState<string>("");
  const [dataHomeCare, setDataHomeCare] = useState<string>(getTodayISODate());
  const [status, setStatus] = useState<HomeCareStatus>("Ativo");
  const [incluirRecomendacoes, setIncluirRecomendacoes] = useState(false);

  // Atenção Crítica (configurável)
  const [incluirAtencaoCritica, setIncluirAtencaoCritica] = useState(true);
  const [atencaoCriticaTitulo, setAtencaoCriticaTitulo] = useState(DEFAULT_ATENCAO_CRITICA_TITULO);
  const [atencaoCriticaTexto, setAtencaoCriticaTexto] = useState(
    "O resultado do procedimento estético depende diretamente da adesão ao cronograma domiciliar. Não remova crostas/casquinhas, evite exposição solar direta sem proteção e utilize exclusivamente os produtos recomendados pela profissional."
  );
  const [selectedAtencaoCatalogoId, setSelectedAtencaoCatalogoId] = useState("");

  // Grupos dinâmicos
  const [cuidados, setCuidados] = useState<CuidadoFormItem[]>([
    {
      titulo: "Limpeza Suave e Higienização",
      texto: "Higienizar a pele delicadamente com sabonete neutro indicado, sem friccionar ou esfregar.",
    },
  ]);

  const [cronograma, setCronograma] = useState<CronogramaFormItem[]>([
    {
      dia_inicio: 1,
      dia_fim: 3,
      fase_titulo: "Fase de Barreira e Conforto",
      nome_formula: "Bálsamo Regenerador Dérmico",
      posologia: "Aplicar camada fina sobre a região 3x ao dia (manhã, tarde e noite).",
      objetivo_clinico: "Promover reepitelização acelerada e restaurar a barreira cutânea pós-procedimento.",
    },
  ]);

  const [recomendacoes, setRecomendacoes] = useState<CuidadoFormItem[]>([]);
  const [incluirRastreabilidade, setIncluirRastreabilidade] = useState(false);
  const [rastreabilidade, setRastreabilidade] = useState<HomeCareRastreabilidade>({
    ...EMPTY_RASTREABILIDADE,
  });

  const targetPacienteId = initialData?.paciente_id || pacienteId || "";
  const targetPacienteNome = initialData?.paciente?.nome || pacienteNome || "Paciente Selecionado";

  const filteredModelos = useMemo(() => {
    const q = modeloSearchQuery.trim().toLowerCase();
    if (!q) return modelos;
    return modelos.filter((m) => {
      const nome = (m.nome || "").toLowerCase();
      const titulo = (m.titulo_protocolo || "").toLowerCase();
      return nome.includes(q) || titulo.includes(q);
    });
  }, [modelos, modeloSearchQuery]);

  // Fecha combobox de modelos ao clicar fora
  useEffect(() => {
    function handleOutsideClick(e: MouseEvent) {
      if (
        modeloComboboxRef.current &&
        !modeloComboboxRef.current.contains(e.target as Node)
      ) {
        setIsModeloComboboxOpen(false);
      }
    }
    if (isModeloComboboxOpen) {
      document.addEventListener("mousedown", handleOutsideClick);
    }
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
    };
  }, [isModeloComboboxOpen]);

  // Inicialização e preenchimento de dados
  useEffect(() => {
    if (!isOpen) return;

    let mounted = true;
    setInitLoading(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    setSelectedModeloId("");
    setModeloSearchQuery("");
    setIsModeloComboboxOpen(false);
    setIsModeloModalOpen(false);

    async function loadData() {
      try {
        const [catRes, aptsRes, modelosRes] = await Promise.all([
          getHomeCareCatalogAndFormulas(),
          targetPacienteId ? getPatientAppointments(targetPacienteId) : Promise.resolve([]),
          getHomeCareModelos(),
        ]);

        if (!mounted) return;

        setTopicosCatalogo(catRes.topicos || []);
        setFormulasCatalogo(catRes.formulas || []);
        setAppointments(aptsRes || []);
        setModelos(modelosRes || []);

        if (initialData) {
          setTituloProtocolo(initialData.titulo_protocolo || "");
          setAppointmentId(initialData.appointment_id || "");
          setDataHomeCare(initialData.data_home_care || getTodayISODate());
          setStatus(initialData.status || "Ativo");
          setIncluirRecomendacoes(Boolean(initialData.incluir_recomendacoes));
          
          setIncluirAtencaoCritica(initialData.incluir_atencao_critica !== false);
          setAtencaoCriticaTitulo(initialData.atencao_critica_titulo || DEFAULT_ATENCAO_CRITICA_TITULO);
          setAtencaoCriticaTexto(
            initialData.atencao_critica_texto ||
            "O resultado do procedimento estético depende diretamente da adesão ao cronograma domiciliar. Não remova crostas/casquinhas, evite exposição solar direta sem proteção e utilize exclusivamente os produtos recomendados pela profissional."
          );

          if (initialData.cuidados && initialData.cuidados.length > 0) {
            setCuidados(
              initialData.cuidados.map((c) => ({
                topico_id: c.topico_id,
                titulo: c.titulo,
                texto: c.texto,
              }))
            );
          }

          if (initialData.cronograma && initialData.cronograma.length > 0) {
            setCronograma(
              initialData.cronograma.map((cr) => ({
                dia_inicio: cr.dia_inicio,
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

          if (initialData.recomendacoes && initialData.recomendacoes.length > 0) {
            setRecomendacoes(
              initialData.recomendacoes.map((r) => ({
                topico_id: r.topico_id,
                titulo: r.titulo,
                texto: r.texto,
              }))
            );
          }

          setIncluirRastreabilidade(Boolean(initialData.incluir_rastreabilidade));
          setRastreabilidade(
            initialData.rastreabilidade
              ? {
                  produto_marca: initialData.rastreabilidade.produto_marca || "",
                  apresentacao_reconstituicao:
                    initialData.rastreabilidade.apresentacao_reconstituicao || "",
                  lote: initialData.rastreabilidade.lote || "",
                  data_validade: initialData.rastreabilidade.data_validade || "",
                  registro_anvisa:
                    initialData.rastreabilidade.registro_anvisa || "",
                }
              : { ...EMPTY_RASTREABILIDADE }
          );
        } else {
          // Reset default para novo
          setTituloProtocolo("Protocolo de Cuidados & Orientações");
          setAppointmentId(initialAppointmentId || "");
          if (initialAppointmentId && aptsRes) {
            const matchApt = aptsRes.find((a: any) => a.id === initialAppointmentId);
            if (matchApt?.data) {
              setDataHomeCare(matchApt.data);
            } else {
              setDataHomeCare(getTodayISODate());
            }
          } else {
            setDataHomeCare(getTodayISODate());
          }
          setStatus("Ativo");
          setIncluirAtencaoCritica(true);
          setAtencaoCriticaTitulo(DEFAULT_ATENCAO_CRITICA_TITULO);
          setAtencaoCriticaTexto(
            "O resultado do procedimento estético depende diretamente da adesão ao cronograma domiciliar. Não remova crostas/casquinhas, evite exposição solar direta sem proteção e utilize exclusivamente os produtos recomendados pela profissional."
          );
          setIncluirRecomendacoes(false);
          setCuidados([
            {
              titulo: "Limpeza Suave e Higienização",
              texto: "Higienizar a pele delicadamente com sabonete neutro indicado, sem friccionar ou esfregar.",
            },
            {
              titulo: "Fotoproteção Rigorosa",
              texto: "Reaplicar protetor solar facial mineral FPS 50 a cada 3 horas, mesmo em ambientes fechados.",
            },
          ]);
          setCronograma([
            {
              dia_inicio: 1,
              dia_fim: 3,
              fase_titulo: "Fase de Barreira e Conforto",
              nome_formula: "Bálsamo Regenerador Dérmico",
              posologia: "Aplicar camada fina sobre a região 3x ao dia (manhã, tarde e noite).",
              objetivo_clinico: "Promover reepitelização acelerada e restaurar a barreira cutânea pós-procedimento.",
            },
            {
              dia_inicio: 4,
              dia_fim: 15,
              fase_titulo: "Fase de Regeneração & Estímulo",
              nome_formula: "Sérum Revitalizante com Fatores de Crescimento",
              posologia: "Aplicar 4 gotas no rosto limpo pela manhã antes do protetor solar.",
              objetivo_clinico: "Potencializar a síntese de colágeno e uniformizar o relevo dérmico.",
            },
          ]);
          setRecomendacoes([
            {
              titulo: "Não puxar crostas ou casquinhas",
              texto: "Aguardar a descamação natural da pele para evitar marcas ou hiperpigmentação pós-inflamatória.",
            },
          ]);
          setIncluirRastreabilidade(false);
          setRastreabilidade({ ...EMPTY_RASTREABILIDADE });
        }
      } catch (err: any) {
        console.error("Erro ao carregar dados do modal Home Care:", err);
        setErrorMsg("Não foi possível carregar os dados iniciais do catálogo.");
      } finally {
        if (mounted) setInitLoading(false);
      }
    }

    loadData();

    return () => {
      mounted = false;
    };
  }, [isOpen, targetPacienteId, initialData]);

  if (!isOpen) return null;

  // Handler de seleção de modelo de Home Care (mantém paciente, agendamento, data e status intactos)
  const handleSelectModelo = (modelo: HomeCareModelo) => {
    setSelectedModeloId(modelo.id);
    setModeloSearchQuery(modelo.nome);
    setIsModeloComboboxOpen(false);
    setErrorMsg(null);

    setTituloProtocolo(modelo.titulo_protocolo || "");
    const incluirAtencao = modelo.incluir_atencao_critica !== false;
    setIncluirAtencaoCritica(incluirAtencao);
    setAtencaoCriticaTitulo(modelo.atencao_critica_titulo || DEFAULT_ATENCAO_CRITICA_TITULO);
    setAtencaoCriticaTexto(modelo.atencao_critica_texto || "");
    setSelectedAtencaoCatalogoId("");

    const incluirRec = Boolean(modelo.incluir_recomendacoes);
    setIncluirRecomendacoes(incluirRec);

    if (Array.isArray(modelo.cuidados) && modelo.cuidados.length > 0) {
      setCuidados(
        modelo.cuidados.map((c) => ({
          topico_id: c.topico_id || undefined,
          titulo: c.titulo || "",
          texto: c.texto || "",
        }))
      );
    } else {
      setCuidados([{ titulo: "", texto: "" }]);
    }

    if (Array.isArray(modelo.cronograma) && modelo.cronograma.length > 0) {
      setCronograma(
        modelo.cronograma.map((cr) => ({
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

    if (Array.isArray(modelo.recomendacoes) && modelo.recomendacoes.length > 0) {
      setRecomendacoes(
        modelo.recomendacoes.map((r) => ({
          topico_id: r.topico_id || undefined,
          titulo: r.titulo || "",
          texto: r.texto || "",
        }))
      );
    } else {
      setRecomendacoes([]);
    }
  };

  // Handler de seleção de agendamento (autopreenchimento da data)
  const handleSelectAppointment = (aptId: string) => {
    setAppointmentId(aptId);
    if (!aptId) return;

    const found = appointments.find((a) => a.id === aptId);
    if (found?.data) {
      setDataHomeCare(found.data);
    }
  };

  // Handlers para o Grupo de Cuidados
  const handleAddCuidado = () => {
    setCuidados([
      ...cuidados,
      {
        titulo: "",
        texto: "",
      },
    ]);
  };

  const handleRemoveCuidado = (idx: number) => {
    if (cuidados.length <= 1) return;
    setCuidados(cuidados.filter((_, i) => i !== idx));
  };

  const handleSelectCuidadoCatalogo = (idx: number, topicoId: string) => {
    const item = topicosCatalogo.find((t) => t.id === topicoId);
    if (!item) return;

    setCuidados((prev) => {
      const copy = [...prev];
      copy[idx] = {
        ...copy[idx],
        topico_id: item.id,
        titulo: item.titulo,
        texto: item.texto,
      };
      return copy;
    });
  };

  // Handlers para o Cronograma
  const handleAddCronograma = () => {
    const lastItem = cronograma[cronograma.length - 1];
    const nextStart = lastItem
      ? (lastItem.dia_fim ?? lastItem.dia_inicio) + 1
      : 1;

    setCronograma([
      ...cronograma,
      {
        dia_inicio: nextStart,
        dia_fim: null,
        fase_titulo: cronograma.length === 0 ? "Fase Inicial de Conforto" : "",
        nome_formula: "",
        posologia: "",
        objetivo_clinico: "",
      },
    ]);
  };

  const handleRemoveCronograma = (idx: number) => {
    setCronograma((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleClearCronograma = () => {
    setCronograma([]);
  };

  const handleSelectFormula = (idx: number, fId: string) => {
    const formula = formulasCatalogo.find((f) => f.id === fId);
    if (!formula) return;

    setCronograma((prev) => {
      const copy = [...prev];
      copy[idx] = {
        ...copy[idx],
        formula_id: formula.id,
        nome_formula: formula.nome,
        posologia: formula.posologia || copy[idx].posologia,
      };
      return copy;
    });
  };

  // Handlers para Recomendações
  const handleAddRecomendacao = () => {
    setRecomendacoes([
      ...recomendacoes,
      {
        titulo: "",
        texto: "",
      },
    ]);
  };

  const handleRemoveRecomendacao = (idx: number) => {
    setRecomendacoes(recomendacoes.filter((_, i) => i !== idx));
  };

  const handleSelectRecomendacaoCatalogo = (idx: number, topicoId: string) => {
    const item = topicosCatalogo.find((t) => t.id === topicoId);
    if (!item) return;

    setRecomendacoes((prev) => {
      const copy = [...prev];
      copy[idx] = {
        ...copy[idx],
        topico_id: item.id,
        titulo: item.titulo,
        texto: item.texto,
      };
      return copy;
    });
  };

  // Submissão do formulário
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    if (!targetPacienteId) {
      setErrorMsg("Identificação do paciente não informada no contexto.");
      return;
    }

    if (!tituloProtocolo.trim()) {
      setErrorMsg("O título do protocolo é obrigatório.");
      return;
    }

    if (!dataHomeCare) {
      setErrorMsg("A data de Cuidados & Orientações é obrigatória.");
      return;
    }

    // Validação mínima de cuidados
    if (cuidados.length === 0 || !cuidados.some((c) => c.titulo.trim() && c.texto.trim())) {
      setErrorMsg("É necessário incluir ao menos 1 cuidado preenchido.");
      return;
    }

    // Validação das etapas do cronograma (apenas se houver etapas incluídas)
    if (cronograma.length > 0) {
      for (let i = 0; i < cronograma.length; i++) {
        const cr = cronograma[i];
        if (!Number.isInteger(Number(cr.dia_inicio)) || Number(cr.dia_inicio) < 1) {
          setErrorMsg(`Na linha ${i + 1} do cronograma, informe um Dia Inicial válido (>= 1).`);
          return;
        }
        const diaFimNormalizado = normalizeDiaFim(cr.dia_fim);
        if (diaFimNormalizado !== null && diaFimNormalizado < cr.dia_inicio) {
          setErrorMsg(`Na linha ${i + 1} do cronograma, o Dia Final deve ser maior ou igual ao Dia Inicial.`);
          return;
        }
        if (cr.objetivo_clinico.trim().length < 2) {
          setErrorMsg(`Na linha ${i + 1} do cronograma, informe o objetivo clínico (mín. 2 caracteres).`);
          return;
        }
      }
    }

    if (incluirRastreabilidade) {
      if (!rastreabilidade.produto_marca.trim()) {
        setErrorMsg("Informe o Produto / Marca Comercial na seção de Rastreabilidade.");
        return;
      }
      if (!rastreabilidade.lote.trim()) {
        setErrorMsg("Informe o Lote na seção de Rastreabilidade.");
        return;
      }
    }

    setLoading(true);

    try {
      const payload: SaveHomeCareFichaInput = {
        id: initialData?.id,
        paciente_id: targetPacienteId,
        appointment_id: appointmentId || null,
        titulo_protocolo: tituloProtocolo.trim(),
        data_home_care: dataHomeCare,
        incluir_atencao_critica: incluirAtencaoCritica,
        atencao_critica_titulo: incluirAtencaoCritica ? atencaoCriticaTitulo.trim() : null,
        atencao_critica_texto: incluirAtencaoCritica ? atencaoCriticaTexto.trim() : null,
        incluir_recomendacoes: incluirRecomendacoes,
        incluir_rastreabilidade: incluirRastreabilidade,
        rastreabilidade: incluirRastreabilidade
          ? {
              produto_marca: rastreabilidade.produto_marca.trim(),
              apresentacao_reconstituicao:
                rastreabilidade.apresentacao_reconstituicao.trim(),
              lote: rastreabilidade.lote.trim(),
              data_validade: rastreabilidade.data_validade.trim(),
              registro_anvisa: rastreabilidade.registro_anvisa.trim(),
            }
          : null,
        status: status,
        cuidados: cuidados.map((c, i) => ({
          topico_id: c.topico_id,
          titulo: c.titulo.trim(),
          texto: c.texto.trim(),
          ordem: i + 1,
        })),
        cronograma: cronograma.map((cr, i) => ({
          ordem: i + 1,
          dia_inicio: Number(cr.dia_inicio),
          dia_fim: normalizeDiaFim(cr.dia_fim),
          fase_titulo: cr.fase_titulo?.trim() || null,
          formula_id: cr.formula_id || null,
          nome_formula: cr.nome_formula.trim() || null,
          posologia: cr.posologia.trim() || null,
          objetivo_clinico: cr.objetivo_clinico.trim(),
        })),
        recomendacoes: incluirRecomendacoes
          ? recomendacoes.map((r, i) => ({
              topico_id: r.topico_id,
              titulo: r.titulo.trim(),
              texto: r.texto.trim(),
              ordem: i + 1,
            }))
          : [],
      };

      const res = await saveHomeCareFicha(payload);

      if (res.error) {
        setErrorMsg(res.error);
      } else {
        setSuccessMsg("Ficha de Cuidados & Orientações salva com sucesso e autenticada com hash SHA-256!");
        setTimeout(() => {
          onClose();
          if (onSuccess) onSuccess(res.fichaId);
        }, 1200);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || "Erro inesperado ao salvar a Ficha de Cuidados & Orientações.");
    } finally {
      setLoading(false);
    }
  };

  const handleCatalogUpdated = (topicosAtualizados: HomeCareTopico[]) => {
    setTopicosCatalogo(topicosAtualizados);
  };

  const handleModeloSaved = async (
    modeloSalvo: HomeCareModelo,
    topicosAtualizados?: HomeCareTopico[]
  ) => {
    if (Array.isArray(topicosAtualizados)) {
      setTopicosCatalogo(topicosAtualizados);
    } else {
      try {
        const catRes = await getHomeCareCatalogAndFormulas();
        setTopicosCatalogo(catRes.topicos || []);
      } catch (err) {
        console.warn("Aviso ao recarregar catálogo de tópicos:", err);
      }
    }

    setModelos((prev) => {
      const exists = prev.some((m) => m.id === modeloSalvo.id);
      const next = exists
        ? prev.map((m) => (m.id === modeloSalvo.id ? modeloSalvo : m))
        : [...prev, modeloSalvo];
      return next.sort((a, b) =>
        a.nome.localeCompare(b.nome, "pt-BR", { sensitivity: "base" })
      );
    });
    setIsModeloModalOpen(false);
    handleSelectModelo(modeloSalvo);
  };

  const handleModeloDeleted = (deletedId: string) => {
    setModelos((prev) => prev.filter((m) => m.id !== deletedId));
    if (selectedModeloId === deletedId) {
      setSelectedModeloId("");
      setModeloSearchQuery("");
    }
  };

  return (
    <>
    <div className={`fixed inset-0 ${zIndex} flex items-end sm:items-center landscape:items-center justify-center p-0 sm:p-4 landscape:p-4 bg-slate-900/80 backdrop-blur-xs animate-in fade-in duration-200 font-['Plus_Jakarta_Sans',sans-serif]`}>
      <div className="relative w-full max-w-4xl bg-white dark:bg-[#0c1626] rounded-t-3xl sm:rounded-3xl landscape:rounded-3xl border border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col max-h-[92dvh] sm:max-h-[85dvh] landscape:max-h-[85dvh] overflow-hidden text-slate-800 dark:text-slate-100 transition-all">
        {/* Mobile Drag Handle */}
        <div className="sm:hidden landscape:hidden w-12 h-1.5 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto mt-2.5 mb-1 shrink-0" />
        
        {/* Cabeçalho do Modal */}
        <div className="p-5 sm:p-6 border-b border-slate-100 dark:border-slate-800/80 flex items-center justify-between bg-slate-50/70 dark:bg-slate-900/60 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-teal-500/10 dark:bg-teal-500/20 border border-teal-500/20 text-teal-600 dark:text-teal-400 flex items-center justify-center shrink-0">
              <HeartHandshake className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white tracking-tight">
                  {initialData ? "Editar Ficha de Cuidados & Orientações" : "Nova Ficha de Cuidados & Orientações"}
                </h3>
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/60 flex items-center gap-1">
                  <ShieldCheck className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                  Assinatura SHA-256
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Paciente: <span className="font-semibold text-slate-700 dark:text-slate-200">{targetPacienteNome}</span>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-full text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer md-state-layer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mensagens de Feedback */}
        {errorMsg && (
          <div className="m-4 mb-0 p-3.5 rounded-2xl bg-error-container border border-error text-on-error-container text-xs flex items-center gap-2 shrink-0">
            <AlertCircle className="w-4 h-4 shrink-0 text-error" />
            <span>{errorMsg}</span>
          </div>
        )}

        {successMsg && (
          <div className="m-4 mb-0 p-3.5 rounded-2xl bg-success-container border border-success/30 text-on-success-container text-xs flex items-center gap-2 shrink-0">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-success" />
            <span>{successMsg}</span>
          </div>
        )}

        {/* Conteúdo Rolável do Formulário */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-6">
          {initLoading ? (
            <div className="py-20 flex flex-col items-center justify-center">
              <Loader2 className="w-8 h-8 animate-spin text-teal-600" />
              <p className="text-xs text-slate-500 mt-2">Carregando catálogo e agendamentos...</p>
            </div>
          ) : (
            <>
              {/* Combobox com Busca + Botão "+" para Modelo de Home Care */}
              <div className="space-y-1.5">
                <label
                  htmlFor="home-care-modelo-combobox"
                  className="text-xs font-bold text-on-surface uppercase tracking-wider block"
                >
                  MODELO DE CUIDADOS & ORIENTAÇÕES
                </label>
                <div className="flex items-stretch gap-2">
                  <div ref={modeloComboboxRef} className="relative flex-1 min-w-0">
                    <Search className="w-4 h-4 text-on-surface-variant absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="home-care-modelo-combobox"
                      type="text"
                      value={modeloSearchQuery}
                      onFocus={() => setIsModeloComboboxOpen(true)}
                      onChange={(e) => {
                        setModeloSearchQuery(e.target.value);
                        setIsModeloComboboxOpen(true);
                        if (!e.target.value.trim()) {
                          setSelectedModeloId("");
                        }
                      }}
                      placeholder="Buscar ou selecionar modelo de cuidados & orientações..."
                      autoComplete="off"
                      className="w-full min-h-[44px] pl-10 pr-10 py-2 text-xs sm:text-sm rounded-md-md border border-outline-variant bg-surface-container-lowest text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
                    />
                    <button
                      type="button"
                      onClick={() => setIsModeloComboboxOpen((prev) => !prev)}
                      className="absolute right-0 top-0 bottom-0 min-w-[44px] flex items-center justify-center text-on-surface-variant hover:text-on-surface cursor-pointer"
                      aria-label="Abrir lista de modelos de cuidados & orientações"
                    >
                      <ChevronDown
                        className={`w-4 h-4 transition-transform ${
                          isModeloComboboxOpen ? "rotate-180" : ""
                        }`}
                      />
                    </button>

                    {isModeloComboboxOpen && (
                      <div className="absolute z-30 left-0 right-0 top-full mt-1.5 max-h-60 overflow-y-auto rounded-md-lg bg-surface-container-lowest border border-outline-variant shadow-xl divide-y divide-outline-variant/60">
                        {filteredModelos.length === 0 ? (
                          <div className="p-4 text-center space-y-2">
                            <p className="text-xs text-on-surface-variant">
                              {modeloSearchQuery.trim()
                                ? `Nenhum modelo encontrado para "${modeloSearchQuery}".`
                                : "Nenhum modelo de cuidados & orientações cadastrado."}
                            </p>
                            <button
                              type="button"
                              onClick={() => {
                                setIsModeloComboboxOpen(false);
                                setSelectedModeloId("");
                                setIsModeloModalOpen(true);
                              }}
                              className="inline-flex items-center gap-1.5 min-h-[44px] px-4 rounded-md-full text-xs font-semibold bg-primary-container text-on-primary-container cursor-pointer"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              <span>Criar novo modelo</span>
                            </button>
                          </div>
                        ) : (
                          filteredModelos.map((modelo) => {
                            const isSelected = modelo.id === selectedModeloId;
                            return (
                              <button
                                key={modelo.id}
                                type="button"
                                onClick={() => handleSelectModelo(modelo)}
                                className={`w-full min-h-[44px] px-3.5 py-2.5 text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                                  isSelected
                                    ? "bg-primary-container/50 text-on-primary-container"
                                    : "hover:bg-surface-container text-on-surface"
                                }`}
                              >
                                <div className="min-w-0">
                                  <span className="text-xs sm:text-sm font-semibold block truncate">
                                    {modelo.nome}
                                  </span>
                                  {modelo.titulo_protocolo && (
                                    <span className="text-[11px] text-on-surface-variant block truncate">
                                      {modelo.titulo_protocolo}
                                    </span>
                                  )}
                                </div>
                                {isSelected && (
                                  <Check className="w-4 h-4 text-primary shrink-0" />
                                )}
                              </button>
                            );
                          })
                        )}
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => setIsModeloModalOpen(true)}
                    disabled={loading}
                    className="min-h-[44px] min-w-[44px] px-3 flex items-center justify-center rounded-md-md bg-primary-container text-on-primary-container hover:opacity-90 border border-primary/30 transition-all cursor-pointer shrink-0 disabled:opacity-50"
                    title="Criar novo modelo de cuidados & orientações"
                    aria-label="Criar novo modelo de cuidados & orientações"
                  >
                    <Plus className="w-5 h-5" />
                  </button>
                </div>
              </div>

              {/* Metadados Básicos da Ficha */}
              <div className="p-4 sm:p-5 rounded-md-2xl bg-surface-container-low border border-outline-variant space-y-4">
                <span className="text-[11px] font-bold text-primary uppercase tracking-wider block">
                  Identificação do Protocolo
                </span>

                <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
                  {/* 1. Título do Protocolo * */}
                  <div className="md:col-span-6 min-w-0">
                    <label className="block text-xs font-bold text-on-surface mb-1">
                      Título do Protocolo *
                    </label>
                    <input
                      type="text"
                      value={tituloProtocolo}
                      onChange={(e) => setTituloProtocolo(e.target.value)}
                      placeholder="Ex: Protocolo Regenerativo Pós-Laser de CO2"
                      required
                      className="w-full min-h-[44px] px-3.5 py-2.5 rounded-md-md border transition-all text-xs bg-surface-container-lowest border-outline-variant text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                    />
                  </div>

                  {/* 2. Vínculo com Agendamento */}
                  <div className="md:col-span-4 min-w-0">
                    <label className="block text-xs font-bold text-on-surface mb-1">
                      Vínculo com Agendamento
                    </label>
                    <select
                      value={appointmentId}
                      onChange={(e) => handleSelectAppointment(e.target.value)}
                      disabled={loadingAppointments}
                      className="w-full min-h-[44px] px-3 py-2.5 rounded-md-md border transition-all text-xs bg-surface-container-lowest border-outline-variant text-on-surface focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary disabled:opacity-60 disabled:cursor-not-allowed"
                    >
                      <option value="">
                        {loadingAppointments
                          ? "Carregando agendamentos..."
                          : appointments.length === 0
                          ? "Sem agendamentos registrados"
                          : "Sem vínculo específico"}
                      </option>
                      {appointments.map((apt) => (
                        <option key={apt.id} value={apt.id}>
                          {apt.data} — {apt.horario_inicio} ({apt.procedimento})
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* 3. Data da Ficha * */}
                  <div className="md:col-span-2 min-w-0">
                    <label className="block text-xs font-bold text-on-surface mb-1 whitespace-nowrap">
                      Data da Ficha *
                    </label>
                    <input
                      type="date"
                      value={dataHomeCare}
                      onChange={(e) => setDataHomeCare(e.target.value)}
                      required
                      className="w-full min-h-[44px] px-2 py-2.5 rounded-md-md border transition-all text-xs bg-surface-container-lowest border-outline-variant text-on-surface focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-slate-200/60 dark:border-slate-800 flex-wrap gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-slate-700 dark:text-slate-300">Status da Ficha:</span>
                    <select
                      value={status}
                      onChange={(e) => setStatus(e.target.value as HomeCareStatus)}
                      className="px-2.5 py-1 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200"
                    >
                      <option value="Ativo">Ativo</option>
                      <option value="Concluído">Concluído</option>
                      <option value="Cancelado">Cancelado</option>
                    </select>
                  </div>

                  <label className="flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={incluirRecomendacoes}
                      onChange={(e) => setIncluirRecomendacoes(e.target.checked)}
                      className="w-4 h-4 text-teal-600 rounded-sm border-slate-300 focus:ring-teal-500 cursor-pointer"
                    />
                    <span className="text-xs font-bold text-amber-700 dark:text-amber-400">
                      Incluir Bloco de Recomendações Complementares
                    </span>
                  </label>
                </div>
              </div>

              {/* SEÇÃO CONFIGURÁVEL: ATENÇÃO CRÍTICA (Logo acima do Grupo 1) */}
              {!incluirAtencaoCritica ? (
                <div className="p-3.5 rounded-2xl border border-dashed border-amber-300/80 dark:border-amber-800/80 bg-amber-50/50 dark:bg-amber-950/20 flex items-center justify-between flex-wrap gap-3">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-xl bg-amber-100 dark:bg-amber-900/40 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                      <AlertTriangle className="w-4 h-4" />
                    </div>
                    <div>
                      <span className="text-xs font-bold text-amber-950 dark:text-amber-200 block">
                        Atenção Crítica (Opcional)
                      </span>
                      <span className="text-[11px] text-amber-800/80 dark:text-amber-400/80">
                        Destacar aviso de risco e cuidados imediatos no topo do relatório
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIncluirAtencaoCritica(true)}
                    className="inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-full text-xs font-semibold leading-none bg-primary-container text-on-primary-container hover:bg-primary-container/80 active:scale-[0.98] transition-all cursor-pointer shadow-xs md-state-layer shrink-0 whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5 shrink-0" />
                    <span>Adicionar Atenção Crítica</span>
                  </button>
                </div>
              ) : (
                <div className="p-4 sm:p-5 rounded-2xl border-2 border-amber-400/70 dark:border-amber-600/60 bg-amber-50/70 dark:bg-amber-950/30 space-y-3.5 shadow-sm">
                  <div className="flex items-center justify-between flex-wrap gap-2 pb-2.5 border-b border-amber-200/80 dark:border-amber-900/60">
                    <div className="flex items-center gap-2">
                      <div className="w-7 h-7 rounded-lg bg-amber-500/20 text-amber-700 dark:text-amber-300 flex items-center justify-center font-bold">
                        <AlertTriangle className="w-4 h-4" />
                      </div>
                      <div>
                        <span className="text-xs font-bold text-amber-950 dark:text-amber-200 uppercase tracking-wider block">
                          ATENÇÃO CRÍTICA — CUIDADOS
                        </span>
                        <span className="text-[10px] text-amber-700 dark:text-amber-400">
                          Banner destacado em amarelo na primeira seção do relatório impresso
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                      {/* Selecionar Modelo de Atenção Crítica do Catálogo */}
                      {topicosCatalogo.filter((t) => t.grupo === "ATENCAO_CRITICA").length > 0 && (
                        <select
                          value={selectedAtencaoCatalogoId}
                          onChange={(e) => {
                            const tId = e.target.value;
                            setSelectedAtencaoCatalogoId(tId);
                            const t = topicosCatalogo.find((item) => item.id === tId);
                            if (t) {
                              setAtencaoCriticaTitulo(t.titulo);
                              setAtencaoCriticaTexto(t.texto);
                            }
                          }}
                          className="text-xs px-2.5 py-1.5 rounded-lg border border-amber-300 dark:border-amber-800 bg-white dark:bg-slate-900 text-amber-900 dark:text-amber-200 max-w-[220px] truncate"
                        >
                          <option value="">Carregar modelo do catálogo...</option>
                          {topicosCatalogo
                            .filter((t) => t.grupo === "ATENCAO_CRITICA")
                            .map((t) => (
                              <option key={t.id} value={t.id}>
                                {t.titulo}
                              </option>
                            ))}
                        </select>
                      )}

                      <button
                        type="button"
                        onClick={() => setIncluirAtencaoCritica(false)}
                        className="flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-on-error-container bg-error-container hover:opacity-90 rounded-lg border border-error/30 transition-colors cursor-pointer"
                        title="Ocultar Atenção Crítica deste protocolo"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Remover Bloco</span>
                      </button>
                    </div>
                  </div>

                  <div className="space-y-2.5">
                    <div>
                      <label className="block text-[11px] font-bold text-amber-900 dark:text-amber-200 mb-1">
                        Título da Atenção Crítica *
                      </label>
                      <input
                        type="text"
                        value={atencaoCriticaTitulo}
                        onChange={(e) => setAtencaoCriticaTitulo(e.target.value)}
                        placeholder="Ex: ATENÇÃO CRÍTICA — CUIDADOS"
                        required={incluirAtencaoCritica}
                        className="w-full px-3.5 py-2 rounded-xl border text-xs font-bold bg-white dark:bg-slate-900 border-amber-300 dark:border-amber-800 text-amber-950 dark:text-amber-100 placeholder:text-amber-700/50 focus:border-amber-500 focus:ring-1 focus:ring-amber-500"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-amber-900 dark:text-amber-200 mb-1">
                        Texto da Atenção Crítica *
                      </label>
                      <textarea
                        rows={3}
                        value={atencaoCriticaTexto}
                        onChange={(e) => setAtencaoCriticaTexto(e.target.value)}
                        placeholder="Descreva as orientações de risco, restrições e sinais de alerta imediatos..."
                        required={incluirAtencaoCritica}
                        className="w-full px-3.5 py-2 rounded-xl border text-xs bg-white dark:bg-slate-900 border-amber-300 dark:border-amber-800 text-slate-800 dark:text-slate-200 placeholder:text-slate-400 focus:border-amber-500 focus:ring-1 focus:ring-amber-500 leading-relaxed"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* GRUPO 1: CUIDADOS (Obrigatório, mín. 1 item) */}
              <div className="space-y-3">
                <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
                  <div className="flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-teal-500" />
                    <h4 className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider">
                      Grupo 1: Cuidados Diários Fundamentais ({cuidados.length})
                    </h4>
                  </div>
                  <button
                    type="button"
                    onClick={handleAddCuidado}
                    className="inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-full text-xs font-semibold leading-none bg-primary text-on-primary hover:bg-primary/90 active:scale-[0.98] transition-all cursor-pointer shadow-xs md-state-layer shrink-0 whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5 shrink-0" />
                    <span>Adicionar Cuidado</span>
                  </button>
                </div>

                <div className="space-y-3">
                  {cuidados.map((item, idx) => (
                    <div
                      key={idx}
                      className="p-4 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/60 space-y-3 relative group"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          <span className="w-6 h-6 rounded-lg bg-teal-500/10 text-teal-600 dark:text-teal-400 font-bold text-xs flex items-center justify-center shrink-0">
                            {idx + 1}
                          </span>
                          
                          {/* Selecionar Tópico do Catálogo Central */}
                          <select
                            value={item.topico_id || ""}
                            onChange={(e) => handleSelectCuidadoCatalogo(idx, e.target.value)}
                            className="text-xs px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-300 max-w-[260px] truncate"
                          >
                            <option value="">Carregar do Catálogo...</option>
                            {topicosCatalogo
                              .filter((t) => t.grupo === "CUIDADOS")
                              .map((t) => (
                                <option key={t.id} value={t.id}>
                                  {t.titulo}
                                </option>
                              ))}
                          </select>
                        </div>

                        {cuidados.length > 1 && (
                          <button
                            type="button"
                            onClick={() => handleRemoveCuidado(idx)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-error hover:bg-error-container transition-colors cursor-pointer"
                            title="Remover este cuidado"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>

                      <div className="space-y-2">
                        <input
                          type="text"
                          value={item.titulo}
                          onChange={(e) => {
                            const val = e.target.value;
                            setCuidados((prev) => {
                              const copy = [...prev];
                              copy[idx].titulo = val;
                              return copy;
                            });
                          }}
                          placeholder="Título do cuidado (ex: Higienização Suave)"
                          required
                          className="w-full px-3 py-2 rounded-xl border text-xs font-bold bg-slate-50/50 dark:bg-slate-950/50 border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white placeholder:text-slate-400 focus:bg-white"
                        />
                        <textarea
                          rows={2}
                          value={item.texto}
                          onChange={(e) => {
                            const val = e.target.value;
                            setCuidados((prev) => {
                              const copy = [...prev];
                              copy[idx].texto = val;
                              return copy;
                            });
                          }}
                          placeholder="Texto com instruções detalhadas do cuidado para o paciente..."
                          required
                          className="w-full px-3 py-2 rounded-xl border text-xs bg-slate-50/50 dark:bg-slate-950/50 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 placeholder:text-slate-400 focus:bg-white leading-relaxed"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* GRUPO 2: CRONOGRAMA DE TRATAMENTO */}
              <div className="space-y-3 pt-2">
                <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2 flex-wrap gap-2">
                  <div className="flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-emerald-500" />
                    <h4 className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider">
                      Grupo 2: Cronograma de Tratamento {cronograma.length > 0 ? `(${cronograma.length} ${cronograma.length === 1 ? "etapa" : "etapas"})` : "(Não incluído)"}
                    </h4>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    {cronograma.length > 0 && (
                      <button
                        type="button"
                        onClick={handleClearCronograma}
                        className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-900/40 border border-rose-200 dark:border-rose-900 text-xs font-semibold transition-colors cursor-pointer"
                        title="Excluir todas as etapas do cronograma"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Excluir Cronograma</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleAddCronograma}
                      className="inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-full text-xs font-semibold leading-none bg-primary text-on-primary hover:bg-primary/90 active:scale-[0.98] transition-all cursor-pointer shadow-xs md-state-layer shrink-0 whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5 shrink-0" />
                      <span>Adicionar Etapa</span>
                    </button>
                  </div>
                </div>

                {cronograma.length === 0 ? (
                  <div className="p-4 sm:p-5 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-900/40 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 flex items-center justify-center shrink-0">
                        <Calendar className="w-4 h-4" />
                      </div>
                      <div>
                        <span className="text-xs font-bold text-slate-800 dark:text-slate-200 block">
                          Cronograma não incluído neste protocolo
                        </span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          Nenhuma etapa sequencial configurada. O relatório de Cuidados & Orientações será gerado exclusivamente com os cuidados e recomendações.
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handleAddCronograma}
                      className="inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-full text-xs font-semibold leading-none bg-primary-container text-on-primary-container hover:bg-primary-container/80 active:scale-[0.98] transition-all cursor-pointer shadow-xs md-state-layer shrink-0 whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5 shrink-0" />
                      <span>Adicionar Cronograma</span>
                    </button>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {cronograma.map((item, idx) => (
                      <div
                        key={idx}
                        className="p-4 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/60 space-y-3"
                      >
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-2">
                            <span className="w-6 h-6 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-bold text-xs flex items-center justify-center shrink-0">
                              {idx + 1}
                            </span>
                            <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                              Etapa {idx + 1}
                            </span>
                          </div>

                          <div className="flex items-center gap-2">
                            {/* Seleção de Fórmula Pré-cadastrada */}
                            <select
                              value={item.formula_id || ""}
                              onChange={(e) => handleSelectFormula(idx, e.target.value)}
                              className="text-xs px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-300 max-w-[240px] truncate"
                            >
                              <option value="">Carregar Fórmula Magistral...</option>
                              {formulasCatalogo.map((f) => (
                                <option key={f.id} value={f.id}>
                                  {f.nome}
                                </option>
                              ))}
                            </select>

                            <button
                              type="button"
                              onClick={() => handleRemoveCronograma(idx)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-error hover:bg-error-container transition-colors cursor-pointer"
                              title="Remover esta etapa"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div>
                          <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                            Dia Inicial *
                          </label>
                          <input
                            type="number"
                            min={1}
                            value={item.dia_inicio}
                            onChange={(e) => {
                              const val = parseInt(e.target.value) || 1;
                              setCronograma((prev) => {
                                const copy = [...prev];
                                copy[idx].dia_inicio = val;
                                return copy;
                              });
                            }}
                            required
                            className="w-full px-3 py-1.5 rounded-xl border text-xs bg-slate-50/50 dark:bg-slate-950/50 border-slate-200 dark:border-slate-800"
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] font-bold text-on-surface-variant mb-1">
                            Dia Final (Opcional)
                          </label>
                          <input
                            type="number"
                            min={1}
                            value={item.dia_fim ?? ""}
                            onChange={(e) => {
                              const raw = e.target.value.trim();
                              const parsed = raw ? Number.parseInt(raw, 10) : NaN;
                              const nextVal =
                                Number.isInteger(parsed) && parsed >= 1
                                  ? parsed
                                  : null;
                              setCronograma((prev) =>
                                prev.map((row, rowIdx) =>
                                  rowIdx === idx
                                    ? { ...row, dia_fim: nextVal }
                                    : row
                                )
                              );
                            }}
                            placeholder="Opcional"
                            className="w-full min-h-[44px] px-3 py-2 rounded-md-md border text-xs bg-surface-container-lowest border-outline-variant text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                            Título da Fase (Opcional)
                          </label>
                          <input
                            type="text"
                            value={item.fase_titulo || ""}
                            onChange={(e) => {
                              const val = e.target.value;
                              setCronograma((prev) => {
                                const copy = [...prev];
                                copy[idx].fase_titulo = val;
                                return copy;
                              });
                            }}
                            placeholder="Ex: Fase de Barreira"
                            className="w-full px-3 py-1.5 rounded-xl border text-xs bg-slate-50/50 dark:bg-slate-950/50 border-slate-200 dark:border-slate-800"
                          />
                        </div>
                      </div>

                      <div className="space-y-2.5">
                        <div>
                          <label className="block text-[11px] font-bold text-on-surface-variant mb-1">
                            Nome do Produto / Fórmula (Opcional)
                          </label>
                          <input
                            type="text"
                            value={item.nome_formula}
                            onChange={(e) => {
                              const val = e.target.value;
                              setCronograma((prev) =>
                                prev.map((row, rowIdx) =>
                                  rowIdx === idx
                                    ? { ...row, nome_formula: val }
                                    : row
                                )
                              );
                            }}
                            placeholder="Ex: Bálsamo Regenerador Dérmico 30g"
                            className="w-full min-h-[44px] px-3 py-2 rounded-md-md border text-xs font-bold bg-surface-container-lowest border-outline-variant text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] font-bold text-on-surface-variant mb-1">
                            Posologia e Frequência (Opcional)
                          </label>
                          <input
                            type="text"
                            value={item.posologia}
                            onChange={(e) => {
                              const val = e.target.value;
                              setCronograma((prev) =>
                                prev.map((row, rowIdx) =>
                                  rowIdx === idx
                                    ? { ...row, posologia: val }
                                    : row
                                )
                              );
                            }}
                            placeholder="Ex: Aplicar camada fina 3x ao dia (manhã, tarde e noite)"
                            className="w-full min-h-[44px] px-3 py-2 rounded-md-md border text-xs bg-surface-container-lowest border-outline-variant text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] font-bold text-on-surface-variant mb-1">
                            Objetivo Clínico *
                          </label>
                          <input
                            type="text"
                            value={item.objetivo_clinico}
                            onChange={(e) => {
                              const val = e.target.value;
                              setCronograma((prev) =>
                                prev.map((row, rowIdx) =>
                                  rowIdx === idx
                                    ? { ...row, objetivo_clinico: val }
                                    : row
                                )
                              );
                            }}
                            placeholder="Ex: Promover reepitelização acelerada e restaurar a barreira cutânea"
                            required
                            className="w-full min-h-[44px] px-3 py-2 rounded-md-md border text-xs bg-surface-container-lowest border-outline-variant text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
              </div>

              {/* GRUPO 3: RECOMENDAÇÕES COMPLEMENTARES (Opcional) */}
              {incluirRecomendacoes && (
                <div className="space-y-3 pt-2">
                  <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
                    <div className="flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full bg-amber-500" />
                      <h4 className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider">
                        Grupo 3: Recomendações Complementares ({recomendacoes.length})
                      </h4>
                    </div>
                    <button
                      type="button"
                      onClick={handleAddRecomendacao}
                      className="inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-full text-xs font-semibold leading-none bg-primary text-on-primary hover:bg-primary/90 active:scale-[0.98] transition-all cursor-pointer shadow-xs md-state-layer shrink-0 whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5 shrink-0" />
                      <span>Adicionar Recomendação</span>
                    </button>
                  </div>

                  <div className="space-y-3">
                    {recomendacoes.map((item, idx) => (
                      <div
                        key={idx}
                        className="p-4 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/60 space-y-3"
                      >
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex items-center gap-2 min-w-0 flex-1">
                            <span className="w-6 h-6 rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-400 font-bold text-xs flex items-center justify-center shrink-0">
                              {idx + 1}
                            </span>
                            <select
                              value={item.topico_id || ""}
                              onChange={(e) => handleSelectRecomendacaoCatalogo(idx, e.target.value)}
                              className="text-xs px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-300 max-w-[260px] truncate"
                            >
                              <option value="">Carregar do Catálogo...</option>
                              {topicosCatalogo
                                .filter((t) => t.grupo === "RECOMENDACOES")
                                .map((t) => (
                                  <option key={t.id} value={t.id}>
                                    {t.titulo}
                                  </option>
                                ))}
                            </select>
                          </div>

                          <button
                            type="button"
                            onClick={() => handleRemoveRecomendacao(idx)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-error hover:bg-error-container transition-colors cursor-pointer"
                            title="Remover recomendação"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>

                        <div className="space-y-2">
                          <input
                            type="text"
                            value={item.titulo}
                            onChange={(e) => {
                              const val = e.target.value;
                              setRecomendacoes((prev) => {
                                const copy = [...prev];
                                copy[idx].titulo = val;
                                return copy;
                              });
                            }}
                            placeholder="Título da recomendação (ex: Não puxar crostas ou casquinhas)"
                            className="w-full px-3 py-2 rounded-xl border text-xs font-bold bg-slate-50/50 dark:bg-slate-950/50 border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                          />
                          <textarea
                            rows={2}
                            value={item.texto}
                            onChange={(e) => {
                              const val = e.target.value;
                              setRecomendacoes((prev) => {
                                const copy = [...prev];
                                copy[idx].texto = val;
                                return copy;
                              });
                            }}
                            placeholder="Instruções da recomendação complementar..."
                            className="w-full px-3 py-2 rounded-xl border text-xs bg-slate-50/50 dark:bg-slate-950/50 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 leading-relaxed"
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* RASTREABILIDADE DO PRODUTO (CONTROLE DIGITAL) — Opcional */}
              <div className="pt-2">
                {!incluirRastreabilidade ? (
                  <div className="p-4 rounded-md-lg border border-dashed border-outline-variant bg-surface-container-low flex items-center justify-between flex-wrap gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-md-md bg-primary-container text-on-primary-container flex items-center justify-center shrink-0">
                        <ShieldCheck className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <span className="text-xs font-bold text-on-surface block">
                          Rastreabilidade do Produto (Controle Digital)
                        </span>
                        <span className="text-[11px] text-on-surface-variant block">
                          Registrar procedência, lote, validade e registro ANVISA do insumo utilizado
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setIncluirRastreabilidade(true)}
                      className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 rounded-md-full text-xs font-semibold leading-none bg-primary-container text-on-primary-container hover:opacity-90 active:scale-[0.98] transition-all cursor-pointer shadow-xs shrink-0 whitespace-nowrap"
                    >
                      <Plus className="w-4 h-4 shrink-0" />
                      <span>Adicionar Rastreabilidade</span>
                    </button>
                  </div>
                ) : (
                  <div className="p-4 sm:p-5 rounded-md-lg border border-primary/40 bg-surface-container-low space-y-4">
                    <div className="flex items-center justify-between flex-wrap gap-2 pb-3 border-b border-outline-variant">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-8 h-8 rounded-md-md bg-primary-container text-on-primary-container flex items-center justify-center shrink-0">
                          <ShieldCheck className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <span className="text-xs font-bold text-on-surface uppercase tracking-wider block">
                            Rastreabilidade do Produto (Controle Digital)
                          </span>
                          <span className="text-[11px] text-on-surface-variant block">
                            Dados incluídos no relatório impresso e protegidos pela assinatura SHA-256
                          </span>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => setIncluirRastreabilidade(false)}
                        className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3.5 text-xs font-semibold text-on-error-container bg-error-container hover:opacity-90 rounded-md-md border border-error/30 transition-opacity cursor-pointer shrink-0"
                        title="Remover bloco de rastreabilidade desta ficha"
                      >
                        <Trash2 className="w-4 h-4 shrink-0" />
                        <span>Remover Bloco</span>
                      </button>
                    </div>

                    <p className="text-xs text-on-surface-variant leading-relaxed">
                      Este registro garante a procedência, originalidade e segurança sanitária do insumo utilizado:
                    </p>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="md:col-span-2 space-y-1">
                        <label
                          htmlFor="home-care-rastreabilidade-produto"
                          className="block text-xs font-semibold text-on-surface"
                        >
                          Produto / Marca Comercial *
                        </label>
                        <input
                          id="home-care-rastreabilidade-produto"
                          type="text"
                          value={rastreabilidade.produto_marca}
                          onChange={(e) =>
                            setRastreabilidade((prev) => ({
                              ...prev,
                              produto_marca: e.target.value,
                            }))
                          }
                          placeholder="Ex.: Toxina Botulínica Tipo A — Marca X"
                          required={incluirRastreabilidade}
                          className="w-full min-h-[44px] px-3.5 py-2 rounded-md-md border text-xs sm:text-sm bg-surface-container-lowest border-outline-variant text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
                        />
                      </div>

                      <div className="md:col-span-2 space-y-1">
                        <label
                          htmlFor="home-care-rastreabilidade-apresentacao"
                          className="block text-xs font-semibold text-on-surface"
                        >
                          Apresentação / Reconstituição
                        </label>
                        <input
                          id="home-care-rastreabilidade-apresentacao"
                          type="text"
                          value={rastreabilidade.apresentacao_reconstituicao}
                          onChange={(e) =>
                            setRastreabilidade((prev) => ({
                              ...prev,
                              apresentacao_reconstituicao: e.target.value,
                            }))
                          }
                          placeholder="Ex.: 100U + 2,5ml de diluente"
                          className="w-full min-h-[44px] px-3.5 py-2 rounded-md-md border text-xs sm:text-sm bg-surface-container-lowest border-outline-variant text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
                        />
                      </div>

                      <div className="space-y-1">
                        <label
                          htmlFor="home-care-rastreabilidade-lote"
                          className="block text-xs font-semibold text-on-surface"
                        >
                          Lote *
                        </label>
                        <input
                          id="home-care-rastreabilidade-lote"
                          type="text"
                          value={rastreabilidade.lote}
                          onChange={(e) =>
                            setRastreabilidade((prev) => ({
                              ...prev,
                              lote: e.target.value,
                            }))
                          }
                          placeholder="Ex.: L2026A045"
                          required={incluirRastreabilidade}
                          className="w-full min-h-[44px] px-3.5 py-2 rounded-md-md border text-xs sm:text-sm bg-surface-container-lowest border-outline-variant text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
                        />
                      </div>

                      <div className="space-y-1">
                        <label
                          htmlFor="home-care-rastreabilidade-validade"
                          className="block text-xs font-semibold text-on-surface"
                        >
                          Data de Validade
                        </label>
                        <input
                          id="home-care-rastreabilidade-validade"
                          type="date"
                          value={rastreabilidade.data_validade}
                          onChange={(e) =>
                            setRastreabilidade((prev) => ({
                              ...prev,
                              data_validade: e.target.value,
                            }))
                          }
                          className="w-full min-h-[44px] px-3.5 py-2 rounded-md-md border text-xs sm:text-sm bg-surface-container-lowest border-outline-variant text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
                        />
                      </div>

                      <div className="md:col-span-2 space-y-1">
                        <label
                          htmlFor="home-care-rastreabilidade-anvisa"
                          className="block text-xs font-semibold text-on-surface"
                        >
                          Número do Registro ANVISA
                        </label>
                        <input
                          id="home-care-rastreabilidade-anvisa"
                          type="text"
                          value={rastreabilidade.registro_anvisa}
                          onChange={(e) =>
                            setRastreabilidade((prev) => ({
                              ...prev,
                              registro_anvisa: e.target.value,
                            }))
                          }
                          placeholder="Ex.: 1.0147.0185.001-2"
                          className="w-full min-h-[44px] px-3.5 py-2 rounded-md-md border text-xs sm:text-sm bg-surface-container-lowest border-outline-variant text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}

          {/* Rodapé com Ações MD4 */}
          <div className="pt-4 border-t border-slate-100 dark:border-slate-800 flex items-center justify-end gap-3 shrink-0">
            <button
              type="button"
              onClick={onClose}
              disabled={loading}
              className="px-5 py-2.5 rounded-full text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-50 md-state-layer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={loading || initLoading}
              className="flex items-center gap-2 px-6 py-2.5 rounded-full bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold transition-all shadow-sm cursor-pointer disabled:opacity-50 md-state-layer"
            >
              {loading && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{loading ? "Salvando Protocolo..." : "Salvar Ficha de Cuidados & Orientações"}</span>
            </button>
          </div>
        </form>
      </div>
    </div>

    <HomeCareModeloModal
      isOpen={isModeloModalOpen}
      onClose={() => setIsModeloModalOpen(false)}
      modelos={modelos}
      initialModeloId={selectedModeloId || null}
      topicosCatalogo={topicosCatalogo}
      formulas={formulasCatalogo}
      onSaved={handleModeloSaved}
      onCatalogUpdated={handleCatalogUpdated}
      onDeleted={handleModeloDeleted}
    />
    </>
  );
}
