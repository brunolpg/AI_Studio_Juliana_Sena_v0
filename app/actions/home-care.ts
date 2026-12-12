"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getSession, requireProfissionalAccess, verifyProfissionalOrOwnPaciente } from "@/lib/auth/session";
import type { SupabaseClient } from "@supabase/supabase-js";
import { canonicalizeJson, gerarHashSha256, assinarHash } from "@/lib/crypto-payload";
import { homeCareFichaSchema, homeCareModeloSchema } from "@/lib/validations/home-care";
import type {
  HomeCareTopico,
  HomeCareFichaCompleta,
  SaveHomeCareFichaInput,
  HomeCareModelo,
  SaveHomeCareModeloInput,
} from "@/types/home-care";

/**
 * Cadastra ou atualiza um tópico de Home Care no catálogo central:
 * - Se possui id: atualiza título e texto.
 * - Se NÃO possui id: verifica se já existe um tópico no mesmo grupo com o mesmo título (case-insensitive).
 *   - Se existir: atualiza o texto e reutiliza o id existente em vez de duplicar.
 *   - Se não existir: insere o novo tópico no grupo e retorna o id gerado.
 */
async function upsertCatalogTopic(
  adminDb: SupabaseClient,
  grupo: "CUIDADOS" | "RECOMENDACOES" | "ATENCAO_CRITICA",
  item: { topico_id?: string; titulo: string; texto: string }
): Promise<string> {
  const trimmedTitulo = item.titulo.trim();
  const trimmedTexto = item.texto.trim();

  // 1. Se já veio com ID, atualiza o tópico existente
  if (item.topico_id) {
    const { error: updateError } = await adminDb
      .from("home_care_topicos")
      .update({
        titulo: trimmedTitulo,
        texto: trimmedTexto,
        updated_at: new Date().toISOString(),
      })
      .eq("id", item.topico_id);

    if (updateError) {
      console.warn("Aviso ao atualizar tópico existente no catálogo:", updateError.message);
    }
    return item.topico_id;
  }

  // 2. Tópico sem ID: verificar se já existe no mesmo grupo com o mesmo título (case-insensitive)
  const { data: existingTopics, error: findError } = await adminDb
    .from("home_care_topicos")
    .select("id, titulo, texto")
    .eq("grupo", grupo)
    .ilike("titulo", trimmedTitulo)
    .limit(1);

  if (findError) {
    console.warn("Aviso ao buscar duplicata de tópico:", findError.message);
  }

  const existingTopic = existingTopics && existingTopics.length > 0 ? existingTopics[0] : null;

  if (existingTopic?.id) {
    // Reutiliza o id existente e atualiza o texto com a versão mais recente
    const { error: updateExistingError } = await adminDb
      .from("home_care_topicos")
      .update({
        texto: trimmedTexto,
        updated_at: new Date().toISOString(),
      })
      .eq("id", existingTopic.id);

    if (updateExistingError) {
      console.warn("Aviso ao atualizar texto do tópico reutilizado:", updateExistingError.message);
    }

    return existingTopic.id;
  }

  // 3. Se não existir, faz o insert e retorna o novo id
  const { data: novoTopico, error: insertError } = await adminDb
    .from("home_care_topicos")
    .insert({
      grupo,
      titulo: trimmedTitulo,
      texto: trimmedTexto,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .select("id")
    .single();

  if (insertError || !novoTopico) {
    throw new Error(`Falha ao cadastrar tópico '${trimmedTitulo}' no catálogo: ${insertError?.message}`);
  }

  return novoTopico.id;
}

/**
 * 1. Busca os tópicos de catálogo pré-cadastrados e as fórmulas magistrais
 */
export async function getHomeCareCatalogAndFormulas(): Promise<{
  topicos: HomeCareTopico[];
  formulas: Array<{ id: string; nome: string; posologia?: string | null; via?: string }>;
}> {
  try {
    const auth = await requireProfissionalAccess();
    if (!auth.authorized) {
      return { topicos: [], formulas: [] };
    }
    const adminDb = auth.supabase;

    // Busca tópicos de catálogo com o cliente administrativo
    const { data: topicosData, error: topicosError } = await adminDb
      .from("home_care_topicos")
      .select("*")
      .order("grupo", { ascending: true })
      .order("titulo", { ascending: true });

    if (topicosError) {
      console.warn("Aviso ao carregar home_care_topicos:", topicosError.message);
    }

    // Busca fórmulas magistrais
    const { data: formulasData, error: formulasError } = await adminDb
      .from("formulas")
      .select("id, nome, posologia, via")
      .order("nome", { ascending: true });

    if (formulasError) {
      console.warn("Aviso ao carregar formulas:", formulasError.message);
    }

    return {
      topicos: (topicosData as HomeCareTopico[]) || [],
      formulas: formulasData || [],
    };
  } catch (err: any) {
    console.error("Erro em getHomeCareCatalogAndFormulas:", err);
    return { topicos: [], formulas: [] };
  }
}

/**
 * 2. Busca agendamentos do paciente para vínculo opcional e autopreenchimento de data
 */
export async function getPatientAppointments(pacienteId: string) {
  try {
    if (!pacienteId) return [];
    const auth = await requireProfissionalAccess();
    if (!auth.authorized) return [];
    const adminDb = auth.supabase;

    const { data, error } = await adminDb
      .from("appointments")
      .select("id, data, horario_inicio, horario_fim, procedimento")
      .eq("client_id", pacienteId)
      .order("data", { ascending: false });

    if (error) {
      console.warn("Aviso ao carregar agendamentos do paciente:", error.message);
      return [];
    }
    return data || [];
  } catch (err) {
    console.error("Erro em getPatientAppointments:", err);
    return [];
  }
}

/**
 * 2.1 Busca todos os pacientes ativos ordenados por nome para seleção no modal
 */
export async function getActivePatients(): Promise<
  Array<{ id: string; nome: string; cpf?: string | null }>
> {
  try {
    const auth = await requireProfissionalAccess();
    if (!auth.authorized) return [];
    const adminDb = auth.supabase;

    const { data, error } = await adminDb
      .from("pacientes")
      .select("id, nome, cpf")
      .is("deleted_at", null)
      .eq("status", "Ativo")
      .order("nome", { ascending: true });

    if (error) {
      console.warn("Aviso ao carregar pacientes ativos:", error.message);
      return [];
    }
    return (data as Array<{ id: string; nome: string; cpf?: string | null }>) || [];
  } catch (err) {
    console.error("Erro em getActivePatients:", err);
    return [];
  }
}

/**
 * 3. Atualiza diretamente um tópico no catálogo central
 */
export async function updateCatalogTopic(id: string, titulo: string, texto: string) {
  try {
    const auth = await requireProfissionalAccess();
    if (!auth.authorized) {
      return { error: auth.message };
    }
    const adminDb = auth.supabase;

    const { error } = await adminDb
      .from("home_care_topicos")
      .update({
        titulo: titulo.trim(),
        texto: texto.trim(),
        updated_at: new Date().toISOString(),
      })
      .eq("id", id);

    if (error) throw error;
    return { success: true };
  } catch (err: any) {
    console.error("Erro em updateCatalogTopic:", err);
    return { error: err?.message || "Erro ao atualizar tópico do catálogo." };
  }
}

/**
 * 4. Salva (Cria ou Edita) uma Ficha de Home Care com Hash SHA-256 e sincronização
 */
export async function saveHomeCareFicha(input: SaveHomeCareFichaInput): Promise<{
  success?: boolean;
  fichaId?: string;
  error?: string;
}> {
  try {
    const parsed = homeCareFichaSchema.safeParse(input);
    if (!parsed.success) {
      return {
        error: parsed.error.errors[0]?.message || "Dados inválidos para a Ficha de Home Care.",
      };
    }

    const validData = parsed.data;
    const auth = await requireProfissionalAccess();
    if (!auth.authorized) {
      return { error: auth.message };
    }
    const adminDb = auth.supabase;

    // Identificar profissional responsável oficial
    let profissionalNome = validData.profissional;
    if (
      !profissionalNome ||
      profissionalNome.toLowerCase().includes("bruno") ||
      profissionalNome.includes("@") ||
      profissionalNome === "Dra. Juliana Sena"
    ) {
      profissionalNome = "Juliana Sena de Souza Vieira";
    }

    // 2. Processar e sincronizar Tópicos de CUIDADOS usando cliente administrativo
    const processadosCuidados: Array<{ topico_id: string; titulo: string; texto: string; ordem: number }> = [];
    for (let i = 0; i < validData.cuidados.length; i++) {
      const item = validData.cuidados[i];
      const topicoId = await upsertCatalogTopic(adminDb, "CUIDADOS", {
        topico_id: item.topico_id,
        titulo: item.titulo,
        texto: item.texto,
      });

      processadosCuidados.push({
        topico_id: topicoId,
        titulo: item.titulo.trim(),
        texto: item.texto.trim(),
        ordem: i + 1,
      });
    }

    // 3. Processar e sincronizar Tópicos de RECOMENDAÇÕES (se habilitado) usando cliente administrativo
    const processadasRecomendacoes: Array<{ topico_id: string; titulo: string; texto: string; ordem: number }> = [];
    if (validData.incluir_recomendacoes && validData.recomendacoes?.length) {
      for (let i = 0; i < validData.recomendacoes.length; i++) {
        const item = validData.recomendacoes[i];
        const topicoId = await upsertCatalogTopic(adminDb, "RECOMENDACOES", {
          topico_id: item.topico_id,
          titulo: item.titulo,
          texto: item.texto,
        });

        processadasRecomendacoes.push({
          topico_id: topicoId,
          titulo: item.titulo.trim(),
          texto: item.texto.trim(),
          ordem: i + 1,
        });
      }
    }

    // 3.1 Processar e sincronizar Atenção Crítica (se habilitada e com texto informado)
    const incluirAtencaoCritica = validData.incluir_atencao_critica !== false;
    const atencaoCriticaTitulo = validData.atencao_critica_titulo?.trim() || null;
    const atencaoCriticaTexto = validData.atencao_critica_texto?.trim() || null;

    if (incluirAtencaoCritica && atencaoCriticaTexto) {
      try {
        await upsertCatalogTopic(adminDb, "ATENCAO_CRITICA", {
          titulo: atencaoCriticaTitulo || "ATENÇÃO CRÍTICA — CUIDADOS",
          texto: atencaoCriticaTexto,
        });
      } catch (catErr: any) {
        console.warn("Aviso ao sincronizar tópico de Atenção Crítica no catálogo:", catErr?.message);
      }
    }

    // 4. Montar payload canônico determinístico
    const incluirRastreabilidade = Boolean(validData.incluir_rastreabilidade);
    const rastreabilidadeNormalizada =
      incluirRastreabilidade && validData.rastreabilidade
        ? {
            produto_marca: validData.rastreabilidade.produto_marca.trim(),
            apresentacao_reconstituicao:
              validData.rastreabilidade.apresentacao_reconstituicao.trim(),
            lote: validData.rastreabilidade.lote.trim(),
            data_validade: validData.rastreabilidade.data_validade.trim(),
            registro_anvisa: validData.rastreabilidade.registro_anvisa.trim(),
          }
        : null;

    const canonicalPayload = {
      paciente_id: validData.paciente_id,
      appointment_id: validData.appointment_id || null,
      titulo_protocolo: validData.titulo_protocolo.trim(),
      data_home_care: validData.data_home_care,
      profissional: profissionalNome,
      incluir_atencao_critica: incluirAtencaoCritica,
      atencao_critica_titulo: atencaoCriticaTitulo,
      atencao_critica_texto: atencaoCriticaTexto,
      incluir_rastreabilidade: incluirRastreabilidade,
      rastreabilidade: rastreabilidadeNormalizada,
      cuidados: processadosCuidados.map((c) => ({
        ordem: c.ordem,
        titulo: c.titulo,
        texto: c.texto,
      })),
      cronograma: (validData.cronograma || []).map((cr, idx) => ({
        ordem: idx + 1,
        dia_inicio: cr.dia_inicio,
        dia_fim:
          cr.dia_fim !== null &&
          cr.dia_fim !== undefined &&
          Number.isInteger(Number(cr.dia_fim)) &&
          Number(cr.dia_fim) >= 1
            ? Number(cr.dia_fim)
            : null,
        fase_titulo: cr.fase_titulo?.trim() || null,
        formula_id: cr.formula_id || null,
        nome_formula: cr.nome_formula?.trim() || null,
        posologia: cr.posologia?.trim() || null,
        objetivo_clinico: cr.objetivo_clinico.trim(),
      })),
      recomendacoes: validData.incluir_recomendacoes
        ? processadasRecomendacoes.map((r) => ({
            ordem: r.ordem,
            titulo: r.titulo,
            texto: r.texto,
          }))
        : [],
    };

    const canonicalStr = canonicalizeJson(canonicalPayload);
    const payloadHash = gerarHashSha256(canonicalStr);
    const assinatura = assinarHash(payloadHash);
    const assinadoEm = new Date().toISOString();

    const fichaRecord = {
      paciente_id: validData.paciente_id,
      appointment_id: validData.appointment_id || null,
      titulo_protocolo: validData.titulo_protocolo.trim(),
      data_home_care: validData.data_home_care,
      incluir_atencao_critica: incluirAtencaoCritica,
      atencao_critica_titulo: atencaoCriticaTitulo,
      atencao_critica_texto: atencaoCriticaTexto,
      incluir_recomendacoes: validData.incluir_recomendacoes,
      incluir_rastreabilidade: incluirRastreabilidade,
      rastreabilidade: rastreabilidadeNormalizada,
      status: validData.status || "Ativo",
      profissional: profissionalNome,
      payload_canonico: canonicalPayload,
      payload_hash: payloadHash,
      assinatura: assinatura,
      algoritmo: "RS256",
      assinado_em: assinadoEm,
      updated_at: new Date().toISOString(),
    };

    let fichaId = validData.id;

    if (fichaId) {
      // Atualização de ficha existente com cliente admin
      const { error: updateError } = await adminDb
        .from("home_care_fichas")
        .update(fichaRecord)
        .eq("id", fichaId);

      if (updateError) throw updateError;
    } else {
      // Inserção de nova ficha com cliente admin
      const { data: newFicha, error: insertError } = await adminDb
        .from("home_care_fichas")
        .insert({
          ...fichaRecord,
          created_at: new Date().toISOString(),
        })
        .select("id")
        .single();

      if (insertError || !newFicha) throw insertError;
      fichaId = newFicha.id;
    }

    // 5. Sincronizar tabela associativa `home_care_ficha_topicos` com cliente admin
    await adminDb.from("home_care_ficha_topicos").delete().eq("ficha_id", fichaId);

    const relacoesTopicos = [
      ...processadosCuidados.map((c) => ({
        ficha_id: fichaId,
        topico_id: c.topico_id,
        grupo: "CUIDADOS",
        ordem: c.ordem,
      })),
      ...processadasRecomendacoes.map((r) => ({
        ficha_id: fichaId,
        topico_id: r.topico_id,
        grupo: "RECOMENDACOES",
        ordem: r.ordem,
      })),
    ];

    if (relacoesTopicos.length > 0) {
      const { error: relError } = await adminDb
        .from("home_care_ficha_topicos")
        .insert(relacoesTopicos);
      if (relError) throw relError;
    }

    // 6. Sincronizar tabela `home_care_cronograma` com cliente admin
    await adminDb.from("home_care_cronograma").delete().eq("ficha_id", fichaId);

    const linhasCronograma = (validData.cronograma || []).map((cr, idx) => ({
      ficha_id: fichaId,
      ordem: idx + 1,
      dia_inicio: cr.dia_inicio,
      dia_fim:
        cr.dia_fim !== null &&
        cr.dia_fim !== undefined &&
        Number.isInteger(Number(cr.dia_fim)) &&
        Number(cr.dia_fim) >= 1
          ? Number(cr.dia_fim)
          : null,
      fase_titulo: cr.fase_titulo?.trim() || null,
      formula_id: cr.formula_id || null,
      nome_formula: cr.nome_formula?.trim() || null,
      posologia: cr.posologia?.trim() || null,
      objetivo_clinico: cr.objetivo_clinico.trim(),
    }));

    if (linhasCronograma.length > 0) {
      const { error: cronoError } = await adminDb
        .from("home_care_cronograma")
        .insert(linhasCronograma);
      if (cronoError) throw cronoError;
    }

    try {
      revalidatePath("/dashboard");
    } catch {}

    return { success: true, fichaId };
  } catch (err: any) {
    console.error("Erro em saveHomeCareFicha:", err);
    return { error: err?.message || "Ocorreu um erro ao salvar a Ficha de Home Care." };
  }
}

/**
 * 5. Deleta uma Ficha de Home Care
 */
export async function deleteHomeCareFicha(id: string): Promise<{ success?: boolean; error?: string }> {
  try {
    const auth = await requireProfissionalAccess();
    if (!auth.authorized) {
      return { error: auth.message };
    }
    const adminDb = auth.supabase;

    // Limpar relacionamentos dependentes com adminDb
    await adminDb.from("home_care_ficha_topicos").delete().eq("ficha_id", id);
    await adminDb.from("home_care_cronograma").delete().eq("ficha_id", id);

    const { error } = await adminDb.from("home_care_fichas").delete().eq("id", id);
    if (error) throw error;

    try {
      revalidatePath("/dashboard");
    } catch {}

    return { success: true };
  } catch (err: any) {
    console.error("Erro em deleteHomeCareFicha:", err);
    return { error: err?.message || "Falha ao excluir ficha de Home Care." };
  }
}

/**
 * 6. Busca todas as fichas de Home Care de um determinado paciente (com dados completos)
 */
export async function getPatientHomeCareFichas(pacienteId: string): Promise<HomeCareFichaCompleta[]> {
  try {
    if (!pacienteId) return [];
    const auth = await verifyProfissionalOrOwnPaciente(pacienteId);
    if (!auth.authorized) return [];
    const adminDb = auth.supabase;

    // Busca as fichas do paciente com projeção enxuta (sem payload_canonico/assinatura)
    const { data: fichas, error: fichasError } = await adminDb
      .from("home_care_fichas")
      .select(`
        id,
        paciente_id,
        appointment_id,
        titulo_protocolo,
        data_home_care,
        incluir_atencao_critica,
        atencao_critica_titulo,
        atencao_critica_texto,
        incluir_recomendacoes,
        incluir_rastreabilidade,
        rastreabilidade,
        status,
        profissional,
        payload_hash,
        algoritmo,
        assinado_em,
        created_at,
        updated_at,
        paciente:pacientes (id, nome, cpf, data_nascimento, email, telefone),
        appointment:appointments (id, data, horario_inicio, horario_fim, procedimento)
      `)
      .eq("paciente_id", pacienteId)
      .order("data_home_care", { ascending: false })
      .order("created_at", { ascending: false });

    if (fichasError) {
      console.warn("Aviso ao buscar home_care_fichas:", fichasError.message);
      return [];
    }

    if (!fichas || fichas.length === 0) return [];

    const fichaIds = fichas.map((f: any) => f.id);

    // Busca tópicos e cronograma em paralelo
    const [
      { data: fichaTopicos, error: topicosError },
      { data: cronogramas, error: cronoError },
    ] = await Promise.all([
      adminDb
        .from("home_care_ficha_topicos")
        .select(`
          ficha_id,
          topico_id,
          grupo,
          ordem,
          topico:home_care_topicos (id, titulo, texto)
        `)
        .in("ficha_id", fichaIds)
        .order("ordem", { ascending: true }),
      adminDb
        .from("home_care_cronograma")
        .select("id, ficha_id, ordem, dia_inicio, dia_fim, fase_titulo, formula_id, nome_formula, posologia, objetivo_clinico")
        .in("ficha_id", fichaIds)
        .order("ordem", { ascending: true }),
    ]);

    if (topicosError) {
      console.warn("Aviso ao buscar home_care_ficha_topicos:", topicosError.message);
    }

    if (cronoError) {
      console.warn("Aviso ao buscar home_care_cronograma:", cronoError.message);
    }

    const topicosByFicha = new Map<string, any[]>();
    for (const ft of fichaTopicos || []) {
      const list = topicosByFicha.get(ft.ficha_id) || [];
      list.push(ft);
      topicosByFicha.set(ft.ficha_id, list);
    }

    const cronoByFicha = new Map<string, any[]>();
    for (const cr of cronogramas || []) {
      const list = cronoByFicha.get(cr.ficha_id) || [];
      list.push(cr);
      cronoByFicha.set(cr.ficha_id, list);
    }

    // Monta o objeto completo para cada ficha
    const resultado: HomeCareFichaCompleta[] = fichas.map((f: any) => {
      const topicosDaFicha = topicosByFicha.get(f.id) || [];
      const cronoDaFicha = cronoByFicha.get(f.id) || [];

      const cuidados = topicosDaFicha
        .filter((ft: any) => ft.grupo === "CUIDADOS")
        .map((ft: any) => ({
          topico_id: ft.topico_id,
          grupo: "CUIDADOS" as const,
          ordem: ft.ordem,
          titulo: ft.topico?.titulo || "",
          texto: ft.topico?.texto || "",
        }));

      const recomendacoes = topicosDaFicha
        .filter((ft: any) => ft.grupo === "RECOMENDACOES")
        .map((ft: any) => ({
          topico_id: ft.topico_id,
          grupo: "RECOMENDACOES" as const,
          ordem: ft.ordem,
          titulo: ft.topico?.titulo || "",
          texto: ft.topico?.texto || "",
        }));

      return {
        ...f,
        incluir_rastreabilidade: Boolean(f.incluir_rastreabilidade),
        rastreabilidade:
          f.incluir_rastreabilidade && f.rastreabilidade
            ? f.rastreabilidade
            : null,
        cuidados,
        cronograma: cronoDaFicha.map((cr: any) => ({
          ...cr,
          dia_fim:
            cr.dia_fim !== null &&
            cr.dia_fim !== undefined &&
            Number.isInteger(Number(cr.dia_fim)) &&
            Number(cr.dia_fim) >= 1
              ? Number(cr.dia_fim)
              : null,
        })),
        recomendacoes,
      };
    });

    return resultado;
  } catch (err) {
    console.error("Erro em getPatientHomeCareFichas:", err);
    return [];
  }
}

/**
 * 7. Busca as fichas de Home Care vinculadas ao paciente atualmente autenticado
 */
export async function getLoggedInPatientHomeCareFichas(): Promise<HomeCareFichaCompleta[]> {
  try {
    const user = await getSession();
    if (!user || user.role === "administrador") return [];

    const serverClient = await createClient();
    if (!serverClient) return [];

    // Localizar cadastro na tabela pacientes por user_id ou email (não deletado)
    let pacienteId: string | null = null;

    const { data: pacByUserId } = await serverClient
      .from("pacientes")
      .select("id")
      .eq("user_id", user.id)
      .is("deleted_at", null)
      .maybeSingle();

    if (pacByUserId?.id) {
      pacienteId = pacByUserId.id;
    } else if (user.email) {
      const { data: pacByEmail } = await serverClient
        .from("pacientes")
        .select("id")
        .eq("email", user.email)
        .is("deleted_at", null)
        .maybeSingle();

      if (pacByEmail?.id) {
        pacienteId = pacByEmail.id;
      }
    }

    if (!pacienteId) return [];

    return await getPatientHomeCareFichas(pacienteId);
  } catch (err) {
    console.error("Erro em getLoggedInPatientHomeCareFichas:", err);
    return [];
  }
}

/**
 * 8. Lista modelos ativos de Home Care ordenados por nome
 */
export async function getHomeCareModelos(): Promise<HomeCareModelo[]> {
  try {
    const auth = await requireProfissionalAccess();
    if (!auth.authorized) {
      return [];
    }
    const adminDb = auth.supabase;

    const { data, error } = await adminDb
      .from("home_care_modelos")
      .select(
        "id, nome, titulo_protocolo, incluir_atencao_critica, atencao_critica_titulo, atencao_critica_texto, incluir_recomendacoes, cuidados, cronograma, recomendacoes, profissional, ativo, created_at, updated_at"
      )
      .eq("ativo", true)
      .order("nome", { ascending: true });

    if (error) {
      console.warn("Aviso ao carregar home_care_modelos:", error.message);
      return [];
    }

    return (data || []).map((row: any) => ({
      ...row,
      incluir_atencao_critica: row.incluir_atencao_critica !== false,
      incluir_recomendacoes: Boolean(row.incluir_recomendacoes),
      cuidados: Array.isArray(row.cuidados) ? row.cuidados : [],
      cronograma: Array.isArray(row.cronograma) ? row.cronograma : [],
      recomendacoes: Array.isArray(row.recomendacoes) ? row.recomendacoes : [],
    })) as HomeCareModelo[];
  } catch (err) {
    console.error("Erro em getHomeCareModelos:", err);
    return [];
  }
}

/**
 * 9. Cria ou atualiza um modelo de Home Care
 */
export async function saveHomeCareModelo(
  input: SaveHomeCareModeloInput
): Promise<{
  success: boolean;
  data?: HomeCareModelo;
  topicos?: HomeCareTopico[];
  atencaoCriticaTopicoId?: string;
  error?: string;
}> {
  try {
    const auth = await requireProfissionalAccess();
    if (!auth.authorized) {
      return { success: false, error: auth.message };
    }
    const adminDb = auth.supabase;

    const parsed = homeCareModeloSchema.safeParse(input);
    if (!parsed.success) {
      return {
        success: false,
        error:
          parsed.error.issues[0]?.message ||
          "Dados inválidos para o Modelo de Home Care.",
      };
    }

    const validData = parsed.data;

    let profissionalNome = validData.profissional?.trim() || "";
    if (
      !profissionalNome ||
      profissionalNome.toLowerCase().includes("bruno") ||
      profissionalNome.includes("@") ||
      profissionalNome === "Dra. Juliana Sena"
    ) {
      profissionalNome = "Juliana Sena de Souza Vieira";
    }

    const nowIso = new Date().toISOString();
    const incluirAtencaoCritica = validData.incluir_atencao_critica !== false;
    const atencaoCriticaTitulo = incluirAtencaoCritica
      ? validData.atencao_critica_titulo?.trim() || null
      : null;
    const atencaoCriticaTexto = incluirAtencaoCritica
      ? validData.atencao_critica_texto?.trim() || null
      : null;

    // 1. Sincronizar CUIDADOS no catálogo central home_care_topicos
    const processadosCuidados: Array<{
      topico_id: string;
      titulo: string;
      texto: string;
      ordem: number;
    }> = [];
    for (let i = 0; i < validData.cuidados.length; i++) {
      const item = validData.cuidados[i];
      const topicoId = await upsertCatalogTopic(adminDb, "CUIDADOS", {
        topico_id: item.topico_id || undefined,
        titulo: item.titulo,
        texto: item.texto,
      });

      processadosCuidados.push({
        topico_id: topicoId,
        titulo: item.titulo.trim(),
        texto: item.texto.trim(),
        ordem: i + 1,
      });
    }

    // 2. Sincronizar RECOMENDAÇÕES no catálogo central (quando ativo)
    const processadasRecomendacoes: Array<{
      topico_id: string;
      titulo: string;
      texto: string;
      ordem: number;
    }> = [];
    if (validData.incluir_recomendacoes && validData.recomendacoes?.length) {
      for (let i = 0; i < validData.recomendacoes.length; i++) {
        const item = validData.recomendacoes[i];
        const topicoId = await upsertCatalogTopic(adminDb, "RECOMENDACOES", {
          topico_id: item.topico_id || undefined,
          titulo: item.titulo,
          texto: item.texto,
        });

        processadasRecomendacoes.push({
          topico_id: topicoId,
          titulo: item.titulo.trim(),
          texto: item.texto.trim(),
          ordem: i + 1,
        });
      }
    }

    // 3. Sincronizar ATENÇÃO CRÍTICA no catálogo central (sem bloquear o salvamento)
    let atencaoCriticaTopicoId: string | undefined;
    if (incluirAtencaoCritica && atencaoCriticaTexto) {
      try {
        atencaoCriticaTopicoId = await upsertCatalogTopic(
          adminDb,
          "ATENCAO_CRITICA",
          {
            topico_id: validData.atencao_critica_topico_id || undefined,
            titulo: atencaoCriticaTitulo || "ATENÇÃO CRÍTICA — CUIDADOS",
            texto: atencaoCriticaTexto,
          }
        );
      } catch (catErr: any) {
        console.warn(
          "Aviso ao sincronizar tópico de Atenção Crítica no catálogo:",
          catErr?.message
        );
      }
    }

    const modeloPayload = {
      nome: validData.nome.trim(),
      titulo_protocolo: validData.titulo_protocolo.trim(),
      incluir_atencao_critica: incluirAtencaoCritica,
      atencao_critica_titulo: atencaoCriticaTitulo,
      atencao_critica_texto: atencaoCriticaTexto,
      incluir_recomendacoes: Boolean(validData.incluir_recomendacoes),
      cuidados: processadosCuidados,
      cronograma: (validData.cronograma || []).map((cr, idx) => ({
        ordem: idx + 1,
        dia_inicio: cr.dia_inicio,
        dia_fim: cr.dia_fim ?? null,
        fase_titulo: cr.fase_titulo?.trim() || null,
        formula_id: cr.formula_id || null,
        nome_formula: cr.nome_formula?.trim() || null,
        posologia: cr.posologia?.trim() || null,
        objetivo_clinico: cr.objetivo_clinico.trim(),
      })),
      recomendacoes: validData.incluir_recomendacoes
        ? processadasRecomendacoes
        : [],
      profissional: profissionalNome,
      updated_at: nowIso,
    };

    const query = validData.id
      ? adminDb
          .from("home_care_modelos")
          .update(modeloPayload)
          .eq("id", validData.id)
          .select("*")
          .single()
      : adminDb
          .from("home_care_modelos")
          .insert({
            ...modeloPayload,
            ativo: true,
            created_at: nowIso,
          })
          .select("*")
          .single();

    const { data, error } = await query;
    if (error || !data) {
      throw error || new Error("Não foi possível salvar o modelo de Home Care.");
    }

    // Recarrega lista atualizada de tópicos do catálogo para sincronização imediata da UI
    const { data: topicosAtualizados, error: topicosError } = await adminDb
      .from("home_care_topicos")
      .select("*")
      .order("grupo", { ascending: true })
      .order("titulo", { ascending: true });

    if (topicosError) {
      console.warn(
        "Aviso ao recarregar home_care_topicos após salvar modelo:",
        topicosError.message
      );
    }

    try {
      revalidatePath("/dashboard");
    } catch {}

    return {
      success: true,
      data: {
        ...data,
        cuidados: Array.isArray(data.cuidados) ? data.cuidados : [],
        cronograma: Array.isArray(data.cronograma) ? data.cronograma : [],
        recomendacoes: Array.isArray(data.recomendacoes) ? data.recomendacoes : [],
      } as HomeCareModelo,
      topicos: topicosError
        ? undefined
        : ((topicosAtualizados as HomeCareTopico[]) || []),
      atencaoCriticaTopicoId,
    };
  } catch (err: any) {
    console.error("Erro em saveHomeCareModelo:", err);
    return {
      success: false,
      error: err?.message || "Ocorreu um erro ao salvar o modelo de Home Care.",
    };
  }
}

/**
 * 10. Realiza soft delete (ativo = false) em um modelo de Home Care
 */
export async function deleteHomeCareModelo(
  id: string
): Promise<{ success: boolean; error?: string }> {
  try {
    if (!id) {
      return { success: false, error: "Identificador do modelo não informado." };
    }

    const auth = await requireProfissionalAccess();
    if (!auth.authorized) {
      return { success: false, error: auth.message };
    }
    const adminDb = auth.supabase;

    const { error } = await adminDb
      .from("home_care_modelos")
      .update({
        ativo: false,
        updated_at: new Date().toISOString(),
      })
      .eq("id", id);

    if (error) throw error;

    try {
      revalidatePath("/dashboard");
    } catch {}

    return { success: true };
  } catch (err: any) {
    console.error("Erro em deleteHomeCareModelo:", err);
    return {
      success: false,
      error: err?.message || "Falha ao excluir modelo de Home Care.",
    };
  }
}

