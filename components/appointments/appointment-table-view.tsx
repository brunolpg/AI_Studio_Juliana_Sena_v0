"use client";

import React, { useState, useEffect, useCallback, useTransition, useMemo, useRef } from "react";
import {
  Search,
  Plus,
  Calendar,
  CalendarCheck2,
  Clock,
  ExternalLink,
  Edit2,
  XCircle,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  Eye,
  CheckCircle2,
  Cloud,
  CloudOff,
  CalendarDays,
  AlertCircle,
  Sparkles,
  FileText,
  CreditCard,
  QrCode,
  Copy,
  Upload,
  X,
  Paperclip,
  Loader2,
  Lock,
} from "lucide-react";
import {
  getAppointmentsAction,
  cancelAppointmentAction,
  getCalendarIntegrationStatusAction,
  updateAppointmentReceiptAction,
  addAppointmentAttachmentsAction,
} from "@/actions/appointment-actions";
import { getSupabaseClient } from "@/lib/supabase/client";
import { AppointmentFormModal } from "./appointment-form-modal";
import { AppointmentEditModal } from "./appointment-edit-modal";
import { AppointmentDetailsModal } from "./appointment-details-modal";
import { useToast } from "@/components/ui/toast";
import { useAuth } from "@/components/auth/auth-context";
import { PatientAvatar } from "@/components/shared/patient-avatar";
import {
  buildAppointmentsListCacheKey,
  dedupeSessionRequest,
  getCachedAppointmentsList,
  getCachedCalendarMeta,
  invalidateAppointmentsCache,
  setCachedAppointmentsList,
  setCachedCalendarMeta,
} from "@/lib/cache/session-cache";
import type { Appointment, AppointmentFilterTab } from "@/types/appointment";
import type { PaginatedResult } from "@/types/client";

const EMPTY_APPOINTMENTS_PAGE: PaginatedResult<Appointment> = {
  data: [],
  total: 0,
  page: 1,
  pageSize: 10,
  totalPages: 1,
  hasMore: false,
};

function formatShortName(fullName?: string): string {
  if (!fullName) return "Paciente";
  const parts = fullName.trim().split(/\s+/);
  if (parts.length <= 2) return fullName;

  const firstName = parts[0];
  const lastName = parts[parts.length - 1];
  const middleInitials = parts
    .slice(1, -1)
    .filter((p) => p.length > 2) // ignora preposições como 'de', 'da', 'do'
    .map((p) => `${p[0].toUpperCase()}.`)
    .join(" ");

  return middleInitials ? `${firstName} ${middleInitials} ${lastName}` : `${firstName} ${lastName}`;
}

function generatePixPayload({
  pixKey,
  merchantName,
  merchantCity,
  amount,
  txId = '***',
}: {
  pixKey: string;
  merchantName: string;
  merchantCity: string;
  amount: number;
  txId?: string;
}) {
  const formatField = (id: string, value: string) => {
    const len = value.length.toString().padStart(2, '0');
    return `${id}${len}${value}`;
  };
  const cleanKey = pixKey.replace(/\D/g, '');
  const formattedKey = cleanKey.length === 11 ? `+55${cleanKey}` : cleanKey;
  const mai = formatField('00', 'BR.GOV.BCB.PIX') + formatField('01', formattedKey);
  let payload =
    formatField('00', '01') +
    formatField('26', mai) +
    formatField('52', '0000') +
    formatField('53', '986') +
    (amount > 0 ? formatField('54', amount.toFixed(2)) : '') +
    formatField('58', 'BR') +
    formatField('59', merchantName.normalize('NFD').replace(/[\u0300-\u036f]/g, '').slice(0, 25)) +
    formatField('60', merchantCity.normalize('NFD').replace(/[\u0300-\u036f]/g, '').slice(0, 15)) +
    formatField('62', formatField('05', txId));
  payload += '6304';
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      if ((crc & 0x8000) !== 0) crc = (crc << 1) ^ 0x1021;
      else crc <<= 1;
      crc &= 0xffff;
    }
  }
  const crcHex = crc.toString(16).toUpperCase().padStart(4, '0');
  return payload.slice(0, -4) + formatField('63', crcHex);
}

interface AppointmentTableViewProps {
  clientId?: string;
  patientData?: any;
  isProfileComplete?: boolean;
  onRequireProfileCompletion?: () => void;
}

