"use client";

import React, { useState, useEffect, useCallback, useTransition, useMemo, useRef } from "react";
import {
  FileHeart,
  Activity,
  Pill,
  Gauge,
  Plus,
  Edit2,
  Pencil,
  Calendar,
  Clock,
  User,
  ShieldAlert,
  ShieldCheck,
  Heart,
  HeartHandshake,
  Scale,
  Thermometer,
  AlertCircle,
  AlertTriangle,
  Archive,
  ChevronDown,
  ChevronUp,
  CheckCircle2,
  ChevronRight,
  TrendingUp,
  Stethoscope,
  FileText,
  BadgeAlert,
  Sparkles,
  Image as ImageIcon,
  Printer,
  Camera,
  X,
  FileCheck,
  ExternalLink,
  UploadCloud,
  Download,
  Mail,
  Trash2,
  RotateCcw,
  FlaskConical,
  Lock,
  FileSignature,
  Syringe,
} from "lucide-react";
import { useAuth } from "@/components/auth/auth-context";
import { togglePrescriptionStatusAction } from "@/actions/clinical-actions";
import { deleteClinicalEvolutionAction } from "@/app/actions/clinical-evolution";
import {
  getClinicalTabBundleAction,
  type ClinicalTabCounts,
  type ClinicalTabSection,
} from "@/app/actions/clinical-record-loader";
import {
  dedupeClinicalRequest,
  getCachedPatientClinical,
  invalidatePatientClinicalCache,
  updatePatientClinicalCache,
  type ClinicalRoleScope,
  type PatientClinicalCacheEntry,
} from "@/lib/clinical/session-cache";
import { getSupabaseClient } from "@/lib/supabase/client";
import { validateFileSize } from "@/lib/validations/file-upload";
import { EvolutionFormModal } from "./evolution-form-modal";
import { ClinicalNoteModal } from "./ClinicalNoteModal";
import { MedicalHistoryModal } from "./medical-history-modal";
import { PrescriptionModal } from "./prescription-modal";
import { PrintPrescriptionModal } from "./print-prescription-modal";
import { PrintEvolutionModal } from "./print-evolution-modal";
import { PrintClinicalNoteModal } from "./print-clinical-note-modal";
import {
  EvolutionPhotosModal,
  hasValidClinicalPhoto,
  buildExamViewerHref,
  extractFileNameFromUrl,
  isInvalidStorageUrl,
} from "./evolution-photos-modal";
import { AestheticEvaluationModal } from "./aesthetic-evaluation-modal";
import { HomeCareCards } from "./home-care-cards";
import { HomeCareModal } from "./home-care-modal";
import { ExamPrescriptionCards } from "./exam-prescription-cards";
import { ExamPrescriptionModal } from "./exam-prescription-modal";
import { PrintExamPrescriptionModal } from "./print-exam-prescription-modal";
import { ExamPrescriptionNotificationModal } from "./exam-prescription-notification-modal";
import type { Proposta } from "@/types/proposta";
import type { TermoConsentimento } from "@/types/termo";
import { PropostasCards } from "@/components/propostas/propostas-cards";
import { PropostaFormModal } from "@/components/propostas/proposta-form-modal";
import { TermosTab } from "@/components/termos/termos-tab";
import type { HomeCareFichaCompleta } from "@/types/home-care";
import type { PrescricaoExame } from "@/types/prescricao-exame";
import { useToast } from "@/components/ui/toast";
import type { Client } from "@/types/client";
import type {
  PatientClinicalRecord,
  ClinicalEvolution,
  ClinicalNote,
  PrescriptionItem,
} from "@/types/clinical-record";
import {
  calculateApplicationTotalUnits,
  formatApplicationDateValue,
  getFilledApplicationMuscles,
  hasAnyApplicationData,
} from "@/lib/clinical/application-mapping";

interface PatientClinicalTabsProps {
  client: Client;
  onRefreshClient?: () => void;
  isPatientView?: boolean;
  activeTab?: ClinicalSubTab;
  onTabChange?: (tab: ClinicalSubTab) => void;
}

export type ClinicalSubTab = "historico" | "evolucoes" | "prescricoes" | "termos" | "propostas";

const VALID_CLINICAL_SUB_TABS: readonly ClinicalSubTab[] = [
  "historico",
  "evolucoes",
  "prescricoes",
  "termos",
  "propostas",
];

export function normalizeClinicalSubTab(
  tab?: string | null,
  fallback: ClinicalSubTab = "evolucoes"
): ClinicalSubTab {
  if (!tab) return fallback;
  const normalized = tab.toLowerCase().trim();
  if (
    normalized === "metricas" ||
    normalized === "sinais-vitais" ||
    normalized === "sinais_vitais" ||
    normalized === "biometria"
  ) {
    return "historico";
  }
  if ((VALID_CLINICAL_SUB_TABS as readonly string[]).includes(normalized)) {
    return normalized as ClinicalSubTab;
  }
  return fallback;
}

function formatDateTimeSaoPaulo(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  const datePart = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(date);
  const timePart = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
  return `${datePart} às ${timePart}`;
}

function getEvolutionTimestamp(evo: ClinicalEvolution): number {
  if (evo.created_at) {
    const parsedCreatedAt = Date.parse(evo.created_at);
    if (!Number.isNaN(parsedCreatedAt)) return parsedCreatedAt;
  }
  if (evo.data) {
    const normalizedTime = (evo.horario || "00:00").trim().slice(0, 5);
    const parsedDate = Date.parse(`${evo.data}T${normalizedTime}:00-03:00`);
    if (!Number.isNaN(parsedDate)) return parsedDate;
  }
  return 0;
}

function getClinicalNoteTimestamp(note: ClinicalNote): number {
  const parsed = Date.parse(note.created_at);
  return Number.isNaN(parsed) ? 0 : parsed;
}

