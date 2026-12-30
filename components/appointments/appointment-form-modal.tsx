"use client";

import React, { useState, useEffect, useMemo, useRef } from "react";
import {
  X,
  Calendar as CalendarIcon,
  Clock,
  Search,
  Check,
  CalendarCheck2,
  AlertCircle,
  UserX,
  UserCheck,
  Users,
  Sparkles,
  FileText,
  UploadCloud,
  CheckCircle2,
  Copy,
  ShieldCheck,
  QrCode,
  CreditCard,
  Upload,
  Loader2,
  Paperclip,
  Image as ImageIcon,
  Trash2,
  RefreshCw,
  Lock,
} from "lucide-react";
import { AppointmentCalendarPicker } from "./appointment-calendar-picker";
import { TimeSlotGrid } from "./time-slot-grid";
import {
  getTimeSlotsForDateAction,
  syncAndRefreshSlotsAction,
  createAppointmentAction,
  getActivePatientsForSchedulingAction,
  getProcedimentosAction,
  type PatientSummary,
} from "@/actions/appointment-actions";
import { getSupabaseClient } from "@/lib/supabase/client";
import { useToast } from "@/components/ui/toast";
import { useAuth } from "@/components/auth/auth-context";
import { validateFileSize, validateMultipleFiles } from "@/lib/validations/file-upload";
import { compressReceiptFile } from "@/lib/utils/compressFile";
import type { Client } from "@/types/client";
import type { TimeSlot, AppointmentInput, Appointment } from "@/types/appointment";
import { generateGoogleCalendarTemplateUrl } from "@/lib/google-calendar/calendar-url";
import { PROCEDIMENTO_CATEGORIES, PROCEDIMENTOS_CADASTRAIS, type Procedimento } from "@/lib/procedimentos-mock";
import {
  getNextAllowedAppointmentDate,
  getDayScheduleDescription,
  getMinSelectableAppointmentDateString,
  getTodaySaoPauloDateString,
  getDurationInMinutes,
  formatDurationLabel,
  calculateEndTime,
} from "@/types/appointment";

export type SelectablePatient = PatientSummary | Client;

interface AppointmentFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  initialPatient?: SelectablePatient | null;
}

const PROCEDIMENTO_PRESETS = [
  "Consulta Dermatológica Inicial",
  "Retorno Clínico & Avaliação de Exames",
  "Consulta Geral de Rotina",
  "Avaliação Nutricional & Bioimpedância",
  "Procedimento Ambulatorial / Biópsia",
  "Checkup Preventivo Anual",
];

interface FormContentProps {
  onClose: () => void;
  onSuccess: () => void;
  initialPatient: SelectablePatient | null;
}

// Gera o código Pix Copia e Cola / Payload oficial do Banco Central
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

  // Normalização da chave de telefone para formato internacional exigido pelo BACEN
  const cleanKey = pixKey.replace(/\D/g, '');
  const formattedKey = cleanKey.length === 11 ? `+55${cleanKey}` : cleanKey;

  // 26: Merchant Account Information (GUI + Chave Pix)
  const mai = formatField('00', 'BR.GOV.BCB.PIX') + formatField('01', formattedKey);

  // 00: Payload Format Indicator ("01")
  // 26: Merchant Account Info
  // 52: Merchant Category Code ("0000")
  // 53: Transaction Currency ("986" - BRL)
  // 54: Transaction Amount (Formatado com 2 casas decimais)
  // 58: Country Code ("BR")
  // 59: Merchant Name (Máx 25 chars, sem acentos)
  // 60: Merchant City (Máx 15 chars, sem acentos)
  // 62: Additional Data Field Template (05: Reference Label / txId)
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

  // 63: CRC16 (Calculado via CCITT-FALSE / Polinômio 0x1021)
  payload += '6304';

  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      if ((crc & 0x8000) !== 0) {
        crc = (crc << 1) ^ 0x1021;
      } else {
        crc <<= 1;
      }
      crc &= 0xffff;
    }
  }

  const crcHex = crc.toString(16).toUpperCase().padStart(4, '0');
  return payload.slice(0, -4) + formatField('63', crcHex);
}

