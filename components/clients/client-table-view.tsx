"use client";

import React, { useState, useEffect, useCallback, useTransition } from "react";
import {
  Search,
  Plus,
  Filter,
  Eye,
  Edit2,
  Trash2,
  RotateCcw,
  UserCheck,
  ChevronLeft,
  ChevronRight,
  UserX,
  AlertCircle,
  Archive,
  RefreshCw,
  Lock,
  LogIn,
  Calendar,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  UserPlus,
  ClipboardCheck,
  Clock,
} from "lucide-react";
import {
  getClientsAction,
  getPendingAccountProfilesAction,
  restoreClientAction,
} from "@/actions/client-actions";
import {
  buildClientsListCacheKey,
  dedupeSessionRequest,
  getCachedClientsList,
  invalidateAppointmentsCache,
  invalidateClientsCache,
  setCachedClientsList,
} from "@/lib/cache/session-cache";
import { ClientFormModal } from "./client-form-modal";
import { ClientDetailsModal } from "./client-details-modal";
import { DeleteConfirmModal } from "./delete-confirm-modal";
import { AppointmentFormModal } from "@/components/appointments/appointment-form-modal";
import { useToast } from "@/components/ui/toast";
import { useAuth } from "@/components/auth/auth-context";
import { PatientAvatar } from "@/components/shared/patient-avatar";
import type {
  Client,
  ClientFilter,
  PaginatedResult,
  PendingAccountProfile,
} from "@/types/client";

const EMPTY_PAGINATED_CLIENTS: PaginatedResult<Client> = {
  data: [],
  total: 0,
  page: 1,
  pageSize: 10,
  totalPages: 1,
  hasMore: false,
};

