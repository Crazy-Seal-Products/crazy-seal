-- ============================================================================
-- Scheduled jobs: a record of each job's last run, one run at a time, and
-- (for calls nobody vouched for) one run per scheduled slot.
--
-- The site's scheduled jobs (/api/cron/*: the outbox sweep, the Shopify
-- catch-up, the daily cleanup, the contractor quote resend and the quote
-- follow-ups) are started by Vercel Cron with a plain GET. When CRON_SECRET is
-- set, only a call carrying it runs a job. When it is NOT set (it could not be
-- set in production when this was written), the routes can't tell Vercel's
-- call from anyone else's, so instead of trusting the caller they make extra
-- calls harmless: a job runs only in one of its scheduled slots, once per
-- slot. That check has to hold across every server instance, so it lives
-- here.
--
-- A slot is one of the job's scheduled times (vercel.json), from the top of
-- its hour until 75 minutes after it (Vercel's Hobby plan starts a job
-- anywhere within its hour). The app works out which slot a call falls in
-- (src/lib/ops/jobs.ts) and passes it; a call outside every slot is turned
-- away before it gets here. So a call before the scheduled hour can't run the
-- job early and use up the scheduled run.
--
-- scheduled_jobs: one row per job, made the first time it runs.
--   last_started_at / last_finished_at / last_succeeded_at
--   last_status    running | ok | failed
--   last_trigger   schedule | manual, and last_run_by (staff email) for manual
--   last_result    what the run reported (counts; no customer data)
--   locked_until   set while a run is in progress; it expires by itself, so a
--                  run that died doesn't block the job for ever
--   run_token      identifies the run that holds the lock
--   slot_at        the latest slot an untrusted call ran in, slot_tries how
--                  many runs it has started, slot_done whether one worked
--   run_slot       the slot of the run in progress (null for a trusted run)
--
-- scheduled_job_begin(job, slot, max_tries, retry_seconds, lock_seconds,
--                     trigger, run_by) -> { decision, token?, next_at? }
--   In one transaction, with the job's row locked:
--     busy     another run holds the lock (one run at a time, always)
--     not_due  slot is given (the call is not trusted) and that slot's run
--              already worked, or has been started max_tries times, or its
--              last try was less than retry_seconds ago
--     run      the lock is taken; the caller runs the job and then calls
--              scheduled_job_finish with the token.
--   A trusted call (it carried CRON_SECRET, or a developer pressed Run now)
--   passes no slot: only the lock applies, and the slot is left as it was.
-- scheduled_job_finish(job, token, ok, result): records the outcome and frees
--   the lock, but only for the run that holds it: a run that outlived its lock
--   and was replaced can't overwrite the newer run's record. A slot run that
--   worked marks its slot done.
--
-- Service role only, like every other table (029). Add-only and safe to
-- re-run (an earlier copy of this file had a scheduled_job_begin taking a
-- minimum interval; it is replaced). Until it is applied the jobs still run
-- with CRON_SECRET set, exactly as before; without it, the cron routes answer
-- 503 and no job runs on schedule, so with CRON_SECRET unset apply this
-- before deploying.
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.scheduled_jobs (
  job               TEXT PRIMARY KEY,
  last_started_at   TIMESTAMPTZ,
  last_finished_at  TIMESTAMPTZ,
  last_succeeded_at TIMESTAMPTZ,
  last_status       TEXT CHECK (last_status IN ('running', 'ok', 'failed')),
  last_trigger      TEXT CHECK (last_trigger IN ('schedule', 'manual')),
  last_run_by       TEXT,
  last_result       JSONB,
  locked_until      TIMESTAMPTZ,
  run_token         UUID,
  slot_at           TIMESTAMPTZ,
  slot_tries        INTEGER NOT NULL DEFAULT 0,
  slot_done         BOOLEAN NOT NULL DEFAULT false,
  run_slot          TIMESTAMPTZ,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.scheduled_jobs ADD COLUMN IF NOT EXISTS slot_at TIMESTAMPTZ;
ALTER TABLE public.scheduled_jobs ADD COLUMN IF NOT EXISTS slot_tries INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.scheduled_jobs ADD COLUMN IF NOT EXISTS slot_done BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.scheduled_jobs ADD COLUMN IF NOT EXISTS run_slot TIMESTAMPTZ;

ALTER TABLE public.scheduled_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.scheduled_jobs FROM PUBLIC, anon, authenticated;

-- The earlier minimum-interval version, if an earlier copy of this file was applied.
DROP FUNCTION IF EXISTS public.scheduled_job_begin(TEXT, INTEGER, INTEGER, INTEGER, TEXT, TEXT);

CREATE OR REPLACE FUNCTION public.scheduled_job_begin(
  p_job TEXT,
  p_slot TIMESTAMPTZ,
  p_max_tries INTEGER,
  p_retry_seconds INTEGER,
  p_lock_seconds INTEGER,
  p_trigger TEXT,
  p_run_by TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public
AS $function$
DECLARE
  r scheduled_jobs%ROWTYPE;
  right_now TIMESTAMPTZ := clock_timestamp();
  max_tries INTEGER := GREATEST(COALESCE(p_max_tries, 1), 1);
  retry INTEGER := GREATEST(COALESCE(p_retry_seconds, 0), 0);
  tries INTEGER := 1;
  token UUID := gen_random_uuid();
BEGIN
  IF p_job IS NULL OR length(p_job) = 0 OR length(p_job) > 100 THEN
    RAISE EXCEPTION 'scheduled_job_begin: bad job name';
  END IF;

  INSERT INTO scheduled_jobs (job) VALUES (p_job) ON CONFLICT (job) DO NOTHING;
  -- Everyone asking about this job waits here, so two callers can't both decide to run.
  SELECT * INTO r FROM scheduled_jobs WHERE job = p_job FOR UPDATE;
  right_now := clock_timestamp();

  IF r.locked_until IS NOT NULL AND r.locked_until > right_now THEN
    RETURN jsonb_build_object('decision', 'busy', 'next_at', r.locked_until);
  END IF;

  -- An untrusted call, in the slot the app worked out: once per slot, a few tries if it fails.
  IF p_slot IS NOT NULL AND r.slot_at IS NOT DISTINCT FROM p_slot THEN
    IF r.slot_done OR r.slot_tries >= max_tries THEN
      RETURN jsonb_build_object('decision', 'not_due', 'next_at', NULL);
    END IF;
    -- Not straight away after a failed try: an open route must not be a way to hammer a job.
    IF r.last_started_at IS NOT NULL AND r.last_started_at + make_interval(secs => retry) > right_now THEN
      RETURN jsonb_build_object('decision', 'not_due', 'next_at', r.last_started_at + make_interval(secs => retry));
    END IF;
    tries := r.slot_tries + 1;
  END IF;

  UPDATE scheduled_jobs
  SET last_started_at = right_now,
      last_finished_at = NULL,
      last_status = 'running',
      last_trigger = CASE WHEN p_trigger = 'manual' THEN 'manual' ELSE 'schedule' END,
      last_run_by = left(p_run_by, 200),
      last_result = NULL,
      locked_until = right_now + make_interval(secs => GREATEST(COALESCE(p_lock_seconds, 300), 30)),
      run_token = token,
      slot_at = CASE WHEN p_slot IS NULL THEN slot_at ELSE p_slot END,
      slot_tries = CASE WHEN p_slot IS NULL THEN slot_tries ELSE tries END,
      slot_done = CASE WHEN p_slot IS NULL THEN slot_done ELSE false END,
      run_slot = p_slot,
      updated_at = right_now
  WHERE job = p_job;

  RETURN jsonb_build_object('decision', 'run', 'token', token);
END;
$function$;

CREATE OR REPLACE FUNCTION public.scheduled_job_finish(p_job TEXT, p_token UUID, p_ok BOOLEAN, p_result JSONB DEFAULT NULL)
RETURNS BOOLEAN
LANGUAGE plpgsql
SET search_path = public
AS $function$
DECLARE
  right_now TIMESTAMPTZ := clock_timestamp();
  changed INTEGER;
BEGIN
  UPDATE scheduled_jobs
  SET last_finished_at = right_now,
      last_status = CASE WHEN p_ok THEN 'ok' ELSE 'failed' END,
      last_succeeded_at = CASE WHEN p_ok THEN right_now ELSE last_succeeded_at END,
      last_result = p_result,
      locked_until = NULL,
      slot_done = CASE WHEN p_ok AND run_slot IS NOT NULL AND run_slot IS NOT DISTINCT FROM slot_at THEN true ELSE slot_done END,
      updated_at = right_now
  WHERE job = p_job AND run_token = p_token;
  GET DIAGNOSTICS changed = ROW_COUNT;
  RETURN changed > 0;
END;
$function$;

REVOKE ALL ON FUNCTION public.scheduled_job_begin(TEXT, TIMESTAMPTZ, INTEGER, INTEGER, INTEGER, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.scheduled_job_finish(TEXT, UUID, BOOLEAN, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.scheduled_job_begin(TEXT, TIMESTAMPTZ, INTEGER, INTEGER, INTEGER, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.scheduled_job_finish(TEXT, UUID, BOOLEAN, JSONB) TO service_role;

-- Into the record of applied migrations (045), when it is there.
DO $$
BEGIN
  IF to_regclass('public.schema_migrations') IS NOT NULL THEN
    INSERT INTO public.schema_migrations (version, name, applied_at, applied_by)
    VALUES ('046', '046_scheduled_jobs', NOW(), 'self')
    ON CONFLICT (version) DO NOTHING;
  END IF;
END $$;

COMMIT;
