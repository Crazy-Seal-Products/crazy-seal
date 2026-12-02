-- ============================================================================
-- Error tracking: a record of the errors the site threw.
--
-- The site had no error tracking at all: 187 console.error calls whose only
-- reader was whoever opened Vercel's logs, no error pages, and no way to know
-- a form had started failing. src/instrumentation.ts now reports every server
-- error, and the error pages report what breaks in the browser, to
-- src/lib/ops/errors.ts, which writes here (and to Sentry when SENTRY_DSN is
-- set).
--
-- error_events: one row per distinct error per day, with a count. The same
--   error thrown a thousand times is one row counted a thousand times, so a
--   failing page can't fill the table.
--   fingerprint  a hash of where the error came from and its message
--   source       server (a page, route or server action) or client (a browser)
--   message, digest, path, route, method, stack   what staff need to find it.
--                The app strips query strings from path and never stores
--                request bodies, cookies or headers.
-- error_event_record(...): adds one to today's row for the fingerprint, or
--   makes it. Returns the count.
-- error_events_prune(): deletes rows older than 30 days (the daily cron).
--
-- Service role only. Add-only and safe to re-run. Until it is applied errors
-- are still written to the log; they just aren't kept here.
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.error_events (
  fingerprint TEXT NOT NULL,
  day DATE NOT NULL DEFAULT CURRENT_DATE,
  source TEXT NOT NULL CHECK (source IN ('server', 'client')),
  message TEXT NOT NULL,
  digest TEXT,
  path TEXT,
  route TEXT,
  method TEXT,
  stack TEXT,
  count INTEGER NOT NULL DEFAULT 1,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (fingerprint, day)
);
CREATE INDEX IF NOT EXISTS idx_error_events_last_seen ON public.error_events (last_seen_at DESC);

ALTER TABLE public.error_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.error_events FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.error_event_record(
  p_fingerprint TEXT,
  p_source TEXT,
  p_message TEXT,
  p_digest TEXT DEFAULT NULL,
  p_path TEXT DEFAULT NULL,
  p_route TEXT DEFAULT NULL,
  p_method TEXT DEFAULT NULL,
  p_stack TEXT DEFAULT NULL
)
RETURNS INTEGER
LANGUAGE plpgsql
SET search_path = public
AS $function$
DECLARE
  total INTEGER;
BEGIN
  INSERT INTO error_events AS e (fingerprint, day, source, message, digest, path, route, method, stack)
  VALUES (left(p_fingerprint, 64), CURRENT_DATE, p_source, left(p_message, 1000), left(p_digest, 100),
          left(p_path, 500), left(p_route, 300), left(p_method, 10), left(p_stack, 6000))
  ON CONFLICT (fingerprint, day) DO UPDATE
    SET count = e.count + 1,
        last_seen_at = NOW(),
        -- Keep the newest place it happened and the newest digest (what the visitor was shown).
        path = COALESCE(EXCLUDED.path, e.path),
        digest = COALESCE(EXCLUDED.digest, e.digest)
  RETURNING e.count INTO total;
  RETURN total;
END;
$function$;

CREATE OR REPLACE FUNCTION public.error_events_prune()
RETURNS INTEGER
LANGUAGE plpgsql
SET search_path = public
AS $function$
DECLARE
  removed INTEGER;
BEGIN
  DELETE FROM error_events WHERE day < CURRENT_DATE - 30;
  GET DIAGNOSTICS removed = ROW_COUNT;
  RETURN removed;
END;
$function$;

REVOKE ALL ON FUNCTION public.error_event_record(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.error_events_prune() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.error_event_record(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.error_events_prune() TO service_role;

-- Into the record of applied migrations (045), when it is there: in this file's own transaction.
DO $$
BEGIN
  IF to_regclass('public.schema_migrations') IS NOT NULL THEN
    INSERT INTO public.schema_migrations (version, name, applied_at, applied_by)
    VALUES ('041', '041_error_events', NOW(), 'self')
    ON CONFLICT (version) DO NOTHING;
  END IF;
END $$;

COMMIT;
