-- ============================================================================
-- Lead owners, the pipeline board, hot leads and "referred to contractor"
-- (the 2026-12-08 meeting, brief 2).
--
-- leads, new columns (all nullable):
--   owner_staff_id: the sales rep working the lead (staff.id, an active
--     Sales rep login). Null means nobody has claimed it.
--   claimed_at: when the current owner got it (claimed, or assigned by an
--     admin).
--   owner_notice_at: set when someone else assigns the lead to its owner;
--     cleared when the owner opens it. It is the "assigned to you" notice in
--     the admin.
--   referred_contractor_id, referred_at: the contractor staff handed the lead
--     to, so they can follow up with them. Not leads.contractor_id, which
--     means "the contractor whose page the request came from" (022).
--   status_changed_at: when the status last changed.
--   called_at: when someone last pressed "Called them" (they called the buyer
--     back): it answers a request for a call without changing the stage.
-- leads.status: adds 'quoted', 'won' and 'lost' to the five it had, so the
--   statuses work as pipeline stages. 'closed' stays for the leads already
--   marked closed. Only the CHECK widens; no row changes.
--
-- New tables (server only: RLS on, no policies, no grants to the public key):
--   lead_events: who claimed, released, assigned, reassigned or unassigned a
--     lead, and its status and referral changes, with when and from whom to
--     whom. Names are copied in, so the history still reads after a login is
--     removed.
--   lead_settings: one row. The thresholds that make a lead "hot" and the
--     new-lead alerts for sales reps (off until an admin turns them on).
--   admin_preferences: small per-person choices in the admin (the Leads page's
--     board or list), keyed by the login's email.
--
-- New functions (service role only), each one transaction that also writes
-- the lead_events line:
--   lead_set_owner(lead, action, to, expect, actor):
--     'claim'   only while the lead has no owner, and only for an active Sales
--               rep claiming for themselves. Two reps at once: the first wins,
--               the second is told who has it.
--     'release' only by the owner.
--     'assign'  (admins) sets, changes or clears the owner, only while the
--               owner is still the one the admin saw (`expect`), so a claim
--               made a moment earlier isn't overwritten unseen.
--   lead_set_status(lead, status, actor, rep, only_business): a Sales rep
--     (`rep`) can change only their own leads and unclaimed ones.
--   lead_set_referral(lead, contractor, actor, rep): the same rule.
--   lead_mark_called(lead, actor, rep): "Called them", the same rule.
--
-- Add-only and safe to re-run. Until it is applied the Leads page works as
-- before (no owners, the five old statuses) and says the update is waiting.
-- ============================================================================

BEGIN;

-- Waits at most 5 seconds for a lock on leads (or staff, contractors) instead of holding up the
-- site's lead forms behind it; on a timeout nothing is applied and the file can be run again.
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS owner_staff_id UUID REFERENCES public.staff(id) ON DELETE SET NULL;
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS claimed_at TIMESTAMPTZ;
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS owner_notice_at TIMESTAMPTZ;
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS referred_contractor_id UUID REFERENCES public.contractors(id) ON DELETE SET NULL;
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS referred_at TIMESTAMPTZ;
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS status_changed_at TIMESTAMPTZ;
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS called_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_leads_owner ON public.leads (owner_staff_id, created_at DESC) WHERE owner_staff_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_leads_referred_contractor ON public.leads (referred_contractor_id) WHERE referred_contractor_id IS NOT NULL;
-- Open Leads pages ask every half minute whether anything changed (leadsMark in
-- src/lib/portal/admin/leads.ts): the newest change to a lead's quote and the newest request for
-- a call each read one row from these.
CREATE INDEX IF NOT EXISTS idx_quotes_lead_updated ON public.quotes (updated_at DESC) WHERE lead_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_quote_events_handoff ON public.quote_events (id DESC) WHERE kind = 'handoff';

-- The statuses as pipeline stages: the five from 009 plus quoted, won and lost. Every existing
-- value is still allowed, so no row is touched (the table is locked only while this file runs).
ALTER TABLE public.leads DROP CONSTRAINT IF EXISTS leads_status_check;
ALTER TABLE public.leads
  ADD CONSTRAINT leads_status_check
  CHECK (status IN ('new', 'contacted', 'qualified', 'quoted', 'won', 'lost', 'closed', 'spam'));

-- ─── History ───

