"use server";

import { revalidatePath } from "next/cache";
import { AuthGuardError, requireStaff, type AuthContext } from "@/lib/auth/guards";
import { assinarPayloadSOAP } from "@/lib/crypto-payload";
import type { ActionResponse } from "@/types/client";
import type { ClinicalNote } from "@/types/clinical-record";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const FALLBACK_PROFISSIONAL = "Dra. Juliana Sena";

const CLINICAL_NOTE_COLUMNS = `
  id,
  paciente_id,
  profissional_id,
  profissional,
  conteudo,
  status,
  nota_origem_id,
  motivo_arquivamento,
  arquivado_em,
  payload_hash,
  assinatura,
  algoritmo,
  assinado_em,
  created_at,
  updated_at
`;

async function resolveProfessionalName(authCtx: AuthContext): Promise<string> {
  const fromCtx = authCtx.profile?.nome?.trim();
  if (fromCtx) {
    return fromCtx;
  }

  const { data: profileRow } = await authCtx.supabase
    .from("profiles")
    .select("nome")
    .eq("id", authCtx.user.id)
    .maybeSingle();

  return profileRow?.nome?.trim() || FALLBACK_PROFISSIONAL;
}

function revalidateClinicalPaths(pacienteId?: string) {
  try {
    revalidatePath("/clinical");
    revalidatePath("/prontuario");
    revalidatePath("/dashboard");
    revalidatePath("/patients");
    if (pacienteId) {
      revalidatePath(`/pacientes/${pacienteId}`);
    }
    revalidatePath("/");
  } catch {
    // Revalidação segura fora de contexto de request
  }
}

export interface CreateClinicalNoteInput {
  pacienteId: string;
  conteudo: string;
}

/**
 * Cria uma nova nota clínica assinada digitalmente em public.notas_clinicas.
 * Acesso restrito a profissional e administrador.
 */
export async function createClinicalNoteAction({
  pacienteId,
  conteudo,
}: CreateClinicalNoteInput): Promise<ActionResponse<ClinicalNote>> {
  try {
    const authCtx = await requireStaff();
    const { supabase, user } = authCtx;

    const cleanPacienteId = typeof pacienteId === "string" ? pacienteId.trim() : "";
    if (!cleanPacienteId || !UUID_REGEX.test(cleanPacienteId)) {
      return { success: false, message: "ID de paciente inválido." };
    }

    const cleanConteudo = typeof conteudo === "string" ? conteudo.trim() : "";
    if (!cleanConteudo) {
      return { success: false, message: "O conteúdo da nota clínica é obrigatório." };
    }

    // Garante que o paciente existe e está ativo (soft delete)
    const { data: paciente, error: pacErr } = await supabase
      .from("pacientes")
      .select("id")
      .eq("id", cleanPacienteId)
      .is("deleted_at", null)
      .maybeSingle();

    if (pacErr || !paciente) {
      return { success: false, message: "Paciente não encontrado ou inativo." };
    }

    const profissional = await resolveProfessionalName(authCtx);
    const createdAt = new Date().toISOString();

    const signatureResult = assinarPayloadSOAP({
      tipo: "nota_clinica",
      paciente_id: cleanPacienteId,
      profissional,
      conteudo: cleanConteudo,
      nota_origem_id: null,
      created_at: createdAt,
    });

    const payloadCanonico = JSON.parse(signatureResult.payloadCanonicoStr);

    const { data: insertedNote, error: insertErr } = await supabase
      .from("notas_clinicas")
      .insert({
        paciente_id: cleanPacienteId,
        profissional_id: user.id,
        profissional,
        conteudo: cleanConteudo,
        status: "Ativo",
        nota_origem_id: null,
        payload_canonico: payloadCanonico,
        payload_hash: signatureResult.payloadHash,
        assinatura: signatureResult.assinatura,
        algoritmo: signatureResult.algoritmo,
        assinado_em: signatureResult.assinadoEm,
        created_at: createdAt,
        updated_at: createdAt,
      })
      .select(CLINICAL_NOTE_COLUMNS)
      .single();

    if (insertErr || !insertedNote) {
      console.error("[createClinicalNoteAction] Erro ao inserir nota clínica:", insertErr?.message);
      return {
        success: false,
        message: insertErr?.message
          ? `Erro ao salvar nota clínica: ${insertErr.message}`
          : "Não foi possível salvar a nota clínica.",
      };
    }

    revalidateClinicalPaths(cleanPacienteId);

    return {
      success: true,
      message: "Nota clínica registrada com assinatura digital.",
      data: insertedNote as ClinicalNote,
    };
  } catch (error) {
    if (error instanceof AuthGuardError) {
      return { success: false, message: error.message };
    }
    console.error("[createClinicalNoteAction] Exceção:", error);
    return {
      success: false,
      message:
        error instanceof Error
          ? error.message
          : "Falha inesperada ao registrar nota clínica.",
    };
  }
}

export interface EditClinicalNoteInput {
  noteId: string;
  conteudo: string;
}

