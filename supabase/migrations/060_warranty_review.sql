-- ============================================================================
-- Warranty registrations are reviewed before the certificate is sent
-- (the 2026-12-08 team meeting).
--
-- Until now a registration was answered at once with "here's your warranty
-- certificate", whether or not anyone had looked at it. From now on:
--   1. On submission the customer is told their registration was received and
--      that the team is reviewing it. No certificate.
--   2. A reviewer approves it (the certificate is emailed then), or asks for
--      more: better photos, the order number, install details. The customer
--      or contractor adds them on a signed page, and it comes back for review.
--
-- warranty_registrations
--   status               submitted (needs review) | flagged (needs more info,
--                        waiting on the customer) | resubmitted (the customer
--                        added what was asked for) | approved | not_approved
--                        (the team won't approve it: a repair, a duplicate,
--                        junk; no email goes out, the sales rep tells the
--                        customer). The certificate opens only when approved.
--   review_required      true for a registration filed under this review. The
--                        app sets it; everything filed before stays false.
--   status_before_review the status a registration had before this migration
--                        counted it approved (the backfill below), so the
--                        old value isn't lost.
--   approved_at, info_requested_at, resubmitted_at   when each last happened
--   info_request         what the reviewer asked for: {"items": [...], "note": "..."}
--   not_approved_at, not_approved_reason   when it was marked Not approved, and
--                        why: {"reason": "repair" | "duplicate" | ..., "note": "..."}.
--                        Staff only.
--   reviewed_by_email, reviewed_by_name   who last approved it, asked for more or marked it Not approved
--                        (reviewed_at, from 003, says when). Text rather than
--                        the staff id: the backup admin logins have no staff row.
--
--   Backfill: every registration that exists now was emailed its certificate
--   when it came in, so each counts as approved and no certificate link that
--   is already out stops working. Its old status is kept in
--   status_before_review. The status column's default becomes 'approved', so a
--   row added without going through the review (an old copy of the app still
--   running between this migration and the deploy, or a legacy import, both
--   of which email or have emailed the certificate) also counts as approved.
--   The app always writes 'submitted' for a new reviewed registration.
--
--   warranty_keep_pre_review_approved (trigger): a registration filed before
--   the review (review_required false) stays approved, whatever writes its
--   status. The old admin could still set Flagged from its status menu or its
--   photo sorter while it runs beside this migration; without the trigger that
--   customer's certificate link would stop opening.
--
--   Order: deploy the code first, then apply this file. The code works the old
--   way until the file is applied (it asks warranty_review_on()), and switches
--   to the review on its own within a minute of it.
--
-- warranty_review_events: the registration's timeline. Who approved it or
--   asked for more and what they asked, when the customer added photos, each
--   email sent (with its outbox ids), undone approvals, re-sent certificates,
--   Not approved (and put back), and staff's internal notes. Never shown to
--   customers.
--
-- warranty_review_on(): true. The app calls it to know this migration is
--   applied. Until it is, registrations work as they always have (the
--   certificate goes out at once) and the admin says the review is off.
--
-- warranty_review_step(id, from, patch, jobs, event, cancel): one review step
--   in one transaction. It locks the registration, checks its status is one of
--   `from` (so two staff approving at once send one certificate), takes back
--   the outbox rows in `cancel` only while every one of them is still there
--   and none has been sent (undoing an approval; a sent email is deleted after
--   30 days, so one that is gone counts as sent), applies `patch` (only the review's own columns, the marketing
--   classification saved with an approval, and the photos and order number a
--   customer can add), queues `jobs` in the outbox and records `event`. The
--   status change, its emails and its timeline entry are saved together or not
--   at all. Returns {ok, row, outbox_ids, was} or {ok: false, reason, status}.
--
-- Service role only. Add-only and safe to run twice: the backfill only
-- touches rows that aren't approved and weren't filed under the review.
-- ============================================================================

BEGIN;

