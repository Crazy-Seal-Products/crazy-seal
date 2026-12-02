-- ============================================================================
-- Scheduled jobs: a record of each job's last run, one run at a time, and a
-- minimum time between runs.
--
-- The site's scheduled jobs (/api/cron/*: the outbox sweep, the Shopify
-- catch-up, the daily cleanup, the contractor quote resend and the quote
-- follow-ups) are started by Vercel Cron with a plain GET. When CRON_SECRET is
-- set, only a call carrying it runs a job. When it is NOT set (it could not be
-- set in production when this was written), the routes can't tell Vercel's
-- call from anyone else's, so instead of trusting the caller they make extra
-- calls harmless: a job that ran recently enough answers "not due yet" and
-- does nothing. That check has to hold across every server instance, so it
-- lives here.
--
-- scheduled_jobs: one row per job, made the first time it runs.
--   last_started_at / last_finished_at / last_succeeded_at
--   last_status    running | ok | failed
--   last_trigger   schedule | manual, and last_run_by (staff email) for manual
--   last_result    what the run reported (counts; no customer data)
--   locked_until   set while a run is in progress; it expires by itself, so a
--                  run that died doesn't block the job for ever
--   run_token      identifies the run that holds the lock
--
-- scheduled_job_begin(job, min_interval_seconds, retry_seconds, lock_seconds,
--                     trigger, run_by) -> { decision, token?, next_at? }
--   In one transaction, with the job's row locked:
--     busy     another run holds the lock (one run at a time, always)
--     not_due  min_interval_seconds > 0 and either the last SUCCESSFUL run was
--              less than that long ago, or the last attempt failed (or died)
--              less than retry_seconds ago. The caller passes 0 when the call
--              is trusted (it carried CRON_SECRET, or a developer pressed Run
--              now), and the job's own interval when it is not.
--     run      the lock is taken; the caller runs the job and then calls
--              scheduled_job_finish with the token.
-- scheduled_job_finish(job, token, ok, result): records the outcome and frees
--   the lock, but only for the run that holds it: a run that outlived its lock
--   and was replaced can't overwrite the newer run's record.
--
-- Service role only, like every other table (029). Add-only and safe to
-- re-run. Until it is applied the jobs still run: with CRON_SECRET set exactly
-- as before, and without it the minimum interval is kept per server instance
-- (src/lib/ops/jobs.ts), which is still far tighter than the open routes the
-- site had.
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
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.scheduled_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.scheduled_jobs FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.scheduled_job_begin(
  p_job TEXT,
  p_min_interval_seconds INTEGER,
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
  min_interval INTEGER := GREATEST(COALESCE(p_min_interval_seconds, 0), 0);
  retry INTEGER := GREATEST(COALESCE(p_retry_seconds, 0), 0);
  due TIMESTAMPTZ := NULL;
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

  IF min_interval > 0 THEN
    IF r.last_succeeded_at IS NOT NULL THEN
      due := r.last_succeeded_at + make_interval(secs => min_interval);
    END IF;
    -- A run that failed, or never reported back, may be tried again sooner than a whole
    -- interval, but not straight away: an open route must not be a way to hammer a job.
    IF r.last_status IS DISTINCT FROM 'ok' AND r.last_started_at IS NOT NULL THEN
      due := GREATEST(COALESCE(due, r.last_started_at), r.last_started_at + make_interval(secs => retry));
    END IF;
    IF due IS NOT NULL AND due > right_now THEN
      RETURN jsonb_build_object('decision', 'not_due', 'next_at', due);
    END IF;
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
      updated_at = right_now
  WHERE job = p_job AND run_token = p_token;
  GET DIAGNOSTICS changed = ROW_COUNT;
  RETURN changed > 0;
END;
$function$;

REVOKE ALL ON FUNCTION public.scheduled_job_begin(TEXT, INTEGER, INTEGER, INTEGER, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.scheduled_job_finish(TEXT, UUID, BOOLEAN, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.scheduled_job_begin(TEXT, INTEGER, INTEGER, INTEGER, TEXT, TEXT) TO service_role;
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