function AppointmentFormModalContent({
  onClose,
  onSuccess,
  initialPatient,
}: FormContentProps) {
  const { toast } = useToast();
  const { user } = useAuth();
  const isPatient = user?.role === "paciente";
  const isAdmin = user?.role === "administrador";
  const isAdminOrProfessional =
    user?.role === "administrador" || user?.role === "profissional";
  const dropdownRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  // Data mínima selecionável (hoje + 2 dias se paciente, hoje caso contrário)
  const minDate = useMemo(() => {
    return isPatient ? getMinSelectableAppointmentDateString() : getTodaySaoPauloDateString();
  }, [isPatient]);

  // Data padrão: próximo dia de atendimento permitido a partir da data mínima
  const defaultDate = useMemo(() => {
    return getNextAllowedAppointmentDate(minDate, isAdminOrProfessional);
  }, [minDate, isAdminOrProfessional]);

  useEffect(() => {
    if (defaultDate) {
      setSelectedDate(defaultDate);
    }
  }, [defaultDate]);

  // Estados dos pacientes reais via Supabase (SEM MOCK DATA)
  const [patients, setPatients] = useState<PatientSummary[]>([]);
  const [isLoadingPatients, setIsLoadingPatients] = useState(false);
  const [selectedPatient, setSelectedPatient] = useState<SelectablePatient | null>(initialPatient);
  const [patientSearch, setPatientSearch] = useState("");
  const [isPatientDropdownOpen, setIsPatientDropdownOpen] = useState(false);

  // Estados de data e grade de horários
  const [selectedDate, setSelectedDate] = useState<string>(defaultDate);
  const [selectedSlot, setSelectedSlot] = useState<string | null>(null);
  const [slots, setSlots] = useState<TimeSlot[]>([]);
  const [slotsEmptyMessage, setSlotsEmptyMessage] = useState<string | null>(null);
  const [calendarRefreshTrigger, setCalendarRefreshTrigger] = useState<number>(0);
  const [isLoadingSlots, setIsLoadingSlots] = useState(false);

  // Estados de procedimentos dinâmicos
  const [procedimentosList, setProcedimentosList] = useState<Procedimento[]>(PROCEDIMENTOS_CADASTRAIS);
  const [isLoadingProcedimentos, setIsLoadingProcedimentos] = useState(false);
  const [selectedCategoria, setSelectedCategoria] = useState("Consulta");
  const [procedimentoSearch, setProcedimentoSearch] = useState("");

  // Estados dos demais campos
  const [procedimento, setProcedimento] = useState("Consulta Estética");
  const [observacoes, setObservacoes] = useState("");
  const [syncGoogle, setSyncGoogle] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [showPolicyModal, setShowPolicyModal] = useState(false);
  const [acceptedPolicy, setAcceptedPolicy] = useState(false);

  const PIX_KEY = "71986612878";
  const PIX_BENEFICIARIO = "Juliana Sena de Souza Vieira";

  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [isUploadingReceipt, setIsUploadingReceipt] = useState(false);
  const [isCompressingReceipt, setIsCompressingReceipt] = useState(false);
  const [copiedPix, setCopiedPix] = useState(false);
  const [isGeneratingCheckout, setIsGeneratingCheckout] = useState(false);

  const handlePayWithInfinitePay = async (appointmentId?: string) => {
    if (!appointmentId) {
      toast({
        type: "error",
        title: "Agendamento não identificado",
        description: "Conclua a reserva antes de prosseguir com o pagamento."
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

  const [clinicalFiles, setClinicalFiles] = useState<File[]>([]);

  const handleAddFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    const rawFiles = Array.from(e.target.files || []);
    const files = isAdmin
      ? rawFiles.filter(
          (f) => !f.type.startsWith("image/") && !/\.(png|jpe?g|webp|bmp|gif)$/i.test(f.name)
        )
      : rawFiles;

    if (isAdmin && files.length !== rawFiles.length) {
      toast({
        type: "error",
        title: "Acesso restrito",
        description: "O envio de fotos de pacientes é restrito ao profissional de saúde. Apenas documentos PDF são permitidos.",
      });
    }

    if (files.length === 0) {
      e.target.value = "";
      return;
    }

    const validation = validateMultipleFiles(files);
    if (!validation.valid) {
      toast({
        type: 'error',
        title: 'Anexos acima de 5MB',
        description: validation.error,
      });
      e.target.value = '';
      return;
    }
    setClinicalFiles(prev => [...prev, ...files]);
  };

  const handleRemoveFile = (idx: number) => {
    setClinicalFiles(prev => prev.filter((_, i) => i !== idx));
  };

  // Auto-seleciona o paciente buscando garantidamente o ID real da tabela 'pacientes'
  useEffect(() => {
    let isCancelled = false;

    async function fetchAndSetPatient() {
      if (!isPatient) return;

      // Se já foi passado via initialPatient da tabela pacientes
      if (initialPatient && initialPatient.id) {
        setSelectedPatient(initialPatient);
        return;
      }

      const userEmail = (user?.email || "").toLowerCase().trim();
      const userId = user?.id;

      // 1. Tenta encontrar na lista em memória caso já esteja carregada
      const matched = patients.find(
        (p) =>
          (userId && (p as any).user_id === userId) ||
          (userEmail && p.email?.toLowerCase().trim() === userEmail)
      );
      if (matched && matched.id) {
        setSelectedPatient(matched);
        return;
      }

      // 2. Busca direta no Supabase na tabela 'pacientes' apenas por user_id e registro ativo
      try {
        const supabase = getSupabaseClient();
        if (supabase && userId) {
          const { data: dbPatient, error } = await supabase
            .from("pacientes")
            .select("id, nome, cpf, email, telefone, user_id")
            .eq("user_id", userId)
            .is("deleted_at", null)
            .maybeSingle();

          if (!error && dbPatient && !isCancelled) {
            setSelectedPatient(dbPatient as SelectablePatient);
          }
        }
      } catch (err) {
        console.error("Erro ao buscar dados do paciente:", err);
      }
    }

    fetchAndSetPatient();

    return () => {
      isCancelled = true;
    };
  }, [isPatient, initialPatient, patients, user]);

  useEffect(() => {
    async function loadProcedimentos() {
      setIsLoadingProcedimentos(true);
      try {
        const supabase = getSupabaseClient();
        if (supabase) {
          const { data, error } = await supabase
            .from("procedimentos")
            .select("id, procedimento, categoria, descricao, duracao, valor")
            .order("categoria", { ascending: true })
            .order("procedimento", { ascending: true });
          
          if (!error && data && data.length > 0) {
            setProcedimentosList(data as Procedimento[]);
            return;
          }
        }
      } catch (err) {
        console.error("Erro ao carregar procedimentos:", err);
      } finally {
        setIsLoadingProcedimentos(false);
      }
    }
    loadProcedimentos();
  }, []);
  const [confirmedAppointment, setConfirmedAppointment] = useState<Appointment | null>(null);
  const [hasAddedToCalendar, setHasAddedToCalendar] = useState<boolean>(false);

  const selectedDurationMinutes = useMemo(() => {
    const matched = procedimentosList.find((p) => p.procedimento === procedimento);
    return getDurationInMinutes(matched?.duracao);
  }, [procedimento, procedimentosList]);

  const selectedDurationLabel = useMemo(() => {
    return formatDurationLabel(selectedDurationMinutes);
  }, [selectedDurationMinutes]);

  const selectedProcedureObj = useMemo(() => {
    return procedimentosList.find((p) => p.procedimento === procedimento);
  }, [procedimento, procedimentosList]);

  const procedurePrice = useMemo(() => {
    if (!selectedProcedureObj) return 0;
    return Number(selectedProcedureObj.valor || (selectedProcedureObj as any).preco || 0);
  }, [selectedProcedureObj]);

  const pixPayload = useMemo(() => {
    return generatePixPayload({
      pixKey: PIX_KEY,
      merchantName: "JULIANA VIEIRA",
      merchantCity: "SALVADOR",
      amount: procedurePrice,
    });
  }, [PIX_KEY, procedurePrice]);

  const pixQrCodeUrl = useMemo(() => {
    return `https://api.qrserver.com/v1/create-qr-code/?size=250x250&data=${encodeURIComponent(pixPayload)}`;
  }, [pixPayload]);

  const handleCopyPix = () => {
    navigator.clipboard.writeText(pixPayload);
    setCopiedPix(true);
    setTimeout(() => setCopiedPix(false), 2500);
  };

  const selectedEndTime = useMemo(() => {
    if (!selectedSlot) return "";
    return calculateEndTime(selectedSlot, selectedDurationMinutes);
  }, [selectedSlot, selectedDurationMinutes]);

  // Categorias extraídas dinamicamente dos procedimentos
  const categoriesList = useMemo(() => {
    if (procedimentosList.length === 0) return PROCEDIMENTO_CATEGORIES;
    const uniq = Array.from(new Set(procedimentosList.map((p) => p.categoria)));
    return uniq;
  }, [procedimentosList, PROCEDIMENTO_CATEGORIES]);

  // Revalidação imediata do slot selecionado se a duração do procedimento ou slots mudar
  useEffect(() => {
    if (!selectedSlot || slots.length === 0) return;

    const selectedIndex = slots.findIndex((s) => s.slot === selectedSlot);
    if (selectedIndex === -1) {
      setSelectedSlot(null);
      return;
    }

    if (slots[selectedIndex].isOccupied) {
      setSelectedSlot(null);
      toast({
        type: "error",
        title: "Horário Indisponível",
        description: "O horário selecionado não está mais disponível.",
      });
      return;
    }

    const requiredSlotsCount = Math.max(1, Math.ceil(selectedDurationMinutes / 30));

    // 1. Limite do expediente do dia
    if (selectedIndex + requiredSlotsCount > slots.length) {
      setSelectedSlot(null);
      toast({
        type: "error",
        title: "Horário Inválido",
        description: "A duração do novo procedimento excede o fim do expediente para o horário selecionado. Selecione um novo horário.",
      });
      return;
    }

    // 2. Slots consecutivos livres e verificação de continuidade
    let hasOverlap = false;
    for (let offset = 0; offset < requiredSlotsCount; offset++) {
      const checkIndex = selectedIndex + offset;
      if (checkIndex >= slots.length || slots[checkIndex].isOccupied) {
        hasOverlap = true;
        break;
      }
      if (offset > 0 && slots[checkIndex].slot !== slots[checkIndex - 1].endSlot) {
        hasOverlap = true;
        break;
      }
    }

    if (hasOverlap) {
      setSelectedSlot(null);
      toast({
        type: "error",
        title: "Horário Inválido",
        description: "Os horários consecutivos necessários para este procedimento não estão totalmente livres. Selecione um novo horário.",
      });
    }
  }, [selectedDurationMinutes, slots, selectedSlot]);

  const calendarUrl = useMemo(() => {
    if (!confirmedAppointment) return "";
    return generateGoogleCalendarTemplateUrl({
      patientName: confirmedAppointment.client_nome,
      patientEmail: confirmedAppointment.client_email || undefined,
      patientPhone: confirmedAppointment.client_telefone || undefined,
      procedimento: confirmedAppointment.procedimento,
      date: confirmedAppointment.data,
      startTime: confirmedAppointment.horario_inicio,
      endTime: confirmedAppointment.horario_fim,
      observacoes: confirmedAppointment.observacoes,
    });
  }, [confirmedAppointment]);

  const handleAddToCalendar = () => {
    setHasAddedToCalendar(true);
    if (calendarUrl) {
      window.open(calendarUrl, "_blank", "noopener,noreferrer");
    }
  };

  const handleSendWhatsApp = () => {
    if (!confirmedAppointment) return;
    const phoneDigits = confirmedAppointment.client_telefone ? confirmedAppointment.client_telefone.replace(/\D/g, "") : "";
    const formattedDate = confirmedAppointment.data.split("-").reverse().join("/");
    const formattedTimeRange = confirmedAppointment.horario_fim
      ? `${confirmedAppointment.horario_inicio} - ${confirmedAppointment.horario_fim}`
      : confirmedAppointment.horario_inicio;
    const detailsLines = [
      `Profissional: Juliana Sena`,
      `Telefone: (71) 98661-2878`,
      `E-mail: julianasevieira@gmail.com`,
      `Procedimento: ${confirmedAppointment.procedimento}`,
      `Data: ${formattedDate} às ${formattedTimeRange}`,
      `Local: Clínica Dra. Juliana Sena - Salvador/BA`,
      confirmedAppointment.observacoes ? `Observações: ${confirmedAppointment.observacoes}` : "",
    ]
      .filter(Boolean)
      .join("\n");
    const text = encodeURIComponent(
      `*Agendamento Confirmado!*\n\n${detailsLines}\n\nAdicionar ao Google Agenda:\n${calendarUrl}`
    );
    const waUrl = phoneDigits ? `https://wa.me/55${phoneDigits}?text=${text}` : `https://wa.me/?text=${text}`;
    window.open(waUrl, "_blank", "noopener,noreferrer");
  };

  const handleCloseSuccess = async () => {
    if (confirmedAppointment && !hasAddedToCalendar && confirmedAppointment.client_email) {
      try {
        await fetch("/api/send-confirmation", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            patientName: confirmedAppointment.client_nome,
            patientEmail: confirmedAppointment.client_email,
            date: confirmedAppointment.data,
            startTime: confirmedAppointment.horario_inicio,
            endTime: confirmedAppointment.horario_fim,
            procedimento: confirmedAppointment.procedimento,
            observacoes: confirmedAppointment.observacoes,
          }),
        });
      } catch (err) {
        console.error("Erro ao enviar e-mail de contingência:", err);
      }
    }
    onSuccess();
    onClose();
  };

  const scheduleInfo = useMemo(() => {
    return selectedDate ? getDayScheduleDescription(selectedDate, isAdminOrProfessional) : null;
  }, [selectedDate, isAdminOrProfessional]);

  // Garante que o scroll comece no topo ao abrir o modal
  useEffect(() => {
    scrollContainerRef.current?.scrollTo({ top: 0, behavior: "instant" });
  }, []);

  // Fecha o dropdown se o usuário clicar fora
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsPatientDropdownOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, []);

  // 1. CARREGAMENTO REAL DE PACIENTES DO SUPABASE (Sem dados mockados)
  useEffect(() => {
    let isMounted = true;

    async function fetchPatientsFromSupabase() {
      setIsLoadingPatients(true);
      try {
        const supabase = getSupabaseClient();
        if (supabase) {
          const { data, error } = await supabase
            .from("pacientes")
            .select("id, nome, cpf, email, telefone")
            .is("deleted_at", null)
            .order("nome", { ascending: true });

          if (!error && data && isMounted) {
            setPatients(data as PatientSummary[]);
            return;
          }
        }

        // Fallback seguro via Server Action
        const res = await getActivePatientsForSchedulingAction();
        if (isMounted) {
          if (res.success && res.data) {
            setPatients(res.data);
          } else {
            setPatients([]);
          }
        }
      } catch (err) {
        console.error("Erro ao consultar pacientes no Supabase:", err);
        if (isMounted) setPatients([]);
      } finally {
        if (isMounted) setIsLoadingPatients(false);
      }
    }

    fetchPatientsFromSupabase();

    return () => {
      isMounted = false;
    };
  }, []);

  // 2. CARREGAMENTO DE SLOTS DA GRADE
  useEffect(() => {
    let isMounted = true;
    async function loadSlots() {
      if (!selectedDate) return;
      setIsLoadingSlots(true);
      setErrorMsg(null);
      try {
        const res = await getTimeSlotsForDateAction(selectedDate);
        if (isMounted) {
          if (res.success && res.data) {
            const loadedSlots = res.data;
            setSlots(loadedSlots);
            setSlotsEmptyMessage(
              loadedSlots.length === 0 ? res.message || null : null
            );

            // Mantém horário se ainda existir na grade e estiver disponível
            setSelectedSlot((prev) => {
              if (!prev) return null;
              const currentSlotObj = loadedSlots.find((s) => s.slot === prev);
              return currentSlotObj && !currentSlotObj.isOccupied ? prev : null;
            });
          } else {
            setSlots([]);
            setSlotsEmptyMessage(res.message || null);
            if (res.message) {
              setErrorMsg(res.message);
            }
          }
        }
      } catch (err) {
        console.error(err);
      } finally {
        if (isMounted) setIsLoadingSlots(false);
      }
    }

    loadSlots();

    return () => {
      isMounted = false;
    };
  }, [selectedDate]);

  // Sincronização manual sob demanda com o Google Calendar e atualização dos slots livres
  const [isSyncingCalendar, setIsSyncingCalendar] = useState(false);

  const handleSyncGoogleCalendar = async () => {
    if (!selectedDate) {
      toast({
        type: "error",
        title: "Selecione uma data",
        description: "Escolha uma data para sincronizar os horários com o Google Calendar.",
      });
      return;
    }

    setIsSyncingCalendar(true);
    try {
      const res = await syncAndRefreshSlotsAction(selectedDate);
      setCalendarRefreshTrigger((n) => n + 1);
      if (res.success && res.data) {
        setSlots(res.data);
        setSlotsEmptyMessage(
          res.data.length === 0 ? res.message || null : null
        );
        // Desmarca slot selecionado caso tenha sido ocupado após sincronização
        setSelectedSlot((prev) => {
          if (!prev) return null;
          const found = res.data?.find((s) => s.slot === prev);
          return found && !found.isOccupied ? prev : null;
        });
        toast({
          type: "success",
          title: "Google Calendar Sincronizado",
          description: "Horários atualizados com base nos eventos da agenda e agendamentos.",
        });
      } else {
        const fallback = await getTimeSlotsForDateAction(selectedDate, {
          bypassCache: true,
        });
        if (fallback.success && fallback.data) {
          setSlots(fallback.data);
          setSlotsEmptyMessage(
            fallback.data.length === 0 ? fallback.message || null : null
          );
        }
        toast({
          type: "info",
          title: "Horários Recarregados",
          description: res.message || "Grade de horários atualizada com sucesso.",
        });
      }
    } catch (err: any) {
      console.error("Erro na sincronização:", err);
      toast({
        type: "error",
        title: "Falha na sincronização",
        description: "Não foi possível sincronizar no momento. Tente novamente.",
      });
    } finally {
      setIsSyncingCalendar(false);
    }
  };

  // 3. BUSCA DINÂMICA E RESPONSIVA DE PACIENTES
  const filteredPatients = useMemo(() => {
    if (!patientSearch.trim()) return patients.slice(0, 8);
    const q = patientSearch.toLowerCase().trim();
    const digitsOnly = q.replace(/\D/g, "");

    return patients.filter((p) => {
      const nomeMatch = p.nome ? p.nome.toLowerCase().includes(q) : false;
      const emailMatch = p.email ? p.email.toLowerCase().includes(q) : false;
      const cpfRaw = p.cpf ? p.cpf.toLowerCase() : "";
      const cpfDigits = p.cpf ? p.cpf.replace(/\D/g, "") : "";
      const cpfMatch = cpfRaw.includes(q) || (digitsOnly.length > 0 && cpfDigits.includes(digitsOnly));
      const telDigits = p.telefone ? p.telefone.replace(/\D/g, "") : "";
      const telMatch = (p.telefone && p.telefone.includes(q)) || (digitsOnly.length > 0 && telDigits.includes(digitsOnly));

      return nomeMatch || emailMatch || cpfMatch || telMatch;
    });
  }, [patientSearch, patients]);

  // 4. SUBMISSÃO DO AGENDAMENTO (Execução após aceitação da política)
  const executeSubmit = async () => {
    setIsSubmitting(true);
    setErrorMsg(null);
    try {
      let uploadedReceiptUrl: string | null = null;

      // Upload autenticado do comprovante no bucket privado (armazena apenas o path relativo)
      if (receiptFile && selectedPatient?.id) {
        setIsUploadingReceipt(true);
        const fileToUpload = await compressReceiptFile(receiptFile, {
          maxWidth: 1200,
          quality: 0.80,
        });
        const formData = new FormData();
        formData.append("file", fileToUpload);
        formData.append("bucket", "comprovantes-pagamento");
        formData.append("clientId", selectedPatient.id);

        const uploadRes = await fetch("/api/clinical/attachments", {
          method: "POST",
          body: formData,
          credentials: "same-origin",
        });
        const uploadPayload = await uploadRes.json().catch(() => null);
        if (uploadRes.ok && uploadPayload?.success) {
          uploadedReceiptUrl =
            (typeof uploadPayload.path === "string" && uploadPayload.path.trim()) ||
            (typeof uploadPayload.url === "string" && uploadPayload.url.trim()) ||
            null;
        } else {
          console.error(
            "Erro no upload do comprovante:",
            uploadPayload?.message || "Falha ao enviar comprovante."
          );
        }
        setIsUploadingReceipt(false);
      }

      const isValidUUID = (id: string | undefined) => {
        return !!(id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id));
      };

      const matchedProc = procedimentosList.find((p) => p.procedimento === procedimento);
      const safeProcedimentoId = isValidUUID(matchedProc?.id) ? matchedProc?.id : undefined;

      const payload: AppointmentInput = {
        client_id: selectedPatient!.id,
        client_nome: selectedPatient!.nome,
        client_email: selectedPatient!.email || undefined,
        client_telefone: selectedPatient!.telefone || undefined,
        data: selectedDate,
        horario_inicio: selectedSlot!,
        horario_fim: selectedEndTime,
        procedimento: procedimento.trim(),
        procedimento_id: safeProcedimentoId,
        observacoes: observacoes.trim() || undefined,
        sync_google: true,
        status_pagamento: receiptFile ? "Em Análise" : "Pendente",
        metodo_pagamento: "pix_manual",
        comprovante_url: uploadedReceiptUrl,
      } as any;

      const res = await createAppointmentAction(payload);

      if (res.success && res.data) {
        setConfirmedAppointment(res.data);
        toast({
          type: "success",
          title: "Consulta Agendada com Sucesso!",
          description: `Horário ${res.data.horario_inicio} reservado para ${res.data.client_nome}.`,
        });
      } else {
        setErrorMsg(res.message || "Não foi possível concluir o agendamento.");
      }
    } catch (err) {
      console.error(err);
      setErrorMsg("Ocorreu um erro interno de conexão ao salvar o agendamento.");
    } finally {
      setIsSubmitting(false);
      setIsUploadingReceipt(false);
    }
  };

  // Validação dos campos antes de exibir o Modal de Política
  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!selectedPatient || !selectedPatient.id) {
      setErrorMsg("Selecione um paciente cadastrado para o agendamento.");
      scrollContainerRef.current?.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }

    if (!selectedDate) {
      setErrorMsg("Selecione a data da consulta.");
      return;
    }

    // Validação de antecedência mínima de 2 dias corridos apenas para pacientes
    if (isPatient) {
      const minAllowedDate = getMinSelectableAppointmentDateString();
      if (selectedDate < minAllowedDate) {
        setErrorMsg("Os agendamentos por pacientes devem ser feitos com no mínimo 2 dias de antecedência.");
        return;
      }
    }

    if (!selectedSlot) {
      setErrorMsg("Selecione um dos horários disponíveis na grade.");
      return;
    }

    // Valida contra a grade dinâmica carregada (respeita feriados, bloqueios e liberações excepcionais)
    const chosenSlot = slots.find((s) => s.slot === selectedSlot);
    if (!chosenSlot || chosenSlot.isOccupied) {
      setErrorMsg(
        "O horário selecionado não está mais disponível nesta data. Atualize a grade ou escolha outro horário."
      );
      return;
    }

    if (!procedimento.trim()) {
      setErrorMsg("Informe o procedimento ou especialidade da consulta.");
      return;
    }

    // Validações bem-sucedidas: exibe o modal da política jurídica de cancelamento
    setAcceptedPolicy(false);
    setShowPolicyModal(true);
  };

  if (confirmedAppointment) {
    const formattedDate = confirmedAppointment.data.split("-").reverse().join("/");
    return (
      <div className="relative w-full max-w-lg bg-white dark:bg-slate-900 rounded-t-3xl sm:rounded-3xl border border-slate-200/90 dark:border-slate-800 shadow-2xl overflow-hidden my-auto flex flex-col p-6 text-center max-h-[92dvh] sm:max-h-[85dvh]">
        {/* Handle indicador para Bottom Sheet no Mobile Vertical */}
        <div className="sm:hidden w-12 h-1.5 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto -mt-2 mb-3 shrink-0" />

        <div className="w-14 h-14 bg-teal-100 dark:bg-teal-950/60 text-teal-600 dark:text-teal-400 rounded-full flex items-center justify-center mx-auto mb-4 shadow-2xs">
          <CalendarCheck2 className="w-7 h-7" />
        </div>
        <h3 className="text-lg font-bold text-slate-900 dark:text-white mb-1">
          Agendamento Confirmado!
        </h3>
        <p className="text-xs text-slate-500 dark:text-slate-400 mb-5">
          Olá, <strong>{confirmedAppointment.client_nome}</strong>! Sua consulta foi registrada com sucesso.
        </p>

        <div className="bg-slate-50 dark:bg-slate-800/60 rounded-2xl p-4 text-left text-xs space-y-2 mb-6 border border-slate-200/80 dark:border-slate-700/80 shadow-2xs">
          <p className="text-slate-700 dark:text-slate-300">
            <strong>Procedimento:</strong> {confirmedAppointment.procedimento}
          </p>
          <p className="text-slate-700 dark:text-slate-300">
            <strong>Data:</strong> {formattedDate} às {confirmedAppointment.horario_inicio} - {confirmedAppointment.horario_fim}
          </p>
          {confirmedAppointment.observacoes && (
            <p className="text-slate-700 dark:text-slate-300">
              <strong>Observações:</strong> {confirmedAppointment.observacoes}
            </p>
          )}
        </div>

        <div className="space-y-2.5">
          <button
            type="button"
            onClick={handleAddToCalendar}
            className="w-full flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-bold text-white bg-teal-600 hover:bg-teal-700 rounded-full shadow-xs hover:shadow transition-all cursor-pointer md-state-layer"
          >
            📅 Adicionar ao Google Agenda
          </button>
          
          <button
            type="button"
            onClick={handleSendWhatsApp}
            className="w-full flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 border border-emerald-200 dark:border-emerald-800 rounded-full transition-all cursor-pointer md-state-layer"
          >
            📲 Enviar detalhes para meu WhatsApp
          </button>

          <button
            type="button"
            onClick={handleCloseSuccess}
            className="w-full py-2.5 text-xs font-semibold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-full transition-colors cursor-pointer md-state-layer"
          >
            Concluir
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="relative w-full max-w-2xl bg-white dark:bg-slate-900 rounded-t-3xl sm:rounded-3xl landscape:rounded-3xl border border-slate-200/90 dark:border-slate-800 shadow-2xl overflow-hidden max-h-[92dvh] sm:max-h-[85dvh] landscape:max-h-[85dvh] flex flex-col transition-all">
      {/* Handle indicador para Bottom Sheet no Mobile Vertical */}
      <div className="sm:hidden landscape:hidden w-12 h-1.5 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto my-2 shrink-0" />

      {/* Header Fixo do Modal */}
      <div className="shrink-0 flex items-center justify-between px-4 sm:px-6 py-3.5 sm:py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/95 dark:bg-slate-800/95 backdrop-blur-xs z-20">
        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
          <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-2xl bg-teal-600 text-white flex items-center justify-center shadow-xs shrink-0">
            <CalendarCheck2 className="w-4 h-4 sm:w-5 sm:h-5" />
          </div>
          <div className="truncate">
            <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white leading-tight truncate">
              Novo Agendamento de Consulta
            </h3>
            <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 truncate">
              Dra. Juliana Sena • Gestão de Horários & Consultas
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-2 rounded-full text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0 ml-2 md-state-layer"
          aria-label="Fechar modal"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Formulário com Container Interno de Rolagem Vertical e Rodapé Fixo */}
      <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0 overflow-hidden">
        {/* Mensagem de Erro Geral */}
        {errorMsg && (
          <div className="shrink-0 mx-4 sm:mx-6 mt-3 p-3 rounded-xl bg-error-container border border-error text-xs text-on-error-container flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-error shrink-0" />
            <span className="flex-1">{errorMsg}</span>
          </div>
        )}

        {/* Corpo Rolável do Formulário */}
        <div
          ref={scrollContainerRef}
          className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4 sm:space-y-5 overscroll-contain"
        >
          {/* 1. SELEÇÃO DE PACIENTE (GARANTIDO NO TOPO PARA MOBILE E DESKTOP) */}
          {!isPatient && (
            <div className="space-y-1.5 relative" ref={dropdownRef}>
              <label className="text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center justify-between">
                <span className="flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-teal-600" />
                  <span>1. Paciente Cadastrado *</span>
                </span>
                {selectedPatient && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedPatient(null);
                      setPatientSearch("");
                      setIsPatientDropdownOpen(true);
                    }}
                    className="inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-full text-xs font-semibold leading-none bg-primary-container text-on-primary-container hover:bg-primary-container/80 active:scale-[0.98] transition-all cursor-pointer shadow-xs md-state-layer shrink-0 whitespace-nowrap"
                  >
                    Alterar paciente
                  </button>
                )}
              </label>

              {selectedPatient ? (
                <div className="flex items-center justify-between p-3 rounded-xl border border-teal-500/40 bg-teal-50/50 dark:bg-teal-950/30 text-slate-900 dark:text-slate-100">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-lg bg-teal-600 text-white font-bold flex items-center justify-center text-xs shadow-2xs shrink-0">
                      {selectedPatient.nome ? selectedPatient.nome.charAt(0).toUpperCase() : "P"}
                    </div>
                    <div className="truncate">
                      <h4 className="text-xs font-bold text-slate-900 dark:text-white truncate">
                        {selectedPatient.nome}
                      </h4>
                      <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                        <span>CPF: {selectedPatient.cpf || "Não informado"}</span>
                        {selectedPatient.email && (
                          <>
                            <span>•</span>
                            <span className="truncate">{selectedPatient.email}</span>
                          </>
                        )}
                        {selectedPatient.telefone && (
                          <>
                            <span>•</span>
                            <span>{selectedPatient.telefone}</span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 text-[11px] font-semibold text-teal-700 dark:text-teal-300 bg-white dark:bg-slate-800 px-2.5 py-1 rounded-lg border border-teal-200 dark:border-teal-800 shrink-0 ml-2">
                    <UserCheck className="w-3.5 h-3.5 text-teal-600" />
                    <span>Selecionado</span>
                  </div>
                </div>
              ) : (
                <div className="relative">
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      placeholder="Buscar paciente por nome, CPF ou e-mail..."
                      value={patientSearch}
                      onChange={(e) => {
                        setPatientSearch(e.target.value);
                        setIsPatientDropdownOpen(true);
                      }}
                      onFocus={() => setIsPatientDropdownOpen(true)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          if (filteredPatients.length > 0) {
                            setSelectedPatient(filteredPatients[0]);
                            setIsPatientDropdownOpen(false);
                            setPatientSearch("");
                          }
                        }
                      }}
                      className="w-full pl-9 pr-9 py-2.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500 transition-all shadow-2xs"
                    />
                    {patientSearch && (
                      <button
                        type="button"
                        onClick={() => {
                          setPatientSearch("");
                          setIsPatientDropdownOpen(true);
                        }}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {isPatientDropdownOpen && (
                    <div className="absolute z-40 top-full left-0 right-0 mt-1 max-h-56 overflow-y-auto bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-2xl divide-y divide-slate-100 dark:divide-slate-800">
                      {isLoadingPatients ? (
                        <div className="p-4 text-center text-xs text-slate-500 dark:text-slate-400 flex items-center justify-center gap-2">
                          <div className="w-3.5 h-3.5 border-2 border-teal-600 border-t-transparent rounded-full animate-spin" />
                          <span>Carregando pacientes cadastrados...</span>
                        </div>
                      ) : filteredPatients.length === 0 ? (
                        <div className="p-4 text-center space-y-1.5">
                          <div className="w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-400 mx-auto flex items-center justify-center">
                            <UserX className="w-4 h-4" />
                          </div>
                          <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                            {patients.length === 0
                              ? "Nenhum paciente cadastrado encontrado."
                              : "Nenhum paciente encontrado para esta busca."}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
                            {patients.length === 0
                              ? "Cadastre o paciente na aba 'Pacientes' antes de agendar a consulta."
                              : "Verifique a digitação ou limpe a busca para ver a lista."}
                          </p>
                        </div>
                      ) : (
                        filteredPatients.map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => {
                              setSelectedPatient(p);
                              setIsPatientDropdownOpen(false);
                              setPatientSearch("");
                            }}
                            className="w-full text-left p-3 hover:bg-teal-50/70 dark:hover:bg-teal-950/40 flex items-center justify-between transition-colors cursor-pointer"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <div className="w-8 h-8 rounded-lg bg-teal-500/10 text-teal-600 dark:text-teal-400 font-bold text-xs flex items-center justify-center shrink-0">
                                {p.nome ? p.nome.charAt(0).toUpperCase() : "P"}
                              </div>
                              <div className="truncate">
                                <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                                  {p.nome}
                                </div>
                                <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                                  CPF: {p.cpf || "Sem CPF"} {p.email ? `• ${p.email}` : ""} {p.telefone ? `• ${p.telefone}` : ""}
                                </div>
                              </div>
                            </div>
                            <span className="text-[10px] text-teal-600 dark:text-teal-400 font-semibold px-2.5 py-1 rounded-lg bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 shrink-0 ml-2">
                              Selecionar
                            </span>
                          </button>
                        ))
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* 2. SELEÇÃO DE DATA E HORÁRIOS DISPONÍVEIS */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start pt-2 border-t border-slate-100 dark:border-slate-800">
            {/* Seletor Visual de Calendário */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center justify-between">
                <span className="flex items-center gap-1.5">
                  <CalendarIcon className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                  <span>2. Data do Atendimento *</span>
                </span>
                <div className="flex items-center gap-1.5">
                  {/* Botão de Sincronização do Calendário (Apenas Ícone) */}
                  <button
                    type="button"
                    onClick={handleSyncGoogleCalendar}
                    disabled={isSyncingCalendar || isLoadingSlots}
                    aria-label="Sincronizar Google Calendar"
                    title="Sincronizar Google Calendar e atualizar horários livres"
                    className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-teal-600 dark:text-slate-400 dark:hover:text-teal-400 bg-white dark:bg-slate-800 hover:bg-teal-50 dark:hover:bg-teal-950/40 transition-colors cursor-pointer shrink-0 disabled:opacity-50 disabled:cursor-not-allowed shadow-2xs"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isSyncingCalendar || isLoadingSlots ? "animate-spin text-teal-600 dark:text-teal-400" : ""}`} />
                  </button>
                  {scheduleInfo?.isOpen && (
                    <span className="text-[10px] font-semibold text-teal-600 dark:text-teal-400 bg-teal-50 dark:bg-teal-950/60 px-2 py-0.5 rounded-full border border-teal-200 dark:border-teal-800">
                      {scheduleInfo.dayName}
                    </span>
                  )}
                </div>
              </label>

              <AppointmentCalendarPicker
                selectedDate={selectedDate}
                onSelectDate={(d) => setSelectedDate(d)}
                minDate={minDate}
                isAdminOrProfessional={isAdminOrProfessional}
                refreshTrigger={calendarRefreshTrigger}
              />

              <div className="flex items-center justify-between text-[11px] px-1">
                <p className="text-slate-500 dark:text-slate-400">
                  Data selecionada:{" "}
                  <strong className="text-teal-600 dark:text-teal-400 font-bold">
                    {selectedDate ? selectedDate.split("-").reverse().join("/") : "Nenhuma"}
                  </strong>
                  {scheduleInfo?.dayName ? ` (${scheduleInfo.dayName})` : ""}
                </p>
              </div>
            </div>

            {/* Grade de Horários Disponíveis */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                  <span>3. Horários Disponíveis *</span>
                </div>
                {selectedSlot && (
                  <span className="text-[11px] font-bold text-teal-700 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/70 px-2.5 py-0.5 rounded-full border border-teal-300 dark:border-teal-700">
                    {selectedSlot} às {selectedEndTime} ({selectedDurationLabel})
                  </span>
                )}
              </label>

              <TimeSlotGrid
                slots={slots}
                selectedSlot={selectedSlot}
                onSelectSlot={(s) => setSelectedSlot(s)}
                isLoading={isLoadingSlots}
                dateStr={selectedDate}
                duracao={selectedDurationMinutes}
                isAdminOrProfessional={isAdminOrProfessional}
                emptyMessage={slotsEmptyMessage}
              />
            </div>
          </div>

          {/* 3. PROCEDIMENTO / ESPECIALIDADE & OBSERVAÇÕES */}
          <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="space-y-2">
              <label className="text-xs font-bold text-slate-700 dark:text-slate-200 block">
                4. Procedimento / Especialidade *
              </label>

              {/* Campo de Busca de Procedimentos MD4 */}
              <div className="relative">
                <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
                <input
                  type="text"
                  placeholder="Pesquise o procedimento desejado..."
                  value={procedimentoSearch}
                  onChange={(e) => setProcedimentoSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      const query = procedimentoSearch.toLowerCase().trim();
                      const filteredList = procedimentosList.filter((p) => {
                        const matchesSearch = p.procedimento.toLowerCase().includes(query) || p.categoria.toLowerCase().includes(query);
                        const matchesCategory = p.categoria === selectedCategoria;
                        return query ? matchesSearch : matchesCategory;
                      });
                      if (filteredList.length > 0) {
                        setProcedimento(filteredList[0].procedimento);
                      }
                    }
                  }}
                  className="w-full pl-9 pr-4 py-2 text-xs rounded-full border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500 transition-all shadow-2xs"
                />
              </div>

              {/* Abas de Categorias (Chips MD4) */}
              <div className="flex flex-wrap gap-1.5 py-1">
                {categoriesList.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => {
                      setSelectedCategoria(cat);
                      setProcedimentoSearch("");
                    }}
                    className={`text-[11px] px-3 py-1 rounded-full border transition-all cursor-pointer md-state-layer ${
                      selectedCategoria === cat && !procedimentoSearch
                        ? "bg-teal-700 dark:bg-teal-500 text-white dark:text-slate-950 border-teal-700 dark:border-teal-500 font-semibold shadow-2xs"
                        : "bg-slate-100/90 dark:bg-slate-800/80 text-slate-600 dark:text-slate-400 border-slate-200/80 dark:border-slate-700/80 hover:bg-slate-200/60 dark:hover:bg-slate-700"
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>

              {/* Lista Dinâmica de Procedimentos (Cards MD4) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-2 gap-2 max-h-52 sm:max-h-60 overflow-y-auto pr-1 overscroll-contain scroll-smooth">
                {isLoadingProcedimentos ? (
                  <div className="col-span-full py-4 text-center text-xs text-slate-400">
                    <div className="w-4 h-4 border-2 border-teal-600 border-t-transparent rounded-full animate-spin mx-auto mb-1.5" />
                    <span>Carregando procedimentos...</span>
                  </div>
                ) : (() => {
                  const query = procedimentoSearch.toLowerCase().trim();
                  const filteredList = procedimentosList.filter((p) => {
                    const matchesSearch = p.procedimento.toLowerCase().includes(query) || p.categoria.toLowerCase().includes(query);
                    const matchesCategory = p.categoria === selectedCategoria;
                    return query ? matchesSearch : matchesCategory;
                  });

                  if (filteredList.length === 0) {
                    return (
                      <div className="col-span-full py-4 text-center text-xs text-slate-500">
                        Nenhum procedimento encontrado.
                      </div>
                    );
                  }

                  return filteredList.map((p) => {
                    const isSelected = procedimento === p.procedimento;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setProcedimento(p.procedimento)}
                        className={`w-full text-left p-3 sm:p-3.5 rounded-2xl transition-all duration-200 border flex flex-col justify-between cursor-pointer md-state-layer ${
                          isSelected
                            ? "border-teal-600 dark:border-teal-400 bg-teal-50/60 dark:bg-teal-950/40 ring-2 ring-teal-500/20 dark:ring-teal-400/20 shadow-xs"
                            : "bg-white dark:bg-slate-900/60 border-slate-200 dark:border-slate-800 hover:border-teal-500/60 dark:hover:border-teal-500 shadow-2xs"
                        }`}
                      >
                        <div className="text-xs font-semibold truncate w-full text-slate-800 dark:text-slate-100 leading-snug">
                          {p.procedimento}
                        </div>
                        <div className="flex items-center justify-between mt-1.5 text-[10px] text-slate-500 dark:text-slate-400 w-full gap-2">
                          <span className="truncate">
                            Duração:{" "}
                            <strong className="font-semibold text-slate-700 dark:text-slate-200">
                              {p.duracao}h
                            </strong>
                          </span>
                          <span className="font-bold text-teal-700 dark:text-teal-400 shrink-0">
                            R$ {Number(p.valor).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
                          </span>
                        </div>
                      </button>
                    );
                  });
                })()}
              </div>

              {/* Campo Selecionado / Customizado */}
              <div className="space-y-2 pt-1">
                <span className="text-[10px] text-slate-500 dark:text-slate-400 block font-semibold">Procedimento Selecionado:</span>
                {(() => {
                  const matched = procedimentosList.find((p) => p.procedimento === procedimento);
                  if (matched) {
                    return (
                      <div className="p-3.5 rounded-2xl border border-teal-600/30 dark:border-teal-500/30 bg-teal-50/60 dark:bg-teal-950/30 flex items-center justify-between gap-3 shadow-2xs">
                        <div className="truncate">
                          <h4 className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">
                            {matched.procedimento}
                          </h4>
                          <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                            Duração: <strong className="font-semibold text-slate-700 dark:text-slate-300">{matched.duracao}h</strong>
                          </p>
                        </div>
                        <div className="text-right shrink-0">
                          <span className="text-xs font-bold text-teal-700 dark:text-teal-400">
                            R$ {Number(matched.valor).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
                          </span>
                        </div>
                      </div>
                    );
                  }
                  return (
                    <input
                      type="text"
                      required
                      readOnly
                      value={procedimento}
                      placeholder="Selecione um dos procedimentos listados acima"
                      className="w-full px-4 py-2 text-xs rounded-full border border-slate-200 dark:border-slate-700 bg-slate-100/50 dark:bg-slate-800/50 text-slate-900 dark:text-slate-100 focus:outline-none font-semibold text-teal-700 dark:text-teal-300 cursor-not-allowed select-none"
                    />
                  );
                })()}
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700 dark:text-slate-200">
                Observações Clínicas (Opcional)
              </label>
              <textarea
                rows={2}
                placeholder="Ex: Trazer exames recentes de sangue; queixa de dor lombar..."
                value={observacoes}
                onChange={(e) => setObservacoes(e.target.value)}
                className="w-full px-3.5 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500 resize-none"
              />
            </div>

            <div className="space-y-2 pt-2">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-bold text-on-surface flex items-center gap-1.5">
                  <Paperclip className="w-3.5 h-3.5 text-primary" />
                  <span>
                    {isAdmin
                      ? "Anexar Exames / Documentos em PDF (Opcional)"
                      : "Anexar Exames e/ou Fotos da Região (Opcional)"}
                  </span>
                </label>
                <span className="text-[10px] text-on-surface-variant font-medium">
                  {isAdmin ? "Apenas PDF (até 10MB por arquivo)" : "PDF, PNG ou JPG (até 10MB por arquivo)"}
                </span>
              </div>

              {isAdmin && (
                <div className="p-2.5 rounded-md-lg bg-surface-container border border-outline-variant text-on-surface-variant text-[11px] flex items-center gap-2">
                  <Lock className="w-3.5 h-3.5 shrink-0 text-on-surface-variant" />
                  <span>
                    O envio de fotos clínicas ou da região tratada é restrito ao profissional de saúde.
                  </span>
                </div>
              )}

              <label className="flex flex-col items-center justify-center p-4 border border-dashed border-outline rounded-md-2xl bg-surface-container hover:bg-surface-container-high transition-all cursor-pointer min-h-[44px]">
                <UploadCloud className="w-6 h-6 text-primary mb-1.5" />
                <span className="text-xs font-semibold text-on-surface">
                  {isAdmin ? "Clique para adicionar exames em PDF" : "Clique para adicionar fotos ou exames"}
                </span>
                <span className="text-[10px] text-on-surface-variant mt-0.5">
                  Selecione um ou vários arquivos
                </span>
                <input
                  type="file"
                  multiple
                  accept={isAdmin ? ".pdf,application/pdf" : ".pdf,image/png,image/jpeg,image/jpg"}
                  className="hidden"
                  onChange={handleAddFiles}
                />
              </label>

              {clinicalFiles.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  {clinicalFiles.map((file, idx) => (
                    <div
                      key={idx}
                      className="flex items-center justify-between p-2 rounded-md-lg bg-surface-container border border-outline-variant text-xs min-h-[44px]"
                    >
                      <div className="flex items-center gap-2 truncate">
                        {file.type.startsWith("image/") ? (
                          <ImageIcon className="w-4 h-4 text-secondary shrink-0" />
                        ) : (
                          <FileText className="w-4 h-4 text-tertiary shrink-0" />
                        )}
                        <span className="truncate font-medium text-on-surface">
                          {file.name}
                        </span>
                        <span className="text-[10px] text-on-surface-variant shrink-0">
                          ({(file.size / (1024 * 1024)).toFixed(1)} MB)
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveFile(idx)}
                        className="text-on-surface-variant hover:text-error p-1.5 rounded-md-sm transition-colors cursor-pointer min-h-[36px] min-w-[36px] flex items-center justify-center"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Rodapé Fixo com Ações */}
        <div className="shrink-0 flex items-center justify-end gap-2.5 px-4 sm:px-6 py-3 border-t border-slate-100 dark:border-slate-800 bg-slate-50/95 dark:bg-slate-800/95 backdrop-blur-xs z-10">
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="px-5 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-full transition-colors cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={isSubmitting}
            className="inline-flex items-center justify-center gap-2 py-2.5 px-6 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 dark:bg-teal-500 dark:hover:bg-teal-400 rounded-full shadow-xs hover:shadow transition-all disabled:opacity-50 cursor-pointer active:scale-[0.98] md-state-layer"
          >
            {isSubmitting ? (
              <>
                <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                <span>Agendando...</span>
              </>
            ) : (
              <>
                <Check className="w-4 h-4 shrink-0" />
                <span>Confirmar Agendamento</span>
              </>
            )}
          </button>
        </div>
      </form>

      {/* MODAL DE POLÍTICA JURÍDICA DE RESERVA E CANCELAMENTO */}
      {showPolicyModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 rounded-3xl max-w-lg w-full p-4 sm:p-6 shadow-2xl border border-slate-200 dark:border-slate-800 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 flex items-center justify-center text-teal-600 dark:text-teal-400 shrink-0">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                  Política de Confirmação e Cancelamento
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  Dra. Juliana Sena • Termos de Reserva de Agenda
                </p>
              </div>
            </div>

            <div className="bg-slate-50 dark:bg-slate-800/60 rounded-2xl p-3.5 sm:p-4 text-xs text-slate-700 dark:text-slate-300 space-y-3 leading-relaxed border border-slate-200/80 dark:border-slate-700 max-h-52 sm:max-h-64 overflow-y-auto">
              <p>
                <strong>1. Garantia da Reserva:</strong> O agendamento é concluído em caráter preliminar. Para confirmação definitiva do horário, o pagamento deve ser realizado em até <strong>24 horas</strong>, com o devido envio do comprovante. Após esse prazo sem compensação, o horário retornará à grade pública.
              </p>
              <p>
                <strong>2. Solicitação de Cancelamento:</strong> Cancelamentos ou reagendamentos devem ser solicitados diretamente com a clínica via telefone ou WhatsApp oficial.
              </p>
              <p>
                <strong>3. Reembolso Integral (Antecedência &ge; 24h):</strong> Cancelamentos comunicados com antecedência igual ou superior a 24 horas do horário agendado terão reembolso de <strong>100% do valor pago</strong>.
              </p>
              <p>
                <strong>4. Reembolso Parcial (Antecedência &lt; 24h):</strong> Em caso de cancelamento com menos de 24 horas de antecedência ou ausência injustificada, será aplicado reembolso de <strong>50% do valor pago</strong> para cobertura de reserva e custos operacionais exclusivos do horário.
              </p>
            </div>

            {/* FORMAS DE PAGAMENTO PARA GARANTIA DO HORÁRIO (QR CODE + CHAVE + COMPROVANTE) */}
            <div className="space-y-3 p-3.5 rounded-2xl bg-teal-50/50 dark:bg-slate-800/60 border border-teal-200/80 dark:border-slate-700 overflow-hidden">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-teal-900 dark:text-teal-200 flex items-center gap-1.5 truncate">
                  <QrCode className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />
                  Garantia via PIX (Sinal)
                </span>
                <span className="text-[10px] font-semibold bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-300 px-2 py-0.5 rounded-full border border-teal-200/60 dark:border-teal-800 shrink-0">
                  {procedurePrice > 0
                    ? `R$ ${procedurePrice.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                    : "Chave CNPJ / Telefone"}
                </span>
              </div>

              {/* Moldura branca do QR Code */}
              <div className="relative w-full rounded-2xl border border-emerald-100 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 box-border">
                
                <div className="flex flex-col md:flex-row items-center md:items-stretch gap-4 w-full">
                  {/* QR Code */}
                  <div className="shrink-0">
                    <div className="w-20 h-20 md:w-24 md:h-24 shrink-0 rounded-xl border border-emerald-100 dark:border-teal-800 flex items-center justify-center p-1 bg-white">
                      <img
                        src={pixQrCodeUrl}
                        alt="QR Code Pix"
                        className="w-full h-full object-contain"
                      />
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
                  onClick={handleCopyPix}
                  className="mt-3 md:mt-0 w-full md:w-auto md:absolute md:top-3.5 md:right-3.5 inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-full text-xs font-semibold leading-none bg-primary-container text-on-primary-container hover:bg-primary-container/80 active:scale-[0.98] transition-all cursor-pointer shadow-xs md-state-layer shrink-0 whitespace-nowrap"
                >
                  {copiedPix ? (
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

              {/* ANEXO DE COMPROVANTE PIX (OPCIONAL) */}
              <div className="bg-white dark:bg-slate-900 p-3 rounded-xl border border-dashed border-teal-200 dark:border-slate-700 space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                    <FileText className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                    Anexar Comprovante PIX (Opcional)
                  </label>
                  {receiptFile && (
                    <span className="text-[10px] font-medium text-emerald-600 dark:text-emerald-400 flex items-center gap-1 bg-emerald-50 dark:bg-emerald-950/50 px-2 py-0.5 rounded-full border border-emerald-200 dark:border-emerald-800">
                      <CheckCircle2 className="w-3 h-3" />
                      Anexado
                    </span>
                  )}
                </div>

                {isCompressingReceipt ? (
                  <div className="flex items-center justify-center gap-2 p-3 rounded-lg bg-teal-50 dark:bg-slate-800 border border-teal-200 dark:border-teal-800 text-teal-800 dark:text-teal-200 text-xs font-semibold animate-pulse">
                    <Loader2 className="w-4 h-4 animate-spin text-teal-600 dark:text-teal-400" />
                    <span>Otimizando comprovante...</span>
                  </div>
                ) : receiptFile ? (
                  <div className="flex items-center justify-between bg-teal-50/60 dark:bg-slate-800/80 p-2 px-3 rounded-lg border border-teal-200/80 dark:border-slate-700 text-xs">
                    <div className="flex items-center gap-2 truncate pr-2">
                      <FileText className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />
                      <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                        {receiptFile.name}
                      </span>
                      <span className="text-[10px] text-slate-500 dark:text-slate-400 shrink-0">
                        ({(receiptFile.size / 1024).toFixed(0)} KB)
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setReceiptFile(null)}
                      className="p-1 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-md text-slate-500 hover:text-rose-600 dark:hover:text-rose-400 transition-colors cursor-pointer"
                      title="Remover arquivo"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                ) : (
                  <label className="flex items-center justify-center gap-2 p-2 rounded-lg bg-slate-50 hover:bg-teal-50/50 dark:bg-slate-800/50 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-xs font-medium cursor-pointer transition-colors">
                    <Upload className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                    <span>Clique para selecionar o comprovante (.png, .jpg, .pdf)</span>
                    <input
                      type="file"
                      accept="image/*,application/pdf"
                      disabled={isCompressingReceipt || isUploadingReceipt}
                      onChange={async (e) => {
                        if (e.target.files && e.target.files[0]) {
                          const originalFile = e.target.files[0];
                          const check = validateFileSize(originalFile);
                          if (!check.valid) {
                            toast({
                              type: "error",
                              title: "Comprovante muito grande",
                              description: check.error,
                            });
                            e.target.value = "";
                            return;
                          }
                          setIsCompressingReceipt(true);
                          try {
                            const compressed = await compressReceiptFile(originalFile, {
                              maxWidth: 1200,
                              quality: 0.80,
                            });
                            setReceiptFile(compressed);
                          } catch (err) {
                            console.warn("Falha na compressão do comprovante:", err);
                            setReceiptFile(originalFile);
                          } finally {
                            setIsCompressingReceipt(false);
                          }
                        }
                      }}
                      className="hidden"
                    />
                  </label>
                )}
              </div>

              {/* OPÇÃO CARTÃO DE CRÉDITO - INFINITEPAY */}
              <div className="pt-1.5 border-t border-teal-100 dark:border-slate-700/60">
                <button
                  type="button"
                  disabled={isGeneratingCheckout}
                  onClick={async () => {
                    let targetId = confirmedAppointment?.id;
                    if (!targetId) {
                      setIsSubmitting(true);
                      try {
                        const matchedProc = procedimentosList.find((p) => p.procedimento === procedimento);
                        const safeProcedimentoId = matchedProc?.id;
                        const payload: AppointmentInput = {
                          client_id: selectedPatient!.id,
                          client_nome: selectedPatient!.nome,
                          client_email: selectedPatient!.email || undefined,
                          client_telefone: selectedPatient!.telefone || undefined,
                          data: selectedDate,
                          horario_inicio: selectedSlot!,
                          horario_fim: selectedEndTime,
                          procedimento: procedimento.trim(),
                          procedimento_id: safeProcedimentoId,
                          observacoes: observacoes.trim() || undefined,
                          sync_google: true,
                          status_pagamento: "Pendente",
                          metodo_pagamento: "infinitepay",
                        } as any;
                        const res = await createAppointmentAction(payload);
                        if (res.success && res.data) {
                          setConfirmedAppointment(res.data);
                          targetId = res.data.id;
                        } else {
                          toast({ type: "error", title: "Erro", description: res.message || "Não foi possível criar o agendamento." });
                          setIsSubmitting(false);
                          return;
                        }
                      } catch (err: any) {
                        toast({ type: "error", title: "Erro", description: "Falha ao criar agendamento para pagamento." });
                        setIsSubmitting(false);
                        return;
                      } finally {
                        setIsSubmitting(false);
                      }
                    }
                    if (targetId) {
                      await handlePayWithInfinitePay(targetId);
                    }
                  }}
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

            <label className="flex items-start gap-2.5 cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={acceptedPolicy}
                onChange={(e) => setAcceptedPolicy(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-teal-600 focus:ring-teal-500 cursor-pointer"
              />
              <span className="text-xs text-slate-600 dark:text-slate-300 select-none">
                Li e concordo com a política de confirmação, prazos e cancelamento da clínica.
              </span>
            </label>

            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setShowPolicyModal(false)}
                className="px-5 py-2.5 text-xs font-semibold text-slate-600 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 rounded-full transition-colors cursor-pointer"
              >
                Voltar
              </button>
              <button
                type="button"
                disabled={!acceptedPolicy || isSubmitting || isUploadingReceipt}
                onClick={async () => {
                  setShowPolicyModal(false);
                  await executeSubmit(); // Função que executa a chamada ao banco
                }}
                className="inline-flex items-center justify-center gap-2 py-2.5 px-6 bg-teal-700 hover:bg-teal-800 dark:bg-teal-500 dark:hover:bg-teal-400 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-semibold rounded-full transition-all shadow-xs hover:shadow cursor-pointer active:scale-[0.98] md-state-layer"
              >
                {isSubmitting || isUploadingReceipt ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>{isUploadingReceipt ? "Enviando comprovante..." : "Salvando..."}</span>
                  </>
                ) : (
                  <span>Concluir Agendamento</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function AppointmentFormModal({
  isOpen,
  onClose,
  onSuccess,
  initialPatient = null,
}: AppointmentFormModalProps) {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center landscape:items-center justify-center p-0 sm:p-4 landscape:p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto">
      <AppointmentFormModalContent
        key={initialPatient?.id || "new-appointment"}
        onClose={onClose}
        onSuccess={onSuccess}
        initialPatient={initialPatient}
      />
    </div>
  );
}
