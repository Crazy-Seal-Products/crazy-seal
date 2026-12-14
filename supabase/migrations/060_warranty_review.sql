-- ============================================================================
-- Warranty registrations are reviewed before the certificate is sent
-- (the 2026-12-08 team meeting; the owner's decisions of 2026-12-13 and
-- 2026-12-14).
--
-- Until now a registration was answered at once with "here's your warranty
-- certificate", whether or not anyone had looked at it. From now on:
--   1. On submission the customer is told their registration was received and
--      that the team is reviewing it. No certificate.
--   2. A reviewer approves it (the certificate is emailed then), asks for more
--      (better photos, the order number, install details: the customer or
--      contractor adds them on a signed page, and it comes back for review),
--      or marks it Doesn't qualify with a typed reason (saved as a staff note;
--      nobody is emailed).
--
-- warranty_registrations
--   status               submitted (To review) | flagged (Needs more info,
--                        waiting on the customer) | resubmitted (the customer
--                        added what was asked for) | approved | not_approved
--                        (Doesn't qualify: a repair, a duplicate, junk; no
--                        email goes out, the sales rep tells the customer).
--   review_required      true for a registration filed under this review. The
--                        app sets it; everything filed before stays false, and
--                        so does a row added by an old copy of the app still
--                        running between the deploy and this migration. Its
--                        certificate went out when it came in, so it keeps
--                        opening (unless a reviewer marks it Doesn't qualify),
--                        approving it emails nobody, and nobody is asked for
--                        more on it. It's still reviewed: To review, Approved,
--                        Doesn't qualify.
--   status_before_review the status a registration had before this migration
--                        changed it (data step below), so the old value isn't
--                        lost.
--   approved_at, info_requested_at, resubmitted_at   when each last happened
--   info_request         what the reviewer asked for: {"items": [...], "note": "..."}
--   not_approved_at, not_approved_reason   when it was marked Doesn't qualify,
--                        and why: {"note": "<the reviewer's words>"} (or, from
--                        the data step below, {"reason": "repair"}). Staff only.
--   reviewed_by_email, reviewed_by_name   who last approved it, asked for more or
--                        marked it Doesn't qualify (reviewed_at, from 003, says
--                        when). Text rather than the staff id: the backup admin
--                        logins have no staff row.
--
--   Data step (the only change to existing rows): before this migration the
--   admin stored Doesn't qualify as 'flagged' (the 2026-12-13 admin, which
--   saved the reason first as a staff note "Doesn’t qualify: <reason>", and the
--   older admin's Flagged, from its photo sorter's "Repairs/Non Warranty" or
--   its status menu). 'flagged' now means Needs more info. A 'flagged'
--   registration filed before the review (review_required false) that the
--   review never asked for more on (info_request and info_requested_at both
--   empty) keeps its old status in status_before_review and gets one line on
--   its timeline, and:
--     - with a "Doesn’t qualify:" staff note, or sorted Repairs/Non Warranty,
--       becomes not_approved, with not_approved_reason, not_approved_at and
--       reviewed_by_* from its newest such note (else {"reason": "repair"});
--     - with neither, nothing says it doesn't qualify, so it goes back to
--       'submitted' (To review; its certificate keeps opening).
--   A not_approved with no reason stored (saved by the new code before this
--   file) gets its reason, time and reviewer from its newest "Doesn’t
--   qualify:" note. 'approved', 'submitted' and every other status are left
--   as they are: no backfill, no new default for the status column, no
--   trigger. Production on 2026-12-14: one 'flagged' (no note, no sorting),
--   which goes back to To review.
--
--   Order: deploy the code first, then apply this file. The code works the old
--   way until the file is applied (it asks warranty_review_on()), and switches
--   to the review on its own within a minute of it.
--
-- warranty_review_events: the registration's timeline. Who approved it or
--   asked for more and what they asked, when the customer added photos, each
--   email sent (with its outbox ids), undone approvals, re-sent certificates,
--   Doesn't qualify (and put back). Never shown to customers.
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
--   30 days, so one that is gone counts as sent), applies `patch` (only the
--   review's own columns, and the photos and order number a customer can add),
--   queues `jobs` in the outbox and records `event`. The status change, its
--   emails and its timeline entry are saved together or not at all. Returns
--   {ok, row, outbox_ids, was} or {ok: false, reason, status}.
--
-- No table here is keyed to contractors or Pro accounts (the events belong to
-- the registration and go with it, ON DELETE CASCADE).
--
-- Service role only. Add-only apart from the data step, and safe to run
-- twice: the data step only touches 'flagged' rows from before the review that
-- were never asked for more, and leaves none behind.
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

-- The review queue and the admin's sidebar count (To review and Resubmitted, from every date).
CREATE INDEX IF NOT EXISTS idx_warranty_reg_review_queue
  ON public.warranty_registrations (status, created_at);

CREATE TABLE IF NOT EXISTS public.warranty_review_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  registration_id UUID NOT NULL REFERENCES public.warranty_registrations(id) ON DELETE CASCADE,
  -- submitted | approved | info_requested | resubmitted | approval_undone | certificate_resent | request_resent
  -- | not_approved (Doesn't qualify) | reopened | note | email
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
  -- Only the review's own columns, and what a customer can add when asked for more.
  FOR k IN SELECT jsonb_object_keys(COALESCE(p_patch, '{}'::jsonb)) LOOP
    IF k NOT IN ('status', 'reviewed_at', 'reviewed_by_email', 'reviewed_by_name', 'approved_at', 'info_requested_at',
                 'info_request', 'resubmitted_at', 'not_approved_at', 'not_approved_reason', 'before_photo_urls', 'after_photo_urls',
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

-- The data step, for registrations from before the review whose status was 'flagged' and that were
-- never asked for more (so a re-run, or a registration the review itself put in Needs more info, is
-- left alone). Before this migration 'flagged' meant different things over time, so:
--   * one marked Doesn't qualify by the 2026-12-13 review (it has a "Doesn’t qualify:" staff note,
--     068), or sorted Repairs/Non Warranty, becomes not_approved, its reason from its newest such
--     note (or 'repair'), with a line on its timeline;
--   * any other goes back to To review (submitted): nobody decided it doesn't qualify, so its
--     certificate keeps opening and a rep decides. A line on its timeline says so.
-- status_before_review keeps 'flagged' either way. And a not_approved set by the app before this
-- migration (it couldn't store the reason yet) gets its reason, time and reviewer from its newest
-- "Doesn’t qualify:" note. Approved, submitted and every other row are untouched.
DO $$
BEGIN
  IF to_regclass('public.staff_notes') IS NOT NULL THEN
    WITH old AS (
      SELECT r.id, r.status, r.reviews_for_marketing, n.id AS note_id, n.reason, n.author_email, n.author_name, n.created_at AS noted_at
        FROM public.warranty_registrations r
        LEFT JOIN LATERAL (
          SELECT s.id, btrim(substr(s.body, 18)) AS reason, s.author_email, s.author_name, s.created_at
            FROM public.staff_notes s
           WHERE s.record_type = 'warranty'
             AND s.record_id = r.id::text
             AND (starts_with(s.body, 'Doesn’t qualify: ') OR starts_with(s.body, 'Doesn''t qualify: '))
           ORDER BY s.created_at DESC
           LIMIT 1
        ) n ON true
       WHERE r.status = 'flagged' AND r.review_required = false AND r.info_request IS NULL AND r.info_requested_at IS NULL
    ),
    decided AS (
      SELECT old.*, (old.note_id IS NOT NULL OR old.reviews_for_marketing = 'Repairs/Non Warranty') AS not_qualified FROM old
    ),
    changed AS (
      UPDATE public.warranty_registrations t
         SET status_before_review = COALESCE(t.status_before_review, d.status),
             status = CASE WHEN d.not_qualified THEN 'not_approved' ELSE 'submitted' END,
             not_approved_reason = CASE
               WHEN NOT d.not_qualified THEN t.not_approved_reason
               WHEN d.reason IS NOT NULL AND d.reason <> '' THEN jsonb_build_object('note', d.reason)
               WHEN d.reviews_for_marketing = 'Repairs/Non Warranty' THEN jsonb_build_object('reason', 'repair')
             END,
             not_approved_at = CASE WHEN d.not_qualified THEN COALESCE(t.not_approved_at, d.noted_at) ELSE t.not_approved_at END,
             reviewed_at = CASE WHEN d.not_qualified THEN COALESCE(d.noted_at, t.reviewed_at) ELSE t.reviewed_at END,
             reviewed_by_email = CASE WHEN d.not_qualified THEN COALESCE(d.author_email, t.reviewed_by_email) ELSE t.reviewed_by_email END,
             reviewed_by_name = CASE WHEN d.not_qualified THEN COALESCE(NULLIF(d.author_name, ''), t.reviewed_by_name) ELSE t.reviewed_by_name END
        FROM decided d
       WHERE t.id = d.id AND t.status = 'flagged'
      RETURNING t.id, d.not_qualified, d.note_id, d.reason, d.author_email, d.author_name, d.noted_at
    )
    INSERT INTO public.warranty_review_events (registration_id, kind, actor_type, actor_email, actor_name, note, detail, created_at)
    SELECT id,
           CASE WHEN not_qualified THEN 'not_approved' ELSE 'reopened' END,
           CASE WHEN not_qualified AND author_email IS NOT NULL THEN 'staff' ELSE 'system' END,
           CASE WHEN not_qualified THEN author_email END,
           CASE WHEN not_qualified THEN NULLIF(author_name, '') END,
           CASE WHEN not_qualified THEN NULLIF(reason, '') ELSE 'Back to To review: flagged before the review, with no reason saved.' END,
           CASE WHEN not_qualified THEN jsonb_build_object('from', 'flagged', 'migrated', '060', 'staff_note_id', note_id)
                ELSE jsonb_build_object('from', 'flagged', 'migrated', '060', 'back_to', 'submitted') END,
           CASE WHEN not_qualified THEN COALESCE(noted_at, NOW()) ELSE NOW() END
      FROM changed;

    -- A Doesn't qualify the app saved before this migration: its reason, time and reviewer from its newest note.
    WITH notes AS (
      SELECT DISTINCT ON (s.record_id) s.record_id, btrim(substr(s.body, 18)) AS reason, s.author_email, s.author_name, s.created_at
        FROM public.staff_notes s
       WHERE s.record_type = 'warranty'
         AND (starts_with(s.body, 'Doesn’t qualify: ') OR starts_with(s.body, 'Doesn''t qualify: '))
       ORDER BY s.record_id, s.created_at DESC
    )
    UPDATE public.warranty_registrations t
       SET not_approved_reason = jsonb_build_object('note', n.reason),
           not_approved_at = COALESCE(t.not_approved_at, n.created_at),
           reviewed_at = COALESCE(t.reviewed_at, n.created_at),
           reviewed_by_email = COALESCE(t.reviewed_by_email, n.author_email),
           reviewed_by_name = COALESCE(t.reviewed_by_name, NULLIF(n.author_name, ''))
      FROM notes n
     WHERE n.record_id = t.id::text AND t.status = 'not_approved' AND t.not_approved_reason IS NULL AND n.reason <> '';
  ELSE
    -- No staff notes yet (a database built from these files in order: 068 comes later): no reasons to
    -- bring. Repairs/Non Warranty is Doesn't qualify; any other old 'flagged' goes back to To review.
    WITH changed AS (
      UPDATE public.warranty_registrations t
         SET status_before_review = COALESCE(t.status_before_review, t.status),
             status = CASE WHEN t.reviews_for_marketing = 'Repairs/Non Warranty' THEN 'not_approved' ELSE 'submitted' END,
             not_approved_reason = CASE WHEN t.reviews_for_marketing = 'Repairs/Non Warranty' THEN jsonb_build_object('reason', 'repair') END
       WHERE t.status = 'flagged' AND t.review_required = false AND t.info_request IS NULL AND t.info_requested_at IS NULL
      RETURNING t.id, t.status
    )
    INSERT INTO public.warranty_review_events (registration_id, kind, actor_type, note, detail)
    SELECT id,
           CASE WHEN status = 'not_approved' THEN 'not_approved' ELSE 'reopened' END,
           'system',
           CASE WHEN status = 'submitted' THEN 'Back to To review: flagged before the review, with no reason saved.' END,
           jsonb_build_object('from', 'flagged', 'migrated', '060', 'back_to', status)
      FROM changed;
  END IF;
END $$;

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