-- Gives up rather than queue behind a long write (which would hold up every read of the table
-- behind it). If it times out, run it again at a quieter moment.
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.warranty_registrations ADD COLUMN IF NOT EXISTS review_required BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.warranty_registrations ADD COLUMN IF NOT EXISTS status_before_review TEXT;
ALTER TABLE public.warranty_registrations ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ;
ALTER TABLE public.warranty_registrations ADD COLUMN IF NOT EXISTS info_requested_at TIMESTAMPTZ;
ALTER TABLE public.warranty_registrations ADD COLUMN IF NOT EXISTS info_request JSONB;
ALTER TABLE public.warranty_registrations ADD COLUMN IF NOT EXISTS resubmitted_at TIMESTAMPTZ;
ALTER TABLE public.warranty_registrations ADD COLUMN IF NOT EXISTS reviewed_by_email TEXT;
ALTER TABLE public.warranty_registrations ADD COLUMN IF NOT EXISTS reviewed_by_name TEXT;
ALTER TABLE public.warranty_registrations ADD COLUMN IF NOT EXISTS not_approved_at TIMESTAMPTZ;
ALTER TABLE public.warranty_registrations ADD COLUMN IF NOT EXISTS not_approved_reason JSONB;

-- Everything filed before the review counts as approved (its certificate was emailed when it came in).
UPDATE public.warranty_registrations
   SET status_before_review = COALESCE(status_before_review, status, 'submitted'),
       status = 'approved'
 WHERE review_required = false
   AND status IS DISTINCT FROM 'approved';

-- A row added without the review (an old copy of the app, a legacy import) counts as approved too.
ALTER TABLE public.warranty_registrations ALTER COLUMN status SET DEFAULT 'approved';

-- And stays approved: its certificate went out when it came in.
CREATE OR REPLACE FUNCTION public.warranty_keep_pre_review_approved()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $function$
BEGIN
  IF NEW.review_required IS NOT TRUE AND NEW.status IS DISTINCT FROM 'approved' THEN
    NEW.status := 'approved';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE TRIGGER warranty_keep_pre_review_approved
  BEFORE INSERT OR UPDATE OF status, review_required ON public.warranty_registrations
  FOR EACH ROW EXECUTE FUNCTION public.warranty_keep_pre_review_approved();

-- The review queue and the admin's sidebar count.
CREATE INDEX IF NOT EXISTS idx_warranty_reg_review_queue
  ON public.warranty_registrations (status, created_at)
  WHERE review_required;

CREATE TABLE IF NOT EXISTS public.warranty_review_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  registration_id UUID NOT NULL REFERENCES public.warranty_registrations(id) ON DELETE CASCADE,
  -- submitted | approved | info_requested | resubmitted | approval_undone | certificate_resent | request_resent
  -- | not_approved | reopened | note | email
  kind TEXT NOT NULL,
  -- staff | customer | system
  actor_type TEXT NOT NULL DEFAULT 'staff',
  actor_email TEXT,
  actor_name TEXT,
  note TEXT,
  detail JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_warranty_review_events_registration
  ON public.warranty_review_events (registration_id, created_at);

ALTER TABLE public.warranty_review_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.warranty_review_events FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.warranty_review_on()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SET search_path = public
AS $function$ SELECT true $function$;