export function PatientClinicalTabs({
  client,
  onRefreshClient,
  isPatientView = false,
  activeTab: controlledActiveTab,
  onTabChange,
}: PatientClinicalTabsProps) {
  const { toast } = useToast();
  const { user } = useAuth();
  const isPatient = isPatientView || user?.role === "paciente";
  const isAdmin = user?.role === "administrador";
  const roleScope: ClinicalRoleScope = isPatient ? "patient" : isAdmin ? "admin" : "staff";

  const defaultTab: ClinicalSubTab = isPatient ? "prescricoes" : "evolucoes";
  const [internalSubTab, setInternalSubTab] = useState<ClinicalSubTab>(defaultTab);

  const activeSubTab: ClinicalSubTab = normalizeClinicalSubTab(
    controlledActiveTab ?? internalSubTab,
    defaultTab
  );

  // Redireciona automaticamente qualquer estado/deep-link legado (ex.: "metricas") para "historico"
  useEffect(() => {
    if (controlledActiveTab && controlledActiveTab !== activeSubTab) {
      onTabChange?.(activeSubTab);
    }
  }, [controlledActiveTab, activeSubTab, onTabChange]);

  const setActiveSubTab = (tab: ClinicalSubTab) => {
    const resolvedTab = normalizeClinicalSubTab(tab, defaultTab);
    setInternalSubTab(resolvedTab);
    onTabChange?.(resolvedTab);
  };
  const [, startTransition] = useTransition();

  const [clinicalRecord, setClinicalRecord] = useState<PatientClinicalRecord | null>(null);
  const [vitalEvolutionsState, setVitalEvolutionsState] = useState<ClinicalEvolution[]>([]);
  const [tabCounts, setTabCounts] = useState<ClinicalTabCounts>({
    evolucoes: 0,
    prescricoesAtivas: 0,
    termos: 0,
    propostasAtivas: 0,
    hasAlergias: false,
  });
  const [loadedTabsState, setLoadedTabsState] = useState<Set<ClinicalTabSection>>(
    () => new Set()
  );
  const [isLoading, setIsLoading] = useState(true);
  const [isTabLoading, setIsTabLoading] = useState(false);

  const activeClientIdRef = useRef<string | undefined>(client?.id);
  activeClientIdRef.current = client?.id;
  const activeSubTabRef = useRef<ClinicalSubTab>(activeSubTab);
  activeSubTabRef.current = activeSubTab;
  const toastRef = useRef(toast);
  toastRef.current = toast;

  // Seção de prescrições suspensas (apenas profissional/administrador)
  const [isSuspendedSectionOpen, setIsSuspendedSectionOpen] = useState(false);
  const suspendedSectionRef = useRef<HTMLDivElement>(null);

  const handleOpenSuspendedSection = () => {
    setIsSuspendedSectionOpen(true);
    setTimeout(() => {
      suspendedSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 100);
  };

  // Modais e Lightbox
  const [isEvolutionModalOpen, setIsEvolutionModalOpen] = useState(false);
  const [selectedEvolutionForEdit, setSelectedEvolutionForEdit] = useState<ClinicalEvolution | null>(null);
  const [isClinicalNoteModalOpen, setIsClinicalNoteModalOpen] = useState(false);
  const [selectedClinicalNoteForEdit, setSelectedClinicalNoteForEdit] = useState<ClinicalNote | null>(null);
  const [deletingEvolutionId, setDeletingEvolutionId] = useState<string | null>(null);
  const [isHistoryModalOpen, setIsHistoryModalOpen] = useState(false);
  const [isPrescriptionModalOpen, setIsPrescriptionModalOpen] = useState(false);
  const [isEditPrescriptionModalOpen, setIsEditPrescriptionModalOpen] = useState(false);
  const [selectedPrescriptionForEdit, setSelectedPrescriptionForEdit] = useState<any | null>(null);

  const handleOpenEditPrescription = async (rx: any) => {
    const rootRxId = rx.prescricao_id ?? rx.id;
    try {
      const supabase = getSupabaseClient();
      if (supabase && rootRxId) {
        let { data, error } = await supabase
          .from("prescricoes")
          .select(`
            *,
            prescricao_itens (*)
          `)
          .eq("id", rootRxId)
          .maybeSingle();

        // Fallback: caso o ID recebido seja de prescricao_itens, resolve o prescricao_id pai
        if (!error && !data) {
          const { data: itemRef } = await supabase
            .from("prescricao_itens")
            .select("prescricao_id")
            .eq("id", rootRxId)
            .maybeSingle();

          if (itemRef?.prescricao_id) {
            const retry = await supabase
              .from("prescricoes")
              .select(`
                *,
                prescricao_itens (*)
              `)
              .eq("id", itemRef.prescricao_id)
              .maybeSingle();
            data = retry.data;
            error = retry.error;
          }
        }

        if (!error && data) {
          setSelectedPrescriptionForEdit({
            ...data,
            id: data.id,
            prescricao_id: data.id,
          });
          setIsEditPrescriptionModalOpen(true);
          return;
        }
      }
    } catch (err) {
      console.warn("Erro ao carregar dados completos da prescrição para edição:", err);
    }
    setSelectedPrescriptionForEdit({
      ...rx,
      id: rootRxId,
      prescricao_id: rootRxId,
    });
    setIsEditPrescriptionModalOpen(true);
  };
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [selectedRxForPrint, setSelectedRxForPrint] = useState<PrescriptionItem | null>(null);
  const [selectedEvolutionForPrint, setSelectedEvolutionForPrint] = useState<ClinicalEvolution | null>(null);
  const [selectedClinicalNoteForPrint, setSelectedClinicalNoteForPrint] = useState<ClinicalNote | null>(null);
  const [selectedEvolutionForPhotos, setSelectedEvolutionForPhotos] = useState<ClinicalEvolution | null>(null);
  const [signingRx, setSigningRx] = useState<PrescriptionItem | null>(null);
  const [isUploadingSignedPdf, setIsUploadingSignedPdf] = useState(false);

  // Modal de suspensão de receita
  const [isSuspensionModalOpen, setIsSuspensionModalOpen] = useState(false);
  const [justificativaTexto, setJustificativaTexto] = useState("");
  const [selectedRxForSuspension, setSelectedRxForSuspension] = useState<string | null>(null);
  const [isSubmittingSuspension, setIsSubmittingSuspension] = useState(false);

  // Avaliação Estética Integrada
  const [isAestheticModalOpen, setIsAestheticModalOpen] = useState(false);
  const [aestheticData, setAestheticData] = useState<{ facial: any; corporal: any } | null>(null);

  // Fichas de Home Care (Cuidados & Orientações)
  const [homeCareFichas, setHomeCareFichas] = useState<HomeCareFichaCompleta[]>([]);
  const [isHomeCareModalOpen, setIsHomeCareModalOpen] = useState(false);
  const [selectedHomeCareForEdit, setSelectedHomeCareForEdit] = useState<HomeCareFichaCompleta | null>(null);

  // Termos de Consentimento
  const [termos, setTermos] = useState<TermoConsentimento[]>([]);
  const termosRef = useRef<TermoConsentimento[]>(termos);
  termosRef.current = termos;
  const [newTermoSignal, setNewTermoSignal] = useState(0);

  // Propostas de Planejamento Clínico
  const [propostas, setPropostas] = useState<Proposta[]>([]);
  const [isPropostaFormOpen, setIsPropostaFormOpen] = useState(false);
  const [selectedPropostaForEdit, setSelectedPropostaForEdit] = useState<Proposta | null>(null);
  const activePropostasCount = useMemo(() => {
    return propostas.filter((p) => p.status === "Ativo").length;
  }, [propostas]);

  // Prescrições de Exames Laboratoriais
  const [prescricoesExames, setPrescricoesExames] = useState<PrescricaoExame[]>([]);
  const [isExamModalOpen, setIsExamModalOpen] = useState(false);
  const [selectedExamForEdit, setSelectedExamForEdit] = useState<PrescricaoExame | null>(null);
  const [selectedExamForPrint, setSelectedExamForPrint] = useState<PrescricaoExame | null>(null);
  const [examNotificationPrompt, setExamNotificationPrompt] = useState<{
    isOpen: boolean;
    prescricao: PrescricaoExame | null;
    isEdit: boolean;
  }>({ isOpen: false, prescricao: null, isEdit: false });

  // --- Assinatura digital (VIDaaS) ---------------------------------------
  const [signError, setSignError] = useState<string | null>(null);
  const [isDownloadingPdf, setIsDownloadingPdf] = useState(false);
  const [pdfDownloaded, setPdfDownloaded] = useState(false);
  const [isDraggingSigned, setIsDraggingSigned] = useState(false);
  const [signedNotificationPrompt, setSignedNotificationPrompt] = useState<{
    isOpen: boolean;
    rxId: string;
    formulaName: string;
    pdfUrl: string;
  } | null>(null);
  const [isSendingEmail, setIsSendingEmail] = useState(false);
  const [emailSent, setEmailSent] = useState(false);
  const [gmailAuthUrl, setGmailAuthUrl] = useState<string | null>(null);

  const openSigningModal = (rx: PrescriptionItem) => {
    setSignError(null);
    setPdfDownloaded(false);
    setIsDraggingSigned(false);
    setSignedNotificationPrompt(null);
    setIsSendingEmail(false);
    setEmailSent(false);
    setGmailAuthUrl(null);
    setSigningRx(rx);
  };

  const closeSigningModal = () => {
    if (isUploadingSignedPdf) return;
    setSigningRx(null);
    setSignError(null);
    setPdfDownloaded(false);
    setIsDraggingSigned(false);
    setSignedNotificationPrompt(null);
    setIsSendingEmail(false);
    setEmailSent(false);
    setGmailAuthUrl(null);
  };

  // Disparo manual de e-mail com a prescrição assinada em anexo
  const handleSendEmail = async () => {
    if (!signedNotificationPrompt) return;
    const patientEmail = client?.email;
    if (!patientEmail) {
      toast({
        type: "warning",
        title: "Paciente sem e-mail",
        description: "Não foi possível enviar o e-mail pois o paciente não possui endereço cadastrado.",
      });
      return;
    }

    try {
      setIsSendingEmail(true);
      setGmailAuthUrl(null);
      const res = await fetch(`/api/prescricoes/${signedNotificationPrompt.rxId}/notify-email`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          patientName: client?.nome || (client as any)?.name || "Paciente",
          patientEmail,
          formulaName: signedNotificationPrompt.formulaName || "Fórmula Magistral",
          pdfUrl: signedNotificationPrompt.pdfUrl,
          prescriptionDate: signingRx?.data_prescricao || new Date().toISOString(),
        }),
      });

      const data = await res.json().catch(() => ({}));

      if (data?.code === "GMAIL_AUTH_REQUIRED") {
        const authPath =
          typeof data?.authUrl === "string" && data.authUrl.startsWith("/api/auth/google")
            ? data.authUrl
            : "/api/auth/google";
        setGmailAuthUrl(authPath);
        toast({
          type: "warning",
          title: "Conexão com Gmail Necessária",
          description:
            data?.message ||
            "Conecte a conta Gmail (julianasevieira@gmail.com) para enviar a receita por e-mail.",
        });
        return;
      }

      if (!res.ok || !data?.success) {
        throw new Error(data?.message || data?.error || "Erro ao disparar e-mail");
      }

      setEmailSent(true);
      toast({
        type: "success",
        title: "E-mail enviado com sucesso!",
        description: `Receita com PDF assinado enviada para ${patientEmail}.`,
      });
    } catch (err: any) {
      console.error("Erro ao enviar e-mail:", err);
      toast({
        type: "error",
        title: "Falha no envio do e-mail",
        description: err?.message || "Não foi possível realizar o envio por e-mail neste momento. Tente novamente.",
      });
    } finally {
      setIsSendingEmail(false);
    }
  };

  // Abre o WhatsApp do paciente com o aviso de disponibilidade
  const handleShareWhatsApp = (promptData: {
    rxId: string;
    formulaName: string;
    pdfUrl: string;
  }) => {
    const selectedPatient = client;
    const patientName = selectedPatient?.nome || (selectedPatient as any)?.name || "Paciente";
    const patientEmail = selectedPatient?.email || "";
    const rawPhone = (selectedPatient?.telefone || (selectedPatient as any)?.phone || "").replace(/\D/g, "");

    if (rawPhone) {
      const phoneWithDdi = rawPhone.startsWith("55") ? rawPhone : `55${rawPhone}`;
      const portalUrl = typeof window !== "undefined" ? window.location.origin : "";
      const firstName = patientName.trim().split(/\s+/)[0];

      const whatsappMessage = [
        `Olá, *${firstName}*! Tudo bem? ✨`,
        ``,
        `Sua prescrição *${promptData.formulaName}* já foi assinada digitalmente pela *Dra. Juliana Sena* e está disponível para acesso e download no seu *Portal do Paciente*:`,
        `🔗 ${portalUrl}`,
        ``,
        patientEmail
          ? `📩 Você também pode solicitar o envio da receita em PDF diretamente para o seu e-mail (${patientEmail}).`
          : ``,
        ``,
        `Qualquer dúvida, estamos à disposição!`,
      ]
        .filter(Boolean)
        .join("\n");

      const waUrl = `https://wa.me/${phoneWithDdi}?text=${encodeURIComponent(whatsappMessage)}`;
      window.open(waUrl, "_blank", "noopener,noreferrer");
    } else {
      toast({
        type: "warning",
        title: "Telefone não cadastrado",
        description: "O paciente não possui telefone válido para abertura do WhatsApp.",
      });
    }
  };

  const handleNotifyPatientAfterSigning = handleShareWhatsApp;

  // Baixa o PDF gerado no servidor (o mesmo arquivo que será assinado e conferido no envio)
  const handleDownloadPrescriptionPdf = async (rx: PrescriptionItem) => {
    setSignError(null);
    setIsDownloadingPdf(true);
    try {
      const rxId = rx.prescricao_id || rx.id;
      if (!rxId) {
        throw new Error("Identificador da prescrição não encontrado.");
      }
      const res = await fetch(`/api/prescricoes/${rxId}/pdf`, { credentials: "same-origin" });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.message || "Não foi possível gerar o PDF da receita.");
      }
      const fileName =
        /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") || "")?.[1] || `Receita_${rxId}.pdf`;
      const url = URL.createObjectURL(await res.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 15000);
      setPdfDownloaded(true);
    } catch (err: any) {
      setSignError(err?.message || "Não foi possível gerar o PDF da receita.");
    } finally {
      setIsDownloadingPdf(false);
    }
  };

  // Envia o PDF assinado: o servidor confere assinatura + receita e só então vincula ao prontuário
  const handleSignedFile = async (file?: File | null) => {
    if (!file || !signingRx) return;
    setSignError(null);
    const check = validateFileSize(file);
    if (!check.valid) {
      const errMsg = check.error || "O arquivo do PDF assinado não pode exceder 5MB.";
      setSignError(errMsg);
      toast({
        type: 'error',
        title: 'Arquivo excede 5MB',
        description: errMsg,
      });
      return;
    }
    if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
      setSignError("Selecione um arquivo em formato PDF.");
      return;
    }
    setIsUploadingSignedPdf(true);
    try {
      const body = new FormData();
      body.append("file", file);
      const rxId = signingRx.prescricao_id || signingRx.id;
      const res = await fetch(`/api/prescricoes/${rxId}/assinado`, {
        method: "POST",
        body,
        credentials: "same-origin",
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setSignError(data?.message || "Não foi possível anexar a receita assinada.");
        return;
      }
      const warnings: string[] = data.warnings || [];
      toast({
        type: warnings.length > 0 ? "warning" : "success",
        title: "Receita assinada registrada!",
        description: warnings.length > 0 ? warnings[0] : "O documento assinado com ICP-Brasil foi vinculado ao prontuário.",
      });
      
      const uploadedPdfUrl = data.pdf_assinado_url || data.url || signingRx.pdf_assinado_url || `/api/prescricoes/${rxId}/pdf`;
      loadClinicalData();

      setEmailSent(false);
      setIsSendingEmail(false);

      // Em vez de fechar imediatamente o modal, abre a confirmação para comunicar o paciente:
      setSignedNotificationPrompt({
        isOpen: true,
        rxId,
        formulaName: signingRx.medicamento || (signingRx as any).nome_formula || "Prescrição Magistral",
        pdfUrl: uploadedPdfUrl,
      });
    } catch {
      setSignError("Falha de conexão ao enviar o arquivo. Tente novamente.");
    } finally {
      setIsUploadingSignedPdf(false);
    }
  };

  const openVidaasStore = () => {
    const ua = navigator.userAgent || "";
    if (/android/i.test(ua)) {
      window.open("https://play.google.com/store/apps/details?id=br.com.valid.vidaas", "_blank");
    } else if (/iPad|iPhone|iPod/.test(ua)) {
      window.open("https://apps.apple.com/br/app/vidaas/id1458896089", "_blank");
    }
  };

  const isValidUUID = (id?: string | null): id is string =>
    typeof id === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);

  // Hidrata estado local instantaneamente a partir do cache em memória da sessão
  const applyCacheEntry = useCallback((entry: PatientClinicalCacheEntry) => {
    setClinicalRecord({
      client_id: entry.clientId,
      medicalHistory: (entry.medicalHistory ?? undefined) as any,
      evolutions: entry.evolutions,
      prescriptions: entry.prescriptions,
      clinicalNotes: entry.clinicalNotes,
    });
    setVitalEvolutionsState(entry.vitalEvolutions);
    setAestheticData(entry.aestheticData);
    setHomeCareFichas(entry.homeCareFichas);
    setTermos(entry.termos);
    setPropostas(entry.propostas);
    setPrescricoesExames(entry.prescricoesExames);
    setTabCounts(entry.counts);
    setLoadedTabsState(new Set(entry.loadedTabs));
  }, []);

  // Busca sob demanda apenas a aba solicitada (com deduplicação e atualização do cache por client.id)
  const fetchClinicalTab = useCallback(
    async (
      targetClientId: string,
      tab: ClinicalTabSection,
      options?: { includeCounts?: boolean; skipVitals?: boolean }
    ) => {
      const includeCounts = options?.includeCounts ?? false;
      const skipVitals = options?.skipVitals ?? false;
      const requestKey = `${targetClientId}:${roleScope}:${tab}:${includeCounts ? "c1" : "c0"}`;

      const res = await dedupeClinicalRequest(requestKey, () =>
        getClinicalTabBundleAction(targetClientId, tab, {
          includeCounts,
          skipVitals,
        })
      );

      if (!res.success || !res.data) {
        if (activeClientIdRef.current === targetClientId) {
          toastRef.current({
            type: "error",
            title: "Erro ao carregar prontuário",
            description: res.message,
          });
        }
        return null;
      }

      const { section, counts } = res.data;
      const updatedEntry = updatePatientClinicalCache(targetClientId, roleScope, {
        loadedTab: tab,
        countsLoaded: includeCounts ? true : undefined,
        counts,
        evolutions: section.evolutions,
        vitalEvolutions: section.vitalEvolutions,
        clinicalNotes: section.clinicalNotes,
        medicalHistory: section.medicalHistory,
        aestheticData: section.aestheticData,
        prescriptions: section.prescriptions,
        homeCareFichas: section.homeCareFichas,
        prescricoesExames: section.prescricoesExames,
        termos: section.termos,
        propostas: section.propostas,
      });

      if (activeClientIdRef.current === targetClientId) {
        applyCacheEntry(updatedEntry);
      }

      return updatedEntry;
    },
    [roleScope, applyCacheEntry]
  );

  // Invalida cache do paciente após mutações (criar, editar, suspender, excluir ou assinar) e recarrega a aba ativa
  const loadClinicalData = useCallback(() => {
    const targetClientId = client?.id;
    if (!isValidUUID(targetClientId)) {
      setClinicalRecord(null);
      setIsLoading(false);
      setIsTabLoading(false);
      return;
    }

    invalidatePatientClinicalCache(targetClientId);
    const currentTab = activeSubTabRef.current;

    startTransition(async () => {
      try {
        setIsTabLoading(true);
        await fetchClinicalTab(targetClientId, currentTab, {
          includeCounts: true,
          skipVitals: false,
        });
      } catch (err) {
        console.error(err);
      } finally {
        if (activeClientIdRef.current === targetClientId) {
          setIsLoading(false);
          setIsTabLoading(false);
        }
      }
    });
  }, [client?.id, fetchClinicalTab]);

  // Carregamento sob demanda com cache em sessão por client.id e deduplicação
  useEffect(() => {
    const targetClientId = client?.id;
    if (!isValidUUID(targetClientId)) {
      setClinicalRecord(null);
      setVitalEvolutionsState([]);
      setAestheticData(null);
      setHomeCareFichas([]);
      setTermos([]);
      setPropostas([]);
      setPrescricoesExames([]);
      setLoadedTabsState(new Set());
      setIsLoading(false);
      setIsTabLoading(false);
      return;
    }

    const cached = getCachedPatientClinical(targetClientId, roleScope);
    if (cached && cached.loadedTabs.has(activeSubTab)) {
      applyCacheEntry(cached);
      setIsLoading(false);
      setIsTabLoading(false);
      return;
    }

    let cancelled = false;

    if (cached) {
      // Paciente já em cache, mas aba secundária ainda não carregada: mantém UI visível e busca somente a aba ativa
      applyCacheEntry(cached);
      setIsLoading(false);
      setIsTabLoading(true);
    } else {
      // Primeiro acesso ao paciente na sessão: limpa estado anterior e prioriza somente a aba ativa + contadores
      setClinicalRecord(null);
      setVitalEvolutionsState([]);
      setAestheticData(null);
      setHomeCareFichas([]);
      setTermos([]);
      setPropostas([]);
      setPrescricoesExames([]);
      setTabCounts({
        evolucoes: 0,
        prescricoesAtivas: 0,
        termos: 0,
        propostasAtivas: 0,
        hasAlergias: false,
      });
      setLoadedTabsState(new Set());
      setIsLoading(true);
      setIsTabLoading(false);
    }

    fetchClinicalTab(targetClientId, activeSubTab, {
      includeCounts: !cached?.countsLoaded,
      skipVitals: Boolean(cached?.loadedTabs.has("evolucoes")),
    })
      .catch((err) => {
        console.error(err);
      })
      .finally(() => {
        if (!cancelled && activeClientIdRef.current === targetClientId) {
          setIsLoading(false);
          setIsTabLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [client?.id, activeSubTab, roleScope, applyCacheEntry, fetchClinicalTab]);

  // Garante hidratação das prescrições/home care vinculados ao abrir relatório de evolução
  const handleOpenEvolutionPrint = useCallback(
    (evo: ClinicalEvolution) => {
      setSelectedEvolutionForPrint(evo);
      const needsLinkedData =
        (evo.prescricoes_ids && evo.prescricoes_ids.length > 0) ||
        Boolean(evo.home_care_ficha_id);
      if (needsLinkedData && isValidUUID(client?.id)) {
        const cached = getCachedPatientClinical(client.id, roleScope);
        if (!cached?.loadedTabs.has("prescricoes")) {
          void fetchClinicalTab(client.id, "prescricoes", {
            includeCounts: false,
            skipVitals: true,
          });
        }
      }
    },
    [client?.id, roleScope, fetchClinicalTab]
  );

  // Função para suspender receita com persistência real
  const handleConfirmSuspension = async () => {
    if (!selectedRxForSuspension || !justificativaTexto.trim()) return;

    try {
      setIsSubmittingSuspension(true);
      const supabase = getSupabaseClient();
      if (!supabase) {
        toast({
          type: "error",
          title: "Erro de conexão",
          description: "Não foi possível conectar ao Supabase.",
        });
        return;
      }

      const { error } = await supabase
        .from("prescricoes")
        .update({
          status: "Suspenso",
          justificativa_suspensao: justificativaTexto.trim(),
          data_suspensao: new Date().toISOString(),
          updated_at: new Date().toISOString()
        })
        .eq("id", selectedRxForSuspension);

      if (error) {
        toast({
          type: "error",
          title: "Erro ao suspender receita",
          description: error.message,
        });
      } else {
        toast({
          type: "success",
          title: "Receita suspensa",
          description: "A receita foi suspensa com sucesso.",
        });
        setIsSuspensionModalOpen(false);
        setJustificativaTexto("");
        setSelectedRxForSuspension(null);
        
        // Atualização otimista no estado local
        if (clinicalRecord) {
          const updatedPrescriptions = clinicalRecord.prescriptions.map((rx) => {
            if (rx.id === selectedRxForSuspension) {
              return {
                ...rx,
                ativo: false,
                status: "Suspenso" as const,
                justificativa_suspensao: justificativaTexto.trim(),
                data_suspensao: new Date().toISOString(),
              };
            }
            return rx;
          });
          setClinicalRecord({
            ...clinicalRecord,
            prescriptions: updatedPrescriptions,
          });
        }

        loadClinicalData();
      }
    } catch (err: any) {
      toast({
        type: "error",
        title: "Erro inesperado",
        description: err.message || "Ocorreu um erro ao suspender a receita.",
      });
    } finally {
      setIsSubmittingSuspension(false);
    }
  };

  // Reativa prescrição suspensa (remove status Suspenso e limpa justificativa)
  const handleReactivatePrescription = async (prescriptionId: string) => {
    try {
      const supabase = getSupabaseClient();
      if (!supabase) return;

      const { error } = await supabase
        .from("prescricoes")
        .update({
          status: "Ativo",
          justificativa_suspensao: null,
          data_suspensao: null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", prescriptionId);

      if (error) {
        toast({
          type: "error",
          title: "Erro ao reativar receita",
          description: error.message,
        });
      } else {
        toast({
          type: "success",
          title: "Receita reativada!",
          description: "A prescrição voltou para o status Ativo.",
        });
        loadClinicalData();
      }
    } catch (err: any) {
      toast({
        type: "error",
        title: "Erro inesperado",
        description: err?.message || "Não foi possível reativar a receita.",
      });
    }
  };

  // Alterna status de prescrição (legado/fallback)
  const handleTogglePrescription = async (prescriptionId: string) => {
    try {
      const res = await togglePrescriptionStatusAction(client.id, prescriptionId);
      if (res.success) {
        toast({
          type: "success",
          title: "Status atualizado",
          description: res.message,
        });
        loadClinicalData();
      }
    } catch (err) {
      toast({
        type: "error",
        title: "Erro",
        description: "Não foi possível alterar a prescrição.",
      });
    }
  };

  // Exclusão de evolução clínica com confirmação e atualização reativa
  const handleDeleteEvolution = async (id: string) => {
    if (!confirm("Tem certeza que deseja excluir esta evolução clínica? Esta ação não pode ser desfeita.")) {
      return;
    }

    setDeletingEvolutionId(id);
    try {
      const res = await deleteClinicalEvolutionAction(id, client.id);
      if (res.error) {
        toast({
          type: "error",
          title: "Erro ao excluir",
          description: res.error,
        });
      } else {
        toast({
          type: "success",
          title: "Evolução excluída!",
          description: "O registro clínico foi removido com sucesso do prontuário.",
        });
        loadClinicalData();
        if (onRefreshClient) onRefreshClient();
      }
    } catch (err: any) {
      toast({
        type: "error",
        title: "Erro inesperado",
        description: err?.message || "Falha ao excluir evolução clínica.",
      });
    } finally {
      setDeletingEvolutionId(null);
    }
  };

  // Remoção otimista/imediata de termo excluído na lista local, contador e cache de sessão
  const handleTermoDeleted = useCallback(
    (deletedTermoId: string) => {
      const updatedTermos = termosRef.current.filter(
        (item) => item.id !== deletedTermoId
      );
      termosRef.current = updatedTermos;
      setTermos(updatedTermos);
      setTabCounts((prev) => ({
        ...prev,
        termos: updatedTermos.length,
      }));
      if (isValidUUID(client?.id)) {
        const existingCache = getCachedPatientClinical(client.id, roleScope);
        if (existingCache) {
          updatePatientClinicalCache(client.id, roleScope, {
            loadedTab: "termos",
            termos: updatedTermos,
            counts: { termos: updatedTermos.length },
          });
        } else {
          invalidatePatientClinicalCache(client.id);
        }
      }
    },
    [client?.id, roleScope]
  );

  // Abertura do modal de edição preenchido com a evolução selecionada
  const handleEditEvolution = (evo: ClinicalEvolution) => {
    setSelectedEvolutionForEdit(evo);
    setIsEvolutionModalOpen(true);
  };

  const history = clinicalRecord?.medicalHistory;
  const evolutions = clinicalRecord?.evolutions || [];
  const clinicalNotes = clinicalRecord?.clinicalNotes || [];
  const activeClinicalNotesCount = useMemo(
    () => clinicalNotes.filter((note) => note.status === "Ativo").length,
    [clinicalNotes]
  );
  const timelineItems = useMemo(() => {
    const items: Array<
      | { kind: "evolution"; timestamp: number; evolution: ClinicalEvolution }
      | { kind: "note"; timestamp: number; note: ClinicalNote }
    > = [
      ...evolutions.map((evolution) => ({
        kind: "evolution" as const,
        timestamp: getEvolutionTimestamp(evolution),
        evolution,
      })),
      ...clinicalNotes.map((note) => ({
        kind: "note" as const,
        timestamp: getClinicalNoteTimestamp(note),
        note,
      })),
    ];
    return items.sort((a, b) => b.timestamp - a.timestamp);
  }, [evolutions, clinicalNotes]);
  const vitalEvolutions = useMemo(() => {
    if (loadedTabsState.has("evolucoes")) {
      return (clinicalRecord?.evolutions || []).filter((e) => Boolean(e.sinaisVitais));
    }
    return vitalEvolutionsState;
  }, [loadedTabsState, clinicalRecord?.evolutions, vitalEvolutionsState]);
  const latestVitalEvolution = vitalEvolutions[0] ?? null;

  // Prescrições ativas/concluídas (Em Uso)
  const activePrescriptions = useMemo(() => {
    return (clinicalRecord?.prescriptions || []).filter(
      (rx) => rx.status !== "Suspenso" && rx.ativo !== false
    );
  }, [clinicalRecord?.prescriptions]);

  // Prescrições suspensas
  const suspendedPrescriptions = useMemo(() => {
    return (clinicalRecord?.prescriptions || []).filter(
      (rx) => rx.status === "Suspenso" || rx.ativo === false
    );
  }, [clinicalRecord?.prescriptions]);

  // Prescrições de Exames ativas
  const activeExamPrescriptions = useMemo(() => {
    return (prescricoesExames || []).filter((p) => p.status === "Ativo");
  }, [prescricoesExames]);

  // Prescrições de Exames suspensas
  const suspendedExamPrescriptions = useMemo(() => {
    return (prescricoesExames || []).filter((p) => p.status === "Suspenso");
  }, [prescricoesExames]);

  // Total de itens suspensos (Receitas + Exames)
  const totalSuspendedCount = suspendedPrescriptions.length + suspendedExamPrescriptions.length;

  // Lista principal exibe apenas as vigentes/ativas
  const prescriptions = activePrescriptions;

  // Contadores das abas: usa lista carregada quando disponível, senão o contador leve retornado no bundle
  const evolucoesBadgeCount = loadedTabsState.has("evolucoes")
    ? evolutions.length + activeClinicalNotesCount
    : tabCounts.evolucoes;
  const hasAlergiasBadge = loadedTabsState.has("historico")
    ? Boolean(history?.alergias && history.alergias.length > 0)
    : tabCounts.hasAlergias;
  const prescricoesBadgeCount = loadedTabsState.has("prescricoes")
    ? activePrescriptions.length
    : tabCounts.prescricoesAtivas;
  const termosBadgeCount = loadedTabsState.has("termos") ? termos.length : tabCounts.termos;
  const propostasBadgeCount = loadedTabsState.has("propostas")
    ? activePropostasCount
    : tabCounts.propostasAtivas;

  return (
    <div className={isPatient ? "space-y-6" : "bg-white dark:bg-slate-900 rounded-3xl border border-outline shadow-xs overflow-hidden transition-all duration-200"}>
      {/* Barra de Navegação Interna das Abas Clínicas (Apenas para Administrador / Profissional) */}
      {!isPatient && (
        <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center justify-between p-4 sm:p-5 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 gap-3">
          {/* Abas MD4 Segmented */}
          <div className="flex items-center p-1 bg-slate-100/90 dark:bg-slate-800/80 rounded-full border border-slate-200/80 dark:border-slate-700/80 text-xs overflow-x-auto scrollbar-none max-w-full shadow-2xs">
            <button
              type="button"
              onClick={() => setActiveSubTab("evolucoes")}
              className={`flex items-center gap-2 px-4 py-2 rounded-full font-semibold transition-all cursor-pointer whitespace-nowrap md-state-layer ${
                activeSubTab === "evolucoes"
                  ? "bg-[#0d6e64] dark:bg-teal-600 text-white shadow-xs"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200/50 dark:hover:bg-slate-700/50"
              }`}
            >
              <Activity className="w-3.5 h-3.5" />
              <span>Evoluções & Consultas</span>
              <span className={`text-[10px] px-2 py-0.5 rounded-full ${
                activeSubTab === "evolucoes"
                  ? "bg-white/20 text-white"
                  : "bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 border border-teal-200/60"
              }`}>
                {evolucoesBadgeCount}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveSubTab("historico")}
              className={`flex items-center gap-2 px-4 py-2 rounded-full font-semibold transition-all cursor-pointer whitespace-nowrap md-state-layer ${
                activeSubTab === "historico"
                  ? "bg-[#0d6e64] dark:bg-teal-600 text-white shadow-xs"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200/50 dark:hover:bg-slate-700/50"
              }`}
            >
              <FileHeart className="w-3.5 h-3.5" />
              <span>Histórico & Anamnese</span>
              {hasAlergiasBadge && (
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 font-bold">
                  Alergias
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveSubTab("prescricoes")}
              className={`flex items-center gap-2 px-4 py-2 rounded-full font-semibold transition-all cursor-pointer whitespace-nowrap md-state-layer ${
                activeSubTab === "prescricoes"
                  ? "bg-[#0d6e64] dark:bg-teal-600 text-white shadow-xs"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200/50 dark:hover:bg-slate-700/50"
              }`}
            >
              <Pill className="w-3.5 h-3.5" />
              <span>Prescrições</span>
              <span className={`text-[10px] px-2 py-0.5 rounded-full ${
                activeSubTab === "prescricoes"
                  ? "bg-white/20 text-white"
                  : "bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 border border-teal-200/60"
              }`}>
                {prescricoesBadgeCount}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveSubTab("termos")}
              className={`flex items-center gap-2 px-4 py-2 rounded-full font-semibold transition-all cursor-pointer whitespace-nowrap md-state-layer ${
                activeSubTab === "termos"
                  ? "bg-[#0d6e64] dark:bg-teal-600 text-white shadow-xs"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200/50 dark:hover:bg-slate-700/50"
              }`}
            >
              <FileSignature className="w-3.5 h-3.5" />
              <span>Termos</span>
              <span className={`text-[10px] px-2 py-0.5 rounded-full ${
                activeSubTab === "termos"
                  ? "bg-white/20 text-white"
                  : "bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 border border-teal-200/60"
              }`}>
                {termosBadgeCount}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveSubTab("propostas")}
              className={`flex items-center gap-2 px-4 py-2 rounded-full font-semibold transition-all cursor-pointer whitespace-nowrap md-state-layer ${
                activeSubTab === "propostas"
                  ? "bg-[#0d6e64] dark:bg-teal-600 text-white shadow-xs"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200/50 dark:hover:bg-slate-700/50"
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Propostas</span>
              <span className={`text-[10px] px-2 py-0.5 rounded-full ${
                activeSubTab === "propostas"
                  ? "bg-white/20 text-white"
                  : "bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 border border-teal-200/60"
              }`}>
                {propostasBadgeCount}
              </span>
            </button>
          </div>

          {/* Botão de Ação Primária Contextual MD4 */}
          <div className="flex items-center gap-2 shrink-0">
            {activeSubTab === "evolucoes" && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedClinicalNoteForEdit(null);
                    setIsClinicalNoteModalOpen(true);
                  }}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 py-2 text-xs font-semibold bg-primary text-on-primary hover:brightness-105 rounded-full shadow-xs transition-all cursor-pointer md-state-layer active:scale-[0.98] whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5 shrink-0" />
                  <span>Nova Nota Clínica</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedEvolutionForEdit(null);
                    setIsEvolutionModalOpen(true);
                  }}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 py-2 text-xs font-semibold bg-primary text-on-primary hover:brightness-105 rounded-full shadow-xs transition-all cursor-pointer md-state-layer active:scale-[0.98] whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5 shrink-0" />
                  <span>Nova Evolução Clínica</span>
                </button>
              </div>
            )}

            {activeSubTab === "historico" && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsAestheticModalOpen(true)}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-full border border-teal-700/30 dark:border-teal-500/40 text-[#0d6e64] dark:text-teal-300 bg-teal-50/60 dark:bg-teal-950/40 hover:bg-teal-100/80 dark:hover:bg-teal-900/50 text-xs font-semibold transition-all shadow-2xs cursor-pointer md-state-layer active:scale-[0.98]"
                >
                  <Sparkles className="w-3.5 h-3.5 shrink-0" />
                  <span>Avaliação Estética</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsHistoryModalOpen(true)}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-full border border-teal-700/30 dark:border-teal-500/40 text-[#0d6e64] dark:text-teal-300 bg-teal-50/60 dark:bg-teal-950/40 hover:bg-teal-100/80 dark:hover:bg-teal-900/50 text-xs font-semibold transition-all shadow-2xs cursor-pointer md-state-layer active:scale-[0.98]"
                >
                  <Pencil className="w-3.5 h-3.5 shrink-0" />
                  <span>Editar Histórico Clínico</span>
                </button>
              </div>
            )}

            {activeSubTab === "prescricoes" && !isPatient && (
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedHomeCareForEdit(null);
                    setIsHomeCareModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-full ring-1 ring-inset ring-teal-700/30 dark:ring-teal-500/40 text-[#0d6e64] dark:text-teal-300 bg-teal-50/60 dark:bg-teal-950/40 hover:bg-teal-100/80 dark:hover:bg-teal-900/50 transition-all cursor-pointer shadow-2xs md-state-layer active:scale-[0.98] whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5 shrink-0" />
                  <span>Cuidados & Orientações</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsPrescriptionModalOpen(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0d6e64] hover:bg-[#0b5c54] dark:bg-teal-600 dark:hover:bg-teal-500 rounded-full shadow-xs transition-all cursor-pointer md-state-layer active:scale-[0.98] whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5 shrink-0" />
                  <span>Prescrever Receita</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedExamForEdit(null);
                    setIsExamModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-on-primary bg-primary hover:brightness-105 rounded-full shadow-xs transition-all cursor-pointer md-state-layer active:scale-[0.98] whitespace-nowrap shrink-0"
                >
                  <FlaskConical className="w-3.5 h-3.5 shrink-0" />
                  <span>Prescrever Exames</span>
                </button>
              </div>
            )}

            {activeSubTab === "termos" && !isPatient && (
              <button
                type="button"
                onClick={() => setNewTermoSignal((prev) => prev + 1)}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-[#0d6e64] hover:bg-[#0b5c54] dark:bg-teal-600 dark:hover:bg-teal-500 rounded-full shadow-xs hover:shadow transition-all cursor-pointer whitespace-nowrap active:scale-[0.98] md-state-layer"
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span>Novo Termo</span>
              </button>
            )}

            {activeSubTab === "propostas" && !isPatient && (
              <button
                type="button"
                onClick={() => {
                  setSelectedPropostaForEdit(null);
                  setIsPropostaFormOpen(true);
                }}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-[#0d6e64] hover:bg-[#0b5c54] dark:bg-teal-600 dark:hover:bg-teal-500 rounded-full shadow-xs hover:shadow transition-all cursor-pointer whitespace-nowrap active:scale-[0.98] md-state-layer"
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span>Nova Proposta</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Conteúdo das Abas */}
      <div className={isPatientView ? "p-0" : "p-4 sm:p-5 md:p-6"}>
        {isLoading ? (
          <div className="py-16 text-center text-on-surface-variant">
            <div className="flex flex-col items-center justify-center gap-2">
              <div className="w-6 h-6 border-2 border-primary border-t-transparent rounded-full animate-spin" />
              <span className="text-xs">Carregando prontuário médico de {client.nome}...</span>
            </div>
          </div>
        ) : isTabLoading && !loadedTabsState.has(activeSubTab) ? (
          <div className="py-12 text-center text-on-surface-variant">
            <div className="flex flex-col items-center justify-center gap-2">
              <div className="w-5 h-5 border-2 border-primary border-t-transparent rounded-full animate-spin" />
              <span className="text-xs">Carregando dados da aba selecionada...</span>
            </div>
          </div>
        ) : (
          <>
            {/* ======================================================== */}
            {/* ABA 1: EVOLUÇÕES CLÍNICAS (SOAP) */}
            {/* ======================================================== */}
            {activeSubTab === "evolucoes" && (
              <div className="space-y-5">
                {timelineItems.length === 0 ? (
                  <div className="py-12 text-center max-w-md mx-auto">
                    <div className="w-12 h-12 rounded-md-lg bg-primary-container text-on-primary-container flex items-center justify-center mx-auto mb-3">
                      <Stethoscope className="w-6 h-6" />
                    </div>
                    <h4 className="font-bold text-on-surface text-sm">
                      Nenhuma evolução ou nota clínica registrada
                    </h4>
                    <p className="text-xs text-on-surface-variant mt-1">
                      Inicie o prontuário deste paciente adicionando uma nota clínica ou a primeira consulta no padrão SOAP.
                    </p>
                    <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedClinicalNoteForEdit(null);
                          setIsClinicalNoteModalOpen(true);
                        }}
                        className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 py-2 text-xs font-semibold bg-primary text-on-primary hover:brightness-105 rounded-full transition-all cursor-pointer shadow-xs md-state-layer active:scale-[0.98] whitespace-nowrap"
                      >
                        <Plus className="w-3.5 h-3.5 shrink-0" />
                        <span>Nova Nota Clínica</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedEvolutionForEdit(null);
                          setIsEvolutionModalOpen(true);
                        }}
                        className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 py-2 text-xs font-semibold bg-primary text-on-primary hover:brightness-105 rounded-full transition-all cursor-pointer shadow-xs md-state-layer active:scale-[0.98] whitespace-nowrap"
                      >
                        <Plus className="w-3.5 h-3.5 shrink-0" />
                        <span>Nova Evolução Clínica</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="relative border-l-2 border-outline-variant ml-3 sm:ml-4 pl-4 sm:pl-6 space-y-6">
                    {timelineItems.map((item) => {
                      if (item.kind === "note") {
                        const note = item.note;
                        const isArchived = note.status === "Arquivado";

                        return (
                          <div
                            key={`note-${note.id}`}
                            className={`relative group rounded-md-2xl p-4 sm:p-5 transition-all ${
                              isArchived
                                ? "bg-surface-container border border-outline-variant opacity-75"
                                : "bg-surface-container-lowest border border-outline shadow-2xs hover:shadow-xs"
                            }`}
                          >
                            {/* Marcador na Timeline */}
                            <div
                              className={`absolute -left-[27px] sm:-left-[35px] top-6 w-5 h-5 rounded-full border-4 border-surface flex items-center justify-center shadow-xs ${
                                isArchived
                                  ? "bg-outline text-surface"
                                  : "bg-primary text-on-primary"
                              }`}
                            />

                            {/* Cabeçalho da Nota Clínica */}
                            <div className="flex flex-col sm:flex-row sm:items-start justify-between pb-3 border-b border-outline-variant gap-3">
                              <div className="flex flex-col gap-1 min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="font-bold text-sm text-on-surface">
                                    {formatDateTimeSaoPaulo(note.created_at)}
                                  </span>

                                  <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-primary-container text-on-primary-container border border-outline-variant">
                                    Nota Clínica
                                  </span>

                                  <span
                                    className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold select-none ${
                                      isArchived
                                        ? "bg-surface-container-high text-on-surface-variant border border-outline-variant"
                                        : "bg-success-container text-on-success-container border border-success/30"
                                    }`}
                                  >
                                    {note.status}
                                  </span>
                                </div>

                                <div className="flex items-center gap-2 text-xs text-on-surface-variant mt-0.5 flex-wrap">
                                  <User className="w-3.5 h-3.5 text-primary shrink-0" />
                                  <span className="font-medium text-on-surface">
                                    {note.profissional}
                                  </span>
                                </div>

                                {isArchived && (
                                  <div className="inline-flex items-center gap-1.5 mt-1 text-[11px] font-medium text-on-surface-variant">
                                    <Archive className="w-3.5 h-3.5 shrink-0" />
                                    <span>
                                      Arquivada • Motivo:{" "}
                                      {note.motivo_arquivamento || "nota editada"}
                                    </span>
                                  </div>
                                )}
                              </div>

                              <div className="flex items-center flex-wrap gap-2 shrink-0 self-start sm:self-center">
                                <button
                                  type="button"
                                  onClick={() => setSelectedClinicalNoteForPrint(note)}
                                  className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3.5 py-1.5 text-xs font-semibold text-primary bg-primary-container/50 border border-primary/40 hover:bg-primary-container/80 rounded-full cursor-pointer transition-colors md-state-layer whitespace-nowrap"
                                  title="Visualizar e imprimir relatório da nota clínica"
                                >
                                  <Printer className="w-3.5 h-3.5 text-primary shrink-0" />
                                  <span>Gerar Relatório</span>
                                </button>

                                {!isPatientView && !isPatient && !isArchived && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSelectedClinicalNoteForEdit(note);
                                      setIsClinicalNoteModalOpen(true);
                                    }}
                                    className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full text-on-surface-variant hover:text-primary hover:bg-surface-container-high transition-colors cursor-pointer md-state-layer shrink-0"
                                    title="Editar nota clínica"
                                    aria-label="Editar nota clínica"
                                  >
                                    <Pencil className="w-4 h-4" />
                                  </button>
                                )}
                              </div>
                            </div>

                            {/* Corpo da Nota Clínica */}
                            <div className="py-3">
                              <p className="text-xs sm:text-sm text-on-surface leading-relaxed whitespace-pre-wrap break-words">
                                {note.conteudo}
                              </p>
                            </div>

                            {/* Rodapé de Integridade / Assinatura Digital */}
                            {Boolean(note.payload_hash) && (
                              <div className="pt-2.5 border-t border-outline-variant flex items-center justify-between gap-2 flex-wrap">
                                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-success-container text-on-success-container border border-success/30 text-[10px] sm:text-[11px] font-medium">
                                  <ShieldCheck className="w-3.5 h-3.5 text-success shrink-0" />
                                  <span>
                                    Assinado ({note.algoritmo || "SHA-256"})
                                  </span>
                                  <span aria-hidden="true">•</span>
                                  <span className="font-mono text-[9px] sm:text-[10px]">
                                    Hash: {note.payload_hash.slice(0, 12)}…
                                  </span>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      }

                      const evo = item.evolution;
                      const [year, month, day] = evo.data.split("-");
                      const dateFormatted = `${day}/${month}/${year}`;

                      return (
                        <div
                          key={`evo-${evo.id}`}
                          className="relative group bg-white dark:bg-slate-800/60 rounded-2xl border border-outline p-5 shadow-2xs hover:shadow-xs transition-all"
                        >
                          {/* Marcador na Timeline */}
                          <div className="absolute -left-[27px] sm:-left-[35px] top-6 w-5 h-5 rounded-full bg-teal-600 border-4 border-white dark:border-slate-900 text-white flex items-center justify-center shadow-xs" />

                          {/* Topo do Cartão de Evolução */}
                          <div className="flex flex-col sm:flex-row sm:items-start justify-between pb-3 border-b border-slate-100 dark:border-slate-700/60 gap-3">
                            <div className="flex flex-col gap-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-bold text-sm text-slate-900 dark:text-white">
                                  {dateFormatted} às {evo.horario}
                                </span>
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                    evo.tipo === "Consulta"
                                      ? "bg-teal-50 text-teal-700 dark:bg-teal-950/60 dark:text-teal-300 border border-teal-200"
                                      : evo.tipo === "Retorno"
                                      ? "bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300 border border-blue-200"
                                      : evo.tipo === "Urgência"
                                      ? "bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300 border border-rose-200"
                                      : "bg-purple-50 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300 border border-purple-200"
                                  }`}
                                >
                                  {evo.tipo}
                                </span>

                                {/* Badge de Status espelhando Home Care */}
                                <span
                                  className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold select-none shadow-2xs ${
                                    (evo.status || "Ativo") === "Ativo"
                                      ? "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800"
                                      : (evo.status || "Ativo") === "Concluído"
                                      ? "bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800"
                                      : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-700"
                                  }`}
                                >
                                  {evo.status || "Ativo"}
                                </span>
                              </div>

                              <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mt-0.5 flex-wrap">
                                <User className="w-3.5 h-3.5 text-teal-600" />
                                <span className="font-medium text-slate-700 dark:text-slate-200">{evo.profissional}</span>
                                <span>•</span>
                                <span>{evo.especialidade}</span>
                              </div>
                            </div>

                            {/* Ações da Evolução MD4 */}
                            <div className="flex items-center flex-wrap gap-2 shrink-0 self-start sm:self-center">
                              {!isAdmin && hasValidClinicalPhoto(evo.fotos_paciente) && (
                                <button
                                  type="button"
                                  onClick={() => setSelectedEvolutionForPhotos(evo)}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-full border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 transition-colors shadow-2xs cursor-pointer md-state-layer"
                                  title={`Visualizar ${evo.fotos_paciente?.length || 0} foto(s) registradas`}
                                >
                                  <Camera className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                                  <span>Ver Fotos ({evo.fotos_paciente?.length || 0})</span>
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={() => handleOpenEvolutionPrint(evo)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-full border border-teal-300 dark:border-teal-700 bg-white dark:bg-slate-900 text-teal-700 dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-950/50 transition-colors shadow-2xs cursor-pointer md-state-layer"
                                title="Gerar Relatório de Evolução Clínica em PDF / Impressão"
                              >
                                <Printer className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                                <span>Gerar Relatório</span>
                              </button>

                              {!isPatientView && (
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => handleEditEvolution(evo)}
                                    className="p-1.5 rounded-full text-slate-400 hover:text-teal-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer md-state-layer"
                                    title="Editar evolução"
                                  >
                                    <Edit2 className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteEvolution(evo.id)}
                                    disabled={deletingEvolutionId === evo.id}
                                    className="p-1.5 rounded-full text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer md-state-layer"
                                    title="Excluir evolução"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>

                          {/* Faixa de Sinais Vitais se houver */}
                          {evo.sinaisVitais && (
                            <div className="my-3 py-2 px-3 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/60 dark:border-slate-700/60 flex flex-wrap items-center gap-4 text-xs">
                              {evo.sinaisVitais.pressaoArterial && (
                                <div className="flex items-center gap-1 font-mono">
                                  <Heart className="w-3.5 h-3.5 text-rose-500" />
                                  <span className="text-slate-500">PA:</span>
                                  <strong className="text-slate-800 dark:text-slate-200">
                                    {evo.sinaisVitais.pressaoArterial} mmHg
                                  </strong>
                                </div>
                              )}

                              {evo.sinaisVitais.frequenciaCardiaca && (
                                <div className="flex items-center gap-1 font-mono">
                                  <Activity className="w-3.5 h-3.5 text-teal-600" />
                                  <span className="text-slate-500">FC:</span>
                                  <strong className="text-slate-800 dark:text-slate-200">
                                    {evo.sinaisVitais.frequenciaCardiaca} bpm
                                  </strong>
                                </div>
                              )}

                              {evo.sinaisVitais.temperatura && (
                                <div className="flex items-center gap-1 font-mono">
                                  <Thermometer className="w-3.5 h-3.5 text-amber-500" />
                                  <span className="text-slate-500">Tax:</span>
                                  <strong className="text-slate-800 dark:text-slate-200">
                                    {evo.sinaisVitais.temperatura} °C
                                  </strong>
                                </div>
                              )}

                              {evo.sinaisVitais.peso && (
                                <div className="flex items-center gap-1 font-mono">
                                  <Scale className="w-3.5 h-3.5 text-sky-500" />
                                  <span className="text-slate-500">Peso:</span>
                                  <strong className="text-slate-800 dark:text-slate-200">
                                    {evo.sinaisVitais.peso} kg
                                  </strong>
                                </div>
                              )}

                              {evo.sinaisVitais.imc && (
                                <div className="flex items-center gap-1 font-mono">
                                  <span className="text-slate-500">IMC:</span>
                                  <strong className="text-teal-700 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/60 px-1.5 py-0.2 rounded border border-teal-200/50">
                                    {evo.sinaisVitais.imc} kg/m²
                                  </strong>
                                </div>
                              )}
                            </div>
                          )}

                          {/* Estrutura SOAP em 4 Blocos */}
                          <div className="space-y-3 pt-2 text-xs">
                            {/* S */}
                            <div>
                              <span className="inline-flex items-center gap-1 font-bold text-teal-800 dark:text-teal-300 uppercase tracking-wide text-[10px] bg-teal-50 dark:bg-teal-950/80 px-2 py-0.5 rounded border border-teal-200/60">
                                S • Subjetivo
                              </span>
                              <p className="mt-1 text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                                {evo.subjetivo}
                              </p>
                            </div>

                            {/* O */}
                            <div>
                              <span className="inline-flex items-center gap-1 font-bold text-sky-800 dark:text-sky-300 uppercase tracking-wide text-[10px] bg-sky-50 dark:bg-sky-950/80 px-2 py-0.5 rounded border border-sky-200/60">
                                O • Objetivo
                              </span>
                              <p className="mt-1 text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                                {evo.objetivo}
                              </p>
                            </div>

                            {/* A */}
                            <div>
                              <span className="inline-flex items-center gap-1 font-bold text-amber-800 dark:text-amber-300 uppercase tracking-wide text-[10px] bg-amber-50 dark:bg-amber-950/80 px-2 py-0.5 rounded border border-amber-200/60">
                                A • Avaliação / Diagnóstico
                              </span>
                              <p className="mt-1 font-semibold text-slate-900 dark:text-slate-100 leading-relaxed">
                                {evo.avaliacao}
                              </p>
                            </div>

                            {/* 4. Plano (P) • Protocolo Regenerativo */}
                            <div>
                              <span className="inline-flex items-center gap-1 font-bold text-emerald-800 dark:text-emerald-300 uppercase tracking-wide text-[10px] bg-emerald-50 dark:bg-emerald-950/80 px-2 py-0.5 rounded border border-emerald-200/60">
                                4. Plano (P) • Protocolo Regenerativo
                              </span>
                              <p className="mt-1 text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                                {evo.plano}
                              </p>
                            </div>

                            {/* Aplicação (Toxina Botulínica Facial / Profhilo Facial) */}
                            {hasAnyApplicationData(evo.dados_aplicacao) && evo.dados_aplicacao && (() => {
                              const app = evo.dados_aplicacao;
                              const filledMuscles = getFilledApplicationMuscles(app);
                              const totalUnits =
                                app.total_unidades ?? calculateApplicationTotalUnits(app.musculos);
                              const formattedTotal = Number.isInteger(totalUnits)
                                ? String(totalUnits)
                                : totalUnits.toLocaleString("pt-BR", {
                                    minimumFractionDigits: 0,
                                    maximumFractionDigits: 2,
                                  });

                              return (
                                <div className="pt-2.5 border-t border-outline-variant/60 space-y-2.5">
                                  <div className="flex items-center justify-between gap-2 flex-wrap">
                                    <div className="flex items-center gap-1.5">
                                      <Syringe className="w-3.5 h-3.5 text-primary shrink-0" />
                                      <span className="font-bold text-on-surface uppercase tracking-wide text-[10px]">
                                        Aplicação — Mapeamento Facial
                                      </span>
                                    </div>
                                    <span className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-primary-container text-on-primary-container border border-outline-variant">
                                      Total de unidades: {formattedTotal}
                                    </span>
                                  </div>

                                  <div className="p-3.5 rounded-md-lg bg-surface-container border border-outline-variant grid grid-cols-1 lg:grid-cols-2 gap-3.5 items-start">
                                    {/* Esquerda: Mapa + Dados do Produto */}
                                    <div className="space-y-3">
                                      <div className="p-2.5 rounded-md-md bg-surface-container-lowest border border-outline-variant flex items-center justify-center">
                                        <img
                                          src="/images/rosto-aplicacao.png"
                                          alt="Mapa Anatômico Facial"
                                          className="w-full max-w-[220px] mx-auto object-contain rounded-md-sm"
                                        />
                                      </div>

                                      <div className="p-3 rounded-md-md bg-surface-container-lowest border border-outline-variant grid grid-cols-2 gap-2 text-[11px]">
                                        <div className="col-span-2">
                                          <span className="text-[10px] font-semibold text-on-surface-variant block">
                                            Produto
                                          </span>
                                          <span className="font-bold text-on-surface">
                                            {app.produto?.trim() || "—"}
                                          </span>
                                        </div>
                                        <div>
                                          <span className="text-[10px] font-semibold text-on-surface-variant block">
                                            Nº lote
                                          </span>
                                          <span className="font-semibold text-on-surface">
                                            {app.lote?.trim() || "—"}
                                          </span>
                                        </div>
                                        {Boolean(app.reconstituicao_ml?.trim()) && (
                                          <div>
                                            <span className="text-[10px] font-semibold text-on-surface-variant block">
                                              Reconstituição (ml)
                                            </span>
                                            <span className="font-semibold text-on-surface">
                                              {app.reconstituicao_ml} ml
                                            </span>
                                          </div>
                                        )}
                                        <div>
                                          <span className="text-[10px] font-semibold text-on-surface-variant block">
                                            Data
                                          </span>
                                          <span className="font-semibold text-on-surface">
                                            {formatApplicationDateValue(app.data)}
                                          </span>
                                        </div>
                                        <div>
                                          <span className="text-[10px] font-semibold text-on-surface-variant block">
                                            Venc.
                                          </span>
                                          <span className="font-semibold text-on-surface">
                                            {formatApplicationDateValue(app.vencimento)}
                                          </span>
                                        </div>
                                      </div>
                                    </div>

                                    {/* Direita: Tabela de Músculos Aplicados */}
                                    <div className="rounded-md-md bg-surface-container-lowest border border-outline-variant overflow-hidden">
                                      <div className="overflow-x-auto scrollbar-none">
                                        <table className="w-full border-collapse text-[11px]">
                                          <thead>
                                            <tr className="bg-surface-container-high border-b border-outline-variant">
                                              <th className="text-left font-bold text-on-surface py-2 px-2.5">
                                                Músculo
                                              </th>
                                              <th className="text-right font-bold text-on-surface py-2 px-2.5">
                                                Unidades
                                              </th>
                                            </tr>
                                          </thead>
                                          <tbody className="divide-y divide-outline-variant">
                                            {filledMuscles.length > 0 ? (
                                              filledMuscles.map((row) => (
                                                <tr key={row.muscle}>
                                                  <td className="py-1.5 px-2.5 text-on-surface font-medium">
                                                    {row.muscle}
                                                  </td>
                                                  <td className="py-1.5 px-2.5 text-right font-bold text-on-surface tabular-nums">
                                                    {row.units}
                                                  </td>
                                                </tr>
                                              ))
                                            ) : (
                                              <tr>
                                                <td
                                                  colSpan={2}
                                                  className="py-3 px-2.5 text-center text-on-surface-variant italic"
                                                >
                                                  Nenhuma unidade registrada por músculo.
                                                </td>
                                              </tr>
                                            )}
                                          </tbody>
                                          <tfoot>
                                            <tr className="bg-primary-container border-t border-outline">
                                              <td className="py-2 px-2.5 font-bold text-on-primary-container uppercase text-[10px]">
                                                Total de unidades
                                              </td>
                                              <td className="py-2 px-2.5 text-right font-extrabold text-on-primary-container tabular-nums">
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
                            })()}

                            {/* 5. Prescrições & Medicamentos Associados */}
                            {((evo.prescricoes_detalhes && evo.prescricoes_detalhes.length > 0) ||
                              (evo.prescricoes_ids && evo.prescricoes_ids.length > 0)) && (
                              <div className="pt-2 border-t border-slate-100 dark:border-slate-700/60">
                                <div className="flex items-center gap-1.5 mb-2">
                                  <Pill className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                                  <span className="font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wide text-[10px]">
                                    5. Prescrições & Medicamentos Associados
                                  </span>
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                  {evo.prescricoes_detalhes && evo.prescricoes_detalhes.length > 0 ? (
                                    evo.prescricoes_detalhes.map((rx) => {
                                      const [y, m, d] = (rx.data_prescricao || "").split("-");
                                      const rxDate = d && m && y ? `${d}/${m}/${y}` : rx.data_prescricao;
                                      return (
                                        <div
                                          key={rx.id}
                                          className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-700/70 text-xs"
                                        >
                                          <div className="flex items-center justify-between gap-1 mb-1">
                                            <span className="font-bold text-slate-900 dark:text-slate-100 text-[11px]">
                                              Receita de {rxDate}
                                            </span>
                                            <span
                                              className={`text-[9px] px-1.5 py-0.2 rounded font-semibold border ${
                                                rx.status === "Ativo"
                                                  ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800"
                                                  : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300 border-slate-200 dark:border-slate-700"
                                              }`}
                                            >
                                              {rx.status}
                                            </span>
                                          </div>
                                          {rx.formulas && rx.formulas.length > 0 && (
                                            <div className="flex flex-wrap gap-1 mt-1">
                                              {rx.formulas.map((f, i) => (
                                                <span
                                                  key={i}
                                                  className="text-[10px] px-1.5 py-0.5 rounded bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200/60 dark:border-slate-700/60 font-medium"
                                                >
                                                  {f}
                                                </span>
                                              ))}
                                            </div>
                                          )}
                                        </div>
                                      );
                                    })
                                  ) : (
                                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                      {evo.prescricoes_ids?.length} receita(s) vinculada(s)
                                    </div>
                                  )}
                                </div>
                              </div>
                            )}

                            {/* 6. Ficha de Home Care Vinculada */}
                            {Boolean(evo.home_care_ficha || evo.home_care_ficha_id) && (() => {
                              const ficha =
                                evo.home_care_ficha ||
                                homeCareFichas.find((f) => f.id === evo.home_care_ficha_id);
                              if (!ficha) return null;
                              const [y, m, d] = (ficha.data_home_care || "").split("-");
                              const hcDate = d && m && y ? `${d}/${m}/${y}` : ficha.data_home_care;

                              return (
                                <div className="pt-2 border-t border-slate-100 dark:border-slate-700/60">
                                  <div className="flex items-center gap-1.5 mb-1.5">
                                    <FileHeart className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                                    <span className="font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wide text-[10px]">
                                      6. Ficha de Home Care (Cuidados & Orientações)
                                    </span>
                                  </div>
                                  <div className="p-3 rounded-xl bg-teal-50/40 dark:bg-teal-950/20 border border-teal-200/70 dark:border-teal-800/70 space-y-1.5">
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="font-bold text-xs text-slate-900 dark:text-white">
                                        {ficha.titulo_protocolo}
                                      </span>
                                      <span className="text-[10px] px-1.5 py-0.2 rounded font-semibold bg-teal-100 dark:bg-teal-900/60 text-teal-800 dark:text-teal-300 border border-teal-200 dark:border-teal-700">
                                        {ficha.status || "Ativo"}
                                      </span>
                                    </div>
                                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                      Início do protocolo: {hcDate}
                                    </p>
                                    {ficha.incluir_atencao_critica !== false &&
                                      Boolean(ficha.atencao_critica_texto?.trim()) && (
                                        <div className="rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 p-2 flex items-start gap-2 text-xs text-amber-800 dark:text-amber-200">
                                          <AlertCircle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                                          <div className="min-w-0">
                                            <span className="font-bold text-[11px] block">
                                              {ficha.atencao_critica_titulo || "Atenção Crítica Cadastrada"}
                                            </span>
                                            <p className="text-[10px] text-amber-700 dark:text-amber-300 line-clamp-2 mt-0.5">
                                              {ficha.atencao_critica_texto}
                                            </p>
                                          </div>
                                        </div>
                                      )}
                                  </div>
                                </div>
                              );
                            })()}

                            {/* 7. Exames & Laudos Anexados */}
                            {Array.isArray(evo.exames_anexos) && evo.exames_anexos.length > 0 && (
                              <div className="pt-2 border-t border-outline-variant/60">
                                <div className="flex items-center gap-1.5 mb-2">
                                  <FileText className="w-3.5 h-3.5 text-primary shrink-0" />
                                  <span className="font-bold text-on-surface uppercase tracking-wide text-[10px]">
                                    Exames & Laudos Anexados ({evo.exames_anexos.length})
                                  </span>
                                </div>
                                <div className="flex flex-wrap gap-2">
                                  {evo.exames_anexos.map((examUrl, examIdx) => {
                                    const fileName = extractFileNameFromUrl(examUrl, examIdx);
                                    const isInvalid = isInvalidStorageUrl(examUrl);
                                    const viewerHref = isInvalid
                                      ? ""
                                      : buildExamViewerHref(examUrl, client.id);
                                    const isPdf = fileName.toLowerCase().endsWith(".pdf");

                                    if (isInvalid || !viewerHref) {
                                      return (
                                        <span
                                          key={`${examUrl}-${examIdx}`}
                                          className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-md-md bg-warning-container text-on-warning-container border border-warning/30 text-[11px] font-medium max-w-full"
                                          title="Arquivo indisponível no armazenamento"
                                        >
                                          <AlertCircle className="w-3.5 h-3.5 text-warning shrink-0" />
                                          <span className="truncate max-w-[200px] sm:max-w-[260px]">
                                            {fileName} (indisponível)
                                          </span>
                                        </span>
                                      );
                                    }

                                    return (
                                      <a
                                        key={`${examUrl}-${examIdx}`}
                                        href={viewerHref}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-md-md bg-surface-container hover:bg-primary-container/60 text-on-surface hover:text-on-primary-container border border-outline-variant hover:border-primary/50 text-[11px] font-semibold transition-colors shadow-2xs max-w-full cursor-pointer md-state-layer"
                                        title={`Abrir exame: ${fileName}`}
                                      >
                                        <FileText
                                          className={`w-3.5 h-3.5 shrink-0 ${
                                            isPdf ? "text-error" : "text-primary"
                                          }`}
                                        />
                                        <span className="truncate max-w-[180px] sm:max-w-[260px]">
                                          {fileName}
                                        </span>
                                        <ExternalLink className="w-3 h-3 text-on-surface-variant shrink-0" />
                                      </a>
                                    );
                                  })}
                                </div>
                              </div>
                            )}

                            {/* Selo Visual de Autenticidade e Assinatura Digital (Conformidade Jurídica) */}
                            {Boolean(evo.payload_hash && evo.assinado_em) && (() => {
                              const assinadoDate = new Date(evo.assinado_em!);
                              const dataHoraFormatada = !isNaN(assinadoDate.getTime())
                                ? `${assinadoDate.toLocaleDateString("pt-BR")} às ${assinadoDate.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`
                                : evo.assinado_em;

                              return (
                                <div className="mt-3.5 pt-2.5 border-t border-slate-100 dark:border-slate-700/60 flex items-center justify-between gap-2 flex-wrap">
                                  <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-800/70 text-[10px] sm:text-[11px] font-medium shadow-2xs">
                                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                                    <span>Assinado Digitalmente • {dataHoraFormatada}</span>
                                    <span className="text-emerald-400/60 dark:text-emerald-600/60">•</span>
                                    <span className="font-mono text-[9px] sm:text-[10px] text-emerald-700 dark:text-emerald-400">
                                      Hash: {evo.payload_hash!.slice(0, 8)}...
                                    </span>
                                  </div>
                                </div>
                              );
                            })()}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* ======================================================== */}
            {/* ABA 2: HISTÓRICO CLÍNICO & ANAMNESE */}
            {/* ======================================================== */}
            {activeSubTab === "historico" && (
              <div className="space-y-6">
                {/* Alerta de Alergias */}
                <div className="p-4 rounded-2xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/50 dark:bg-rose-950/30">
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-2">
                      <ShieldAlert className="w-4 h-4 text-rose-600 dark:text-rose-400" />
                      <h4 className="text-xs font-bold text-rose-900 dark:text-rose-200 uppercase tracking-wider">
                        Alergias e Advertências
                      </h4>
                    </div>
                    <button
                      type="button"
                      onClick={() => setIsHistoryModalOpen(true)}
                      className="inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-full text-xs font-semibold leading-none bg-error-container text-on-error-container hover:bg-error-container/80 active:scale-[0.98] transition-all cursor-pointer shadow-xs md-state-layer shrink-0 whitespace-nowrap"
                    >
                      Editar
                    </button>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {history?.alergias && history.alergias.length > 0 ? (
                      history.alergias.map((al, idx) => (
                        <span
                          key={idx}
                          className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-bold bg-white dark:bg-slate-900 text-rose-800 dark:text-rose-300 border border-rose-200 shadow-2xs"
                        >
                          <BadgeAlert className="w-3.5 h-3.5 text-rose-600" />
                          <span>{al}</span>
                        </span>
                      ))
                    ) : (
                      <span className="text-xs text-slate-500 italic">
                        Nenhuma alergia conhecida ou declarada.
                      </span>
                    )}
                  </div>
                </div>

                {/* Comorbidades & Medicamentos Contínuos */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* Comorbidades */}
                  <div className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40 space-y-2">
                    <h4 className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                      <Activity className="w-4 h-4 text-teal-600" />
                      <span>Comorbidades e Condições Crônicas</span>
                    </h4>

                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {history?.comorbidades && history.comorbidades.length > 0 ? (
                        history.comorbidades.map((c, i) => (
                          <span
                            key={i}
                            className="inline-flex items-center px-2.5 py-1 rounded-lg text-xs font-medium bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200"
                          >
                            {c}
                          </span>
                        ))
                      ) : (
                        <span className="text-xs text-slate-400 italic">
                          Nenhuma comorbidade relatada no prontuário.
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Medicamentos em Uso */}
                  <div className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40 space-y-2">
                    <h4 className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                      <Pill className="w-4 h-4 text-teal-600" />
                      <span>Medicamentos de Uso Contínuo</span>
                    </h4>

                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {history?.medicamentosUsoContinuo &&
                      history.medicamentosUsoContinuo.length > 0 ? (
                        history.medicamentosUsoContinuo.map((m, i) => (
                          <span
                            key={i}
                            className="inline-flex items-center px-2.5 py-1 rounded-lg text-xs font-medium bg-teal-50 text-teal-800 dark:bg-teal-950/60 dark:text-teal-300 border border-teal-200"
                          >
                            {m}
                          </span>
                        ))
                      ) : (
                        <span className="text-xs text-slate-400 italic">
                          Paciente não faz uso regular de medicamentos.
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Acompanhamento Médico (Especialidade) */}
                <div className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40 space-y-2">
                  <h4 className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                    <Stethoscope className="w-4 h-4 text-teal-600" />
                    <span>Acompanhamento Médico</span>
                  </h4>

                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {history?.acompanhamentoMedico && history.acompanhamentoMedico.length > 0 ? (
                      history.acompanhamentoMedico.map((ac, i) => (
                        <span
                          key={i}
                          className="inline-flex items-center px-2.5 py-1 rounded-lg text-xs font-semibold bg-indigo-50 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300 border border-indigo-200"
                        >
                          {ac}
                        </span>
                      ))
                    ) : (
                      <span className="text-xs text-slate-400 italic">
                        Nenhum acompanhamento médico relatado.
                      </span>
                    )}
                  </div>
                </div>

                {/* Tipo Sanguíneo & Hábitos de Vida */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-800/60">
                    <span className="text-[11px] font-semibold text-slate-400 block mb-0.5">
                      Tipo Sanguíneo
                    </span>
                    <span className="text-base font-bold text-teal-700 dark:text-teal-400">
                      {history?.tipoSanguineo || "Não informado"}
                    </span>
                  </div>

                  <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-800/60">
                    <span className="text-[11px] font-semibold text-slate-400 block mb-0.5">
                      Tabagismo
                    </span>
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                      {history?.habitosVida?.tabagismo || "Não fuma"}
                    </span>
                  </div>

                  <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-800/60">
                    <span className="text-[11px] font-semibold text-slate-400 block mb-0.5">
                      Etilismo
                    </span>
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                      {history?.habitosVida?.etilismo || "Não consome"}
                    </span>
                  </div>

                  <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-800/60">
                    <span className="text-[11px] font-semibold text-slate-400 block mb-0.5">
                      Atividade Física
                    </span>
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                      {history?.habitosVida?.atividadeFisica || "Sedentário"}
                    </span>
                  </div>
                </div>

                {/* Grade de Hábitos de Vida & Fatores de Risco Adicionais */}
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3">
                  <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-800/60">
                    <span className="text-[11px] font-semibold text-slate-400 block mb-0.5">
                      Isotretinoína (6m)
                    </span>
                    <span className={`text-xs font-bold px-2 py-0.5 rounded-full inline-block ${history?.isotretinoina6Meses ? "bg-rose-50 text-rose-700 border border-rose-200" : "bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-300"}`}>
                      {history?.isotretinoina6Meses ? "Sim" : "Não"}
                    </span>
                  </div>

                  <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-800/60">
                    <span className="text-[11px] font-semibold text-slate-400 block mb-0.5">
                      Implantes / Marcapasso
                    </span>
                    <div className="flex flex-wrap gap-1 mt-1">
                      {history?.implantesDispositivos && history.implantesDispositivos.length > 0 ? (
                        history.implantesDispositivos.map((imp, idx) => (
                          <span key={idx} className="text-[10px] font-semibold px-2 py-0.5 rounded bg-teal-50 text-teal-700 border border-teal-200">
                            {imp}
                          </span>
                        ))
                      ) : (
                        <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">Nenhum relatado</span>
                      )}
                    </div>
                  </div>

                  <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-800/60">
                    <span className="text-[11px] font-semibold text-slate-400 block mb-0.5">
                      Ingestão de Água
                    </span>
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                      {history?.ingestaoAgua || "Não informado"}
                    </span>
                  </div>

                  <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-800/60">
                    <span className="text-[11px] font-semibold text-slate-400 block mb-0.5">
                      Qualidade do Sono
                    </span>
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                      {history?.qualidadeSono || "Não informado"}
                    </span>
                  </div>

                  <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-800/60">
                    <span className="text-[11px] font-semibold text-slate-400 block mb-0.5">
                      Intestino
                    </span>
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                      {history?.funcionamentoIntestino || "Não informado"}
                    </span>
                  </div>
                </div>

                {/* Histórico Cirúrgico, Familiar e Lesões */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-800/50 space-y-1">
                    <span className="text-xs font-bold text-slate-700 dark:text-slate-300 block">
                      Histórico Cirúrgico
                    </span>
                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed whitespace-pre-wrap">
                      {history?.historicoCirurgico || "Nenhuma cirurgia prévia registrada."}
                    </p>
                  </div>

                  <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-800/50 space-y-1">
                    <span className="text-xs font-bold text-slate-700 dark:text-slate-300 block">
                      Histórico Familiar & Antecedentes
                    </span>
                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed whitespace-pre-wrap">
                      {history?.historicoFamiliar || "Sem histórico familiar relevante."}
                    </p>
                  </div>
                </div>

                {/* Lesões (Local, Tratamento e Frequência) */}
                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-800/50 space-y-1">
                  <span className="text-xs font-bold text-slate-700 dark:text-slate-300 block">
                    Lesões (Local, Tratamento e Frequência)
                  </span>
                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed whitespace-pre-wrap">
                    {history?.lesoesDetalhes || "Nenhuma lesão relatada."}
                  </p>
                </div>

                {/* Observações Gerais */}
                {history?.observacoesGerais && (
                  <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40">
                    <span className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                      Observações Gerais
                    </span>
                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                      {history.observacoesGerais}
                    </p>
                  </div>
                )}

                {/* Fotos da Área a Ser Tratada */}
                {isAdmin ? (
                  <div className="p-4 rounded-md-lg border border-outline-variant bg-surface-container space-y-2">
                    <div className="flex items-center gap-2 text-on-surface">
                      <Lock className="w-4 h-4 text-on-surface-variant shrink-0" />
                      <span className="text-xs font-bold uppercase tracking-wider">
                        Fotos da Área a Ser Tratada
                      </span>
                    </div>
                    <p className="text-xs text-on-surface-variant">
                      Acesso restrito ao profissional de saúde. O perfil administrador não possui permissão para visualizar ou manipular fotografias clínicas de pacientes.
                    </p>
                  </div>
                ) : (
                  <div className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 space-y-3">
                    <div className="flex items-center gap-2">
                      <ImageIcon className="w-4 h-4 text-teal-600" />
                      <span className="text-xs font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wider">
                        Fotos da Área a Ser Tratada
                      </span>
                    </div>
                    {history?.fotosAreaTratada && history.fotosAreaTratada.length > 0 ? (
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                        {history.fotosAreaTratada.map((url, idx) => (
                          <div key={idx} className="relative aspect-square rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100 group">
                            <img
                              src={url}
                              alt={`Área tratada ${idx + 1}`}
                              className="w-full h-full object-cover cursor-zoom-in group-hover:scale-105 transition-transform"
                              onClick={() => setLightboxUrl(url)}
                            />
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-slate-400 italic">Nenhuma foto anexada ao histórico.</p>
                    )}
                  </div>
                )}

                {/* ========================================================
                    SEÇÃO: AVALIAÇÃO ESTÉTICA (FACIAL & CORPORAL)
                    ======================================================== */}
                <div className="space-y-4 pt-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2">
                      <Sparkles className="w-4 h-4 text-primary shrink-0" />
                      <h4 className="text-xs font-bold text-on-surface uppercase tracking-wider">
                        Avaliação Estética Integrada
                      </h4>
                    </div>
                    <button
                      type="button"
                      onClick={() => setIsAestheticModalOpen(true)}
                      className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-4 rounded-md-full text-xs font-semibold leading-none bg-primary-container text-on-primary-container hover:bg-primary-container/80 active:scale-[0.98] transition-all cursor-pointer shadow-xs md-state-layer shrink-0 whitespace-nowrap"
                    >
                      Editar Avaliação
                    </button>
                  </div>

                  {/* Grade com 2 Cartões: Facial e Corporal */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {/* Card Facial */}
                    <div className="p-4 sm:p-5 rounded-md-2xl border border-outline bg-surface-container shadow-2xs space-y-3">
                      <div className="flex items-center justify-between border-b border-outline-variant pb-2">
                        <span className="text-xs font-bold text-primary">Avaliação Facial</span>
                        {aestheticData?.facial?.fototipo && (
                          <span className="text-[10px] px-2 py-0.5 rounded-md-full bg-primary-container text-on-primary-container font-semibold border border-outline-variant">
                            Fototipo {aestheticData.facial.fototipo}
                          </span>
                        )}
                      </div>

                      {aestheticData?.facial ? (
                        <div className="space-y-2 text-xs">
                          <div className="grid grid-cols-2 gap-2">
                            <div className="p-2.5 rounded-md-md bg-surface-container-lowest border border-outline-variant">
                              <span className="text-[10px] text-on-surface-variant block">Tipo de Pele / Textura</span>
                              <span className="font-semibold text-on-surface">
                                {aestheticData.facial.tipo_pele || "—"} / {aestheticData.facial.textura || "—"}
                              </span>
                            </div>
                            <div className="p-2.5 rounded-md-md bg-surface-container-lowest border border-outline-variant">
                              <span className="text-[10px] text-on-surface-variant block">Hidratação / Oleosidade</span>
                              <span className="font-semibold text-primary">
                                {aestheticData.facial.hidratacao !== null && aestheticData.facial.hidratacao !== undefined ? `${aestheticData.facial.hidratacao}%` : "—"} / {aestheticData.facial.oleosidade !== null && aestheticData.facial.oleosidade !== undefined ? `${aestheticData.facial.oleosidade}%` : "—"}
                              </span>
                            </div>
                          </div>

                          {aestheticData.facial.escala_glogau && (
                            <div className="text-on-surface">
                              <span className="text-on-surface-variant mr-1">Escala Glogau:</span>
                              <span className="font-medium">{aestheticData.facial.escala_glogau}</span>
                            </div>
                          )}

                          {/* Tags de Alterações Dérmicas */}
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {aestheticData.facial.acne_grau && (
                              <span className="px-2 py-0.5 rounded-md-sm text-[10px] font-semibold bg-error-container text-on-error-container border border-error/30">
                                Acne: {aestheticData.facial.acne_grau}
                              </span>
                            )}
                            {Array.isArray(aestheticData.facial.discromias) && aestheticData.facial.discromias.map((d: string, i: number) => (
                              <span key={i} className="px-2 py-0.5 rounded-md-sm text-[10px] font-medium bg-warning-container text-on-warning-container border border-warning/30">
                                {d}
                              </span>
                            ))}
                            {Array.isArray(aestheticData.facial.textura_relevo) && aestheticData.facial.textura_relevo.map((t: string, i: number) => (
                              <span key={i} className="px-2 py-0.5 rounded-md-sm text-[10px] font-medium bg-surface-container-high text-on-surface border border-outline-variant">
                                {t}
                              </span>
                            ))}
                            {Array.isArray(aestheticData.facial.vascularizacao) && aestheticData.facial.vascularizacao.map((v: string, i: number) => (
                              <span key={i} className="px-2 py-0.5 rounded-md-sm text-[10px] font-medium bg-error-container text-on-error-container border border-error/30">
                                {v}
                              </span>
                            ))}
                          </div>

                          {aestheticData.facial.avaliacao_lupa && (
                            <p className="text-[11px] text-on-surface-variant italic pt-1">
                              <span className="font-medium not-italic text-on-surface">Lupa:</span> {aestheticData.facial.avaliacao_lupa}
                            </p>
                          )}
                        </div>
                      ) : (
                        <p className="text-xs text-on-surface-variant italic py-2">
                          Nenhuma avaliação facial registrada para este paciente.
                        </p>
                      )}
                    </div>

                    {/* Card Corporal */}
                    <div className="p-4 sm:p-5 rounded-md-2xl border border-outline bg-surface-container shadow-2xs space-y-3">
                      <div className="flex items-center justify-between border-b border-outline-variant pb-2">
                        <span className="text-xs font-bold text-primary">Avaliação Corporal</span>
                        {aestheticData?.corporal?.fototipo && (
                          <span className="text-[10px] px-2 py-0.5 rounded-md-full bg-primary-container text-on-primary-container font-semibold border border-outline-variant">
                            Fototipo {aestheticData.corporal.fototipo}
                          </span>
                        )}
                      </div>

                      {aestheticData?.corporal ? (
                        <div className="space-y-2 text-xs">
                          <div className="p-2.5 rounded-md-md bg-surface-container-lowest border border-outline-variant">
                            <span className="text-[10px] text-on-surface-variant block">Hidratação na Região</span>
                            <span className="font-semibold text-on-surface">
                              {aestheticData.corporal.hidratacao_pele || "Não informado"}
                            </span>
                          </div>

                          {/* Estrias e Regiões */}
                          {Array.isArray(aestheticData.corporal.estrias_localizacao) && aestheticData.corporal.estrias_localizacao.length > 0 && (
                            <div className="space-y-1">
                              <span className="text-[10px] font-semibold text-on-surface-variant uppercase tracking-wider block">Localização das Estrias</span>
                              <div className="flex flex-wrap gap-1">
                                {aestheticData.corporal.estrias_localizacao.map((loc: string, i: number) => (
                                  <span key={i} className="px-2 py-0.5 rounded-md-sm text-[10px] font-medium bg-primary-container text-on-primary-container border border-outline-variant">
                                    {loc}
                                  </span>
                                ))}
                                {aestheticData.corporal.estrias_localizacao_outros && (
                                  <span className="px-2 py-0.5 rounded-md-sm text-[10px] bg-surface-container-high text-on-surface-variant border border-outline-variant">
                                    {aestheticData.corporal.estrias_localizacao_outros}
                                  </span>
                                )}
                              </div>
                            </div>
                          )}

                          {/* Tipos e Fatores */}
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {Array.isArray(aestheticData.corporal.estrias_tipo_coloracao) && aestheticData.corporal.estrias_tipo_coloracao.map((tipo: string, i: number) => (
                              <span key={i} className="px-2 py-0.5 rounded-md-sm text-[10px] font-medium bg-secondary-container text-on-secondary-container border border-outline-variant">
                                {tipo}
                              </span>
                            ))}
                            {Array.isArray(aestheticData.corporal.alteracoes_associadas) && aestheticData.corporal.alteracoes_associadas.map((alt: string, i: number) => (
                              <span key={i} className="px-2 py-0.5 rounded-md-sm text-[10px] font-medium bg-warning-container text-on-warning-container border border-warning/30">
                                {alt}
                              </span>
                            ))}
                          </div>

                          {aestheticData.corporal.tempo_estimado_surgimento && (
                            <p className="text-[11px] text-on-surface-variant pt-1">
                              <span className="font-medium text-on-surface">Surgimento:</span> {aestheticData.corporal.tempo_estimado_surgimento}
                            </p>
                          )}
                        </div>
                      ) : (
                        <p className="text-xs text-on-surface-variant italic py-2">
                          Nenhuma avaliação corporal registrada para este paciente.
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                {/* ========================================================
                    SEÇÃO: SINAIS VITAIS & BIOMETRIA
                    ======================================================== */}
                {!isPatient && (
                  <section
                    aria-label="Sinais Vitais e Biometria"
                    className="space-y-4 pt-6 border-t border-outline-variant"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2">
                        <Gauge className="w-4 h-4 text-primary shrink-0" />
                        <h4 className="text-xs font-bold text-on-surface uppercase tracking-wider">
                          Sinais Vitais & Biometria
                        </h4>
                      </div>
                    </div>

                    {/* Resumo da Última Medição */}
                    {latestVitalEvolution?.sinaisVitais ? (
                      <div className="p-4 sm:p-5 rounded-md-2xl border border-outline bg-primary-container/30 space-y-3">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-2">
                            <Activity className="w-4 h-4 text-primary shrink-0" />
                            <h5 className="text-xs font-bold text-on-surface uppercase tracking-wider">
                              Última Aferição de Sinais Vitais ({latestVitalEvolution.data})
                            </h5>
                          </div>
                          <span className="text-[11px] font-medium text-on-primary-container">
                            {latestVitalEvolution.profissional}
                          </span>
                        </div>

                        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3 text-center">
                          <div className="p-3 bg-surface-container-lowest rounded-md-lg border border-outline-variant">
                            <span className="text-[10px] text-on-surface-variant font-semibold block">
                              PA (mmHg)
                            </span>
                            <span className="text-sm font-bold text-on-surface font-mono">
                              {latestVitalEvolution.sinaisVitais.pressaoArterial || "--/--"}
                            </span>
                          </div>
                          <div className="p-3 bg-surface-container-lowest rounded-md-lg border border-outline-variant">
                            <span className="text-[10px] text-on-surface-variant font-semibold block">
                              FC (bpm)
                            </span>
                            <span className="text-sm font-bold text-on-surface font-mono">
                              {latestVitalEvolution.sinaisVitais.frequenciaCardiaca
                                ? `${latestVitalEvolution.sinaisVitais.frequenciaCardiaca}`
                                : "--"}
                            </span>
                          </div>
                          <div className="p-3 bg-surface-container-lowest rounded-md-lg border border-outline-variant">
                            <span className="text-[10px] text-on-surface-variant font-semibold block">
                              Hidratação (%)
                            </span>
                            <span className="text-sm font-bold text-primary font-mono">
                              {latestVitalEvolution.sinaisVitais.hidratacaoCutanea != null
                                ? `${latestVitalEvolution.sinaisVitais.hidratacaoCutanea}%`
                                : "--"}
                            </span>
                          </div>
                          <div className="p-3 bg-surface-container-lowest rounded-md-lg border border-outline-variant">
                            <span className="text-[10px] text-on-surface-variant font-semibold block">
                              Oleosidade (%)
                            </span>
                            <span className="text-sm font-bold text-on-surface font-mono">
                              {latestVitalEvolution.sinaisVitais.oleosidadeSebo != null
                                ? `${latestVitalEvolution.sinaisVitais.oleosidadeSebo}%`
                                : "--"}
                            </span>
                          </div>
                          <div className="p-3 bg-surface-container-lowest rounded-md-lg border border-outline-variant col-span-2 md:col-span-1">
                            <span className="text-[10px] text-on-surface-variant font-semibold block">
                              Elasticidade
                            </span>
                            <span className="text-sm font-bold text-on-surface font-mono">
                              {(() => {
                                const elast =
                                  (latestVitalEvolution.sinaisVitais as any)?.elasticidade ??
                                  latestVitalEvolution.sinaisVitais?.indiceElasticidade;
                                if (elast == null || elast === "") return "--";
                                const num = Number(elast);
                                const normalized =
                                  num > 5 ? Math.min(5, Math.max(1, Math.round(num / 20))) : num;
                                return `${normalized}/5`;
                              })()}
                            </span>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="p-4 sm:p-5 rounded-md-lg border border-outline bg-surface-container text-xs text-on-surface-variant text-center">
                        Nenhum sinal vital registrado recentemente. Ao adicionar uma evolução clínica, informe os sinais vitais para acompanhamento gráfico.
                      </div>
                    )}

                    {/* Tabela Histórica de Medições */}
                    <div className="space-y-2">
                      <h5 className="text-xs font-bold text-on-surface">
                        Histórico Cronológico de Biometria
                      </h5>

                      <div className="overflow-x-auto scrollbar-none rounded-md-lg border border-outline bg-surface-container-lowest">
                        <table className="w-full min-w-[600px] text-left border-collapse text-xs">
                          <thead>
                            <tr className="border-b border-outline-variant bg-surface-container font-bold text-on-surface-variant">
                              <th className="py-2.5 px-3 whitespace-nowrap">Data</th>
                              <th className="py-2.5 px-3 whitespace-nowrap">Tipo</th>
                              <th className="py-2.5 px-3 whitespace-nowrap">PA (mmHg)</th>
                              <th className="py-2.5 px-3 whitespace-nowrap">FC (bpm)</th>
                              <th className="py-2.5 px-3 whitespace-nowrap">Hidratação (%)</th>
                              <th className="py-2.5 px-3 whitespace-nowrap">Oleosidade (%)</th>
                              <th className="py-2.5 px-3 whitespace-nowrap">Elasticidade</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-outline-variant font-mono text-on-surface">
                            {vitalEvolutions.length > 0 ? (
                              vitalEvolutions.map((e) => (
                                <tr
                                  key={e.id}
                                  className="hover:bg-surface-container-low transition-colors"
                                >
                                  <td className="py-2.5 px-3 font-sans font-medium text-on-surface whitespace-nowrap">
                                    {e.data}
                                  </td>
                                  <td className="py-2.5 px-3 font-sans text-on-surface-variant whitespace-nowrap">
                                    {e.tipo}
                                  </td>
                                  <td className="py-2.5 px-3 whitespace-nowrap">
                                    {e.sinaisVitais?.pressaoArterial || "-"}
                                  </td>
                                  <td className="py-2.5 px-3 whitespace-nowrap">
                                    {e.sinaisVitais?.frequenciaCardiaca
                                      ? `${e.sinaisVitais.frequenciaCardiaca}`
                                      : "-"}
                                  </td>
                                  <td className="py-2.5 px-3 text-primary font-semibold whitespace-nowrap">
                                    {e.sinaisVitais?.hidratacaoCutanea != null
                                      ? `${e.sinaisVitais.hidratacaoCutanea}%`
                                      : "-"}
                                  </td>
                                  <td className="py-2.5 px-3 whitespace-nowrap">
                                    {e.sinaisVitais?.oleosidadeSebo != null
                                      ? `${e.sinaisVitais.oleosidadeSebo}%`
                                      : "-"}
                                  </td>
                                  <td className="py-2.5 px-3 whitespace-nowrap">
                                    {(() => {
                                      const elast =
                                        (e.sinaisVitais as any)?.elasticidade ??
                                        e.sinaisVitais?.indiceElasticidade;
                                      if (elast == null || elast === "") return "-";
                                      const num = Number(elast);
                                      const normalized =
                                        num > 5
                                          ? Math.min(5, Math.max(1, Math.round(num / 20)))
                                          : num;
                                      return `${normalized}/5`;
                                    })()}
                                  </td>
                                </tr>
                              ))
                            ) : (
                              <tr>
                                <td
                                  colSpan={7}
                                  className="py-5 px-3 text-center font-sans text-xs text-on-surface-variant italic"
                                >
                                  Nenhum registro biométrico encontrado nas evoluções clínicas.
                                </td>
                              </tr>
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </section>
                )}
              </div>
            )}

            {/* ======================================================== */}
            {/* ABA 3: RECEITUÁRIO & TRATAMENTOS */}
            {/* ======================================================== */}
            {activeSubTab === "prescricoes" && (
              <div className="w-full">
                {prescriptions.length === 0 && homeCareFichas.length === 0 && activeExamPrescriptions.length === 0 && (isPatient || totalSuspendedCount === 0) ? (
                  <div className="py-12 text-center max-w-sm mx-auto">
                    <div className="w-12 h-12 rounded-2xl bg-teal-50 dark:bg-teal-950/60 text-teal-600 flex items-center justify-center mx-auto mb-3">
                      <Pill className="w-6 h-6" />
                    </div>
                    <h4 className="font-bold text-slate-800 dark:text-slate-100 text-sm">
                      Nenhuma prescrição ou ficha de home care registrada
                    </h4>
                    <p className="text-xs text-slate-500 mt-1">
                      {isPatient 
                        ? "Não há prescrições ativas, solicitações de exames ou orientações de home care registradas para você no momento." 
                        : "Emita receitas, exames laboratoriais e orientações de home care para ficarem arquivados no histórico do paciente."}
                    </p>
                    {!isPatient && (
                      <div className="flex items-center justify-center gap-2.5 mt-4 flex-wrap">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedHomeCareForEdit(null);
                            setIsHomeCareModalOpen(true);
                          }}
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-full ring-1 ring-inset ring-teal-700/30 dark:ring-teal-500/40 text-[#0d6e64] dark:text-teal-300 bg-teal-50/60 dark:bg-teal-950/40 hover:bg-teal-100/80 dark:hover:bg-teal-900/50 transition-all cursor-pointer shadow-2xs md-state-layer active:scale-[0.98] whitespace-nowrap shrink-0"
                        >
                          <Plus className="w-3.5 h-3.5 shrink-0" />
                          <span>Cuidados & Orientações</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setIsPrescriptionModalOpen(true)}
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0d6e64] hover:bg-[#0b5c54] dark:bg-teal-600 dark:hover:bg-teal-500 rounded-full transition-all cursor-pointer shadow-xs md-state-layer active:scale-[0.98] whitespace-nowrap shrink-0"
                        >
                          <Plus className="w-3.5 h-3.5 shrink-0" />
                          <span>Prescrever Receita</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedExamForEdit(null);
                            setIsExamModalOpen(true);
                          }}
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-on-primary bg-primary hover:brightness-105 rounded-full transition-all cursor-pointer shadow-xs md-state-layer active:scale-[0.98] whitespace-nowrap shrink-0"
                        >
                          <FlaskConical className="w-3.5 h-3.5 shrink-0" />
                          <span>Prescrever Exames</span>
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="w-full grid grid-cols-1 xl:grid-cols-2 gap-6 items-start min-w-0">
                    {/* COLUNA 1: RECEITUÁRIO */}
                    <div className="w-full min-w-0 flex flex-col gap-4">
                      <div className="flex items-center justify-between flex-wrap gap-2">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-100 dark:border-emerald-800/50 flex items-center justify-center shrink-0">
                            <Pill className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                              Receituário & Fórmulas Magistrais ({prescriptions.length})
                            </h3>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              {isPatient
                                ? "Fórmulas e medicamentos ativos prescritos para o seu tratamento"
                                : "Receituário e formulações magistrais ativas para o tratamento"}
                            </p>
                          </div>
                        </div>

                        {totalSuspendedCount > 0 && (
                          <button
                            type="button"
                            onClick={handleOpenSuspendedSection}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[44px] text-xs font-semibold rounded-full bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 dark:bg-rose-950/40 dark:hover:bg-rose-900/60 dark:text-rose-400 dark:border-rose-900/50 transition-colors cursor-pointer shadow-2xs"
                            title="Ir para o histórico de prescrições e exames suspensos"
                          >
                            <Archive className="w-3.5 h-3.5" />
                            <span>Suspensas ({totalSuspendedCount})</span>
                          </button>
                        )}
                      </div>

                      {prescriptions.length > 0 ? (
                        <div className="grid grid-cols-1 gap-3.5">
                    {prescriptions.map((rx) => {
                      const [year, month, day] = (rx.data || "").split("-");
                      const dateFormatted = year && month && day ? `${day}/${month}/${year}` : rx.data;
                      const formulaName = rx.item?.nome_formula || rx.nome_formula || (rx.medicamento && rx.medicamento !== "Fórmula Magistral" ? rx.medicamento : null);
                      const viaLabel = rx.item?.via ? (rx.item.via.toLowerCase() === "oral" ? "Oral" : "Tópico") : (rx.via === "oral" || rx.via === "Oral" ? "Oral" : "Tópico");

                      return (
                        <div
                          key={rx.id}
                          className="p-4 sm:p-5 rounded-md-2xl bg-surface-container-lowest border border-outline shadow-2xs hover:border-primary/30 transition-all flex flex-col justify-between min-w-0 w-full"
                        >
                          <div className="min-w-0 w-full">
                            {/* Cabeçalho do Card */}
                            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 w-full flex-wrap mb-3 pb-3 border-b border-outline-variant">
                              
                              {/* Chips, Título Principal (Nome da Fórmula) e Emissão */}
                              <div className="flex-1 min-w-[200px]">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider rounded-md-full bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300">
                                    Fórmula Magistral
                                  </span>
                                  {rx.ativo || rx.status === "Ativo" ? (
                                    <span className="px-2.5 py-0.5 text-[10px] font-bold rounded-md-full select-none bg-success-container text-on-success-container">
                                      Ativo
                                    </span>
                                  ) : (
                                    <span
                                      className="px-2.5 py-0.5 text-[10px] font-bold rounded-md-full select-none bg-surface-container-high text-on-surface-variant"
                                      title="Receita suspensa"
                                    >
                                      Suspenso
                                    </span>
                                  )}
                                </div>

                                <h4 className="text-base font-bold text-on-surface leading-snug mt-1.5">
                                  {formulaName || "Fórmula Magistral"}
                                </h4>

                                <div className="flex items-center gap-1.5 text-xs text-on-surface-variant mt-1">
                                  <Calendar className="w-3.5 h-3.5 text-primary shrink-0" />
                                  <span>Emissão: {dateFormatted} (Uso {viaLabel})</span>
                                </div>
                              </div>

                              {/* Ações Rápidas */}
                              <div className="flex items-center flex-wrap gap-2 shrink-0 self-start">
                                {!isPatient && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => setSelectedRxForPrint(rx)}
                                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-primary bg-primary-container/50 border border-primary/40 hover:bg-primary-container/80 rounded-full cursor-pointer transition-colors"
                                      title="Visualizar e imprimir relatório da receita"
                                    >
                                      <Printer className="w-3.5 h-3.5 text-primary" />
                                      <span>Gerar Relatório</span>
                                    </button>

                                    {rx.pdf_assinado_url ? (
                                      <a
                                        href={rx.pdf_assinado_url}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-on-success-container bg-success-container/70 border border-success/30 hover:bg-success-container rounded-full transition-colors"
                                        title="Ver receita assinada digitalmente"
                                      >
                                        <FileCheck className="w-3.5 h-3.5 text-success" />
                                        <span>PDF Assinado</span>
                                        <ExternalLink className="w-3 h-3 text-success" />
                                      </a>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => openSigningModal(rx)}
                                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 hover:bg-blue-100/70 rounded-full transition-colors cursor-pointer"
                                        title="Assinar com certificado digital VIDaaS"
                                      >
                                        <FileCheck className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                                        <span>Assinar (VIDaaS)</span>
                                      </button>
                                    )}
                                  </>
                                )}

                                {isPatient && (
                                  rx.pdf_assinado_url ? (
                                    <a
                                      href={rx.pdf_assinado_url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-on-success-container bg-success-container/70 border border-success/30 hover:bg-success-container rounded-full transition-all"
                                      title="Baixar receituário assinado digitalmente"
                                    >
                                      <Download className="w-3.5 h-3.5 text-success" />
                                      <span>Baixar Receita Assinada</span>
                                    </a>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        toast({
                                          type: "warning",
                                          title: "Prescrição em Processamento",
                                          description:
                                            "Este documento ainda está aguardando a assinatura digital qualificada. Por favor, solicite a liberação à profissional.",
                                        })
                                      }
                                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-on-surface-variant bg-surface-container border border-outline-variant rounded-full cursor-pointer hover:bg-surface-container-high transition-colors"
                                      title="Documento pendente de assinatura"
                                    >
                                      <Download className="w-3.5 h-3.5 text-on-surface-variant" />
                                      <span>Receita Assinada (Pendente)</span>
                                    </button>
                                  )
                                )}

                                {!isPatient && (
                                  <div className="flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleOpenEditPrescription({
                                          ...rx,
                                          id: rx.prescricao_id ?? rx.id,
                                          prescricao_id: rx.prescricao_id ?? rx.id,
                                        })
                                      }
                                      className="w-8 h-8 rounded-full border border-outline-variant bg-surface-container-low text-on-surface hover:text-primary hover:bg-surface-container transition-colors cursor-pointer flex items-center justify-center"
                                      title="Editar receita"
                                      aria-label="Editar receita"
                                    >
                                      <Pencil className="w-3.5 h-3.5" />
                                    </button>

                                    {(rx.ativo || rx.status === "Ativo") && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setSelectedRxForSuspension(rx.prescricao_id ?? rx.id);
                                          setJustificativaTexto("");
                                          setIsSuspensionModalOpen(true);
                                        }}
                                        className="w-8 h-8 rounded-full border border-outline-variant bg-surface-container-low text-on-surface hover:text-error hover:bg-error-container/30 transition-colors cursor-pointer flex items-center justify-center"
                                        title="Suspender esta receita"
                                        aria-label="Suspender esta receita"
                                      >
                                        <Archive className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                  </div>
                                )}
                              </div>
                            </div>

                            {/* Bloco em Destaque: Dosagem e Veículo (Composição / Apresentação) */}
                            {(rx.dosagem || rx.item?.dosagem) && (
                              <div className="mb-3 p-3.5 rounded-xl bg-primary-container/35 border border-primary/25 text-xs text-on-surface font-medium leading-relaxed">
                                {rx.dosagem || rx.item?.dosagem}
                              </div>
                            )}

                            {/* Detalhes da Prescrição: Posologia, Duração e Observações */}
                            <div className="space-y-2.5">
                              {rx.componentes && rx.componentes.length > 0 && (
                                <div className="p-3 rounded-xl bg-surface-container-low border border-outline-variant/70 text-xs text-on-surface-variant font-medium">
                                  <strong className="text-on-surface block mb-1">Composição:</strong>
                                  {rx.componentes.map((c: any) => `${c.nome}: ${c.quantidade}${c.unidade || ""}`).join(" | ")}
                                </div>
                              )}

                              {(rx.posologia || rx.item?.posologia || rx.duracao || rx.item?.duracao || rx.orient_paciente || rx.item?.orient_paciente) && (
                                <div className="p-3 rounded-xl bg-surface-container-low border border-outline-variant/70 text-xs space-y-1.5">
                                  {(rx.posologia || rx.item?.posologia) && (
                                    <p className="text-on-surface-variant leading-relaxed">
                                      <strong className="text-on-surface">Posologia:</strong> {rx.posologia || rx.item?.posologia}
                                    </p>
                                  )}
                                  {(rx.duracao || rx.item?.duracao) && (
                                    <p className="text-on-surface-variant">
                                      <strong className="text-on-surface">Duração:</strong> {rx.duracao || rx.item?.duracao}
                                    </p>
                                  )}
                                  {(rx.orient_paciente || rx.item?.orient_paciente) && (
                                    <p className="text-[11px] text-on-surface-variant italic pt-1 border-t border-outline-variant">
                                      <strong>Obs:</strong> {rx.orient_paciente || rx.item?.orient_paciente}
                                    </p>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                        </div>
                      ) : (
                        <div className="p-6 rounded-2xl bg-white dark:bg-slate-900 border border-outline text-center">
                          <p className="text-xs text-slate-400 italic">
                            Nenhuma prescrição ativa no momento.
                          </p>
                        </div>
                      )}

                      {/* ÁREA DE PRESCRIÇÕES E EXAMES SUSPENSOS / HISTÓRICO */}
                      {totalSuspendedCount > 0 && (
                        <div
                          id="secao-prescricoes-suspensas"
                          ref={suspendedSectionRef}
                          className="mt-2 rounded-2xl border border-outline bg-slate-50/80 dark:bg-slate-900/50 overflow-hidden shadow-2xs transition-all"
                        >
                          <button
                            type="button"
                            onClick={() => setIsSuspendedSectionOpen((prev) => !prev)}
                            className="w-full flex items-center justify-between p-4 bg-slate-100/80 dark:bg-slate-800/60 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors cursor-pointer text-left"
                          >
                            <div className="flex items-center gap-2.5">
                              <div className="w-8 h-8 rounded-lg bg-error-container text-error flex items-center justify-center shrink-0">
                                <Archive className="w-4 h-4" />
                              </div>
                              <div>
                                <div className="flex items-center gap-2">
                                  <h4 className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                                    Prescrições & Exames Suspensos / Histórico
                                  </h4>
                                  <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-error-container text-on-error-container border border-error/30">
                                    {totalSuspendedCount}
                                  </span>
                                </div>
                                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                                  Receitas e solicitações de exames descontinuadas ou substituídas com registro de justificativa
                                </p>
                              </div>
                            </div>
                            <div className="text-slate-500 dark:text-slate-400 p-1">
                              {isSuspendedSectionOpen ? (
                                <ChevronUp className="w-4 h-4" />
                              ) : (
                                <ChevronDown className="w-4 h-4" />
                              )}
                            </div>
                          </button>

                          {isSuspendedSectionOpen && (
                            <div className="p-4 space-y-3 max-h-[460px] overflow-y-auto">
                              {suspendedPrescriptions.map((rx) => {
                                const [year, month, day] = (rx.data || "").split("-");
                                const dateFormatted = year && month && day ? `${day}/${month}/${year}` : rx.data;
                                const formulaName =
                                  rx.item?.nome_formula ||
                                  rx.nome_formula ||
                                  (rx.medicamento && rx.medicamento !== "Fórmula Magistral" ? rx.medicamento : null);
                                const viaLabel = rx.item?.via
                                  ? rx.item.via.toLowerCase() === "oral"
                                    ? "Oral"
                                    : "Tópico"
                                  : rx.via === "oral" || rx.via === "Oral"
                                  ? "Oral"
                                  : "Tópico";
                                const suspDateFormatted = rx.data_suspensao
                                  ? new Date(rx.data_suspensao).toLocaleDateString("pt-BR", {
                                      day: "2-digit",
                                      month: "2-digit",
                                      year: "numeric",
                                    })
                                  : null;

                                return (
                                  <div
                                    key={rx.id}
                                    className="p-4 rounded-xl bg-white dark:bg-slate-900/40 border border-outline shadow-2xs opacity-90 hover:opacity-100 transition-opacity"
                                  >
                                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 flex-wrap pb-3 border-b border-slate-200/60 dark:border-slate-800/70">
                                      <div className="flex-1 min-w-[200px]">
                                        <h5 className="text-sm font-bold text-slate-500 dark:text-slate-400 line-through leading-snug">
                                          Fórmula Magistral
                                        </h5>
                                        {formulaName && (
                                          <p className="text-xs font-semibold text-slate-600 dark:text-slate-400 mt-0.5 line-through">
                                            {formulaName}
                                          </p>
                                        )}
                                        <div className="flex items-center gap-2 text-[11px] text-slate-400 dark:text-slate-500 mt-1 flex-wrap">
                                          <span>(Uso {viaLabel})</span>
                                          <span>•</span>
                                          <span>Prescrito em {dateFormatted}</span>
                                          {suspDateFormatted && (
                                            <>
                                              <span>•</span>
                                              <span className="text-error font-medium">
                                                Suspenso em {suspDateFormatted}
                                              </span>
                                            </>
                                          )}
                                        </div>
                                      </div>

                                      <div className="flex items-center flex-wrap gap-2 shrink-0">
                                        <span className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-[11px] font-semibold bg-error-container text-on-error-container border border-error/30 shadow-2xs">
                                          <AlertTriangle className="w-3 h-3 text-error shrink-0" />
                                          Suspenso
                                        </span>

                                        <button
                                          type="button"
                                          onClick={() => setSelectedRxForPrint(rx)}
                                          className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 rounded-full cursor-pointer transition-colors shadow-2xs"
                                          title="Visualizar e imprimir relatório da receita"
                                        >
                                          <Printer className="w-3.5 h-3.5 text-slate-500" />
                                          <span>Relatório</span>
                                        </button>

                                        <button
                                          type="button"
                                          onClick={() =>
                                            handleReactivatePrescription(rx.prescricao_id ?? rx.id)
                                          }
                                          className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-on-success-container bg-success-container border border-success/30 hover:opacity-90 rounded-full cursor-pointer transition-colors shadow-2xs"
                                          title="Reativar esta prescrição para o tratamento ativo"
                                        >
                                          <RotateCcw className="w-3.5 h-3.5 text-success" />
                                          <span>Reativar</span>
                                        </button>

                                        {!isPatient && (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              handleOpenEditPrescription({
                                                ...rx,
                                                id: rx.prescricao_id ?? rx.id,
                                                prescricao_id: rx.prescricao_id ?? rx.id,
                                              })
                                            }
                                            className="p-1.5 rounded-full text-slate-400 hover:text-teal-600 dark:hover:text-teal-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer md-state-layer"
                                            title="Editar receita"
                                            aria-label="Editar receita"
                                          >
                                            <Pencil className="w-3.5 h-3.5" />
                                          </button>
                                        )}
                                      </div>
                                    </div>

                                    {/* Justificativa da Suspensão em Destaque */}
                                    {rx.justificativa_suspensao && (
                                      <div className="mt-3 p-3 rounded-xl bg-error-container border border-error/30 text-xs">
                                        <div className="flex items-center gap-1.5 text-on-error-container font-semibold mb-1">
                                          <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-error" />
                                          <span>Motivo / Justificativa da Suspensão:</span>
                                        </div>
                                        <p className="text-on-error-container leading-relaxed whitespace-pre-wrap pl-5">
                                          {rx.justificativa_suspensao}
                                        </p>
                                      </div>
                                    )}

                                    {/* Detalhes da fórmula suspensa (dosagem e posologia original) */}
                                    <div className="mt-2.5 space-y-1.5">
                                      {(rx.dosagem || rx.item?.dosagem) && (
                                        <div className="p-2 rounded-lg bg-slate-100/70 dark:bg-slate-800/50 border border-slate-200/60 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-400">
                                          <strong>Dosagem / Apresentação:</strong> {rx.dosagem || rx.item?.dosagem}
                                        </div>
                                      )}
                                      {(rx.posologia || rx.item?.posologia) && (
                                        <div className="p-2 rounded-lg bg-slate-100/50 dark:bg-slate-800/30 border border-slate-200/50 dark:border-slate-800/50 text-[11px] text-slate-600 dark:text-slate-400">
                                          <strong>Posologia Original:</strong> {rx.posologia || rx.item?.posologia}
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                );
                              })}

                              {/* Prescrições de Exames Suspensas */}
                              {suspendedExamPrescriptions.map((ex) => {
                                const [year, month, day] = (ex.data || "").split("-");
                                const dateFormatted = year && month && day ? `${day}/${month}/${year}` : ex.data;
                                const suspDateFormatted = ex.data_suspensao
                                  ? new Date(ex.data_suspensao).toLocaleDateString("pt-BR", {
                                      day: "2-digit",
                                      month: "2-digit",
                                      year: "numeric",
                                    })
                                  : null;
                                const examesCount = (ex.grupos_exames || []).reduce(
                                  (acc, g) => acc + (g.exames?.length || 0),
                                  0
                                );

                                return (
                                  <div
                                    key={`susp_exam_${ex.id}`}
                                    className="p-4 rounded-xl bg-white dark:bg-slate-900/40 border border-outline shadow-2xs opacity-90 hover:opacity-100 transition-opacity"
                                  >
                                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 flex-wrap pb-3 border-b border-slate-200/60 dark:border-slate-800/70">
                                      <div className="flex-1 min-w-[200px]">
                                        <div className="flex items-center gap-1.5 mb-1 flex-wrap">
                                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-error-container text-on-error-container border border-error/30">
                                            <AlertTriangle className="w-3 h-3 text-error shrink-0" />
                                            Exames • Suspenso
                                          </span>
                                          {ex.payload_hash && (
                                            <span className="text-[10px] font-mono text-slate-400">
                                              SHA-256: {ex.payload_hash.substring(0, 8)}...
                                            </span>
                                          )}
                                        </div>
                                        <h5 className="text-sm font-bold text-slate-500 dark:text-slate-400 line-through leading-snug">
                                          {ex.titulo}
                                        </h5>
                                        <div className="flex items-center gap-2 text-[11px] text-slate-400 dark:text-slate-500 mt-1 flex-wrap">
                                          <span>Prescrito em {dateFormatted}</span>
                                          {suspDateFormatted && (
                                            <>
                                              <span>•</span>
                                              <span className="text-error font-medium">
                                                Suspenso em {suspDateFormatted}
                                              </span>
                                            </>
                                          )}
                                          <span>•</span>
                                          <span>{examesCount} exames solicitados</span>
                                        </div>
                                      </div>

                                      <div className="flex items-center flex-wrap gap-2 shrink-0">
                                        <button
                                          type="button"
                                          onClick={() => setSelectedExamForPrint(ex)}
                                          className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 rounded-full cursor-pointer transition-colors shadow-2xs"
                                          title="Visualizar guia de exames suspensa"
                                        >
                                          <Printer className="w-3.5 h-3.5 text-slate-500" />
                                          <span>Ver Guia</span>
                                        </button>
                                      </div>
                                    </div>

                                    {ex.justificativa_suspensao && (
                                      <div className="mt-2.5 p-2 rounded-lg bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200/60 dark:border-rose-900/40 text-[11px] text-rose-700 dark:text-rose-300">
                                        <strong>Justificativa da Suspensão:</strong> {ex.justificativa_suspensao}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* COLUNA 2: HOME CARE & PRESCRIÇÃO DE EXAMES */}
                    <div className="w-full min-w-0 flex flex-col gap-6">
                      {homeCareFichas.length > 0 ? (
                        <HomeCareCards
                          fichas={homeCareFichas}
                          client={client}
                          isPatientView={isPatient}
                          userRole={isPatient ? "paciente" : (user?.role || "profissional")}
                          onEdit={(f) => {
                            setSelectedHomeCareForEdit(f);
                            setIsHomeCareModalOpen(true);
                          }}
                          onRefresh={loadClinicalData}
                        />
                      ) : (
                        <div className="space-y-3.5">
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-3">
                              <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-100 dark:border-emerald-800/50 flex items-center justify-center shrink-0">
                                <HeartHandshake className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                              </div>
                              <div>
                                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                                  Fichas de Home Care & Orientações (0)
                                </h3>
                                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                  Protocolos e cronogramas de cuidados domiciliares assinados digitalmente
                                </p>
                              </div>
                            </div>
                          </div>
                          <div className="p-6 rounded-2xl bg-white dark:bg-slate-900 border border-outline text-center">
                            <p className="text-xs text-slate-400 italic">
                              Nenhuma ficha de home care ou orientação domiciliar registrada.
                            </p>
                          </div>
                        </div>
                      )}

                      {/* Seção de Solicitações / Prescrições de Exames Ativas */}
                      <ExamPrescriptionCards
                        prescricoes={prescricoesExames}
                        client={client}
                        isPatientView={isPatient}
                        onEdit={(ex) => {
                          setSelectedExamForEdit(ex);
                          setIsExamModalOpen(true);
                        }}
                        onNotify={(ex) => {
                          setExamNotificationPrompt({
                            isOpen: true,
                            prescricao: ex,
                            isEdit: false,
                          });
                        }}
                        onRefresh={loadClinicalData}
                      />
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* ======================================================== */}
            {/* ABA: TERMOS DE CONSENTIMENTO */}
            {/* ======================================================== */}
            {activeSubTab === "termos" && !isPatient && (
              <div className="w-full">
                <TermosTab
                  client={client}
                  termos={termos}
                  onRefresh={loadClinicalData}
                  onTermoDeleted={handleTermoDeleted}
                  openNewTermoSignal={newTermoSignal}
                />
              </div>
            )}

            {/* ======================================================== */}
            {/* ABA: PROPOSTAS DE PLANEJAMENTO CLÍNICO */}
            {/* ======================================================== */}
            {activeSubTab === "propostas" && (
              <div className="w-full">
                <PropostasCards
                  propostas={propostas}
                  client={client}
                  isPatientView={isPatient}
                  userRole={user?.role}
                  onEdit={(prop) => {
                    setSelectedPropostaForEdit(prop);
                    setIsPropostaFormOpen(true);
                  }}
                  onRefresh={loadClinicalData}
                  onNewProposta={() => {
                    setSelectedPropostaForEdit(null);
                    setIsPropostaFormOpen(true);
                  }}
                />
              </div>
            )}

          </>
        )}
      </div>

      {/* Modais Vinculados */}
      <EvolutionFormModal
        isOpen={isEvolutionModalOpen}
        onClose={() => {
          setIsEvolutionModalOpen(false);
          setSelectedEvolutionForEdit(null);
        }}
        onSuccess={() => {
          loadClinicalData();
          if (onRefreshClient) onRefreshClient();
        }}
        client={client}
        initialData={selectedEvolutionForEdit}
      />

      {!isPatient && (
        <ClinicalNoteModal
          isOpen={isClinicalNoteModalOpen}
          onClose={() => {
            setIsClinicalNoteModalOpen(false);
            setSelectedClinicalNoteForEdit(null);
          }}
          onSuccess={() => {
            loadClinicalData();
            if (onRefreshClient) onRefreshClient();
          }}
          pacienteId={client.id}
          pacienteNome={client.nome}
          initialNote={selectedClinicalNoteForEdit}
        />
      )}

      {history && (
        <MedicalHistoryModal
          isOpen={isHistoryModalOpen}
          onClose={() => setIsHistoryModalOpen(false)}
          onSuccess={loadClinicalData}
          client={client}
          initialHistory={history}
        />
      )}

      <PrescriptionModal
        isOpen={isPrescriptionModalOpen}
        onClose={() => setIsPrescriptionModalOpen(false)}
        onSuccess={loadClinicalData}
        client={client}
      />

      {isEditPrescriptionModalOpen && selectedPrescriptionForEdit && (
        <PrescriptionModal
          isOpen={isEditPrescriptionModalOpen}
          onClose={() => {
            setIsEditPrescriptionModalOpen(false);
            setSelectedPrescriptionForEdit(null);
          }}
          onSuccess={() => {
            loadClinicalData();
            setIsEditPrescriptionModalOpen(false);
            setSelectedPrescriptionForEdit(null);
          }}
          client={client}
          initialData={{
            ...selectedPrescriptionForEdit,
            id:
              selectedPrescriptionForEdit.prescricao_id ??
              selectedPrescriptionForEdit.id,
            prescricao_id:
              selectedPrescriptionForEdit.prescricao_id ??
              selectedPrescriptionForEdit.id,
          }}
        />
      )}

      {selectedRxForPrint && (
        <PrintPrescriptionModal
          isOpen={true}
          onClose={() => setSelectedRxForPrint(null)}
          prescription={selectedRxForPrint}
          client={client}
          userRole={isPatient ? "paciente" : (user?.role || "profissional")}
          onEdit={(rx) => {
            setSelectedRxForPrint(null);
            handleOpenEditPrescription({
              ...rx,
              id: rx.prescricao_id ?? rx.id,
              prescricao_id: rx.prescricao_id ?? rx.id,
            });
          }}
          onSuccessSuspend={() => {
            loadClinicalData();
          }}
        />
      )}

      {selectedEvolutionForPrint && (
        <PrintEvolutionModal
          isOpen={true}
          onClose={() => setSelectedEvolutionForPrint(null)}
          evolution={selectedEvolutionForPrint}
          client={client}
          linkedPrescriptions={prescriptions.filter((p) =>
            selectedEvolutionForPrint.prescricoes_ids?.includes(p.id)
          )}
          linkedHomeCareFicha={
            homeCareFichas.find((f) => f.id === selectedEvolutionForPrint.home_care_ficha_id) || null
          }
        />
      )}

      {selectedClinicalNoteForPrint && (
        <PrintClinicalNoteModal
          isOpen={true}
          onClose={() => setSelectedClinicalNoteForPrint(null)}
          note={selectedClinicalNoteForPrint}
          client={client}
        />
      )}

      {!isAdmin && selectedEvolutionForPhotos && (
        <EvolutionPhotosModal
          isOpen={true}
          onClose={() => setSelectedEvolutionForPhotos(null)}
          fotos={selectedEvolutionForPhotos.fotos_paciente || []}
          procedimento={selectedEvolutionForPhotos.tipo}
          data={selectedEvolutionForPhotos.data}
        />
      )}

      {/* Modal de Confirmação de Suspensão de Receita MD4 */}
      {isSuspensionModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center landscape:items-center justify-center p-0 sm:p-4 landscape:p-4 bg-slate-900/60 backdrop-blur-xs font-['Plus_Jakarta_Sans',sans-serif]">
          <div className="relative w-full max-w-md bg-white dark:bg-slate-900 rounded-t-3xl sm:rounded-3xl landscape:rounded-3xl border border-slate-200/90 dark:border-slate-800 shadow-2xl overflow-hidden max-h-[92dvh] sm:max-h-[85dvh] landscape:max-h-[85dvh] flex flex-col animate-in zoom-in-95 duration-200">
            {/* Drag Handle Mobile */}
            <div className="sm:hidden landscape:hidden w-12 h-1.5 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto mt-2.5 mb-1 shrink-0" />

            <div className="p-4 sm:p-5 border-b border-slate-100 dark:border-slate-800 flex justify-between items-center bg-slate-50/70 dark:bg-slate-900/60 shrink-0">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-5 h-5 text-rose-500" />
                <h3 className="font-bold text-slate-950 dark:text-white text-base">Suspender Receita</h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsSuspensionModalOpen(false);
                  setJustificativaTexto("");
                  setSelectedRxForSuspension(null);
                }}
                className="p-1.5 rounded-full text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer transition-colors md-state-layer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            
            <div className="p-5 space-y-4 overflow-y-auto flex-1">
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Deseja suspender o uso desta receita? Informe a justificativa clínica abaixo:
              </p>
              
              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                  Justificativa Clínica *
                </label>
                <textarea
                  value={justificativaTexto}
                  onChange={(e) => setJustificativaTexto(e.target.value)}
                  placeholder="Ex: Reação adversa observada, troca de abordagem clínica, alcance do objetivo terapêutico..."
                  rows={4}
                  className="w-full text-xs p-3 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 focus:outline-hidden focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500 resize-none transition-all"
                  required
                />
              </div>
            </div>
            
            <div className="p-4 sm:p-5 bg-slate-50 dark:bg-slate-900/50 border-t border-slate-100 dark:border-slate-800 flex justify-end gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setIsSuspensionModalOpen(false);
                  setJustificativaTexto("");
                  setSelectedRxForSuspension(null);
                }}
                className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-full cursor-pointer transition-colors md-state-layer"
                disabled={isSubmittingSuspension}
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmSuspension}
                disabled={!justificativaTexto.trim() || isSubmittingSuspension}
                className="px-5 py-2 text-xs font-bold bg-error text-on-error hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed rounded-full cursor-pointer flex items-center gap-1.5 transition-all shadow-xs md-state-layer"
              >
                {isSubmittingSuspension ? (
                  <>
                    <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    <span>Suspendendo...</span>
                  </>
                ) : (
                  <span>Confirmar Suspensão</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL DE ASSINATURA DIGITAL ICP-BRASIL (VIDAAS) MD4 */}
      {signingRx && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center landscape:items-center justify-center p-0 sm:p-4 landscape:p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-200 font-['Plus_Jakarta_Sans',sans-serif] overflow-y-auto">
          <div className="relative w-full max-w-md bg-white dark:bg-slate-900 rounded-t-3xl sm:rounded-3xl landscape:rounded-3xl p-5 sm:p-6 shadow-2xl border border-slate-200/90 dark:border-slate-800 space-y-4 max-h-[92dvh] sm:max-h-[85dvh] landscape:max-h-[85dvh] overflow-y-auto flex flex-col">
            {/* Drag Handle Mobile */}
            <div className="sm:hidden landscape:hidden w-12 h-1.5 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto -mt-1 mb-1 shrink-0" />

            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800 shrink-0">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-2xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 shrink-0">
                  <FileCheck className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100">
                    Assinatura Digital ICP-Brasil
                  </h3>
                  <p className="text-[10px] text-slate-400">
                    Fluxo com Certificado Digital VIDaaS
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeSigningModal}
                className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer transition-colors md-state-layer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {signedNotificationPrompt?.isOpen ? (
              <div className="py-4 space-y-4 text-center animate-in fade-in zoom-in-95 duration-200 flex-1">
                <div className="w-14 h-14 rounded-full bg-success-container border border-success/30 text-success flex items-center justify-center mx-auto shadow-xs">
                  <FileCheck className="w-7 h-7"/>
                </div>

                <div className="space-y-1.5">
                  <h4 className="text-base font-bold text-slate-900 dark:text-white">
                    Receita Assinada Registrada!
                  </h4>
                  <p className="text-xs text-slate-600 dark:text-slate-300 max-w-sm mx-auto leading-relaxed">
                    O documento assinado com certificado ICP-Brasil foi vinculado com sucesso ao prontuário do paciente.
                  </p>
                </div>

                <div className="p-3.5 rounded-2xl bg-success-container/70 border border-success/30 text-left text-xs space-y-2">
                  <p className="font-semibold text-on-success-container flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-success shrink-0" />
                    <span>Status do Documento e Comunicações:</span>
                  </p>
                  <ul className="space-y-1.5 text-slate-600 dark:text-slate-400">
                    <li className="flex items-start gap-2">
                      <span className="w-1.5 h-1.5 rounded-full bg-success shrink-0 mt-1.5" />
                      <span>
                        Prontuário & Portal do Paciente:{" "}
                        <strong className="text-on-success-container font-medium">
                          documento salvo e pronto para visualização
                        </strong>
                      </span>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="w-1.5 h-1.5 rounded-full bg-success shrink-0 mt-1.5" />
                      <span>
                        E-mail ({client?.email || "não cadastrado"}):{" "}
                        <strong className="text-slate-700 dark:text-slate-200 font-medium">
                          {emailSent ? "enviado com sucesso!" : "disponível para envio manual abaixo"}
                        </strong>
                      </span>
                    </li>
                  </ul>
                </div>

                {/* Ações de Comunicação */}
                <div className="flex flex-col gap-2.5 w-full pt-1">
                  {/* Botão Enviar por WhatsApp existente */}
                  <button
                    type="button"
                    onClick={() => handleShareWhatsApp(signedNotificationPrompt)}
                    className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-full font-semibold text-sm transition-all duration-200 bg-teal-600 hover:bg-teal-700 text-white shadow-sm cursor-pointer md-state-layer"
                  >
                    <span>Enviar por WhatsApp</span>
                  </button>

                  {/* Novo Botão Enviar por E-mail */}
                  <button
                    type="button"
                    onClick={handleSendEmail}
                    disabled={isSendingEmail || emailSent || !client?.email}
                    className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-full font-semibold text-sm transition-all duration-200 border border-emerald-300 dark:border-emerald-700 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:hover:bg-emerald-900/60 dark:text-emerald-300 disabled:opacity-60 disabled:cursor-not-allowed shadow-xs cursor-pointer md-state-layer"
                  >
                    <Mail className="w-4 h-4 shrink-0"/>
                    <span>
                      {isSendingEmail
                        ? "Enviando e-mail..."
                        : emailSent
                        ? "E-mail Enviado com Sucesso!"
                        : client?.email
                        ? `Enviar para ${client.email}`
                        : "Paciente sem e-mail cadastrado"}
                    </span>
                  </button>

                  {/* Botão Concluir / Fechar */}
                  {gmailAuthUrl && (
                    <div className="p-2.5 rounded-md-xl bg-surface-container border border-outline-variant">
                      <a
                        href={gmailAuthUrl}
                        className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-md-xl bg-primary text-on-primary hover:brightness-105 border border-outline-variant text-xs sm:text-sm font-semibold transition-all shadow-xs"
                      >
                        <Mail className="w-4 h-4 shrink-0" />
                        <span>Conectar Gmail (julianasevieira@gmail.com)</span>
                      </a>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setSignedNotificationPrompt(null);
                      setSigningRx(null);
                      setPdfDownloaded(false);
                      setIsDraggingSigned(false);
                      setEmailSent(false);
                      setIsSendingEmail(false);
                      setGmailAuthUrl(null);
                    }}
                    className="w-full py-2 px-4 rounded-full border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer md-state-layer mt-0.5"
                  >
                    Concluir
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-4 flex-1">
                <div className="text-xs text-slate-600 dark:text-slate-300">
                  Prescrição: <strong className="text-slate-800 dark:text-slate-100">{signingRx.medicamento}</strong>
                </div>

                {/* Passo 1: baixar o PDF */}
                <div className="p-3.5 rounded-2xl bg-slate-50/70 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 space-y-2">
                  <p className="text-xs font-bold text-slate-800 dark:text-slate-100">
                    1º Passo: Baixar a receita em PDF
                  </p>
                  <p className="text-[11px] text-slate-500 leading-relaxed">
                    Baixe o PDF, assine no aplicativo VIDaaS ou no portal VIDaaS Connect e volte aqui.
                  </p>
                  <button
                    type="button"
                    disabled={isDownloadingPdf}
                    onClick={() => handleDownloadPrescriptionPdf(signingRx)}
                    className="w-full py-2.5 px-4 text-xs font-bold rounded-full bg-teal-600 hover:bg-teal-700 disabled:opacity-60 text-white transition-all shadow-xs flex items-center justify-center gap-2 cursor-pointer md-state-layer"
                  >
                    <Download className="w-4 h-4" />
                    <span>{isDownloadingPdf ? "Gerando PDF..." : pdfDownloaded ? "Baixar novamente" : "Baixar Receita em PDF"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={openVidaasStore}
                    className="mx-auto flex items-center justify-center gap-1.5 h-9 px-4 rounded-full text-xs font-semibold leading-none bg-primary-container text-on-primary-container hover:bg-primary-container/80 active:scale-[0.98] transition-all cursor-pointer shadow-xs md-state-layer shrink-0 whitespace-nowrap"
                  >
                    Não tem o app? Instalar o VIDaaS
                  </button>
                </div>

                {/* Passo 2: anexar o PDF assinado (conferido pelo servidor) */}
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDraggingSigned(true);
                  }}
                  onDragLeave={() => setIsDraggingSigned(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDraggingSigned(false);
                    handleSignedFile(e.dataTransfer.files?.[0]);
                  }}
                  className={`p-3.5 rounded-2xl border space-y-2 transition-colors ${
                    isDraggingSigned || pdfDownloaded
                      ? "bg-teal-50 dark:bg-teal-950/30 border-teal-400"
                      : "bg-teal-50/40 dark:bg-slate-800/60 border-teal-200/60 dark:border-slate-700"
                  }`}
                >
                  <span className="text-xs font-bold text-teal-900 dark:text-teal-200 block">
                    2º Passo: Anexar o PDF assinado
                  </span>
                  <p className="text-[11px] text-slate-500 leading-relaxed">
                    Selecione (ou arraste) o arquivo assinado. O sistema confere a assinatura e se é desta receita antes de salvar.
                  </p>
                  <label className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-full bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold transition-all shadow-xs cursor-pointer md-state-layer">
                    <UploadCloud className="w-4 h-4" />
                    <span>{isUploadingSignedPdf ? "Conferindo e salvando..." : "Selecionar PDF Assinado"}</span>
                    <input
                      type="file"
                      accept="application/pdf,.pdf"
                      disabled={isUploadingSignedPdf}
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = ""; // permite reenviar o mesmo arquivo após corrigir
                        handleSignedFile(file);
                      }}
                    />
                  </label>
                  {signError && (
                    <div role="alert" className="flex items-start gap-2 p-2.5 rounded-2xl bg-error-container border border-error text-[11px] text-on-error-container leading-relaxed">
                      <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0 text-error" />
                      <span>{signError}</span>
                    </div>
                  )}
                </div>

                <div className="pt-1 flex justify-end">
                  <button
                    type="button"
                    onClick={closeSigningModal}
                    className="px-4 py-2 text-xs font-semibold text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 rounded-full cursor-pointer md-state-layer"
                  >
                    Fechar
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Lightbox para fotos da área tratada */}
      {!isAdmin && lightboxUrl && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-xs p-4">
          <div className="relative max-w-4xl w-full max-h-screen flex flex-col items-center">
            <button
              type="button"
              onClick={() => setLightboxUrl(null)}
              className="absolute top-4 right-4 p-2 bg-slate-800 hover:bg-slate-700 text-white rounded-full transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
            <img
              src={lightboxUrl}
              alt="Visualização ampliada"
              className="max-w-full max-h-[85vh] rounded-lg object-contain shadow-2xl border border-slate-800"
            />
          </div>
        </div>
      )}

      {/* Modal de Avaliação Estética */}
      <AestheticEvaluationModal
        isOpen={isAestheticModalOpen}
        onClose={() => setIsAestheticModalOpen(false)}
        patientId={client?.id || (client as any)?.paciente_id || (client as any)?.client_id}
        initialFacial={aestheticData?.facial}
        initialCorporal={aestheticData?.corporal}
        onSuccess={() => {
          loadClinicalData();
          setIsAestheticModalOpen(false);
        }}
      />

      {/* Modal de Ficha de Home Care (Cuidados & Orientações) */}
      <HomeCareModal
        isOpen={isHomeCareModalOpen}
        onClose={() => {
          setIsHomeCareModalOpen(false);
          setSelectedHomeCareForEdit(null);
        }}
        pacienteId={client.id}
        pacienteNome={client.nome}
        initialData={selectedHomeCareForEdit}
        onSuccess={() => {
          loadClinicalData();
          setIsHomeCareModalOpen(false);
          setSelectedHomeCareForEdit(null);
        }}
      />

      {/* Modal de Formulário de Propostas de Planejamento */}
      {isPropostaFormOpen && (
        <PropostaFormModal
          isOpen={isPropostaFormOpen}
          onClose={() => {
            setIsPropostaFormOpen(false);
            setSelectedPropostaForEdit(null);
          }}
          pacienteId={client.id}
          propostaToEdit={selectedPropostaForEdit}
          onSaved={() => {
            loadClinicalData();
            setIsPropostaFormOpen(false);
            setSelectedPropostaForEdit(null);
          }}
          patientData={{
            nome: client.nome,
            email: client.email,
            telefone: client.telefone,
          }}
        />
      )}

      {/* Modal de Cadastro / Edição de Prescrição de Exames */}
      {isExamModalOpen && (
        <ExamPrescriptionModal
          isOpen={isExamModalOpen}
          onClose={() => {
            setIsExamModalOpen(false);
            setSelectedExamForEdit(null);
          }}
          selectedPatient={client}
          initialData={selectedExamForEdit}
          onSuccess={(saved, isEdit) => {
            loadClinicalData();
            setIsExamModalOpen(false);
            setSelectedExamForEdit(null);
            setExamNotificationPrompt({
              isOpen: true,
              prescricao: saved,
              isEdit,
            });
          }}
        />
      )}

      {/* Modal de Visualização e Impressão de Exames */}
      {selectedExamForPrint && (
        <PrintExamPrescriptionModal
          isOpen={Boolean(selectedExamForPrint)}
          onClose={() => setSelectedExamForPrint(null)}
          prescricao={selectedExamForPrint}
          client={client}
          userRole={isPatient ? "paciente" : (user?.role || "profissional")}
          onEdit={(ex) => {
            setSelectedExamForPrint(null);
            setSelectedExamForEdit(ex);
            setIsExamModalOpen(true);
          }}
          onSuccessSuspend={() => {
            loadClinicalData();
          }}
        />
      )}

      {/* Modal de Notificação ao Paciente (WhatsApp / E-mail) */}
      {examNotificationPrompt.isOpen && (
        <ExamPrescriptionNotificationModal
          isOpen={examNotificationPrompt.isOpen}
          onClose={() =>
            setExamNotificationPrompt({ isOpen: false, prescricao: null, isEdit: false })
          }
          prescricao={examNotificationPrompt.prescricao}
          patientData={{
            nome: client.nome,
            email: client.email,
            telefone: client.telefone,
          }}
          isEdit={examNotificationPrompt.isEdit}
        />
      )}
    </div>
  );
}
