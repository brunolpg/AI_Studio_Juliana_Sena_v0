"use client";

import React, { useEffect, useState } from "react";
import { AlertCircle, FileText, Info, Loader2, Save, X } from "lucide-react";
import {
  createClinicalNoteAction,
  editClinicalNoteAction,
} from "@/actions/clinical-notes-actions";
import { useToast } from "@/components/ui/toast";
import type { ClinicalNote } from "@/types/clinical-record";

interface ClinicalNoteModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  pacienteId: string;
  pacienteNome: string;
  initialNote?: ClinicalNote | null;
}

export function ClinicalNoteModal({
  isOpen,
  onClose,
  onSuccess,
  pacienteId,
  pacienteNome,
  initialNote = null,
}: ClinicalNoteModalProps) {
  const { toast } = useToast();
  const isEditMode = Boolean(initialNote?.id);

  const [conteudo, setConteudo] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setConteudo(initialNote?.conteudo ?? "");
      setErrorMessage(null);
      setIsSubmitting(false);
    }
  }, [isOpen, initialNote]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !isSubmitting) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, isSubmitting, onClose]);

  if (!isOpen) return null;

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmitting) return;

    const cleanContent = conteudo.trim();
    if (!cleanContent) {
      setErrorMessage("Informe o texto da nota clínica antes de salvar.");
      return;
    }

    setErrorMessage(null);
    setIsSubmitting(true);

    try {
      const response =
        isEditMode && initialNote
          ? await editClinicalNoteAction({
              noteId: initialNote.id,
              conteudo: cleanContent,
            })
          : await createClinicalNoteAction({
              pacienteId,
              conteudo: cleanContent,
            });

      if (!response.success) {
        const msg =
          response.message ||
          (isEditMode
            ? "Não foi possível salvar a edição da nota clínica."
            : "Não foi possível registrar a nota clínica.");
        setErrorMessage(msg);
        toast({
          type: "error",
          title: isEditMode ? "Erro ao editar nota clínica" : "Erro ao criar nota clínica",
          description: msg,
        });
        return;
      }

      toast({
        type: "success",
        title: isEditMode ? "Nota clínica atualizada!" : "Nota clínica registrada!",
        description:
          response.message ||
          (isEditMode
            ? "Nova versão assinada salva e versão anterior arquivada."
            : "A nota clínica foi salva com assinatura digital."),
      });

      onSuccess();
      onClose();
    } catch (error) {
      const msg =
        error instanceof Error
          ? error.message
          : "Falha inesperada ao salvar a nota clínica.";
      setErrorMessage(msg);
      toast({
        type: "error",
        title: "Erro inesperado",
        description: msg,
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-on-surface/50 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="clinical-note-modal-title"
      onClick={(event) => {
        if (event.target === event.currentTarget && !isSubmitting) {
          onClose();
        }
      }}
    >
      <div className="relative w-full max-w-2xl bg-surface-container-lowest rounded-t-md-2xl sm:rounded-md-2xl border border-outline shadow-xl overflow-hidden max-h-[85dvh] flex flex-col">
        {/* Cabeçalho */}
        <div className="p-4 sm:p-5 md:p-6 border-b border-outline-variant bg-surface-container flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-md-lg bg-primary-container text-on-primary-container flex items-center justify-center shrink-0">
              <FileText className="w-5 h-5" />
            </div>
            <h3
              id="clinical-note-modal-title"
              className="text-base sm:text-lg font-bold text-on-surface truncate"
            >
              {isEditMode ? "Editar Nota Clínica" : "Nova Nota Clínica"}
            </h3>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            aria-label="Fechar modal"
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high transition-colors cursor-pointer disabled:opacity-50"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Formulário */}
        <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0">
          <div className="p-4 sm:p-5 md:p-6 space-y-4 overflow-y-auto flex-1">
            {/* Campo 1: Paciente (somente leitura) */}
            <div className="space-y-1.5">
              <label
                htmlFor="clinical-note-patient"
                className="block text-xs font-semibold text-on-surface-variant"
              >
                Paciente
              </label>
              <input
                id="clinical-note-patient"
                type="text"
                value={pacienteNome}
                readOnly
                disabled
                aria-readonly="true"
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-md-md border border-outline-variant bg-surface-container text-on-surface-variant text-sm font-medium cursor-not-allowed select-none"
              />
            </div>

            {/* Campo 2: Nota Clínica */}
            <div className="space-y-1.5">
              <label
                htmlFor="clinical-note-content"
                className="block text-xs font-semibold text-on-surface"
              >
                Nota Clínica *
              </label>
              <textarea
                id="clinical-note-content"
                value={conteudo}
                onChange={(event) => {
                  setConteudo(event.target.value);
                  if (errorMessage) setErrorMessage(null);
                }}
                disabled={isSubmitting}
                required
                placeholder="Digite as observações clínicas, orientações ou registros adicionais sobre o paciente..."
                className="w-full min-h-[220px] resize-y p-3.5 rounded-md-md border border-outline bg-surface-container-lowest text-on-surface placeholder:text-on-surface-variant text-sm leading-relaxed focus:outline-none focus:ring-2 focus:ring-primary/40 focus:border-primary transition-colors disabled:opacity-60"
              />
            </div>

            {/* Aviso de versionamento em modo edição */}
            {isEditMode && (
              <div className="flex items-start gap-2.5 p-3 rounded-md-md bg-warning-container text-on-warning-container border border-warning/30 text-xs leading-relaxed">
                <Info className="w-4 h-4 text-warning shrink-0 mt-0.5" />
                <span>
                  Ao salvar, será gerada uma nova versão assinada da nota e a versão
                  anterior será arquivada com o motivo{" "}
                  <strong>&quot;nota editada&quot;</strong>.
                </span>
              </div>
            )}

            {/* Feedback de erro */}
            {errorMessage && (
              <div
                role="alert"
                className="flex items-start gap-2.5 p-3 rounded-md-md bg-error-container text-on-error-container border border-error text-xs leading-relaxed"
              >
                <AlertCircle className="w-4 h-4 text-error shrink-0 mt-0.5" />
                <span>{errorMessage}</span>
              </div>
            )}
          </div>

          {/* Rodapé */}
          <div className="p-4 sm:p-5 border-t border-outline-variant bg-surface-container flex flex-wrap items-center justify-end gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="min-h-[44px] px-5 py-2.5 rounded-full border border-outline bg-surface-container-lowest text-on-surface hover:bg-surface-container-high text-xs sm:text-sm font-semibold transition-colors cursor-pointer disabled:opacity-60"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isSubmitting || !conteudo.trim()}
              className="min-h-[44px] px-5 py-2.5 rounded-full bg-primary text-on-primary hover:brightness-105 text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-60 active:scale-[0.98]"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  <span>Salvando...</span>
                </>
              ) : (
                <>
                  <Save className="w-4 h-4 shrink-0" />
                  <span>{isEditMode ? "Salvar Nova Versão" : "Salvar Nota Clínica"}</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
