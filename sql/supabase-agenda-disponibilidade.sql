-- ==============================================================================
-- MIGRATION DDL & RLS: GESTÃO DE DISPONIBILIDADE DA AGENDA (BLOQUEIOS/LIBERAÇÕES)
-- Dra. Juliana Sena - Gestão Clínica & Prontuário
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.agenda_disponibilidade (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  data DATE NOT NULL,
  tipo TEXT NOT NULL CHECK (tipo IN ('bloqueio', 'liberacao')),
  dia_inteiro BOOLEAN NOT NULL DEFAULT false,
  horario_inicio TEXT,
  horario_fim TEXT,
  motivo TEXT,
  google_event_id TEXT,
  synced_with_google BOOLEAN NOT NULL DEFAULT false,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT agenda_disponibilidade_horario_check CHECK (
    dia_inteiro = true
    OR (
      horario_inicio IS NOT NULL
      AND horario_fim IS NOT NULL
      AND horario_inicio ~ '^\d{2}:\d{2}(:\d{2})?$'
      AND horario_fim ~ '^\d{2}:\d{2}(:\d{2})?$'
    )
  )
);

CREATE INDEX IF NOT EXISTS idx_agenda_disponibilidade_data
  ON public.agenda_disponibilidade (data);

CREATE INDEX IF NOT EXISTS idx_agenda_disponibilidade_data_tipo
  ON public.agenda_disponibilidade (data, tipo);

CREATE INDEX IF NOT EXISTS idx_agenda_disponibilidade_google_event_id
  ON public.agenda_disponibilidade (google_event_id)
  WHERE google_event_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.set_agenda_disponibilidade_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_agenda_disponibilidade_updated_at ON public.agenda_disponibilidade;
CREATE TRIGGER trg_agenda_disponibilidade_updated_at
  BEFORE UPDATE ON public.agenda_disponibilidade
  FOR EACH ROW
  EXECUTE FUNCTION public.set_agenda_disponibilidade_updated_at();

ALTER TABLE public.agenda_disponibilidade ENABLE ROW LEVEL SECURITY;

GRANT USAGE ON SCHEMA public TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.agenda_disponibilidade TO authenticated;

DROP POLICY IF EXISTS "agenda_disponibilidade_select_authenticated" ON public.agenda_disponibilidade;
CREATE POLICY "agenda_disponibilidade_select_authenticated"
  ON public.agenda_disponibilidade
  FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS "agenda_disponibilidade_insert_staff" ON public.agenda_disponibilidade;
CREATE POLICY "agenda_disponibilidade_insert_staff"
  ON public.agenda_disponibilidade
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_profissional_ou_admin());

DROP POLICY IF EXISTS "agenda_disponibilidade_update_staff" ON public.agenda_disponibilidade;
CREATE POLICY "agenda_disponibilidade_update_staff"
  ON public.agenda_disponibilidade
  FOR UPDATE
  TO authenticated
  USING (public.is_profissional_ou_admin())
  WITH CHECK (public.is_profissional_ou_admin());

DROP POLICY IF EXISTS "agenda_disponibilidade_delete_staff" ON public.agenda_disponibilidade;
CREATE POLICY "agenda_disponibilidade_delete_staff"
  ON public.agenda_disponibilidade
  FOR DELETE
  TO authenticated
  USING (public.is_profissional_ou_admin());