CREATE TABLE IF NOT EXISTS public.lead_events (
  id BIGSERIAL PRIMARY KEY,
  lead_id UUID NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  kind TEXT NOT NULL CHECK (kind IN ('claim', 'release', 'assign', 'reassign', 'unassign', 'status', 'referral', 'called')),
  actor_email TEXT,
  actor_name TEXT,
  -- Owner changes: from whom to whom. Ids without a foreign key, and the names copied, so a line
  -- still reads after the login is gone.
  from_staff_id UUID,
  from_name TEXT,
  to_staff_id UUID,
  to_name TEXT,
  -- Status and referral changes: { "from": …, "to": … }.
  detail JSONB
);
CREATE INDEX IF NOT EXISTS idx_lead_events_lead ON public.lead_events (lead_id, at DESC);

ALTER TABLE public.lead_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lead_events FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.lead_events_id_seq FROM PUBLIC, anon, authenticated;

-- ─── Settings ───

CREATE TABLE IF NOT EXISTS public.lead_settings (
  id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  -- Hot: the buyer pressed "Talk to a specialist" (or asked for a rep to call).
  hot_wants_call BOOLEAN NOT NULL DEFAULT TRUE,
  -- Hot: an open quote of at least this much. 0 turns it off.
  hot_quote_over NUMERIC(12,2) NOT NULL DEFAULT 2500 CHECK (hot_quote_over >= 0),
  -- Hot: an open quote whose price lock ends within this many hours. 0 turns it off.
  hot_expiring_hours INTEGER NOT NULL DEFAULT 24 CHECK (hot_expiring_hours >= 0 AND hot_expiring_hours <= 720),
  -- New-lead alerts to every active Sales rep. Off until an admin turns them on.
  alerts_on BOOLEAN NOT NULL DEFAULT FALSE,
  -- 'email' now; 'text' is kept for when texting is added.
  alert_channel TEXT NOT NULL DEFAULT 'email' CHECK (alert_channel IN ('email', 'text')),
  -- Which new leads: 'quote' (quote requests and the quote builder) or 'all' website leads.
  alert_leads TEXT NOT NULL DEFAULT 'quote' CHECK (alert_leads IN ('quote', 'all')),
  -- Email a rep when someone else assigns them a lead (they always see it in the admin).
  assign_email BOOLEAN NOT NULL DEFAULT FALSE,
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO public.lead_settings (id) VALUES (TRUE) ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.lead_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lead_settings FROM PUBLIC, anon, authenticated;

-- ─── Per-person choices in the admin ───

CREATE TABLE IF NOT EXISTS public.admin_preferences (
  email TEXT NOT NULL,
  key TEXT NOT NULL CHECK (length(key) BETWEEN 1 AND 60),
  value JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (email, key)
);

ALTER TABLE public.admin_preferences ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_preferences FROM PUBLIC, anon, authenticated;

-- ─── Functions ───

-- An active Sales rep login: { id, name } or NULL.
CREATE OR REPLACE FUNCTION public.lead_rep(p_staff UUID)
RETURNS JSONB
LANGUAGE sql
STABLE
SET search_path = public
AS $function$
  SELECT jsonb_build_object('id', s.id, 'name', COALESCE(NULLIF(btrim(s.name), ''), s.email))
  FROM staff s
  WHERE s.id = p_staff AND s.is_active IS TRUE AND lower(btrim(COALESCE(s.role, ''))) = 'sales_rep';
$function$;

-- Any login, active or not (for naming the owner someone already is): { id, name } or NULL.
CREATE OR REPLACE FUNCTION public.lead_staff_ref(p_staff UUID)
RETURNS JSONB
LANGUAGE sql
STABLE
SET search_path = public
AS $function$
  SELECT CASE WHEN p_staff IS NULL THEN NULL ELSE (
    SELECT jsonb_build_object('id', s.id, 'name', COALESCE(NULLIF(btrim(s.name), ''), s.email))
    FROM staff s WHERE s.id = p_staff
  ) END;
$function$;

CREATE OR REPLACE FUNCTION public.lead_set_owner(p_lead UUID, p_action TEXT, p_to UUID, p_expect UUID, p_actor JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public
AS $function$
DECLARE
  lead_row RECORD;
  actor_staff UUID := NULLIF(p_actor->>'staff_id', '')::uuid;
  cur JSONB;
  target JSONB;
  kind TEXT;
  right_now TIMESTAMPTZ := clock_timestamp();
  event_id BIGINT;
BEGIN
  IF p_action NOT IN ('claim', 'release', 'assign') THEN
    RAISE EXCEPTION 'lead_set_owner: unknown action %', p_action;
  END IF;

  -- The row lock makes two claims at once take turns: the second sees the first one's owner.
  SELECT id, owner_staff_id, claimed_at INTO lead_row FROM leads WHERE id = p_lead FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_found');
  END IF;
  cur := lead_staff_ref(lead_row.owner_staff_id);

  IF p_action = 'claim' THEN
    IF actor_staff IS NULL OR p_to IS DISTINCT FROM actor_staff THEN
      RAISE EXCEPTION 'lead_set_owner: a claim is for the person claiming';
    END IF;
    IF lead_row.owner_staff_id = actor_staff THEN
      RETURN jsonb_build_object('ok', true, 'kind', 'none', 'owner', cur, 'claimed_at', lead_row.claimed_at);
    END IF;
    IF lead_row.owner_staff_id IS NOT NULL THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'taken', 'owner', cur, 'claimed_at', lead_row.claimed_at);
    END IF;
    target := lead_rep(p_to);
    IF target IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'not_rep', 'owner', cur, 'claimed_at', lead_row.claimed_at);
    END IF;
    kind := 'claim';
    UPDATE leads SET owner_staff_id = p_to, claimed_at = right_now, owner_notice_at = NULL WHERE id = p_lead;

  ELSIF p_action = 'release' THEN
    IF actor_staff IS NULL OR lead_row.owner_staff_id IS DISTINCT FROM actor_staff THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'not_yours', 'owner', cur, 'claimed_at', lead_row.claimed_at);
    END IF;
    kind := 'release';
    target := NULL;
    UPDATE leads SET owner_staff_id = NULL, claimed_at = NULL, owner_notice_at = NULL WHERE id = p_lead;

  ELSE
    -- An admin's assignment, only over the owner they saw.
    IF lead_row.owner_staff_id IS DISTINCT FROM p_expect THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'changed', 'owner', cur, 'claimed_at', lead_row.claimed_at);
    END IF;
    IF p_to IS NOT DISTINCT FROM lead_row.owner_staff_id THEN
      RETURN jsonb_build_object('ok', true, 'kind', 'none', 'owner', cur, 'claimed_at', lead_row.claimed_at);
    END IF;
    IF p_to IS NULL THEN
      kind := 'unassign';
      target := NULL;
      UPDATE leads SET owner_staff_id = NULL, claimed_at = NULL, owner_notice_at = NULL WHERE id = p_lead;
    ELSE
      target := lead_rep(p_to);
      IF target IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'not_rep', 'owner', cur, 'claimed_at', lead_row.claimed_at);
      END IF;
      kind := CASE WHEN lead_row.owner_staff_id IS NULL THEN 'assign' ELSE 'reassign' END;
      UPDATE leads
      SET owner_staff_id = p_to,
          claimed_at = right_now,
          -- The new owner is told, unless they assigned it to themselves.
          owner_notice_at = CASE WHEN p_to IS DISTINCT FROM actor_staff THEN right_now ELSE NULL END
      WHERE id = p_lead;
    END IF;
  END IF;

  INSERT INTO lead_events (lead_id, at, kind, actor_email, actor_name, from_staff_id, from_name, to_staff_id, to_name)
  VALUES (
    p_lead, right_now, kind, p_actor->>'email', p_actor->>'name',
    lead_row.owner_staff_id, cur->>'name',
    (target->>'id')::uuid, target->>'name'
  )
  RETURNING id INTO event_id;

  RETURN jsonb_build_object(
    'ok', true,
    'kind', kind,
    'owner', target,
    'previous', cur,
    'claimed_at', CASE WHEN target IS NULL THEN NULL ELSE right_now END,
    'event_id', event_id
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.lead_set_status(p_lead UUID, p_status TEXT, p_actor JSONB, p_rep UUID DEFAULT NULL, p_only_business BOOLEAN DEFAULT FALSE)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public
AS $function$
DECLARE
  lead_row RECORD;
  right_now TIMESTAMPTZ := clock_timestamp();
BEGIN
  SELECT id, status, owner_staff_id, lead_type INTO lead_row FROM leads WHERE id = p_lead FOR UPDATE;
  IF NOT FOUND OR (p_only_business AND lead_row.lead_type IS DISTINCT FROM 'business') THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_found');
  END IF;
  -- A Sales rep changes only their own leads and unclaimed ones.
  IF p_rep IS NOT NULL AND lead_row.owner_staff_id IS NOT NULL AND lead_row.owner_staff_id <> p_rep THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_yours', 'owner', lead_staff_ref(lead_row.owner_staff_id));
  END IF;
  IF lead_row.status IS NOT DISTINCT FROM p_status THEN
    RETURN jsonb_build_object('ok', true, 'unchanged', true, 'status', p_status);
  END IF;
  UPDATE leads SET status = p_status, status_changed_at = right_now WHERE id = p_lead;
  INSERT INTO lead_events (lead_id, at, kind, actor_email, actor_name, detail)
  VALUES (p_lead, right_now, 'status', p_actor->>'email', p_actor->>'name', jsonb_build_object('from', lead_row.status, 'to', p_status));
  RETURN jsonb_build_object('ok', true, 'status', p_status, 'previous', lead_row.status);
END;
$function$;

CREATE OR REPLACE FUNCTION public.lead_set_referral(p_lead UUID, p_contractor UUID, p_actor JSONB, p_rep UUID DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public
AS $function$
DECLARE
  lead_row RECORD;
  from_name TEXT;
  to_name TEXT;
  right_now TIMESTAMPTZ := clock_timestamp();
BEGIN
  SELECT id, owner_staff_id, referred_contractor_id INTO lead_row FROM leads WHERE id = p_lead FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_found');
  END IF;
  IF p_rep IS NOT NULL AND lead_row.owner_staff_id IS NOT NULL AND lead_row.owner_staff_id <> p_rep THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_yours', 'owner', lead_staff_ref(lead_row.owner_staff_id));
  END IF;
  IF lead_row.referred_contractor_id IS NOT DISTINCT FROM p_contractor THEN
    RETURN jsonb_build_object('ok', true, 'unchanged', true);
  END IF;
  SELECT COALESCE(NULLIF(btrim(company), ''), NULLIF(btrim(concat_ws(' ', first_name, last_name)), ''), email) INTO from_name
    FROM contractors WHERE id = lead_row.referred_contractor_id;
  IF p_contractor IS NOT NULL THEN
    SELECT COALESCE(NULLIF(btrim(company), ''), NULLIF(btrim(concat_ws(' ', first_name, last_name)), ''), email) INTO to_name
      FROM contractors WHERE id = p_contractor;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'no_contractor');
    END IF;
  END IF;
  UPDATE leads
  SET referred_contractor_id = p_contractor,
      referred_at = CASE WHEN p_contractor IS NULL THEN NULL ELSE right_now END
  WHERE id = p_lead;
  INSERT INTO lead_events (lead_id, at, kind, actor_email, actor_name, detail)
  VALUES (
    p_lead, right_now, 'referral', p_actor->>'email', p_actor->>'name',
    jsonb_build_object('from', lead_row.referred_contractor_id, 'from_name', from_name, 'to', p_contractor, 'to_name', to_name)
  );
  RETURN jsonb_build_object('ok', true, 'to_name', to_name);
END;
$function$;

CREATE OR REPLACE FUNCTION public.lead_mark_called(p_lead UUID, p_actor JSONB, p_rep UUID DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public
AS $function$
DECLARE
  lead_row RECORD;
  right_now TIMESTAMPTZ := clock_timestamp();
BEGIN
  SELECT id, owner_staff_id INTO lead_row FROM leads WHERE id = p_lead FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_found');
  END IF;
  IF p_rep IS NOT NULL AND lead_row.owner_staff_id IS NOT NULL AND lead_row.owner_staff_id <> p_rep THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_yours', 'owner', lead_staff_ref(lead_row.owner_staff_id));
  END IF;
  UPDATE leads SET called_at = right_now WHERE id = p_lead;
  INSERT INTO lead_events (lead_id, at, kind, actor_email, actor_name)
  VALUES (p_lead, right_now, 'called', p_actor->>'email', p_actor->>'name');
  RETURN jsonb_build_object('ok', true);
END;
$function$;

REVOKE ALL ON FUNCTION public.lead_rep(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lead_staff_ref(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lead_set_owner(UUID, TEXT, UUID, UUID, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lead_set_status(UUID, TEXT, JSONB, UUID, BOOLEAN) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lead_set_referral(UUID, UUID, JSONB, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lead_mark_called(UUID, JSONB, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lead_rep(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.lead_staff_ref(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.lead_set_owner(UUID, TEXT, UUID, UUID, JSONB) TO service_role;
GRANT EXECUTE ON FUNCTION public.lead_set_status(UUID, TEXT, JSONB, UUID, BOOLEAN) TO service_role;
GRANT EXECUTE ON FUNCTION public.lead_set_referral(UUID, UUID, JSONB, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.lead_mark_called(UUID, JSONB, UUID) TO service_role;

-- Into the record of applied migrations (045), when it is there.
DO $$
BEGIN
  IF to_regclass('public.schema_migrations') IS NOT NULL THEN
    INSERT INTO public.schema_migrations (version, name, applied_at, applied_by)
    VALUES ('058', '058_lead_owners', NOW(), 'self')
    ON CONFLICT (version) DO NOTHING;
  END IF;
END $$;

COMMIT;