CREATE OR REPLACE FUNCTION public.warranty_review_step(
  p_id UUID,
  p_from TEXT[],
  p_patch JSONB DEFAULT '{}'::jsonb,
  p_jobs JSONB DEFAULT '[]'::jsonb,
  p_event JSONB DEFAULT NULL,
  p_cancel UUID[] DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public
AS $function$
DECLARE
  k TEXT;
  sets TEXT;
  saved JSONB;
  was TEXT;
  blocked INTEGER;
  ids JSONB;
BEGIN
  -- Only the review's own columns, the classification saved with an approval, and what a customer can add when asked for more.
  FOR k IN SELECT jsonb_object_keys(COALESCE(p_patch, '{}'::jsonb)) LOOP
    IF k NOT IN ('status', 'reviewed_at', 'reviewed_by_email', 'reviewed_by_name', 'approved_at', 'info_requested_at',
                 'info_request', 'resubmitted_at', 'not_approved_at', 'not_approved_reason', 'image_type', 'reviews_for_marketing', 'lucid_link', 'before_photo_urls', 'after_photo_urls',
                 'photo_urls', 'order_number', 'order_check', 'order_checked_at', 'order_shopify_id') THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = format('warranty_review_step: %s is not a review column', k);
    END IF;
  END LOOP;

  -- The registration, locked, and only from a status this step starts from.
  SELECT status INTO was FROM warranty_registrations WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_found');
  END IF;
  IF NOT (COALESCE(was, 'submitted') = ANY (p_from)) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'status', 'status', was);
  END IF;

  -- Emails this step takes back (undoing an approval): only while every one is still there and none
  -- has gone. A row being sent right now ('sending') or sent counts as gone, and so does one that
  -- isn't there any more (sent emails are deleted after 30 days).
  IF p_cancel IS NOT NULL AND cardinality(p_cancel) > 0 THEN
    PERFORM 1 FROM outbox WHERE id = ANY (p_cancel) FOR UPDATE;
    SELECT (SELECT count(DISTINCT c) FROM unnest(p_cancel) AS c)
         - count(*) FILTER (WHERE status IN ('pending', 'dead', 'dismissed'))
      INTO blocked
      FROM outbox WHERE id = ANY (p_cancel);
    IF blocked > 0 THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'sent', 'status', was);
    END IF;
    UPDATE outbox
       SET status = 'dismissed',
           locked_until = NULL,
           updated_at = NOW(),
           result = jsonb_build_object('dismissed_by', 'warranty review: approval undone', 'dismissed_at', NOW())
     WHERE id = ANY (p_cancel) AND status IN ('pending', 'dead');
  END IF;

  IF p_patch IS NOT NULL AND p_patch <> '{}'::jsonb THEN
    SELECT string_agg(format('%1$I = r.%1$I', key), ', ') INTO sets FROM jsonb_object_keys(p_patch) AS key;
    EXECUTE format('UPDATE public.warranty_registrations AS t SET %s FROM jsonb_populate_record(NULL::public.warranty_registrations, $1) AS r WHERE t.id = $2 RETURNING to_jsonb(t.*)', sets)
      USING p_patch, p_id INTO saved;
  ELSE
    SELECT to_jsonb(t.*) INTO saved FROM warranty_registrations t WHERE t.id = p_id;
  END IF;

  WITH added AS (
    INSERT INTO outbox (kind, topic, dedupe_key, payload, subject_table, subject_id, max_attempts)
    SELECT j->>'kind', j->>'topic', j->>'dedupe_key', j->'payload', j->>'subject_table', j->>'subject_id', COALESCE((j->>'max_attempts')::INTEGER, 10)
      FROM jsonb_array_elements(COALESCE(p_jobs, '[]'::jsonb)) AS j
    ON CONFLICT (dedupe_key) DO NOTHING
    RETURNING id
  )
  SELECT COALESCE(jsonb_agg(id), '[]'::jsonb) INTO ids FROM added;

  IF p_event IS NOT NULL THEN
    INSERT INTO warranty_review_events (registration_id, kind, actor_type, actor_email, actor_name, note, detail)
    VALUES (
      p_id,
      p_event->>'kind',
      COALESCE(p_event->>'actor_type', 'staff'),
      p_event->>'actor_email',
      p_event->>'actor_name',
      p_event->>'note',
      COALESCE(p_event->'detail', '{}'::jsonb) || jsonb_build_object('outbox_ids', ids, 'from', was)
    );
  END IF;

  RETURN jsonb_build_object('ok', true, 'row', saved, 'outbox_ids', ids, 'was', was);
END;
$function$;

REVOKE ALL ON FUNCTION public.warranty_keep_pre_review_approved() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.warranty_review_on() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.warranty_review_step(UUID, TEXT[], JSONB, JSONB, JSONB, UUID[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.warranty_review_on() TO service_role;
GRANT EXECUTE ON FUNCTION public.warranty_review_step(UUID, TEXT[], JSONB, JSONB, JSONB, UUID[]) TO service_role;

-- Into the record of applied migrations (045), when it is there: in this file's own transaction.
DO $$
BEGIN
  IF to_regclass('public.schema_migrations') IS NOT NULL THEN
    INSERT INTO public.schema_migrations (version, name, applied_at, applied_by)
    VALUES ('060', '060_warranty_review', NOW(), 'self')
    ON CONFLICT (version) DO NOTHING;
  END IF;
END $$;

COMMIT;
