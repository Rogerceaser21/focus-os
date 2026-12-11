-- A2 (2026-12-10): server drafts for unsaved new tasks (Focus OS task f3f859dc).
--
-- While someone types in Add Task, the text is saved here about 1 s after typing stops, keyed by
-- the task id the panel made when it opened (so Restore + Create can never make a second task).
-- Create Task deletes the draft; a panel that closes without Create (lid, reload, crash) leaves
-- it, and /app offers it back as "Unsaved draft (n)".
--
-- A SEPARATE table on purpose: no task read in src or the edge functions ever sees a draft.
-- Idempotent: safe to run twice. No CREATE EXTENSION and no pg_cron grants: pg_cron already exists
-- (migration 20251212091727) and re-running its set-up failed with 2BP01 on 14 Oct.

CREATE TABLE IF NOT EXISTS public.focusos_task_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid(),
  project_id uuid NULL,
  meeting_id uuid NULL,
  title text,
  description text,
  priority text,
  due_date timestamptz,
  start_date timestamptz,
  end_date timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS focusos_task_drafts_user_updated_idx
  ON public.focusos_task_drafts (user_id, updated_at DESC);

ALTER TABLE public.focusos_task_drafts ENABLE ROW LEVEL SECURITY;

-- Table privileges, the same pattern as focusos_google_tokens / focusos_api_tokens /
-- focusos_account_approvals: signed-in users only (RLS limits them to their own rows), no anon.
REVOKE ALL ON TABLE public.focusos_task_drafts FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.focusos_task_drafts TO authenticated;
GRANT ALL ON TABLE public.focusos_task_drafts TO service_role;

-- Own rows only, for every action.
DROP POLICY IF EXISTS "Users can view their own task drafts" ON public.focusos_task_drafts;
CREATE POLICY "Users can view their own task drafts"
  ON public.focusos_task_drafts FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert their own task drafts" ON public.focusos_task_drafts;
CREATE POLICY "Users can insert their own task drafts"
  ON public.focusos_task_drafts FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update their own task drafts" ON public.focusos_task_drafts;
CREATE POLICY "Users can update their own task drafts"
  ON public.focusos_task_drafts FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete their own task drafts" ON public.focusos_task_drafts;
CREATE POLICY "Users can delete their own task drafts"
  ON public.focusos_task_drafts FOR DELETE
  TO authenticated
  USING (auth.uid() = user_id);

-- updated_at moves on every save (the client also sends it; the server's clock wins).
CREATE OR REPLACE FUNCTION public.focusos_task_drafts_touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS focusos_task_drafts_touch_updated_at ON public.focusos_task_drafts;
CREATE TRIGGER focusos_task_drafts_touch_updated_at
  BEFORE UPDATE ON public.focusos_task_drafts
  FOR EACH ROW EXECUTE FUNCTION public.focusos_task_drafts_touch_updated_at();

-- Drafts older than 30 days delete themselves: one pg_cron job, daily at 03:17 UTC.
-- The database is shared with other apps, so only the job of THIS name is touched: unschedule it
-- if it is there, then schedule it again (re-running this file never makes a second job).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'focusos_task_drafts_cleanup') THEN
    PERFORM cron.unschedule('focusos_task_drafts_cleanup');
  END IF;
  PERFORM cron.schedule(
    'focusos_task_drafts_cleanup',
    '17 3 * * *',
    $job$DELETE FROM public.focusos_task_drafts WHERE updated_at < now() - interval '30 days'$job$
  );
END;
$$;
