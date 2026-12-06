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
--                picked up again (unless that was its last attempt: then it
--                is dead)
--   claim_token  which claim of the row a worker holds; the worker records
--                its result only while the token still matches, so a worker
--                whose lock ran out can't overwrite the one that took over
-- outbox_claim(ids, limit, lock_seconds): takes rows that are due, marks them
--   sending and gives the claim a new token in one statement (FOR UPDATE SKIP
--   LOCKED), so the request and the cron can never both send the same row.
--   The attempt is counted by the worker when it starts the row (under its
--   token), so rows in a batch the worker never got to keep their tries.
-- insert_with_outbox(table, row, jobs): saves a form submission (a lead or a
--   warranty registration, claim or transfer) and its outbox rows in one
--   transaction: a saved submission always has its deliveries queued.
-- outbox_prune(): deletes sent and dismissed rows older than 30 days (they
--   hold a copy of the email). Dead rows stay until staff retry or dismiss
--   them.
-- leads.zoho_sync_error: why the last Zoho push failed, shown in the admin.
--
-- Service role only. Add-only and safe to re-run (it has not been applied to
-- production yet; if an earlier copy of it was, re-running it adds what is
-- new). Until it is applied the app saves the submission, then sends directly
-- after the response, as before, and logs "[outbox] queue unavailable".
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
-- Which claim of a row a worker holds: its result is recorded only while this still matches, so a
-- worker whose lock ran out (and whose row another worker took over) can't overwrite the result.
ALTER TABLE public.outbox ADD COLUMN IF NOT EXISTS claim_token UUID;
CREATE INDEX IF NOT EXISTS idx_outbox_due ON public.outbox (next_attempt_at) WHERE status IN ('pending', 'sending');
CREATE INDEX IF NOT EXISTS idx_outbox_dead ON public.outbox (created_at DESC) WHERE status = 'dead';
CREATE INDEX IF NOT EXISTS idx_outbox_subject ON public.outbox (subject_table, subject_id);
CREATE INDEX IF NOT EXISTS idx_outbox_sent ON public.outbox (sent_at) WHERE status = 'sent';

ALTER TABLE public.outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.outbox FROM PUBLIC, anon, authenticated;

-- An earlier version of this file made outbox_claim a SQL function; it is plpgsql now.
CREATE OR REPLACE FUNCTION public.outbox_claim(p_ids UUID[] DEFAULT NULL, p_limit INTEGER DEFAULT 25, p_lock_seconds INTEGER DEFAULT 300)
RETURNS SETOF public.outbox
LANGUAGE plpgsql
SET search_path = public
AS $function$
BEGIN
  -- A row cut off on its last attempt (its lock ran out while sending) is not tried again: it gave up.
  UPDATE outbox o
     SET status = 'dead',
         locked_until = NULL,
         claim_token = NULL,
         last_error = COALESCE(o.last_error || ' / ', '') || 'cut off during its last attempt',
         updated_at = NOW()
   WHERE o.status = 'sending' AND o.locked_until < NOW() AND o.attempts >= o.max_attempts
     AND (p_ids IS NULL OR o.id = ANY (p_ids));

  RETURN QUERY
  UPDATE outbox o
     SET status = 'sending',
         locked_until = NOW() + make_interval(secs => GREATEST(COALESCE(p_lock_seconds, 300), 30)),
         claim_token = gen_random_uuid(),
         updated_at = NOW()
   WHERE o.id IN (
           SELECT c.id
             FROM outbox c
            WHERE ((c.status = 'pending' AND c.next_attempt_at <= NOW())
                OR (c.status = 'sending' AND c.locked_until < NOW() AND c.attempts < c.max_attempts))
              AND (p_ids IS NULL OR c.id = ANY (p_ids))
            ORDER BY c.next_attempt_at
            LIMIT GREATEST(COALESCE(p_limit, 25), 1)
              FOR UPDATE SKIP LOCKED
         )
  RETURNING o.*;
END;
$function$;

-- A form's submission and its deliveries, saved together: the row (leads, or one of the three
-- warranty tables) and its outbox jobs in one transaction, so a submission that was saved always
-- has its emails and CRM push queued. The app chooses the row's id, so the jobs can name it.
-- Every key of p_row must be a column of the table. Returns the saved row and the new outbox ids.
CREATE OR REPLACE FUNCTION public.insert_with_outbox(p_table TEXT, p_row JSONB, p_jobs JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public
AS $function$
DECLARE
  k TEXT;
  cols TEXT;
  vals TEXT;
  saved JSONB;
  ids JSONB;
BEGIN
  IF p_table NOT IN ('leads', 'warranty_registrations', 'warranty_claims', 'warranty_transfers') THEN
    RAISE EXCEPTION 'insert_with_outbox: % takes no submissions', p_table;
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_row) LOOP
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = p_table AND column_name = k) THEN
      RAISE EXCEPTION USING ERRCODE = '42703', MESSAGE = format('insert_with_outbox: no column %s.%s', p_table, k);
    END IF;
  END LOOP;
  SELECT string_agg(format('%I', key), ', '), string_agg(format('r.%I', key), ', ')
    INTO cols, vals
    FROM jsonb_object_keys(p_row) AS key;
  EXECUTE format('INSERT INTO public.%1$I AS t (%2$s) SELECT %3$s FROM jsonb_populate_record(NULL::public.%1$I, $1) AS r RETURNING to_jsonb(t.*)', p_table, cols, vals)
    USING p_row INTO saved;

  WITH added AS (
    INSERT INTO outbox (kind, topic, dedupe_key, payload, subject_table, subject_id, max_attempts)
    SELECT j->>'kind', j->>'topic', j->>'dedupe_key', j->'payload', j->>'subject_table', j->>'subject_id', COALESCE((j->>'max_attempts')::INTEGER, 10)
      FROM jsonb_array_elements(COALESCE(p_jobs, '[]'::jsonb)) AS j
    ON CONFLICT (dedupe_key) DO NOTHING
    RETURNING id
  )
  SELECT COALESCE(jsonb_agg(id), '[]'::jsonb) INTO ids FROM added;

  RETURN jsonb_build_object('row', saved, 'outbox_ids', ids);
END;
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
REVOKE ALL ON FUNCTION public.insert_with_outbox(TEXT, JSONB, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.outbox_claim(UUID[], INTEGER, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.outbox_prune() TO service_role;
GRANT EXECUTE ON FUNCTION public.insert_with_outbox(TEXT, JSONB, JSONB) TO service_role;

ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS zoho_sync_error TEXT;

-- Into the record of applied migrations (045), when it is there: in this file's own transaction.
DO $$
BEGIN
  IF to_regclass('public.schema_migrations') IS NOT NULL THEN
    INSERT INTO public.schema_migrations (version, name, applied_at, applied_by)
    VALUES ('039', '039_outbox', NOW(), 'self')
    ON CONFLICT (version) DO NOTHING;
  END IF;
END $$;

COMMIT;