/**
 * Edita uma nota clínica preservando imutabilidade/versionamento:
 * cria nova nota assinada com nota_origem_id e arquiva a original sem alterar seu conteúdo nem assinatura.
 * Acesso restrito a profissional e administrador.
 */
export async function editClinicalNoteAction({
  noteId,
  conteudo,
}: EditClinicalNoteInput): Promise<
  ActionResponse<{ newNote: ClinicalNote; archivedNoteId: string }>
> {
  try {
    const authCtx = await requireStaff();
    const { supabase, user } = authCtx;

    const cleanNoteId = typeof noteId === "string" ? noteId.trim() : "";
    if (!cleanNoteId || !UUID_REGEX.test(cleanNoteId)) {
      return { success: false, message: "ID da nota clínica inválido." };
    }

    const cleanConteudo = typeof conteudo === "string" ? conteudo.trim() : "";
    if (!cleanConteudo) {
      return { success: false, message: "O conteúdo da nota clínica é obrigatório." };
    }

    const { data: notaOriginal, error: fetchErr } = await supabase
      .from("notas_clinicas")
      .select("id, paciente_id, status")
      .eq("id", cleanNoteId)
      .maybeSingle();

    if (fetchErr || !notaOriginal) {
      return { success: false, message: "Nota clínica não encontrada." };
    }

    if (notaOriginal.status !== "Ativo") {
      return {
        success: false,
        message: "Apenas notas clínicas ativas podem ser editadas.",
      };
    }

    // Garante que o paciente vinculado ainda está ativo (soft delete)
    const { data: paciente, error: pacErr } = await supabase
      .from("pacientes")
      .select("id")
      .eq("id", notaOriginal.paciente_id)
      .is("deleted_at", null)
      .maybeSingle();

    if (pacErr || !paciente) {
      return { success: false, message: "Paciente vinculado não encontrado ou inativo." };
    }

    const profissional = await resolveProfessionalName(authCtx);
    const createdAt = new Date().toISOString();

    const signatureResult = assinarPayloadSOAP({
      tipo: "nota_clinica",
      paciente_id: notaOriginal.paciente_id,
      profissional,
      conteudo: cleanConteudo,
      nota_origem_id: notaOriginal.id,
      created_at: createdAt,
    });

    const payloadCanonico = JSON.parse(signatureResult.payloadCanonicoStr);

    // 1. Insere primeiro a nova versão da nota clínica
    const { data: newNote, error: insertErr } = await supabase
      .from("notas_clinicas")
      .insert({
        paciente_id: notaOriginal.paciente_id,
        profissional_id: user.id,
        profissional,
        conteudo: cleanConteudo,
        status: "Ativo",
        nota_origem_id: notaOriginal.id,
        payload_canonico: payloadCanonico,
        payload_hash: signatureResult.payloadHash,
        assinatura: signatureResult.assinatura,
        algoritmo: signatureResult.algoritmo,
        assinado_em: signatureResult.assinadoEm,
        created_at: createdAt,
        updated_at: createdAt,
      })
      .select(CLINICAL_NOTE_COLUMNS)
      .single();

    if (insertErr || !newNote) {
      console.error("[editClinicalNoteAction] Erro ao inserir nova versão:", insertErr?.message);
      return {
        success: false,
        message: insertErr?.message
          ? `Erro ao salvar nova versão da nota: ${insertErr.message}`
          : "Não foi possível salvar a nova versão da nota clínica.",
      };
    }

    // 2. Arquiva a nota original sem alterar conteúdo nem assinatura (com guarda de status Ativo)
    const archivedAt = new Date().toISOString();
    const { data: archivedRow, error: archiveErr } = await supabase
      .from("notas_clinicas")
      .update({
        status: "Arquivado",
        motivo_arquivamento: "nota editada",
        arquivado_em: archivedAt,
        updated_at: archivedAt,
      })
      .eq("id", notaOriginal.id)
      .eq("status", "Ativo")
      .select("id")
      .maybeSingle();

    if (archiveErr || !archivedRow) {
      // Rollback: remove a nova nota inserida caso o arquivamento da original falhe
      const { error: rollbackErr } = await supabase
        .from("notas_clinicas")
        .delete()
        .eq("id", newNote.id);

      if (rollbackErr) {
        console.error(
          "[editClinicalNoteAction] Falha no rollback da nova nota:",
          rollbackErr.message
        );
      }

      return {
        success: false,
        message: archiveErr?.message
          ? `Erro ao arquivar nota original: ${archiveErr.message}`
          : "Não foi possível arquivar a nota original. A edição foi revertida.",
      };
    }

    revalidateClinicalPaths(notaOriginal.paciente_id);

    return {
      success: true,
      message: "Nota clínica atualizada com histórico preservado.",
      data: {
        newNote: newNote as ClinicalNote,
        archivedNoteId: notaOriginal.id,
      },
    };
  } catch (error) {
    if (error instanceof AuthGuardError) {
      return { success: false, message: error.message };
    }
    console.error("[editClinicalNoteAction] Exceção:", error);
    return {
      success: false,
      message:
        error instanceof Error
          ? error.message
          : "Falha inesperada ao editar nota clínica.",
    };
  }
}
