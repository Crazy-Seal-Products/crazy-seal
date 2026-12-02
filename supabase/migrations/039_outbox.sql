-- ============================================================================
-- Outbox: outgoing emails, Zoho CRM pushes and Meta conversion events that
-- are retried until they go.
--
-- Before this, a new lead's staff email, auto-reply, Zoho push and Meta event
-- were started and not waited for, so on Vercel they could be cut off when the
-- response was sent, and a failed one was logged and never tried again
-- (95 of 417 site leads since August had no Zoho id). Warranty emails ran
-- after the response but also had no second try.
--
-- outbox: one row per thing to deliver. The form's route inserts the rows
--   before it answers, then delivers them after the response; the
--   /api/cron/outbox/ job delivers whatever is still waiting.
--   kind         email | zoho_lead | meta_event
--   topic        what it is for, e.g. lead.notification, warranty.confirmation
--   dedupe_key   unique: the same job is never queued twice
--   subject_*    the lead or warranty row it belongs to (for the admin)
--   status       pending -> sending -> sent, or dead after max_attempts;
--                dismissed when staff decide a dead one needs no further try
--   locked_until a 'sending' row past this time was cut off mid-send and is
--                picked up again
-- outbox_claim(ids, limit, lock_seconds): takes rows that are due, marks them
--   sending and counts the attempt in one statement (FOR UPDATE SKIP LOCKED),
--   so the request and the cron can never both send the same row.
-- outbox_prune(): deletes sent and dismissed rows older than 30 days (they
--   hold a copy of the email). Dead rows stay until staff retry or dismiss
--   them.
-- leads.zoho_sync_error: why the last Zoho push failed, shown in the admin.
--
-- Service role only. Add-only and safe to re-run. Until it is applied the app
-- sends directly after the response, as before, and logs
-- "[outbox] queue unavailable".
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.outbox (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind TEXT NOT NULL CHECK (kind IN ('email', 'zoho_lead', 'meta_event')),
  topic TEXT NOT NULL,
  dedupe_key TEXT UNIQUE,
  payload JSONB NOT NULL,
  subject_table TEXT,
  subject_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sending', 'sent', 'dead', 'dismissed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 10 CHECK (max_attempts >= 1),
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  locked_until TIMESTAMPTZ,
  last_error TEXT,
  result JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sent_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_outbox_due ON public.outbox (next_attempt_at) WHERE status IN ('pending', 'sending');
CREATE INDEX IF NOT EXISTS idx_outbox_dead ON public.outbox (created_at DESC) WHERE status = 'dead';
CREATE INDEX IF NOT EXISTS idx_outbox_subject ON public.outbox (subject_table, subject_id);
CREATE INDEX IF NOT EXISTS idx_outbox_sent ON public.outbox (sent_at) WHERE status = 'sent';

ALTER TABLE public.outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.outbox FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.outbox_claim(p_ids UUID[] DEFAULT NULL, p_limit INTEGER DEFAULT 25, p_lock_seconds INTEGER DEFAULT 300)
RETURNS SETOF public.outbox
LANGUAGE sql
SET search_path = public
AS $function$
  UPDATE outbox o
     SET status = 'sending',
         attempts = o.attempts + 1,
         locked_until = NOW() + make_interval(secs => GREATEST(COALESCE(p_lock_seconds, 300), 30)),
         updated_at = NOW()
   WHERE o.id IN (
           SELECT c.id
             FROM outbox c
            WHERE ((c.status = 'pending' AND c.next_attempt_at <= NOW())
                OR (c.status = 'sending' AND c.locked_until < NOW()))
              AND (p_ids IS NULL OR c.id = ANY (p_ids))
            ORDER BY c.next_attempt_at
            LIMIT GREATEST(COALESCE(p_limit, 25), 1)
              FOR UPDATE SKIP LOCKED
         )
  RETURNING o.*;
$function$;

CREATE OR REPLACE FUNCTION public.outbox_prune()
RETURNS INTEGER
LANGUAGE plpgsql
SET search_path = public
AS $function$
DECLARE
  removed INTEGER;
BEGIN
  DELETE FROM outbox
   WHERE (status = 'sent' AND sent_at < NOW() - INTERVAL '30 days')
      OR (status = 'dismissed' AND updated_at < NOW() - INTERVAL '30 days');
  GET DIAGNOSTICS removed = ROW_COUNT;
  RETURN removed;
END;
$function$;

REVOKE ALL ON FUNCTION public.outbox_claim(UUID[], INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.outbox_prune() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.outbox_claim(UUID[], INTEGER, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.outbox_prune() TO service_role;

ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS zoho_sync_error TEXT;

COMMIT;