export function AppointmentTableView({
  clientId,
  patientData,
  isProfileComplete = true,
  onRequireProfileCompletion,
}: AppointmentTableViewProps = {}) {
  const { toast } = useToast();
  const { user, isLoading: isAuthLoading } = useAuth();
  const isPatient = user?.role === "paciente";
  const isAdmin = user?.role === "administrador";
  const roleScope = user?.id ? `${user.id}:${user.role}` : "anon";
  const effectiveClientId = clientId || (isPatient ? patientData?.id : undefined);
  const [isPending, startTransition] = useTransition();

  const handleOpenNewAppointment = () => {
    if (isPatient && isProfileComplete === false && onRequireProfileCompletion) {
      onRequireProfileCompletion();
      return;
    }
    setIsCreateModalOpen(true);
  };

  // Estados de busca e filtros
  const [searchTerm, setSearchTerm] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [activeFilterTab, setActiveFilterTab] = useState<AppointmentFilterTab>("proximos");
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  // Dados paginados (inicializados do cache de sessão quando disponível)
  const [paginatedData, setPaginatedData] = useState<PaginatedResult<Appointment>>(() => {
    const initialKey = buildAppointmentsListCacheKey({
      roleScope,
      clientId: effectiveClientId,
      tab: "proximos",
      search: "",
      page: 1,
      pageSize: 10,
    });
    return getCachedAppointmentsList(initialKey) ?? EMPTY_APPOINTMENTS_PAGE;
  });

  // Status e saúde da integração Google Calendar (inicializados do cache de sessão)
  const initialCalendarMeta = user?.id ? getCachedCalendarMeta(roleScope) : null;
  const [calendarStatus, setCalendarStatus] = useState<{
    isConfigured: boolean;
    calendarId: string;
  }>(
    initialCalendarMeta?.status ?? {
      isConfigured: false,
      calendarId: "primary",
    }
  );

  const [calendarHealth, setCalendarHealth] = useState<{
    healthy: boolean;
    status?: string;
    calendarSummary?: string;
    canManageCalendar?: boolean;
    message?: string;
  }>(
    initialCalendarMeta?.health ?? {
      healthy: false,
      status: "checking",
      canManageCalendar: false,
    }
  );

  const [isSyncing, setIsSyncing] = useState(false);

  // Modais
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isDetailsModalOpen, setIsDetailsModalOpen] = useState(false);
  const [selectedAppointment, setSelectedAppointment] = useState<Appointment | null>(null);
  const [appointmentToCancel, setAppointmentToCancel] = useState<Appointment | null>(null);
  const [isCancelling, setIsCancelling] = useState(false);

  // Modal de Pagamento / Recibo do Paciente
  const [paymentModalAppointment, setPaymentModalAppointment] = useState<Appointment | null>(null);
  const [isUploadingPaymentReceipt, setIsUploadingPaymentReceipt] = useState(false);
  const [copiedPixPaymentModal, setCopiedPixPaymentModal] = useState(false);
  const [isGeneratingCheckout, setIsGeneratingCheckout] = useState(false);

  const handlePayWithInfinitePay = async (appointmentId?: string) => {
    if (!appointmentId) {
      toast({
        type: "error",
        title: "Agendamento não identificado",
        description: "Selecione um agendamento válido."
      });
      return;
    }
    setIsGeneratingCheckout(true);
    try {
      const res = await fetch("/api/infinitepay/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ appointmentId }),
      });
      const data = await res.json();
      if (!res.ok || !data.checkoutUrl) {
        throw new Error(data.error || "Não foi possível gerar o link de pagamento.");
      }
      window.location.href = data.checkoutUrl;
    } catch (err: any) {
      toast({
        type: "error",
        title: "Erro no Checkout",
        description: err.message || "Falha ao conectar com a InfinitePay."
      });
    } finally {
      setIsGeneratingCheckout(false);
    }
  };

  // Modal de Anexos Clínicos (Exames e Fotos)
  const [attachmentModalAppointment, setAttachmentModalAppointment] = useState<Appointment | null>(null);
  const [isUploadingClinical, setIsUploadingClinical] = useState(false);

  const handleUploadClinicalAttachments = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0 || !attachmentModalAppointment) return;

    const currentCount = attachmentModalAppointment.anexos_clinicos?.length || 0;
    const remainingSlots = 3 - currentCount;
    if (files.length > remainingSlots) {
      toast({
        type: "error",
        title: "Limite excedido",
        description: `Você só pode adicionar mais ${remainingSlots} arquivo(s).`,
      });
      return;
    }

    setIsUploadingClinical(true);
    try {
      const uploadedPaths: string[] = [];
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        if (isAdmin && (file.type.startsWith("image/") || /\.(png|jpe?g|webp|bmp|gif)$/i.test(file.name))) {
          toast({
            type: "error",
            title: "Acesso restrito",
            description: "O envio de fotos de pacientes é restrito ao profissional de saúde.",
          });
          continue;
        }
        if (file.size > 10 * 1024 * 1024) {
          toast({ type: "error", title: "Arquivo muito grande", description: `O arquivo ${file.name} excede 10MB.` });
          continue;
        }

        const formData = new FormData();
        formData.append("file", file);
        formData.append("bucket", "anexos-consultas");
        formData.append("clientId", attachmentModalAppointment.client_id);

        const uploadRes = await fetch("/api/clinical/attachments", {
          method: "POST",
          body: formData,
          credentials: "same-origin",
        });
        const uploadPayload = await uploadRes.json().catch(() => null);
        const storedPath =
          (typeof uploadPayload?.path === "string" && uploadPayload.path.trim()) ||
          (typeof uploadPayload?.url === "string" && uploadPayload.url.trim()) ||
          "";

        if (!uploadRes.ok || !uploadPayload?.success || !storedPath) {
          toast({
            type: "error",
            title: "Erro no upload",
            description: uploadPayload?.message || `Falha ao enviar ${file.name}.`,
          });
          continue;
        }

        uploadedPaths.push(storedPath);
      }

      if (uploadedPaths.length > 0) {
        const res = await addAppointmentAttachmentsAction({
          appointmentId: attachmentModalAppointment.id,
          newAttachmentUrls: uploadedPaths,
        });

        if (res.success && res.data) {
          invalidateAppointmentsCache();
          const updatedAppt = { ...attachmentModalAppointment, anexos_clinicos: res.data };
          setAttachmentModalAppointment(updatedAppt);
          setPaginatedData((prev) => ({
            ...prev,
            data: prev.data.map((item) => item.id === updatedAppt.id ? updatedAppt : item),
          }));
          toast({ type: "success", title: "Sucesso", description: res.message });
        } else {
          toast({ type: "error", title: "Erro", description: res.message });
        }
      }
    } catch (err: any) {
      console.error("Erro no upload de anexos:", err);
      toast({ type: "error", title: "Erro", description: "Falha ao enviar arquivos." });
    } finally {
      setIsUploadingClinical(false);
    }
  };


  const PIX_KEY = "71986612878";
  const PIX_BENEFICIARIO = "Juliana Sena de Souza Vieira";

  const modalPixAmount = Number(paymentModalAppointment?.valor_cobrado || 200);
  const modalPixPayload = useMemo(() => {
    if (!paymentModalAppointment) return "";
    return generatePixPayload({
      pixKey: "71986612878",
      merchantName: "JULIANA VIEIRA",
      merchantCity: "SALVADOR",
      amount: modalPixAmount,
    });
  }, [paymentModalAppointment, modalPixAmount]);

  const modalPixQrCodeUrl = useMemo(() => {
    if (!modalPixPayload) return "";
    return `https://api.qrserver.com/v1/create-qr-code/?size=250x250&data=${encodeURIComponent(modalPixPayload)}`;
  }, [modalPixPayload]);

  const handleCopyPixPaymentModal = () => {
    navigator.clipboard.writeText(modalPixPayload);
    setCopiedPixPaymentModal(true);
    setTimeout(() => setCopiedPixPaymentModal(false), 2500);
  };

  const handleUploadPaymentReceipt = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !paymentModalAppointment) return;

    setIsUploadingPaymentReceipt(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("bucket", "comprovantes-pagamento");
      formData.append("clientId", paymentModalAppointment.client_id);

      const uploadRes = await fetch("/api/clinical/attachments", {
        method: "POST",
        body: formData,
        credentials: "same-origin",
      });
      const uploadPayload = await uploadRes.json().catch(() => null);
      const receiptUrl =
        (typeof uploadPayload?.path === "string" && uploadPayload.path.trim()) ||
        (typeof uploadPayload?.url === "string" && uploadPayload.url.trim()) ||
        "";

      if (!uploadRes.ok || !uploadPayload?.success || !receiptUrl) {
        toast({
          type: "error",
          title: "Erro no Upload",
          description: uploadPayload?.message || "Não foi possível enviar o comprovante.",
        });
        return;
      }

      const res = await updateAppointmentReceiptAction({
        appointmentId: paymentModalAppointment.id,
        receiptUrl,
      });

      if (res.success) {
        invalidateAppointmentsCache();
        toast({
          type: "success",
          title: "Recibo Enviado!",
          description: "O comprovante foi registrado e está em análise.",
        });

        const targetId = paymentModalAppointment.id;

        setPaymentModalAppointment((prev) =>
          prev && prev.id === targetId
            ? {
                ...prev,
                comprovante_url: receiptUrl,
                status_pagamento: "Em Análise",
              }
            : null
        );

        setPaginatedData((prev) => ({
          ...prev,
          data: prev.data.map((apt) =>
            apt.id === targetId
              ? {
                  ...apt,
                  comprovante_url: receiptUrl,
                  status_pagamento: "Em Análise",
                }
              : apt
          ),
        }));
      } else {
        toast({
          type: "error",
          title: "Erro ao Atualizar Agendamento",
          description: res.message,
        });
      }
    } catch (err) {
      console.error(err);
      toast({
        type: "error",
        title: "Erro Inesperado",
        description: "Ocorreu uma falha ao enviar o comprovante.",
      });
    } finally {
      setIsUploadingPaymentReceipt(false);
    }
  };

  // Debounce busca
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchTerm);
      setCurrentPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  // Carrega status da API e saúde do Google Calendar em paralelo (com cache de sessão)
  useEffect(() => {
    if (isAuthLoading || !user?.id || isPatient) return;

    const cached = getCachedCalendarMeta(roleScope);
    if (cached) {
      setCalendarStatus(cached.status);
      setCalendarHealth(cached.health);
      return;
    }

    let cancelled = false;
    dedupeSessionRequest(`calendar-meta:${roleScope}`, async () => {
      const [statusResult, healthResult] = await Promise.all([
        getCalendarIntegrationStatusAction().catch(() => ({
          isConfigured: false,
          calendarId: "primary",
        })),
        fetch("/api/calendar/health")
          .then((r) => r.json())
          .catch(() => ({ healthy: false, message: "Não conectado" })),
      ]);

      return {
        status: statusResult,
        health: healthResult,
        updatedAt: Date.now(),
      };
    }).then((meta) => {
      if (cancelled) return;
      setCachedCalendarMeta(roleScope, meta);
      setCalendarStatus(meta.status);
      setCalendarHealth(meta.health);
    });

    return () => {
      cancelled = true;
    };
  }, [isAuthLoading, user?.id, isPatient, roleScope]);

  const handleTriggerSync = async () => {
    if (!calendarHealth.canManageCalendar) {
      toast({
        type: "error",
        title: "Acesso Restrito",
        description: "Apenas administradores e profissionais podem sincronizar o Google Agenda.",
      });
      return;
    }

    setIsSyncing(true);
    try {
      const res = await fetch("/api/calendar/sync", { method: "POST" });
      const data = await res.json();
      if (data.success) {
        toast({
          type: "success",
          title: "Sincronização Concluída",
          description: data.message,
        });
        loadAppointments({ forceRefresh: true });
      } else {
        toast({
          type: "error",
          title: "Aviso de Sincronização",
          description: data.message || "Erro durante a sincronização.",
        });
      }
    } catch {
      toast({
        type: "error",
        title: "Erro de Conexão",
        description: "Não foi possível sincronizar com o Google Calendar.",
      });
    } finally {
      setIsSyncing(false);
    }
  };

  const toastRef = useRef(toast);
  useEffect(() => {
    toastRef.current = toast;
  }, [toast]);

  // Carregar agendamentos com cache em memória e invalidação após mutações
  const loadAppointments = useCallback(
    (options?: { forceRefresh?: boolean }) => {
      if (isAuthLoading) return;

      const forceRefresh = Boolean(options?.forceRefresh);
      const cacheKey = buildAppointmentsListCacheKey({
        roleScope,
        clientId: effectiveClientId,
        tab: activeFilterTab,
        search: debouncedSearch,
        page: currentPage,
        pageSize,
      });

      if (forceRefresh) {
        invalidateAppointmentsCache();
      } else {
        const cached = getCachedAppointmentsList(cacheKey);
        if (cached) {
          setPaginatedData(cached);
          return;
        }
      }

      startTransition(async () => {
        try {
          const res = await dedupeSessionRequest(
            `appointments:${cacheKey}`,
            () =>
              getAppointmentsAction({
                search: debouncedSearch,
                tab: activeFilterTab,
                page: currentPage,
                pageSize,
                clientId: effectiveClientId,
              })
          );

          if (res.success && res.data) {
            setCachedAppointmentsList(cacheKey, res.data);
            setPaginatedData(res.data);
          } else {
            toastRef.current({
              type: "error",
              title: "Erro ao buscar agendamentos",
              description: res.message,
            });
          }
        } catch (err) {
          console.error(err);
          toastRef.current({
            type: "error",
            title: "Erro de conexão",
            description: "Falha ao sincronizar agenda de consultas.",
          });
        }
      });
    },
    [isAuthLoading, roleScope, debouncedSearch, activeFilterTab, currentPage, pageSize, effectiveClientId]
  );

  useEffect(() => {
    loadAppointments();
  }, [loadAppointments]);

  // Polling automático seguro para status 'Em Análise' (mínimo de 60s, com limpeza no unmount)
  const hasPendingPayments = useMemo(() => {
    return (paginatedData?.data || []).some(
      (apt) => apt.status_pagamento === "Em Análise" || (apt as any).comprovante_url && apt.status_pagamento !== "Pago"
    );
  }, [paginatedData?.data]);

  useEffect(() => {
    if (!hasPendingPayments) return;

    const timer = setInterval(() => {
      loadAppointments({ forceRefresh: true });
    }, 60000); // 60 segundos

    return () => clearInterval(timer);
  }, [hasPendingPayments, loadAppointments]);

  // Ação de Cancelamento
  const handleCancelAppointment = (appointment: Appointment) => {
    setAppointmentToCancel(appointment);
  };

  const handleConfirmCancel = async () => {
    if (!appointmentToCancel) return;
    setIsCancelling(true);
    try {
      const res = await cancelAppointmentAction(appointmentToCancel.id);
      if (res.success) {
        toast({
          type: "success",
          title: "Agendamento Cancelado",
          description: `O horário de ${appointmentToCancel.client_nome} foi liberado.`,
        });
        setAppointmentToCancel(null);
        loadAppointments({ forceRefresh: true });
      } else {
        toast({
          type: "error",
          title: "Erro ao cancelar",
          description: res.message,
        });
      }
    } catch (err) {
      toast({
        type: "error",
        title: "Erro interno",
        description: "Não foi possível cancelar o agendamento.",
      });
    } finally {
      setIsCancelling(false);
    }
  };

  const handleOpenEdit = (apt: Appointment) => {
    setSelectedAppointment(apt);
    setIsEditModalOpen(true);
  };

  const handleOpenDetails = (apt: Appointment) => {
    setSelectedAppointment(apt);
    setIsDetailsModalOpen(true);
  };

  return (
    <div className="space-y-4">
      {/* Orientação informativa para Pacientes */}
      {isPatient && (
        <div className="p-4 rounded-2xl bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800 text-xs text-teal-900 dark:text-teal-200 flex items-center gap-3">
          <AlertCircle className="w-5 h-5 text-teal-600 shrink-0" />
          <span>Para cancelamentos ou reagendamentos, entre em contato diretamente com a clínica.</span>
        </div>
      )}

      {/* A. Barra Superior de Controle e Busca MD4 */}
      <div className="bg-white dark:bg-slate-900 p-4 sm:p-5 rounded-3xl border border-outline shadow-xs flex flex-col xl:flex-row items-stretch xl:items-center justify-between gap-4 w-full">
        {/* Campo de Busca Amplo MD4 Search Pill */}
        <div className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2" />
          <input
            id="appointment-search-input"
            type="text"
            placeholder={
              isPatient
                ? "Buscar por procedimento ou data..."
                : "Buscar por paciente, profissional ou data..."
            }
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-10 pr-16 py-2.5 text-xs sm:text-sm rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500 transition-all shadow-2xs"
          />
          {searchTerm && (
            <button
              onClick={() => setSearchTerm("")}
              className="absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-semibold text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
            >
              Limpar
            </button>
          )}
        </div>

        {/* Filtros Rápidos em Pílulas (Tabs MD4) + Ações */}
        <div className="flex flex-col sm:flex-row flex-wrap sm:items-center justify-between sm:justify-start gap-2.5 w-full xl:w-auto">
          {/* Pílulas de Filtro MD4 */}
          <div className="flex items-center flex-nowrap overflow-x-auto w-full sm:w-auto max-w-full gap-1 p-1 bg-slate-100/90 dark:bg-slate-800/80 rounded-full border border-slate-200/80 dark:border-slate-700/80 text-xs shrink-0 no-scrollbar shadow-2xs">
            <button
              id="filter-all-appointments"
              onClick={() => {
                setActiveFilterTab("todos");
                setCurrentPage(1);
              }}
              className={`text-xs px-3.5 py-1.5 rounded-full font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0 text-center md-state-layer ${
                activeFilterTab === "todos"
                  ? "bg-teal-700 dark:bg-teal-500 text-white dark:text-slate-950 shadow-xs"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
              }`}
            >
              Todos
            </button>

            <button
              id="filter-today-appointments"
              onClick={() => {
                setActiveFilterTab("hoje");
                setCurrentPage(1);
              }}
              className={`text-xs px-3.5 py-1.5 rounded-full font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0 text-center md-state-layer ${
                activeFilterTab === "hoje"
                  ? "bg-teal-700 dark:bg-teal-500 text-white dark:text-slate-950 shadow-xs"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
              }`}
            >
              Hoje
            </button>

            <button
              id="filter-upcoming-appointments"
              onClick={() => {
                setActiveFilterTab("proximos");
                setCurrentPage(1);
              }}
              className={`text-xs px-3.5 py-1.5 rounded-full font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0 text-center md-state-layer ${
                activeFilterTab === "proximos"
                  ? "bg-teal-700 dark:bg-teal-500 text-white dark:text-slate-950 shadow-xs"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
              }`}
            >
              Próximos
            </button>

            <button
              id="filter-completed-appointments"
              onClick={() => {
                setActiveFilterTab("concluidos");
                setCurrentPage(1);
              }}
              className={`text-xs px-3.5 py-1.5 rounded-full font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0 text-center md-state-layer ${
                activeFilterTab === "concluidos"
                  ? "bg-sky-600 dark:bg-sky-500 text-white dark:text-slate-950 shadow-xs"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
              }`}
            >
              Concluídos
            </button>

            <button
              id="filter-cancelled-appointments"
              onClick={() => {
                setActiveFilterTab("cancelados");
                setCurrentPage(1);
              }}
              className={`text-xs px-3.5 py-1.5 rounded-full font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0 text-center md-state-layer ${
                activeFilterTab === "cancelados"
                  ? "bg-error text-on-error shadow-xs"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
              }`}
            >
              Cancelados
            </button>
          </div>

          {/* Botões de Ação Auxiliares (Atualizar e Novo Agendamento MD4) */}
          <div className="flex items-center justify-end sm:justify-start gap-2 w-full sm:w-auto">
            {/* Botão de Atualizar Circular */}
            <button
              id="refresh-appointments-btn"
              onClick={() => loadAppointments({ forceRefresh: true })}
              disabled={isPending}
              className="p-2.5 rounded-full border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-400 transition-colors cursor-pointer shrink-0 md-state-layer"
              title="Recarregar / sincronizar dados com o Google Agenda"
            >
              <RefreshCw className={`w-4 h-4 ${isPending ? "animate-spin text-teal-600" : ""}`} />
            </button>

            {/* Botão Principal de Ação MD4 */}
            <button
              id="open-new-appointment-btn"
              onClick={handleOpenNewAppointment}
              className={`min-h-[44px] flex-1 sm:flex-initial flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-semibold rounded-full shadow-xs hover:shadow transition-all cursor-pointer whitespace-nowrap active:scale-[0.98] md-state-layer ${
                isPatient && isProfileComplete === false
                  ? "bg-warning-container text-on-warning-container border border-warning/40 hover:opacity-90"
                  : "bg-primary text-on-primary hover:opacity-90"
              }`}
              title={
                isPatient && isProfileComplete === false
                  ? "Complete seu cadastro para liberar novos agendamentos"
                  : "Novo Agendamento"
              }
            >
              {isPatient && isProfileComplete === false ? (
                <Lock className="w-4 h-4 shrink-0" />
              ) : (
                <Plus className="w-4 h-4 shrink-0" />
              )}
              <span>Novo Agendamento</span>
            </button>
          </div>
        </div>
      </div>

      {/* C. Lista / Tabela de Agendamentos */}
      <div className="bg-white dark:bg-slate-900 rounded-3xl border border-outline shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse table-auto">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/30 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                {!isPatient && (
                  <th className="py-3 px-4 text-left font-bold text-slate-700 dark:text-slate-300">
                    PACIENTE
                  </th>
                )}
                <th className="py-3 px-4 text-left font-bold text-slate-700 dark:text-slate-300">
                  Data / Horário
                </th>
                <th className="py-3 px-4 text-left font-bold text-slate-700 dark:text-slate-300">
                  PROCEDIMENTO
                </th>
                <th className="py-3 px-4 text-left font-bold text-slate-700 dark:text-slate-300">
                  Contato
                </th>
                <th className="py-3 px-4 text-left font-bold text-slate-700 dark:text-slate-300">
                  Google Agenda
                </th>
                <th className="py-3 px-4 text-left font-bold text-slate-700 dark:text-slate-300">
                  Status
                </th>
                <th className="py-3 px-4 text-left font-bold text-slate-700 dark:text-slate-300">
                  PAGAMENTO
                </th>
                <th className="py-3 px-4 text-right font-bold text-slate-700 dark:text-slate-300">
                  Ações
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60 text-sm">
              {isPending && paginatedData.data.length === 0 ? (
                <tr>
                  <td colSpan={isPatient ? 7 : 8} className="py-12 text-center text-slate-500">
                    <div className="flex flex-col items-center justify-center gap-2">
                      <div className="w-6 h-6 border-2 border-teal-600 border-t-transparent rounded-full animate-spin" />
                      <span className="text-xs">Sincronizando agendamentos...</span>
                    </div>
                  </td>
                </tr>
              ) : paginatedData.data.length === 0 ? (
                <tr>
                  <td colSpan={isPatient ? 7 : 8} className="py-12 text-center">
                    <div className="max-w-sm mx-auto flex flex-col items-center justify-center text-slate-500 dark:text-slate-400">
                      <div className="p-3 bg-teal-50 dark:bg-slate-800 rounded-full mb-3 text-teal-600 dark:text-teal-400">
                        <CalendarDays className="w-6 h-6" />
                      </div>
                      <h4 className="font-semibold text-slate-800 dark:text-slate-200 text-sm">
                        Nenhum agendamento encontrado
                      </h4>
                      <p className="text-xs text-slate-500 mt-1">
                        {searchTerm
                          ? `Nenhum resultado para "${searchTerm}". Tente outro termo.`
                          : isPatient
                          ? activeFilterTab === "hoje"
                            ? "Você não possui consultas agendadas para hoje."
                            : activeFilterTab === "proximos"
                            ? "Você não possui próximas consultas agendadas no momento."
                            : activeFilterTab === "concluidos"
                            ? "Você ainda não possui atendimentos concluídos no histórico."
                            : activeFilterTab === "cancelados"
                            ? "Nenhum agendamento cancelado no seu histórico."
                            : "Você ainda não possui consultas cadastradas."
                          : activeFilterTab === "hoje"
                          ? "Não há consultas agendadas para hoje."
                          : activeFilterTab === "concluidos"
                          ? "Nenhum agendamento concluído encontrado neste filtro."
                          : activeFilterTab === "cancelados"
                          ? "Nenhum agendamento cancelado encontrado neste filtro."
                          : "Clique no botão acima para agendar o primeiro atendimento."}
                      </p>
                      <button
                        id="empty-state-schedule-now-btn"
                        aria-label="+ Agendar Consulta Agora"
                        onClick={handleOpenNewAppointment}
                        className={`mt-4 min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-semibold rounded-full shadow-xs hover:shadow-md transition-all cursor-pointer whitespace-nowrap md-state-layer ${
                          isPatient && isProfileComplete === false
                            ? "bg-warning-container text-on-warning-container border border-warning/40 hover:opacity-90"
                            : "bg-primary text-on-primary hover:opacity-90"
                        }`}
                      >
                        {isPatient && isProfileComplete === false ? (
                          <Lock className="w-4 h-4 shrink-0" />
                        ) : (
                          <Plus className="w-4 h-4 shrink-0" />
                        )}
                        <span>
                          {isPatient && isProfileComplete === false
                            ? "Complete seu Cadastro para Agendar"
                            : "Agendar Consulta Agora"}
                        </span>
                      </button>
                    </div>
                  </td>
                </tr>
              ) : (
                paginatedData.data.map((rawAppointment) => {
                  const appointment = rawAppointment as Appointment & {
                    status_pagamento?: string | null;
                    comprovante_url?: string | null;
                    patientPhoto?: string | null;
                    avatar_url?: string | null;
                  };
                  const [year, month, day] = appointment.data.split("-");
                  const dateFormatted = `${day}/${month}/${year}`;

                  return (
                    <tr
                      key={appointment.id}
                      id={`appointment-row-${appointment.id}`}
                      className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      {/* PACIENTE (Foto e Nome) */}
                      {!isPatient && (
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2.5">
                            {/* Foto de Perfil (avatar_url) ou Inicial */}
                            <PatientAvatar
                              name={appointment.client_nome || "Paciente"}
                              avatarUrl={isAdmin ? null : (appointment.avatar_url || appointment.patientPhoto)}
                              sizeClassName="w-8 h-8"
                              textClassName="text-xs"
                              fallbackClassName="bg-primary-container text-on-primary-container"
                              borderClassName="border-outline-variant"
                            />

                            {/* Nome com iniciais nos sobrenomes do meio */}
                            <div className="min-w-0 truncate">
                              <p
                                className="text-xs font-bold text-slate-800 dark:text-slate-200 truncate"
                                title={appointment.client_nome}
                              >
                                {formatShortName(appointment.client_nome)}
                              </p>
                              <p className="text-[10px] text-slate-400 truncate">Dra. Juliana Sena</p>
                            </div>
                          </div>
                        </td>
                      )}

                      {/* DATA / HORÁRIO: Data + pílula destacando horário */}
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className="text-xs font-medium text-slate-800 dark:text-slate-200 block">
                          {dateFormatted}
                        </span>
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-teal-700 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/60 px-2 py-0.5 rounded-md border border-teal-200/80 dark:border-teal-800/60 mt-0.5 font-mono">
                          <Clock className="w-3 h-3 text-teal-600 dark:text-teal-400" />
                          <span>
                            {appointment.horario_inicio} - {appointment.horario_fim}
                          </span>
                        </span>
                      </td>

                      {/* PROCEDIMENTO / ESPECIALIDADE */}
                      <td className="py-3 px-4">
                        <span className="text-xs font-medium text-slate-800 dark:text-slate-200 block">
                          {appointment.procedimento}
                        </span>
                        {appointment.observacoes && (
                          <span className="text-[11px] text-slate-400 block truncate max-w-[220px]">
                            {appointment.observacoes}
                          </span>
                        )}
                      </td>

                      {/* CONTATO: Telefone e e-mail */}
                      <td className="py-3 px-4">
                        <span className="text-xs text-slate-700 dark:text-slate-300 block">
                          {appointment.client_telefone}
                        </span>
                        <span className="text-[11px] text-slate-400 block truncate max-w-[170px]">
                          {appointment.client_email}
                        </span>
                      </td>

                      {/* GOOGLE AGENDA: Badge com ícone indicando status de sincronização */}
                      <td className="py-3 px-4 whitespace-nowrap">
                        {appointment.synced_with_google ? (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/70 shadow-2xs">
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                            <span>Sincronizado</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-600 dark:bg-slate-800/80 dark:text-slate-300 border border-slate-200 dark:border-slate-700 shadow-2xs">
                            <CloudOff className="w-3.5 h-3.5 text-slate-400" />
                            <span>Local</span>
                          </span>
                        )}
                      </td>

                      {/* STATUS: Pílulas coloridas */}
                      <td className="py-3 px-4 whitespace-nowrap">
                        {appointment.status === "Confirmado" ? (
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-success-container text-on-success-container border border-success/30 shadow-2xs">
                            Confirmado
                          </span>
                        ) : appointment.status === "Pendente" ? (
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-warning-container text-on-warning-container border border-warning/30 shadow-2xs">
                            Pendente
                          </span>
                        ) : appointment.status === "Concluído" ? (
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300 border border-sky-200 dark:border-sky-800/70 shadow-2xs">
                            Concluído
                          </span>
                        ) : (
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-error-container text-on-error-container border border-error/30 shadow-2xs">
                            Cancelado
                          </span>
                        )}
                      </td>

                      {/* PAGAMENTO */}
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          {appointment.status_pagamento === "Pago" ? (
                            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-success-container text-on-success-container border border-success/30 shadow-2xs">
                              Pago
                            </span>
                          ) : appointment.status_pagamento === "Em Análise" || appointment.comprovante_url ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-warning-container text-on-warning-container border border-warning/30 shadow-2xs">
                              <Clock className="w-3 h-3 text-warning" />
                              <span>Em Análise</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-600 dark:bg-slate-800/80 dark:text-slate-400 border border-slate-200 dark:border-slate-700 shadow-2xs">
                              Pendente
                            </span>
                          )}

                          {/* Botão para visualizar o comprovativo PIX anexado */}
                          {appointment.comprovante_url && (
                            <a
                              href={
                                /^https?:\/\//i.test(appointment.comprovante_url) &&
                                !appointment.comprovante_url.includes("/storage/v1/")
                                  ? appointment.comprovante_url
                                  : `/api/clinical/attachments?bucket=comprovantes-pagamento&clientId=${encodeURIComponent(
                                      appointment.client_id
                                    )}&url=${encodeURIComponent(appointment.comprovante_url)}`
                              }
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold text-teal-700 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/60 border border-teal-200 hover:bg-teal-100 transition-colors shadow-2xs md-state-layer"
                              title="Abrir comprovante de pagamento"
                            >
                              <FileText className="w-3 h-3 text-teal-600" />
                              <span>Ver PIX</span>
                            </a>
                          )}
                        </div>
                      </td>

                      {/* AÇÕES: Abrir no Google Agenda com link direto, Detalhes, Editar horário e Cancelar agendamento */}
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1">
                          {/* Botão de anexos apenas para o Paciente */}
                          {isPatient && (
                            <button
                              type="button"
                              onClick={() => setAttachmentModalAppointment(appointment)}
                              className="p-2 rounded-full text-teal-600 hover:text-teal-700 hover:bg-teal-50 dark:hover:bg-teal-950/50 transition-colors cursor-pointer md-state-layer"
                              title="Anexar ou visualizar exames e fotos"
                            >
                              <Paperclip className="w-4 h-4" />
                            </button>
                          )}

                          {/* Botão de Pagamento / Recibo para o Paciente */}
                          {isPatient && appointment.status !== "Cancelado" && (
                            <button
                              type="button"
                              onClick={() => setPaymentModalAppointment(appointment)}
                              className="p-2 rounded-full text-teal-600 hover:text-teal-700 hover:bg-teal-50 dark:hover:bg-teal-950/50 transition-colors cursor-pointer md-state-layer"
                              title="Efetuar pagamento ou anexar recibo PIX"
                            >
                              <CreditCard className="w-4 h-4" />
                            </button>
                          )}

                          {/* Abrir no Google Agenda (Para Profissional/Admin) */}
                          {!isPatient && appointment.google_html_link && (
                            <a
                              href={appointment.google_html_link}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="p-2 rounded-full text-slate-500 hover:text-teal-600 hover:bg-teal-50 dark:hover:bg-teal-950/50 transition-colors md-state-layer"
                              title="Abrir evento diretamente no Google Agenda"
                            >
                              <ExternalLink className="w-4 h-4" />
                            </a>
                          )}

                          {/* Visualizar Detalhes */}
                          <button
                            type="button"
                            onClick={() => handleOpenDetails(appointment)}
                            className="p-2 rounded-full text-slate-500 hover:text-teal-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer md-state-layer"
                            title="Ver detalhes da consulta"
                          >
                            <Eye className="w-4 h-4" />
                          </button>

                          {/* Editar Agendamento (Apenas para Admin e Profissional) */}
                          {!isPatient && appointment.status !== "Cancelado" && (
                            <button
                              type="button"
                              onClick={() => handleOpenEdit(appointment)}
                              className="p-2 rounded-full text-slate-500 hover:text-sky-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer md-state-layer"
                              title="Editar horário ou status"
                            >
                              <Edit2 className="w-4 h-4" />
                            </button>
                          )}

                          {/* Cancelar Agendamento (Apenas para Admin e Profissional) */}
                          {!isPatient && appointment.status !== "Cancelado" && (
                            <button
                              type="button"
                              onClick={() => handleCancelAppointment(appointment)}
                              className="p-2 rounded-full text-slate-500 hover:text-error hover:bg-error-container transition-colors cursor-pointer md-state-layer"
                              title="Cancelar agendamento"
                            >
                              <XCircle className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Rodapé de Paginação MD4 */}
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 px-4 py-3.5 border-t border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/20 text-xs text-slate-500 dark:text-slate-400">
          <div className="flex items-center gap-2">
            <span>
              Mostrando {paginatedData.data.length} de {paginatedData.total} agendamentos
            </span>
            <span>•</span>
            <div className="flex items-center gap-1.5">
              <span>Por página:</span>
              <select
                id="appointment-page-size-select"
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setCurrentPage(1);
                }}
                className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-full px-2.5 py-1 text-xs text-slate-700 dark:text-slate-300 focus:outline-none cursor-pointer shadow-2xs"
              >
                <option value={5}>5</option>
                <option value={10}>10</option>
                <option value={20}>20</option>
              </select>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-xs">
              Página {paginatedData.page} de {Math.max(1, paginatedData.totalPages)}
            </span>
            <div className="flex items-center gap-1">
              <button
                id="prev-appointment-page-btn"
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                disabled={currentPage <= 1 || isPending}
                className="p-1.5 rounded-full border border-slate-200 dark:border-slate-700 hover:bg-white dark:hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed transition-colors md-state-layer cursor-pointer"
                title="Página anterior"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                id="next-appointment-page-btn"
                onClick={() => setCurrentPage((p) => Math.min(paginatedData.totalPages, p + 1))}
                disabled={currentPage >= paginatedData.totalPages || isPending}
                className="p-1.5 rounded-full border border-slate-200 dark:border-slate-700 hover:bg-white dark:hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed transition-colors md-state-layer cursor-pointer"
                title="Próxima página"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Card de Integração e Sincronização do Google Agenda (Posicionado abaixo da listagem/tabela) */}
      {!isPatient && (
        <div className="w-full min-w-0 box-border mt-6 sm:mt-8 p-4 sm:p-5 rounded-3xl border border-outline transition-all text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white dark:bg-slate-900 shadow-xs">
          <div className="flex items-center gap-3">
            <div
              className={`w-9 h-9 rounded-2xl flex items-center justify-center shrink-0 ${
                calendarHealth.healthy
                  ? "bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800"
                  : "bg-slate-100 dark:bg-slate-800 text-slate-500 border border-slate-200 dark:border-slate-700"
              }`}
            >
              <CalendarCheck2 className="w-4.5 h-4.5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-bold text-slate-900 dark:text-white">
                  Google Agenda (Calendar v3)
                </span>
                <span
                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-semibold ${
                    calendarHealth.healthy
                      ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200"
                      : calendarHealth.status === "error" || calendarHealth.status === "no_access" || calendarHealth.status === "not_configured"
                      ? "bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200"
                      : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300 border border-slate-200"
                  }`}
                  title={calendarHealth.message}
                >
                  {calendarHealth.healthy ? (
                    <>
                      <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                      <span>Agenda: {calendarHealth.calendarSummary || "Dra. Juliana"}</span>
                    </>
                  ) : calendarHealth.status === "error" || calendarHealth.status === "no_access" || calendarHealth.status === "not_configured" ? (
                    <>
                      <AlertCircle className="w-3 h-3 text-amber-600" />
                      <span>Configuração necessária</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3 h-3 text-slate-400" />
                      <span>Não conectado</span>
                    </>
                  )}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                {calendarHealth.healthy
                  ? `Sincronização bidirecional ativa com o Google Agenda da Dra. Juliana.`
                  : calendarHealth.message || `A agenda da Dra. Juliana ainda não está configurada.`}
                {!calendarHealth.canManageCalendar && (
                  <span className="block text-[10px] text-amber-600 mt-0.5">
                    Nota: Apenas administradores e profissionais podem conectar ou sincronizar o Google Agenda.
                  </span>
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 self-start sm:self-auto">
            {calendarHealth.canManageCalendar ? (
              <button
                type="button"
                id="sync-google-calendar-btn"
                onClick={handleTriggerSync}
                disabled={isSyncing || !calendarHealth.healthy}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-full text-xs font-semibold text-white bg-[#0d6e64] hover:bg-[#0b5c54] dark:bg-teal-600 dark:hover:bg-teal-500 disabled:opacity-50 disabled:cursor-not-allowed transition-all shadow-xs hover:shadow cursor-pointer active:scale-[0.98] md-state-layer"
              >
                <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${isSyncing ? "animate-spin" : ""}`} />
                <span>{isSyncing ? "Sincronizando..." : "Sincronizar Agenda"}</span>
              </button>
            ) : (
              <span className="text-[11px] text-slate-400 italic">
                {calendarHealth.healthy ? "Sincronizado" : "Não conectado"}
              </span>
            )}
          </div>
        </div>
      )}

      {/* Modal de Novo Agendamento */}
      <AppointmentFormModal
        isOpen={isCreateModalOpen}
        initialPatient={patientData || null}
        onClose={() => setIsCreateModalOpen(false)}
        onSuccess={() => {
          loadAppointments({ forceRefresh: true });
        }}
      />

      {/* Modal de Edição de Agendamento */}
      <AppointmentEditModal
        isOpen={isEditModalOpen}
        appointment={selectedAppointment}
        onClose={() => {
          setIsEditModalOpen(false);
          setSelectedAppointment(null);
        }}
        onSuccess={() => {
          loadAppointments({ forceRefresh: true });
        }}
      />

      {/* Modal de Detalhes do Agendamento */}
      <AppointmentDetailsModal
        isOpen={isDetailsModalOpen}
        appointment={selectedAppointment}
        onClose={() => {
          setIsDetailsModalOpen(false);
          setSelectedAppointment(null);
        }}
        onEdit={(apt) => {
          setIsDetailsModalOpen(false);
          setSelectedAppointment(apt);
          setIsEditModalOpen(true);
        }}
      />

      {/* Modal de Confirmação de Cancelamento */}
      {appointmentToCancel && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="bg-white dark:bg-slate-900 rounded-t-3xl sm:rounded-3xl border border-slate-200/90 dark:border-slate-800 shadow-2xl max-w-md w-full p-6 space-y-4 max-h-[92dvh] sm:max-h-[85dvh] overflow-hidden flex flex-col">
            {/* Handle indicador para Bottom Sheet no Mobile Vertical */}
            <div className="sm:hidden w-12 h-1.5 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto -mt-2 mb-2 shrink-0" />

            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-error-container text-error flex items-center justify-center shrink-0 shadow-2xs">
                <XCircle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  Cancelar Agendamento
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Esta ação liberará o horário na agenda.
                </p>
              </div>
            </div>

            <div className="p-3.5 bg-slate-50 dark:bg-slate-800/60 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 text-xs space-y-1 shadow-2xs">
              <p className="text-slate-700 dark:text-slate-300">
                <strong>Paciente:</strong> {appointmentToCancel.client_nome}
              </p>
              <p className="text-slate-700 dark:text-slate-300">
                <strong>Data e Horário:</strong> {appointmentToCancel.data} às {appointmentToCancel.horario_inicio} - {appointmentToCancel.horario_fim}
              </p>
              <p className="text-slate-700 dark:text-slate-300">
                <strong>Procedimento:</strong> {appointmentToCancel.procedimento}
              </p>
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Tem certeza que deseja cancelar esta consulta? O status será alterado para cancelado.
            </p>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setAppointmentToCancel(null)}
                disabled={isCancelling}
                className="px-5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-full transition-colors cursor-pointer md-state-layer"
              >
                Voltar
              </button>
              <button
                type="button"
                onClick={handleConfirmCancel}
                disabled={isCancelling}
                className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-bold bg-error text-on-error hover:opacity-90 rounded-full transition-colors cursor-pointer shadow-xs md-state-layer"
              >
                {isCancelling ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Cancelando...</span>
                  </>
                ) : (
                  <span>Confirmar Cancelamento</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL DE PAGAMENTO VIA PIX E ANEXO DE RECIBO PARA O PACIENTE */}
      {paymentModalAppointment && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs p-0 sm:p-4">
          <div className="bg-white dark:bg-slate-900 rounded-t-3xl sm:rounded-3xl max-w-lg w-full p-6 shadow-2xl border border-slate-200/90 dark:border-slate-800 space-y-4 max-h-[92dvh] sm:max-h-[85dvh] overflow-y-auto flex flex-col">
            {/* Handle indicador para Bottom Sheet no Mobile Vertical */}
            <div className="sm:hidden w-12 h-1.5 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto -mt-2 mb-2 shrink-0" />

            {/* CABEÇALHO DO MODAL */}
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800 shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 flex items-center justify-center text-teal-600 dark:text-teal-400 shadow-2xs">
                  <QrCode className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Garantia do Agendamento (Sinal de Reserva)
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {paymentModalAppointment.procedimento} • {paymentModalAppointment.data.split("-").reverse().join("/")} às {paymentModalAppointment.horario_inicio}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPaymentModalAppointment(null)}
                className="p-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-full md-state-layer transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* CARD PIX COM QR CODE E CHAVE COPIA E COLA */}
            <div className="space-y-3 p-3.5 rounded-2xl bg-teal-50/50 dark:bg-slate-800/60 border border-teal-200/80 dark:border-slate-700">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-teal-900 dark:text-teal-200 flex items-center gap-1.5">
                  <QrCode className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                  Garantia via PIX
                </span>
                <span className="text-[10px] font-semibold bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-300 px-2 py-0.5 rounded-full border border-teal-200/60 dark:border-teal-800">
                  Chave CNPJ / Telefone
                </span>
              </div>

              {/* DADOS PIX E BOTÃO DE CÓPIA */}
              <div className="relative w-full rounded-2xl border border-teal-100 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 box-border">
                
                <div className="flex flex-col md:flex-row items-center md:items-stretch gap-4 w-full">
                  {/* QR Code */}
                  <div className="shrink-0">
                    <div className="w-20 h-20 md:w-24 md:h-24 shrink-0 rounded-xl border border-teal-200 dark:border-teal-800 flex items-center justify-center p-1 bg-white overflow-hidden shadow-xs">
                      {modalPixQrCodeUrl ? (
                        <img
                          src={modalPixQrCodeUrl}
                          alt="QR Code Pix"
                          className="w-full h-full object-contain"
                        />
                      ) : (
                        <QrCode className="w-8 h-8 text-teal-600" />
                      )}
                    </div>
                  </div>

                  {/* Coluna de Textos: Topo (Chave) e Base (Beneficiário em linha única) */}
                  <div className="flex flex-col justify-between min-w-0 flex-1 text-center md:text-left py-0.5">
                    
                    {/* Topo: Chave PIX (com recuo à direita no PC para não colidir com o botão) */}
                    <div className="flex flex-col md:pr-44">
                      <span className="text-xs text-slate-500 dark:text-slate-400">Chave PIX da Clínica:</span>
                      <span className="text-sm font-bold text-slate-800 dark:text-slate-100 tracking-tight">{PIX_KEY}</span>
                    </div>

                    {/* Parte Inferior: Beneficiário ocupando uma única linha no PC */}
                    <span className="text-xs text-slate-500 dark:text-slate-400 mt-2 md:mt-auto md:whitespace-nowrap">
                      Beneficiário: {PIX_BENEFICIARIO}
                    </span>

                  </div>
                </div>

                {/* Botão Copiar Código PIX mantido no canto superior direito no PC */}
                <button
                  type="button"
                  onClick={handleCopyPixPaymentModal}
                  className="mt-3 md:mt-0 w-full md:w-auto md:absolute md:top-3.5 md:right-3.5 inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-full text-xs font-semibold leading-none bg-primary-container text-on-primary-container hover:bg-primary-container/80 active:scale-[0.98] transition-all cursor-pointer shadow-xs md-state-layer shrink-0 whitespace-nowrap"
                >
                  {copiedPixPaymentModal ? (
                    <>
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span>Copiado!</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-4 h-4 shrink-0" />
                      <span>Copiar Código PIX</span>
                    </>
                  )}
                </button>

              </div>

              {/* SEÇÃO ANEXAR COMPROVANTE PIX */}
              <div className="bg-white dark:bg-slate-900 p-3 rounded-xl border border-dashed border-teal-200 dark:border-slate-700 space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                    <FileText className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                    <span>Anexar Comprovante PIX</span>
                  </label>
                  {paymentModalAppointment.comprovante_url && (
                    <span className="text-[10px] font-medium text-emerald-600 dark:text-emerald-400 flex items-center gap-1 bg-emerald-50 dark:bg-emerald-950/50 px-2 py-0.5 rounded-full border border-emerald-200 dark:border-emerald-800">
                      <CheckCircle2 className="w-3 h-3" />
                      Recibo já anexado (Em Análise)
                    </span>
                  )}
                </div>

                {paymentModalAppointment.comprovante_url ? (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between bg-teal-50/60 dark:bg-slate-800/80 p-2.5 px-3 rounded-lg border border-teal-200/80 dark:border-slate-700 text-xs">
                      <div className="flex items-center gap-2 truncate pr-2">
                        <FileText className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />
                        <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                          Comprovante Anexado
                        </span>
                      </div>
                      <a
                        href={
                          /^https?:\/\//i.test(paymentModalAppointment.comprovante_url) &&
                          !paymentModalAppointment.comprovante_url.includes("/storage/v1/")
                            ? paymentModalAppointment.comprovante_url
                            : `/api/clinical/attachments?bucket=comprovantes-pagamento&clientId=${encodeURIComponent(
                                paymentModalAppointment.client_id
                              )}&url=${encodeURIComponent(paymentModalAppointment.comprovante_url)}`
                        }
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-full text-xs font-semibold leading-none bg-primary-container text-on-primary-container hover:bg-primary-container/80 active:scale-[0.98] transition-all cursor-pointer shadow-xs md-state-layer shrink-0 whitespace-nowrap"
                      >
                        Visualizar Recibo
                      </a>
                    </div>

                    <label className="flex items-center justify-center gap-2 p-2 rounded-lg bg-slate-50 hover:bg-teal-50/50 dark:bg-slate-800/50 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-xs font-medium cursor-pointer transition-colors">
                      {isUploadingPaymentReceipt ? (
                        <>
                          <RefreshCw className="w-4 h-4 text-teal-600 animate-spin" />
                          <span>Enviando novo comprovante...</span>
                        </>
                      ) : (
                        <>
                          <Upload className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                          <span>Alterar / Enviar Novo Comprovante</span>
                          <input
                            type="file"
                            accept="image/*,application/pdf"
                            disabled={isUploadingPaymentReceipt}
                            onChange={handleUploadPaymentReceipt}
                            className="hidden"
                          />
                        </>
                      )}
                    </label>
                  </div>
                ) : (
                  <label className="flex items-center justify-center gap-2 p-2.5 rounded-lg bg-slate-50 hover:bg-teal-50/50 dark:bg-slate-800/50 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-xs font-medium cursor-pointer transition-colors">
                    {isUploadingPaymentReceipt ? (
                      <>
                        <RefreshCw className="w-4 h-4 text-teal-600 animate-spin" />
                        <span>Enviando comprovante...</span>
                      </>
                    ) : (
                      <>
                        <Upload className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                        <span>Clique para selecionar o comprovante (.png, .jpg, .pdf)</span>
                        <input
                          type="file"
                          accept="image/*,application/pdf"
                          disabled={isUploadingPaymentReceipt}
                          onChange={handleUploadPaymentReceipt}
                          className="hidden"
                        />
                      </>
                    )}
                  </label>
                )}
              </div>

              {/* OPÇÃO CARTÃO DE CRÉDITO - INFINITEPAY */}
              <div className="pt-1.5 border-t border-teal-100 dark:border-slate-700/60">
                <button
                  type="button"
                  disabled={isGeneratingCheckout}
                  onClick={() => handlePayWithInfinitePay(paymentModalAppointment.id)}
                  className="w-full flex items-center justify-between p-2.5 rounded-xl bg-slate-50 hover:bg-teal-50/60 dark:bg-slate-800/60 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 transition-colors cursor-pointer group text-left"
                >
                  <div className="flex items-center gap-2">
                    <CreditCard className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />
                    <div>
                      <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                        Pagar com Cartão de Crédito
                      </p>
                      <p className="text-[10px] text-slate-400">
                        Parcelamento seguro via InfinitePay
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {isGeneratingCheckout ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-teal-600" />
                    ) : (
                      <span className="text-[10px] font-bold text-teal-700 dark:text-teal-300 bg-teal-100/70 dark:bg-teal-950 px-2 py-0.5 rounded-full">
                        Pagar Agora →
                      </span>
                    )}
                  </div>
                </button>
              </div>
            </div>

            {/* RODAPÉ DO MODAL */}
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setPaymentModalAppointment(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 transition-colors cursor-pointer"
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL DE EXAMES E FOTOS CLÍNICAS */}
      {attachmentModalAppointment && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs p-0 sm:p-4 animate-in fade-in duration-200">
          <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-t-3xl sm:rounded-3xl max-w-lg w-full p-6 shadow-2xl space-y-5 max-h-[92dvh] sm:max-h-[85dvh] overflow-y-auto flex flex-col">
            {/* Handle indicador para Bottom Sheet no Mobile Vertical */}
            <div className="sm:hidden w-12 h-1.5 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto -mt-2 mb-2 shrink-0" />

            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-4 shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 flex items-center justify-center text-teal-600 dark:text-teal-400 shrink-0 shadow-2xs">
                  <FileText className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Exames e Fotos Clínicas
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {attachmentModalAppointment.procedimento} • {
                      attachmentModalAppointment.data
                        ? attachmentModalAppointment.data.split("-").reverse().join("/")
                        : ""
                    } ({attachmentModalAppointment.horario_inicio})
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setAttachmentModalAppointment(null)}
                className="p-2 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors md-state-layer cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Contador de arquivos */}
            <div className="flex items-center justify-between text-xs font-semibold px-3.5 py-2 rounded-full bg-slate-50 dark:bg-slate-800/60 text-slate-600 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700 shadow-2xs">
              <span>Total de arquivos anexados</span>
              <span className="text-teal-600 dark:text-teal-400">
                {attachmentModalAppointment.anexos_clinicos?.length || 0} de 3 arquivos
              </span>
            </div>

            {/* Lista de anexos existentes */}
            <div className="space-y-2">
              <h4 className="text-xs font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wider">
                Arquivos no Prontuário
              </h4>
              {Array.isArray(attachmentModalAppointment.anexos_clinicos) && attachmentModalAppointment.anexos_clinicos.length > 0 ? (
                <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                  {attachmentModalAppointment.anexos_clinicos.map((url: string, idx: number) => {
                    const isPdf = url.toLowerCase().endsWith('.pdf');
                    const isImage = /\.(jpeg|jpg|png|webp|bmp|gif)($|\?)/i.test(url);
                    if (isAdmin && isImage) {
                      return (
                        <div
                          key={idx}
                          className="flex items-center justify-between p-2.5 rounded-md-lg bg-surface-container border border-outline-variant text-xs text-on-surface-variant min-h-[44px]"
                        >
                          <div className="flex items-center gap-2.5 truncate pr-2">
                            <Lock className="w-4 h-4 text-on-surface-variant shrink-0" />
                            <span className="font-medium truncate">
                              Arquivo Clínico {idx + 1} (Foto restrita ao profissional)
                            </span>
                          </div>
                        </div>
                      );
                    }
                    return (
                      <div
                        key={idx}
                        className="flex items-center justify-between p-2.5 rounded-md-lg bg-surface-container border border-outline-variant text-xs min-h-[44px]"
                      >
                        <div className="flex items-center gap-2.5 truncate pr-2">
                          {isPdf ? (
                            <FileText className="w-4 h-4 text-tertiary shrink-0" />
                          ) : (
                            <FileText className="w-4 h-4 text-primary shrink-0" />
                          )}
                          <span className="font-medium text-on-surface truncate">
                            Arquivo Clínico {idx + 1}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <a
                            href={`/api/clinical/attachments?bucket=anexos-consultas&clientId=${encodeURIComponent(
                              attachmentModalAppointment.client_id
                            )}&url=${encodeURIComponent(url)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-full text-xs font-semibold leading-none bg-primary-container text-on-primary-container hover:bg-primary-container/80 active:scale-[0.98] transition-all cursor-pointer shadow-xs md-state-layer shrink-0 whitespace-nowrap"
                          >
                            Visualizar
                          </a>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="text-xs text-on-surface-variant italic p-3 text-center bg-surface-container rounded-md-lg border border-outline-variant">
                  {isAdmin
                    ? "Nenhum documento ou exame anexado a esta consulta."
                    : "Nenhum exame ou foto clínica anexado a esta consulta ainda."}
                </p>
              )}
            </div>

            {/* Área de Upload ou Aviso de Limite */}
            <div className="pt-2 border-t border-outline-variant">
              {(attachmentModalAppointment.anexos_clinicos?.length || 0) < 3 ? (
                <div className="space-y-2">
                  <label className="flex flex-col items-center justify-center p-4 rounded-md-2xl bg-surface-container hover:bg-surface-container-high border-2 border-dashed border-outline-variant cursor-pointer transition-all text-center min-h-[44px]">
                    {isUploadingClinical ? (
                      <div className="flex items-center gap-2 text-xs font-semibold text-primary py-2">
                        <RefreshCw className="w-4 h-4 animate-spin" />
                        <span>Enviando arquivos...</span>
                      </div>
                    ) : (
                      <>
                        <Upload className="w-6 h-6 text-primary mb-1" />
                        <span className="text-xs font-semibold text-on-surface">
                          {isAdmin ? "Clique para adicionar exames (PDF)" : "Clique para adicionar fotos ou exames"}
                        </span>
                        <span className="text-[10px] text-on-surface-variant mt-0.5">
                          Selecione até {3 - (attachmentModalAppointment.anexos_clinicos?.length || 0)} arquivo(s) (
                          {isAdmin ? "PDF até 10MB" : "PDF, PNG, JPG até 10MB"})
                        </span>
                        <input
                          type="file"
                          multiple
                          accept={isAdmin ? ".pdf,application/pdf" : "image/*,application/pdf"}
                          disabled={isUploadingClinical}
                          onChange={handleUploadClinicalAttachments}
                          className="hidden"
                        />
                      </>
                    )}
                  </label>
                </div>
              ) : (
                <div className="p-3 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/40 rounded-2xl text-xs text-amber-800 dark:text-amber-300 text-center font-medium">
                  Limite máximo de 3 arquivos atingido para esta consulta.
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setAttachmentModalAppointment(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 transition-colors cursor-pointer"
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
