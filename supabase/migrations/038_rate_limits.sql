-- ============================================================================
-- Rate limits that hold across Vercel instances.
--
-- Every limiter in the app was a Map in one server's memory
-- (src/lib/ai/guard.ts, the staff sign-in lockout in
-- src/lib/portal/admin/auth.ts). On Vercel each instance has its own memory
-- and instances come and go, so a loop spread over a few instances was never
-- slowed. This keeps the counts in Postgres instead.
--
-- rate_limits: one row per (bucket, window). A bucket is a name plus who is
--   being counted, e.g. "pro-login:ip:203.0.113.9". The app never stores a raw
--   email or IP here: src/lib/security/rate-limit.ts hashes that part.
-- rate_limit_hit(bucket, window_seconds, cost): adds `cost` to the bucket's
--   current window in one statement and returns the new total, so two
--   requests at once can't both read the old count.
-- rate_limit_peek(bucket, window_seconds): the current total without adding.
-- rate_limit_clear(bucket): forget a bucket (a successful sign-in clears the
--   failures counted against that account).
-- rate_limits_prune(): deletes windows older than two days; the daily
--   maintenance cron calls it.
--
-- Service role only, like every other table (029). Add-only and safe to
-- re-run. Until it is applied the app falls back to the old in-memory
-- counters and logs "[rate-limit] shared counter unavailable".
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.rate_limits (
  bucket TEXT NOT NULL,
  window_start TIMESTAMPTZ NOT NULL,
  hits INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (bucket, window_start)
);
CREATE INDEX IF NOT EXISTS idx_rate_limits_window ON public.rate_limits (window_start);

ALTER TABLE public.rate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rate_limits FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.rate_limit_hit(p_bucket TEXT, p_window_seconds INTEGER, p_cost INTEGER DEFAULT 1)
RETURNS INTEGER
LANGUAGE plpgsql
SET search_path = public
AS $function$
DECLARE
  w INTEGER := GREATEST(COALESCE(p_window_seconds, 60), 1);
  started TIMESTAMPTZ := to_timestamp(floor(extract(epoch FROM clock_timestamp()) / w) * w);
  total INTEGER;
BEGIN
  INSERT INTO rate_limits AS r (bucket, window_start, hits)
  VALUES (left(p_bucket, 300), started, GREATEST(COALESCE(p_cost, 1), 0))
  ON CONFLICT (bucket, window_start) DO UPDATE SET hits = r.hits + EXCLUDED.hits
  RETURNING r.hits INTO total;
  RETURN total;
END;
$function$;

CREATE OR REPLACE FUNCTION public.rate_limit_peek(p_bucket TEXT, p_window_seconds INTEGER)
RETURNS INTEGER
LANGUAGE sql
STABLE
SET search_path = public
AS $function$
  SELECT COALESCE((
    SELECT hits FROM rate_limits
     WHERE bucket = left(p_bucket, 300)
       AND window_start = to_timestamp(
             floor(extract(epoch FROM clock_timestamp()) / GREATEST(COALESCE(p_window_seconds, 60), 1))
             * GREATEST(COALESCE(p_window_seconds, 60), 1))
  ), 0);
$function$;

CREATE OR REPLACE FUNCTION public.rate_limit_clear(p_bucket TEXT)
RETURNS VOID
LANGUAGE sql
SET search_path = public
AS $function$
  DELETE FROM rate_limits WHERE bucket = left(p_bucket, 300);
$function$;

CREATE OR REPLACE FUNCTION public.rate_limits_prune()
RETURNS INTEGER
LANGUAGE plpgsql
SET search_path = public
AS $function$
DECLARE
  removed INTEGER;
BEGIN
  DELETE FROM rate_limits WHERE window_start < NOW() - INTERVAL '2 days';
  GET DIAGNOSTICS removed = ROW_COUNT;
  RETURN removed;
END;
$function$;

REVOKE ALL ON FUNCTION public.rate_limit_hit(TEXT, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rate_limit_peek(TEXT, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rate_limit_clear(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rate_limits_prune() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rate_limit_hit(TEXT, INTEGER, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.rate_limit_peek(TEXT, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.rate_limit_clear(TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.rate_limits_prune() TO service_role;

-- Into the record of applied migrations (045), when it is there: in this file's own transaction.
DO $$
BEGIN
  IF to_regclass('public.schema_migrations') IS NOT NULL THEN
    INSERT INTO public.schema_migrations (version, name, applied_at, applied_by)
    VALUES ('038', '038_rate_limits', NOW(), 'self')
    ON CONFLICT (version) DO NOTHING;
  END IF;
END $$;

COMMIT;