export function ClientTableView() {
  const { toast } = useToast();
  const { user, isLoading: isAuthLoading, requireAuth, openAuthModal } = useAuth();
  const isAdmin = user?.role === "administrador";
  const roleScope = user?.id ? `${user.id}:${user.role}` : "anon";

  // Estados de dados e filtros
  const [isPending, startTransition] = useTransition();
  const [searchTerm, setSearchTerm] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<
    "todos" | "Ativo" | "Inativo" | "incompletos" | "excluidos"
  >("todos");
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [sortBy, setSortBy] = useState<"nome" | "created_at" | "idade" | "cidade">("nome");
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">("asc");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [incompleteCount, setIncompleteCount] = useState(0);
  const [pendingAccounts, setPendingAccounts] = useState<PendingAccountProfile[]>([]);
  const [paginatedData, setPaginatedData] = useState<PaginatedResult<Client>>(() => {
    const initialKey = buildClientsListCacheKey({
      roleScope,
      search: "",
      status: "todos",
      page: 1,
      pageSize: 10,
      sortBy: "nome",
      sortOrder: "asc",
    });
    return getCachedClientsList(initialKey) ?? EMPTY_PAGINATED_CLIENTS;
  });

  // Modais
  const [isFormModalOpen, setIsFormModalOpen] = useState(false);
  const [clientToEdit, setClientToEdit] = useState<Client | null>(null);
  const [prefillForCreate, setPrefillForCreate] = useState<{
    nome?: string;
    email?: string;
  } | null>(null);

  const [isDetailsModalOpen, setIsDetailsModalOpen] = useState(false);
  const [clientDetails, setClientDetails] = useState<Client | null>(null);

  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [clientToDelete, setClientToDelete] = useState<Client | null>(null);
  const [isPermanentDelete, setIsPermanentDelete] = useState(false);

  const [isScheduleModalOpen, setIsScheduleModalOpen] = useState(false);
  const [patientToSchedule, setPatientToSchedule] = useState<Client | null>(null);

  const isStaffUser =
    user?.role === "profissional" || user?.role === "administrador";
  const totalPendingCount = incompleteCount + pendingAccounts.length;

  // Debounce da busca
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchTerm);
      setCurrentPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  const loadPendingSummary = useCallback(async () => {
    if (isAuthLoading || !isStaffUser) {
      setIncompleteCount(0);
      setPendingAccounts([]);
      return;
    }

    try {
      const [incompleteRes, accountsRes] = await Promise.all([
        getClientsAction({ status: "incompletos", page: 1, pageSize: 1 }),
        getPendingAccountProfilesAction(),
      ]);

      if (incompleteRes.success && incompleteRes.data) {
        setIncompleteCount(incompleteRes.data.total);
      }
      if (accountsRes.success && accountsRes.data) {
        setPendingAccounts(accountsRes.data);
      }
    } catch {
      // Falha silenciosa no contador auxiliar
    }
  }, [isAuthLoading, isStaffUser]);

  // Carregar dados via Server Action com cache de sessão e invalidação após mutações
  const loadClients = useCallback(
    (options?: { forceRefresh?: boolean }) => {
      if (isAuthLoading) return;

      const forceRefresh = Boolean(options?.forceRefresh);
      const cacheKey = buildClientsListCacheKey({
        roleScope,
        search: debouncedSearch,
        status: statusFilter,
        page: currentPage,
        pageSize,
        sortBy,
        sortOrder,
      });

      if (forceRefresh) {
        invalidateClientsCache();
        void loadPendingSummary();
      } else {
        const cached = getCachedClientsList(cacheKey);
        if (cached) {
          setPaginatedData(cached);
          setLoadError(null);
          return;
        }
      }

      setLoadError(null);
      startTransition(async () => {
        try {
          const filters: Partial<ClientFilter> = {
            search: debouncedSearch,
            status: statusFilter,
            page: currentPage,
            pageSize,
            sortBy,
            sortOrder,
          };

          const res = await dedupeSessionRequest(
            `clients:${cacheKey}`,
            () => getClientsAction(filters)
          );

          if (res.success && res.data) {
            setCachedClientsList(cacheKey, res.data);
            setPaginatedData(res.data);
            if (statusFilter === "incompletos" && !debouncedSearch) {
              setIncompleteCount(res.data.total);
            }
            setLoadError(null);
          } else {
            const errMsg = res.message || "Não foi possível carregar a lista de pacientes.";
            setLoadError(errMsg);
            toast({
              type: "error",
              title: "Erro ao buscar pacientes",
              description: errMsg,
            });
          }
        } catch (error) {
          console.error(error);
          const errMsg =
            error instanceof Error
              ? error.message
              : "Falha ao sincronizar lista de pacientes.";
          setLoadError(errMsg);
          toast({
            type: "error",
            title: "Erro de conexão",
            description: errMsg,
          });
        }
      });
    },
    [
      isAuthLoading,
      roleScope,
      debouncedSearch,
      statusFilter,
      currentPage,
      pageSize,
      sortBy,
      sortOrder,
      toast,
      loadPendingSummary,
    ]
  );

  useEffect(() => {
    loadClients();
  }, [loadClients]);

  useEffect(() => {
    void loadPendingSummary();
  }, [loadPendingSummary]);

  // Alternância de ordenação
  const handleSort = (column: "nome" | "created_at" | "idade" | "cidade") => {
    if (sortBy === column) {
      setSortOrder((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortBy(column);
      setSortOrder("asc");
    }
    setCurrentPage(1);
  };

  // Ações de linha protegidas por autenticação
  const handleOpenCreate = () => {
    requireAuth(() => {
      setClientToEdit(null);
      setPrefillForCreate(null);
      setIsFormModalOpen(true);
    });
  };

  const handleOpenCreateFromPendingAccount = (account: PendingAccountProfile) => {
    requireAuth(() => {
      setClientToEdit(null);
      setPrefillForCreate({
        nome: account.nome,
        email: account.email,
      });
      setIsFormModalOpen(true);
    });
  };

  const handleOpenEdit = (client: Client) => {
    requireAuth(() => {
      setPrefillForCreate(null);
      setClientToEdit(client);
      setIsFormModalOpen(true);
    });
  };

  const handleOpenDetails = (client: Client) => {
    setClientDetails(client);
    setIsDetailsModalOpen(true);
  };

  const handleOpenSoftDelete = (client: Client) => {
    requireAuth(() => {
      setClientToDelete(client);
      setIsPermanentDelete(false);
      setIsDeleteModalOpen(true);
    });
  };

  const handleOpenPermanentDelete = (client: Client) => {
    requireAuth(() => {
      setClientToDelete(client);
      setIsPermanentDelete(true);
      setIsDeleteModalOpen(true);
    });
  };

  const handleRestore = async (client: Client) => {
    requireAuth(async () => {
      try {
        const res = await restoreClientAction(client.id);
        if (res.success) {
          toast({
            type: "success",
            title: "Paciente restaurado",
            description: `O cadastro de ${client.nome} voltou para a lista ativa.`,
          });
          loadClients({ forceRefresh: true });
        } else {
          toast({
            type: "error",
            title: "Erro ao restaurar",
            description: res.message,
          });
        }
      } catch (error) {
        toast({
          type: "error",
          title: "Erro interno",
          description: "Não foi possível restaurar o paciente.",
        });
      }
    });
  };

  return (
    <div className="space-y-4">
      {/* Banner de Modo Somente Leitura (apenas se não autenticado) */}
      {!user && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 px-4 bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-800/60 rounded-2xl text-xs text-amber-900 dark:text-amber-200">
          <div className="flex items-center gap-2.5">
            <div className="p-1.5 bg-amber-100 dark:bg-amber-900/60 rounded-lg text-amber-700 dark:text-amber-300">
              <Lock className="w-4 h-4" />
            </div>
            <div>
              <span className="font-semibold block sm:inline">Modo Somente Leitura: </span>
              <span className="text-amber-800/90 dark:text-amber-300/90">
                Faça login para cadastrar pacientes, editar prontuários ou efetuar exclusões lógicas.
              </span>
            </div>
          </div>
          <button
            onClick={() => openAuthModal("login")}
            className="inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-full text-xs font-semibold leading-none bg-primary text-on-primary hover:bg-primary/90 active:scale-[0.98] transition-all cursor-pointer shadow-xs md-state-layer shrink-0 whitespace-nowrap self-start sm:self-auto"
          >
            <LogIn className="w-3.5 h-3.5 shrink-0" />
            <span>Fazer Login</span>
          </button>
        </div>
      )}

      {/* Barra Superior com Busca e Filtros MD4 */}
      <div className="bg-white dark:bg-slate-900 p-4 sm:p-5 rounded-3xl border border-outline shadow-xs flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-4 w-full">
        {/* Campo de Busca em Tempo Real (MD4 Search Pill) */}
        <div className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2" />
          <input
            id="client-search-input"
            type="text"
            placeholder="Buscar por nome, CPF, e-mail ou cidade..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-10 pr-16 py-2.5 text-xs sm:text-sm rounded-full border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500 transition-all"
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

        {/* Filtro por Status e Botão de Ação */}
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Status Pills MD4 */}
          <div className="flex flex-wrap items-center gap-1 p-1 bg-surface-container rounded-md-2xl border border-outline-variant text-xs shadow-2xs">
            <button
              id="filter-all-btn"
              onClick={() => {
                setStatusFilter("todos");
                setCurrentPage(1);
              }}
              className={`min-h-[36px] px-3.5 py-1.5 rounded-full font-semibold transition-all cursor-pointer md-state-layer ${
                statusFilter === "todos"
                  ? "bg-primary text-on-primary shadow-xs"
                  : "text-on-surface-variant hover:text-on-surface"
              }`}
            >
              Todos
            </button>
            <button
              id="filter-active-btn"
              onClick={() => {
                setStatusFilter("Ativo");
                setCurrentPage(1);
              }}
              className={`min-h-[36px] px-3.5 py-1.5 rounded-full font-semibold transition-all cursor-pointer md-state-layer ${
                statusFilter === "Ativo"
                  ? "bg-primary text-on-primary shadow-xs"
                  : "text-on-surface-variant hover:text-on-surface"
              }`}
            >
              Ativos
            </button>
            <button
              id="filter-inactive-btn"
              onClick={() => {
                setStatusFilter("Inativo");
                setCurrentPage(1);
              }}
              className={`min-h-[36px] px-3.5 py-1.5 rounded-full font-semibold transition-all cursor-pointer md-state-layer ${
                statusFilter === "Inativo"
                  ? "bg-primary text-on-primary shadow-xs"
                  : "text-on-surface-variant hover:text-on-surface"
              }`}
            >
              Inativos
            </button>
            <button
              id="filter-incomplete-btn"
              onClick={() => {
                setStatusFilter("incompletos");
                setCurrentPage(1);
              }}
              className={`min-h-[36px] px-3.5 py-1.5 rounded-full font-semibold flex items-center gap-1.5 transition-all cursor-pointer md-state-layer ${
                statusFilter === "incompletos"
                  ? "bg-warning-container text-on-warning-container border border-warning/40 shadow-xs"
                  : "text-on-surface-variant hover:text-on-surface"
              }`}
            >
              <Clock className="w-3.5 h-3.5 shrink-0" />
              <span>Cadastro Incompleto</span>
              {totalPendingCount > 0 && (
                <span className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-bold bg-warning text-on-warning">
                  {totalPendingCount}
                </span>
              )}
            </button>
            <button
              id="filter-trash-btn"
              onClick={() => {
                setStatusFilter("excluidos");
                setCurrentPage(1);
              }}
              className={`min-h-[36px] px-3.5 py-1.5 rounded-full font-semibold flex items-center gap-1.5 transition-all cursor-pointer md-state-layer ${
                statusFilter === "excluidos"
                  ? "bg-error text-on-error shadow-xs"
                  : "text-on-surface-variant hover:text-on-surface"
              }`}
            >
              <Archive className="w-3.5 h-3.5" />
              <span>Lixeira</span>
            </button>
          </div>

          <button
            id="refresh-client-list-btn"
            onClick={() => loadClients({ forceRefresh: true })}
            disabled={isPending}
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center p-2.5 rounded-full border border-outline-variant hover:bg-surface-container text-on-surface-variant transition-colors cursor-pointer md-state-layer"
            title="Atualizar lista"
          >
            <RefreshCw className={`w-4 h-4 ${isPending ? "animate-spin text-primary" : ""}`} />
          </button>

          {/* Botão Novo Cadastro MD4 */}
          <button
            id="open-new-client-btn"
            onClick={handleOpenCreate}
            className="min-h-[44px] flex items-center gap-2 px-5 py-2.5 text-xs font-bold text-on-primary bg-primary hover:opacity-90 rounded-full shadow-xs hover:shadow transition-all cursor-pointer md-state-layer"
          >
            <Plus className="w-4 h-4" />
            <span>Cadastrar Paciente</span>
          </button>
        </div>
      </div>

      {/* Alerta de contas registradas sem ficha em public.pacientes (exibido na aba Cadastro Incompleto) */}
      {statusFilter === "incompletos" && pendingAccounts.length > 0 && (
        <div
          id="pending-accounts-alert-card"
          className="bg-warning-container/40 border border-outline-variant rounded-md-2xl p-4 sm:p-5 space-y-3 shadow-2xs"
        >
          <div className="flex items-start gap-3">
            <div className="p-2 rounded-md-lg bg-warning-container text-on-warning-container shrink-0">
              <AlertCircle className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1">
              <h4 className="text-xs sm:text-sm font-bold text-on-surface">
                Contas de pacientes sem ficha cadastral ({pendingAccounts.length})
              </h4>
              <p className="text-xs text-on-surface-variant mt-0.5 leading-relaxed">
                As contas abaixo já existem no sistema, mas ainda não possuem registro em pacientes. Clique em &ldquo;Criar Ficha&rdquo; para iniciar o cadastro com nome e e-mail pré-preenchidos.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {pendingAccounts.map((account) => (
              <div
                key={account.id}
                className="flex items-center justify-between gap-3 p-3 rounded-md-lg bg-surface-container-lowest border border-outline-variant"
              >
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-on-surface truncate">
                    {account.nome}
                  </p>
                  <p className="text-[11px] text-on-surface-variant truncate">
                    {account.email}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleOpenCreateFromPendingAccount(account)}
                  className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold bg-primary text-on-primary hover:opacity-90 transition-all cursor-pointer shrink-0 whitespace-nowrap"
                >
                  <UserPlus className="w-3.5 h-3.5 shrink-0" />
                  <span>Criar Ficha</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Tabela de pacientes MD4 */}
      <div className="bg-white dark:bg-slate-900 rounded-3xl border border-outline shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse table-auto">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/30 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <th
                  className="py-3.5 px-4 cursor-pointer select-none hover:text-teal-700 dark:hover:text-teal-400 transition-colors"
                  onClick={() => handleSort("nome")}
                  title="Ordenar por Nome"
                >
                  <div className="flex items-center gap-1.5">
                    <span>Paciente</span>
                    {sortBy === "nome" ? (
                      sortOrder === "asc" ? (
                        <ArrowUp className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                      ) : (
                        <ArrowDown className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                      )
                    ) : (
                      <ArrowUpDown className="w-3 h-3 opacity-40" />
                    )}
                  </div>
                </th>
                <th
                  className="py-3.5 px-4 cursor-pointer select-none hover:text-teal-700 dark:hover:text-teal-400 transition-colors"
                  onClick={() => handleSort("idade")}
                  title="Ordenar por Idade"
                >
                  <div className="flex items-center gap-1.5">
                    <span>Data Nasc. / Idade</span>
                    {sortBy === "idade" ? (
                      sortOrder === "asc" ? (
                        <ArrowUp className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                      ) : (
                        <ArrowDown className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                      )
                    ) : null}
                  </div>
                </th>
                <th className="py-3.5 px-4">CPF / Sexo</th>
                <th className="hidden lg:table-cell py-3.5 px-4">Contato</th>
                <th
                  className="hidden lg:table-cell py-3.5 px-4 cursor-pointer select-none hover:text-teal-700 dark:hover:text-teal-400 transition-colors"
                  onClick={() => handleSort("cidade")}
                  title="Ordenar por Cidade"
                >
                  <div className="flex items-center gap-1.5">
                    <span>Localização</span>
                    {sortBy === "cidade" ? (
                      sortOrder === "asc" ? (
                        <ArrowUp className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                      ) : (
                        <ArrowDown className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                      )
                    ) : null}
                  </div>
                </th>
                <th className="py-3.5 px-4">Status</th>
                <th className="py-3.5 px-4 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60 text-sm">
              {isPending && paginatedData.data.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-on-surface-variant">
                    <div className="flex flex-col items-center justify-center gap-2">
                      <div className="w-6 h-6 border-2 border-primary border-t-transparent rounded-full animate-spin" />
                      <span className="text-xs">Consultando banco de dados...</span>
                    </div>
                  </td>
                </tr>
              ) : loadError && paginatedData.data.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 px-4 text-center">
                    <div className="max-w-md mx-auto flex flex-col items-center justify-center gap-2.5 p-5 rounded-md-2xl bg-error-container/40 border border-error/40">
                      <div className="p-2.5 bg-error-container rounded-full text-on-error-container">
                        <AlertCircle className="w-5 h-5" />
                      </div>
                      <h4 className="font-semibold text-on-surface text-sm">
                        Erro ao carregar pacientes
                      </h4>
                      <p className="text-xs text-on-error-container leading-relaxed">
                        {loadError}
                      </p>
                      <button
                        type="button"
                        onClick={() => loadClients({ forceRefresh: true })}
                        className="mt-1 inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 rounded-full text-xs font-semibold bg-primary text-on-primary hover:opacity-90 transition-all cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Tentar novamente</span>
                      </button>
                    </div>
                  </td>
                </tr>
              ) : paginatedData.data.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center">
                    <div className="max-w-sm mx-auto flex flex-col items-center justify-center text-on-surface-variant">
                      <div className="p-3 bg-surface-container rounded-full mb-3 text-on-surface-variant">
                        <UserX className="w-6 h-6" />
                      </div>
                      <h4 className="font-semibold text-on-surface text-sm">
                        Nenhum paciente encontrado
                      </h4>
                      <p className="text-xs text-on-surface-variant mt-1">
                        {statusFilter === "excluidos"
                          ? "A lixeira está vazia. Não há registros com exclusão lógica."
                          : statusFilter === "incompletos"
                          ? "Nenhum pré-cadastro pendente encontrado."
                          : searchTerm
                          ? `Nenhum resultado para "${searchTerm}". Tente outro termo de busca.`
                          : "Cadastre o primeiro paciente clicando no botão acima."}
                      </p>
                      {statusFilter === "todos" && !searchTerm && (
                        <button
                          onClick={handleOpenCreate}
                          className="mt-4 inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 rounded-full text-xs font-semibold leading-none bg-primary-container text-on-primary-container hover:bg-primary-container/80 active:scale-[0.98] transition-all cursor-pointer shadow-xs md-state-layer shrink-0 whitespace-nowrap"
                        >
                          Cadastrar Paciente Agora
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ) : (
                paginatedData.data.map((client) => {
                  const isPreRegistration = client.cadastro_completo === false;
                  const cleanBirth = client.data_nascimento
                    ? client.data_nascimento.split("T")[0]
                    : "";
                  const birthParts = cleanBirth ? cleanBirth.split("-") : [];
                  const birthFormatted =
                    birthParts.length === 3
                      ? `${birthParts[2]}/${birthParts[1]}/${birthParts[0]}`
                      : "Não informado";
                  const locationFormatted =
                    client.cidade && client.estado
                      ? `${client.cidade} / ${client.estado}`
                      : client.cidade || client.estado || "Não informado";

                  return (
                    <tr
                      key={client.id}
                      id={`client-row-${client.id}`}
                      className="hover:bg-surface-container/60 transition-colors"
                    >
                      {/* Nome e Avatar */}
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-3">
                          <PatientAvatar
                            name={client.nome}
                            avatarUrl={isAdmin ? null : client.avatar_url || client.foto_perfil}
                            sizeClassName="w-9 h-9"
                            textClassName="text-xs"
                            fallbackClassName="bg-primary-container text-on-primary-container"
                            borderClassName="border-outline-variant"
                          />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-semibold text-on-surface block truncate max-w-[200px]">
                                {client.nome}
                              </span>
                              {isPreRegistration && !client.deleted_at && (
                                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-warning-container text-on-warning-container border border-warning/30 shrink-0">
                                  Pré-cadastro
                                </span>
                              )}
                            </div>
                            {client.profissao && (
                              <span className="text-[11px] text-on-surface-variant block truncate max-w-[200px]">
                                {client.profissao}
                              </span>
                            )}
                          </div>
                        </div>
                      </td>

                      {/* Data de Nascimento & Idade Calculada */}
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className="text-xs text-on-surface block">
                          {birthFormatted}
                        </span>
                        {client.idade !== null && client.idade !== undefined ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-on-primary-container bg-primary-container px-1.5 py-0.5 rounded border border-primary/20 mt-0.5">
                            {client.idade} anos
                          </span>
                        ) : (
                          <span className="text-[11px] text-on-surface-variant block mt-0.5">
                            —
                          </span>
                        )}
                      </td>

                      {/* CPF / Sexo */}
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className="text-xs font-mono text-on-surface block">
                          {client.cpf || "Não informado"}
                        </span>
                        <span className="text-[11px] text-on-surface-variant">
                          {client.sexo || "—"}
                        </span>
                      </td>

                      {/* Contato */}
                      <td className="hidden lg:table-cell py-3 px-4">
                        <span className="text-xs text-on-surface block">
                          {client.telefone || "Não informado"}
                        </span>
                        <span className="text-[11px] text-on-surface-variant block truncate max-w-[180px]">
                          {client.email}
                        </span>
                      </td>

                      {/* Localização */}
                      <td className="hidden lg:table-cell py-3 px-4 whitespace-nowrap">
                        <span className="text-xs text-on-surface">
                          {locationFormatted}
                        </span>
                      </td>

                      {/* Status */}
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {client.deleted_at ? (
                            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-error-container text-on-error-container border border-error/30 shadow-2xs">
                              Excluído (Soft)
                            </span>
                          ) : client.status === "Ativo" ? (
                            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-success-container text-on-success-container border border-success/30 shadow-2xs">
                              Ativo
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-surface-container-high text-on-surface-variant border border-outline-variant shadow-2xs">
                              Inativo
                            </span>
                          )}
                          {isPreRegistration && !client.deleted_at && (
                            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-warning-container text-on-warning-container border border-warning/30 shadow-2xs">
                              Pré-cadastro
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Ações */}
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1">
                          {isPreRegistration && !client.deleted_at && (
                            <button
                              id={`complete-client-${client.id}`}
                              type="button"
                              onClick={() => handleOpenEdit(client)}
                              className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-warning-container text-on-warning-container border border-warning/30 hover:opacity-90 transition-all cursor-pointer shrink-0 whitespace-nowrap"
                              title="Completar ficha cadastral do pré-cadastro"
                            >
                              <ClipboardCheck className="w-3.5 h-3.5 shrink-0" />
                              <span>Completar Ficha</span>
                            </button>
                          )}

                          <button
                            id={`view-details-${client.id}`}
                            onClick={() => handleOpenDetails(client)}
                            className="p-2 rounded-full text-on-surface-variant hover:text-primary hover:bg-surface-container transition-colors md-state-layer cursor-pointer"
                            title="Visualizar Prontuário, Histórico Clínico & Evoluções"
                          >
                            <Eye className="w-4 h-4" />
                          </button>

                          {!client.deleted_at ? (
                            <>
                              <button
                                id={`schedule-client-${client.id}`}
                                onClick={() => {
                                  setPatientToSchedule(client);
                                  setIsScheduleModalOpen(true);
                                }}
                                className="p-2 rounded-full text-primary hover:bg-primary-container/50 transition-colors md-state-layer cursor-pointer"
                                title="Agendar Consulta no Google Agenda"
                              >
                                <Calendar className="w-4 h-4" />
                              </button>
                              <button
                                id={`edit-client-${client.id}`}
                                onClick={() => handleOpenEdit(client)}
                                className="p-2 rounded-full text-on-surface-variant hover:text-secondary hover:bg-surface-container transition-colors md-state-layer cursor-pointer"
                                title="Editar dados"
                              >
                                <Edit2 className="w-4 h-4" />
                              </button>
                              <button
                                id={`delete-client-${client.id}`}
                                onClick={() => handleOpenSoftDelete(client)}
                                className="p-2 rounded-full text-on-surface-variant hover:text-warning hover:bg-warning-container transition-colors md-state-layer cursor-pointer"
                                title="Excluir logicamente (Soft Delete)"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                id={`restore-client-${client.id}`}
                                onClick={() => handleRestore(client)}
                                className="p-2 rounded-full text-on-surface-variant hover:text-success hover:bg-success-container transition-colors md-state-layer cursor-pointer"
                                title="Restaurar paciente para a lista ativa"
                              >
                                <RotateCcw className="w-4 h-4" />
                              </button>
                              <button
                                id={`permanent-delete-${client.id}`}
                                onClick={() => handleOpenPermanentDelete(client)}
                                className="p-2 rounded-full text-on-surface-variant hover:text-error hover:bg-error-container transition-colors md-state-layer cursor-pointer"
                                title="Excluir permanentemente do banco"
                              >
                                <Trash2 className="w-4 h-4 text-error" />
                              </button>
                            </>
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

        {/* Rodapé da Tabela & Paginação */}
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 px-4 py-3.5 border-t border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/20 text-xs text-slate-500 dark:text-slate-400">
          <div className="flex items-center gap-2">
            <span>
              Mostrando {paginatedData.data.length} de {paginatedData.total} pacientes
            </span>
            <span>•</span>
            <div className="flex items-center gap-1.5">
              <span>Por página:</span>
              <select
                id="page-size-select"
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setCurrentPage(1);
                }}
                className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-full px-2.5 py-1 text-xs text-slate-700 dark:text-slate-300 focus:outline-none shadow-2xs"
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
                id="prev-page-btn"
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                disabled={currentPage <= 1 || isPending}
                className="p-1.5 rounded-full border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors md-state-layer cursor-pointer"
                title="Página anterior"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                id="next-page-btn"
                onClick={() => setCurrentPage((p) => p + 1)}
                disabled={!paginatedData.hasMore || isPending}
                className="p-1.5 rounded-full border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors md-state-layer cursor-pointer"
                title="Próxima página"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Modais de Ação */}
      <ClientFormModal
        isOpen={isFormModalOpen}
        onClose={() => {
          setIsFormModalOpen(false);
          setPrefillForCreate(null);
        }}
        onSuccess={() => {
          setPrefillForCreate(null);
          loadClients({ forceRefresh: true });
        }}
        clientToEdit={clientToEdit}
        initialPrefill={prefillForCreate}
      />

      <ClientDetailsModal
        isOpen={isDetailsModalOpen}
        onClose={() => setIsDetailsModalOpen(false)}
        client={clientDetails}
        onEdit={(client) => {
          setIsDetailsModalOpen(false);
          handleOpenEdit(client);
        }}
      />

      <DeleteConfirmModal
        isOpen={isDeleteModalOpen}
        onClose={() => setIsDeleteModalOpen(false)}
        client={clientToDelete}
        onSuccess={() => loadClients({ forceRefresh: true })}
        isPermanent={isPermanentDelete}
      />

      <AppointmentFormModal
        isOpen={isScheduleModalOpen}
        initialPatient={patientToSchedule}
        onClose={() => {
          setIsScheduleModalOpen(false);
          setPatientToSchedule(null);
        }}
        onSuccess={() => {
          invalidateAppointmentsCache();
          loadClients({ forceRefresh: true });
        }}
      />
    </div>
  );
}
