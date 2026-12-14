-- ============================================================================
-- Prospects (Admin > Marketing > Prospects): roofing companies we found and
-- are checking, to pick out commercial flat-roof contractors for Crazy Seal.
-- A lead came to us; a prospect is a company we went looking for. The first
-- list is the owner's roofing-contacts spreadsheet (2026-12-14, about 62,800
-- companies and 153,000 contact rows), loaded by scripts/import-prospects.mjs.
--
-- prospects          one row per company (a Google Maps place): the list's
--                    facts, a fit guess worked out at import (fit_score, fit,
--                    fit_reasons), where it is in the pipeline (stage), and
--                    the latest research (verdict, findings, last_checked_*).
-- prospect_contacts  the people and inboxes at each company, from the list.
-- prospect_log       the research log and stage history, one row per thing
--                    done: 'research' (what was checked, what was found, the
--                    verdict, notes), 'stage' (moved on the board or menu) or
--                    'note' (do not contact turned on or off). Append-only:
--                    a correction is a new row. Names are copied in, so the
--                    log still reads after a login is removed.
--
-- Stages: new (not checked yet) -> researching -> good_fit -> reached_out
-- -> talking -> won, or not_fit (with a reason). Saving research moves a
-- company that is still being checked (new, researching, good_fit, not_fit);
-- once it is being contacted (reached_out, talking, won) only a stage move
-- does.
--
-- New functions (service role only), each one transaction:
--   prospect_log_research(prospect, entry, actor): writes the research row,
--     updates the company's latest facts and moves its stage as above.
--   prospect_set_stage(prospect, stage, reason, expect, actor): moves it,
--     only while it is still in the stage the person saw (`expect`).
--   prospect_set_do_not_contact(prospect, on, actor): with a 'note' line.
--   prospect_claim_next(actor, filters, skip): "Research next": the best
--     company not checked yet that nobody else has open, held for 20 minutes.
--   prospect_summary(from, to, today): every count the page's tabs and panel show (today is
--     the store's day, for the check-again dates).
--
-- Server only: RLS on, no policies, nothing granted to anon or authenticated
-- (see 029). The contact rows hold people's names, emails and LinkedIn
-- profiles: they never leave the admin.
--
-- Add-only and safe to re-run (IF NOT EXISTS, CREATE OR REPLACE). Until it is
-- applied the Prospects page says the list isn't set up yet.
-- ============================================================================

BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.prospects (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- The Google Maps place id (the ?cid= in the list's maps_url), as text: it doesn't fit a JS number.
  place_id TEXT NOT NULL UNIQUE CHECK (place_id ~ '^[0-9]{1,24}$'),
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 300),
  category TEXT,
  services TEXT[] NOT NULL DEFAULT '{}',
  primary_service TEXT,
  address TEXT,
  city TEXT,
  state TEXT CHECK (state IS NULL OR state ~ '^[A-Z]{2}$'),
  -- The list had no state: it was worked out from the map pin or the phone's area code.
  state_guessed BOOLEAN NOT NULL DEFAULT FALSE,
  zip TEXT,
  phone TEXT,
  website TEXT,
  domain TEXT,
  rating NUMERIC(2, 1),
  reviews INTEGER,
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  -- Null is unknown (the list's 0). Research can correct it (employees_source 'research').
  employees INTEGER CHECK (employees IS NULL OR employees >= 0),
  employees_source TEXT NOT NULL DEFAULT 'list' CHECK (employees_source IN ('list', 'research')),
  -- The company's LinkedIn page, when research finds it (the list only has people's profiles).
  linkedin_url TEXT,
  -- The guess at import (src/lib/prospects/fit.ts): 0-100, its tier, and the reasons as codes.
  fit_score SMALLINT NOT NULL DEFAULT 0,
  fit TEXT NOT NULL DEFAULT 'unlikely' CHECK (fit IN ('strong', 'possible', 'unlikely')),
  fit_reasons TEXT[] NOT NULL DEFAULT '{}',
  stage TEXT NOT NULL DEFAULT 'new' CHECK (stage IN ('new', 'researching', 'good_fit', 'reached_out', 'talking', 'won', 'not_fit')),
  stage_at TIMESTAMPTZ,
  not_fit_reason TEXT CHECK (not_fit_reason IS NULL OR not_fit_reason IN ('residential', 'too_small', 'not_roofer', 'closed', 'duplicate', 'not_interested', 'other')),
  -- The latest research: its verdict and what it found ({commercial, flat, coatings, systems[], website_dead}).
  verdict TEXT CHECK (verdict IS NULL OR verdict IN ('good_fit', 'need_info', 'not_fit')),
  findings JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(findings) = 'object'),
  check_again_on DATE,
  last_checked_at TIMESTAMPTZ,
  last_checked_by TEXT,
  last_checked_email TEXT,
  checks_count INTEGER NOT NULL DEFAULT 0,
  do_not_contact BOOLEAN NOT NULL DEFAULT FALSE,
  -- "Research next" holds a company for whoever opened it, so two people don't check the same one.
  claimed_by_email TEXT,
  claimed_by_name TEXT,
  claimed_until TIMESTAMPTZ,
  -- A Crazy Seal contractor with the same website or email domain, found at import.
  contractor_id UUID REFERENCES public.contractors(id) ON DELETE SET NULL,
  -- Counts of the contact rows, and the best one (prospect_contacts.rank 1), for the lists.
  contacts_count INTEGER NOT NULL DEFAULT 0,
  people_count INTEGER NOT NULL DEFAULT 0,
  emails_count INTEGER NOT NULL DEFAULT 0,
  linkedin_count INTEGER NOT NULL DEFAULT 0,
  decision_makers INTEGER NOT NULL DEFAULT 0,
  top_contact_name TEXT,
  top_contact_title TEXT,
  -- Lower-case words the search box matches: name, website, city, state, phone digits, contacts' names and emails.
  search TEXT NOT NULL DEFAULT '',
  import_batch TEXT NOT NULL DEFAULT '',
  imported_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- The research queue (not checked yet, best guess first) and every stage's list.
CREATE INDEX IF NOT EXISTS idx_prospects_stage_fit ON public.prospects (stage, fit_score DESC, id);
-- The board: a stage's newest moves.
CREATE INDEX IF NOT EXISTS idx_prospects_stage_at ON public.prospects (stage, stage_at DESC NULLS LAST);
CREATE INDEX IF NOT EXISTS idx_prospects_state ON public.prospects (state, fit_score DESC);
CREATE INDEX IF NOT EXISTS idx_prospects_checked ON public.prospects (last_checked_at DESC) WHERE last_checked_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_prospects_check_again ON public.prospects (check_again_on) WHERE check_again_on IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_prospects_domain ON public.prospects (domain);

CREATE TABLE IF NOT EXISTS public.prospect_contacts (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  prospect_id BIGINT NOT NULL REFERENCES public.prospects(id) ON DELETE CASCADE,
  -- What makes a row the same on the next import: the email, or the name and title.
  contact_key TEXT NOT NULL CHECK (char_length(contact_key) BETWEEN 1 AND 400),
  full_name TEXT,
  position TEXT,
  -- 1 owner/founder/partner, 2 C-level/president, 3 VP, 4 director, 5 head, 6 manager/supervisor, 7 other staff.
  level SMALLINT CHECK (level IS NULL OR level BETWEEN 1 AND 9),
  email TEXT,
  -- 'work' a person's own mailbox at the company, 'shared' an inbox like info@, 'personal' a Gmail-type address.
  email_kind TEXT CHECK (email_kind IS NULL OR email_kind IN ('work', 'shared', 'personal')),
  linkedin_url TEXT,
  -- How the list tied the LinkedIn profile to the company: 'domain', 'exact_name' or 'canonical_name'.
  linkedin_match TEXT,
  source TEXT,
  -- Best first: owners and presidents, then VPs, directors and managers; people before inboxes.
  rank INTEGER NOT NULL DEFAULT 0,
  UNIQUE (prospect_id, contact_key)
);

CREATE INDEX IF NOT EXISTS idx_prospect_contacts_rank ON public.prospect_contacts (prospect_id, rank);

CREATE TABLE IF NOT EXISTS public.prospect_log (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  prospect_id BIGINT NOT NULL REFERENCES public.prospects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('research', 'stage', 'note')),
  at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  author_email TEXT NOT NULL CHECK (char_length(author_email) BETWEEN 3 AND 160),
  author_name TEXT NOT NULL DEFAULT '' CHECK (char_length(author_name) <= 120),
  -- Research: where they looked (website, maps, linkedin_company, linkedin_people, google, phone_call, reviews, other).
  checked TEXT[] NOT NULL DEFAULT '{}',
  -- Research: what they found ({commercial, flat, coatings, systems[], website_dead}).
  findings JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(findings) = 'object'),
  verdict TEXT CHECK (verdict IS NULL OR verdict IN ('good_fit', 'need_info', 'not_fit')),
  not_fit_reason TEXT,
  employees INTEGER CHECK (employees IS NULL OR employees >= 0),
  linkedin_url TEXT,
  notes TEXT CHECK (notes IS NULL OR char_length(notes) <= 2000),
  proof_url TEXT CHECK (proof_url IS NULL OR char_length(proof_url) <= 600),
  check_again_on DATE,
  -- The stage before and after, when this row moved it.
  stage_from TEXT,
  stage_to TEXT
);

CREATE INDEX IF NOT EXISTS idx_prospect_log_prospect ON public.prospect_log (prospect_id, at DESC);
CREATE INDEX IF NOT EXISTS idx_prospect_log_at ON public.prospect_log (kind, at DESC);

ALTER TABLE public.prospects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.prospect_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.prospect_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.prospects, public.prospect_contacts, public.prospect_log FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.prospects_id_seq, public.prospect_contacts_id_seq, public.prospect_log_id_seq FROM PUBLIC, anon, authenticated;

-- The stage research moves a company to, or the one it's in when research doesn't move it.
CREATE OR REPLACE FUNCTION public.prospect_research_stage(p_stage TEXT, p_verdict TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $function$
  SELECT CASE
    WHEN p_stage NOT IN ('new', 'researching', 'good_fit', 'not_fit') THEN p_stage
    WHEN p_verdict = 'good_fit' THEN 'good_fit'
    WHEN p_verdict = 'not_fit' THEN 'not_fit'
    WHEN p_verdict = 'need_info' THEN 'researching'
    ELSE p_stage
  END
$function$;

CREATE OR REPLACE FUNCTION public.prospect_log_research(p_prospect BIGINT, p_entry JSONB, p_actor JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public
AS $function$
DECLARE
  row_now RECORD;
  right_now TIMESTAMPTZ := clock_timestamp();
  v_verdict TEXT := NULLIF(p_entry->>'verdict', '');
  v_reason TEXT := NULLIF(p_entry->>'not_fit_reason', '');
  v_employees INTEGER := NULLIF(p_entry->>'employees', '')::INTEGER;
  v_linkedin TEXT := NULLIF(p_entry->>'linkedin_url', '');
  v_again DATE := NULLIF(p_entry->>'check_again_on', '')::DATE;
  v_findings JSONB := COALESCE(p_entry->'findings', '{}'::jsonb);
  v_checked TEXT[] := COALESCE(ARRAY(SELECT jsonb_array_elements_text(COALESCE(p_entry->'checked', '[]'::jsonb))), '{}');
  v_to TEXT;
  v_log BIGINT;
BEGIN
  IF v_verdict IS NULL OR v_verdict NOT IN ('good_fit', 'need_info', 'not_fit') THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'verdict');
  END IF;
  IF v_verdict = 'not_fit' AND v_reason IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_fit_reason');
  END IF;
  IF jsonb_typeof(v_findings) <> 'object' THEN
    v_findings := '{}'::jsonb;
  END IF;
  SELECT id, stage, last_checked_at, last_checked_by, verdict INTO row_now FROM prospects WHERE id = p_prospect FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_found');
  END IF;
  -- Someone saved a check after this person's page was drawn (`seen_checked_at`, null for "never
  -- checked"): say so rather than replace their verdict unseen. Leaving the key out skips the check.
  IF p_entry ? 'seen_checked_at' AND row_now.last_checked_at IS DISTINCT FROM NULLIF(p_entry->>'seen_checked_at', '')::TIMESTAMPTZ THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'checked_since', 'by', row_now.last_checked_by, 'at', row_now.last_checked_at, 'verdict', row_now.verdict);
  END IF;
  v_to := prospect_research_stage(row_now.stage, v_verdict);
  INSERT INTO prospect_log (prospect_id, kind, at, author_email, author_name, checked, findings, verdict, not_fit_reason, employees, linkedin_url, notes, proof_url, check_again_on, stage_from, stage_to)
  VALUES (
    p_prospect, 'research', right_now, p_actor->>'email', COALESCE(p_actor->>'name', ''), v_checked, v_findings, v_verdict,
    CASE WHEN v_verdict = 'not_fit' THEN v_reason END, v_employees, v_linkedin,
    NULLIF(p_entry->>'notes', ''), NULLIF(p_entry->>'proof_url', ''), v_again,
    CASE WHEN v_to <> row_now.stage THEN row_now.stage END, CASE WHEN v_to <> row_now.stage THEN v_to END
  )
  RETURNING id INTO v_log;
  UPDATE prospects SET
    verdict = v_verdict,
    -- The form opens with the last check's answers and sends them all, so this is the whole picture.
    findings = v_findings,
    not_fit_reason = CASE WHEN v_to = 'not_fit' THEN COALESCE(v_reason, not_fit_reason) WHEN v_to <> stage THEN NULL ELSE not_fit_reason END,
    employees = COALESCE(v_employees, employees),
    employees_source = CASE WHEN v_employees IS NOT NULL THEN 'research' ELSE employees_source END,
    linkedin_url = COALESCE(v_linkedin, linkedin_url),
    check_again_on = CASE WHEN v_verdict = 'need_info' THEN v_again END,
    last_checked_at = right_now,
    last_checked_by = COALESCE(NULLIF(p_actor->>'name', ''), p_actor->>'email'),
    last_checked_email = p_actor->>'email',
    checks_count = checks_count + 1,
    stage = v_to,
    stage_at = CASE WHEN v_to <> stage THEN right_now ELSE stage_at END,
    claimed_by_email = NULL,
    claimed_by_name = NULL,
    claimed_until = NULL,
    updated_at = right_now
  WHERE id = p_prospect;
  RETURN jsonb_build_object('ok', true, 'id', v_log, 'stage', v_to, 'previous', row_now.stage);
END;
$function$;

CREATE OR REPLACE FUNCTION public.prospect_set_stage(p_prospect BIGINT, p_stage TEXT, p_reason TEXT, p_expect TEXT, p_actor JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public
AS $function$
DECLARE
  row_now RECORD;
  right_now TIMESTAMPTZ := clock_timestamp();
BEGIN
  IF p_stage NOT IN ('new', 'researching', 'good_fit', 'reached_out', 'talking', 'won', 'not_fit') THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'stage');
  END IF;
  IF p_stage = 'not_fit' AND NULLIF(p_reason, '') IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_fit_reason');
  END IF;
  SELECT id, stage, do_not_contact INTO row_now FROM prospects WHERE id = p_prospect FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_found');
  END IF;
  -- They asked not to be contacted: it can't go to Reached out or Talking until that's turned off.
  IF row_now.do_not_contact AND p_stage IN ('reached_out', 'talking') THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'do_not_contact');
  END IF;
  -- Somebody moved it since the page was drawn: say where it is now rather than move it unseen.
  IF p_expect IS NOT NULL AND row_now.stage IS DISTINCT FROM p_expect THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'moved', 'stage', row_now.stage);
  END IF;
  IF row_now.stage = p_stage THEN
    RETURN jsonb_build_object('ok', true, 'unchanged', true, 'stage', p_stage);
  END IF;
  UPDATE prospects SET
    stage = p_stage,
    stage_at = right_now,
    not_fit_reason = CASE WHEN p_stage = 'not_fit' THEN p_reason END,
    claimed_by_email = NULL,
    claimed_by_name = NULL,
    claimed_until = NULL,
    updated_at = right_now
  WHERE id = p_prospect;
  INSERT INTO prospect_log (prospect_id, kind, at, author_email, author_name, not_fit_reason, stage_from, stage_to)
  VALUES (p_prospect, 'stage', right_now, p_actor->>'email', COALESCE(p_actor->>'name', ''), CASE WHEN p_stage = 'not_fit' THEN p_reason END, row_now.stage, p_stage);
  RETURN jsonb_build_object('ok', true, 'stage', p_stage, 'previous', row_now.stage);
END;
$function$;

-- Do not contact, on or off, with a 'note' line in the log saying who and when.
CREATE OR REPLACE FUNCTION public.prospect_set_do_not_contact(p_prospect BIGINT, p_on BOOLEAN, p_actor JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public
AS $function$
DECLARE
  row_now RECORD;
  right_now TIMESTAMPTZ := clock_timestamp();
BEGIN
  SELECT id, do_not_contact INTO row_now FROM prospects WHERE id = p_prospect FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_found');
  END IF;
  IF row_now.do_not_contact = p_on THEN
    RETURN jsonb_build_object('ok', true, 'unchanged', true);
  END IF;
  UPDATE prospects SET do_not_contact = p_on, claimed_by_email = NULL, claimed_by_name = NULL, claimed_until = NULL, updated_at = right_now WHERE id = p_prospect;
  INSERT INTO prospect_log (prospect_id, kind, at, author_email, author_name, notes)
  VALUES (p_prospect, 'note', right_now, p_actor->>'email', COALESCE(p_actor->>'name', ''), CASE WHEN p_on THEN 'Marked do not contact.' ELSE 'Do not contact turned off.' END);
  RETURN jsonb_build_object('ok', true);
END;
$function$;

-- "Research next": the best company still not checked that matches the filters and that nobody
-- else has open, held for 20 minutes for this person. Skips the ids given (ones just passed over).
-- Filters: {state, fit, size ('10'|'25'|'50' = at least that many employees), people ('decision' =
-- has an owner, president or VP)}.
CREATE OR REPLACE FUNCTION public.prospect_claim_next(p_actor JSONB, p_filters JSONB, p_skip BIGINT[] DEFAULT '{}')
RETURNS BIGINT
LANGUAGE plpgsql
SET search_path = public
AS $function$
DECLARE
  right_now TIMESTAMPTZ := clock_timestamp();
  v_state TEXT := NULLIF(p_filters->>'state', '');
  v_fit TEXT := NULLIF(p_filters->>'fit', '');
  v_size INTEGER := NULLIF(p_filters->>'size', '')::INTEGER;
  v_people TEXT := NULLIF(p_filters->>'people', '');
  v_email TEXT := p_actor->>'email';
  v_id BIGINT;
BEGIN
  SELECT id INTO v_id FROM prospects
  WHERE stage = 'new'
    AND NOT do_not_contact
    AND contractor_id IS NULL
    AND (claimed_until IS NULL OR claimed_until < right_now OR claimed_by_email = v_email)
    AND (v_state IS NULL OR state = v_state)
    AND (v_fit IS NULL OR fit = v_fit)
    AND (v_size IS NULL OR employees >= v_size)
    AND (v_people IS NULL OR decision_makers > 0)
    AND NOT (id = ANY (COALESCE(p_skip, '{}')))
  ORDER BY fit_score DESC, id
  LIMIT 1
  FOR UPDATE SKIP LOCKED;
  IF v_id IS NULL THEN
    RETURN NULL;
  END IF;
  -- One company held per person at a time: let go of any other this person was holding.
  UPDATE prospects SET claimed_by_email = NULL, claimed_by_name = NULL, claimed_until = NULL
  WHERE claimed_by_email = v_email AND id <> v_id AND stage = 'new';
  UPDATE prospects SET claimed_by_email = v_email, claimed_by_name = COALESCE(p_actor->>'name', ''), claimed_until = right_now + INTERVAL '20 minutes'
  WHERE id = v_id;
  RETURN v_id;
END;
$function$;

-- Every count the page shows, in one trip. Stages and the to-do counts cover every date; the
-- "these dates" counts are research and moves between p_from and p_to.
DROP FUNCTION IF EXISTS public.prospect_summary(TIMESTAMPTZ, TIMESTAMPTZ);

CREATE OR REPLACE FUNCTION public.prospect_summary(p_from TIMESTAMPTZ, p_to TIMESTAMPTZ, p_today DATE)
RETURNS JSONB
LANGUAGE sql
STABLE
SET search_path = public
AS $function$
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM prospects),
    -- The research queue: Not checked, not do not contact, not already a contractor.
    'queue', (SELECT count(*) FROM prospects WHERE stage = 'new' AND NOT do_not_contact AND contractor_id IS NULL),
    'stages', COALESCE((SELECT jsonb_object_agg(stage, n) FROM (SELECT stage, count(*) AS n FROM prospects GROUP BY stage) s), '{}'::jsonb),
    'fits', COALESCE((SELECT jsonb_object_agg(fit, n) FROM (SELECT fit, count(*) AS n FROM prospects WHERE stage = 'new' GROUP BY fit) f), '{}'::jsonb),
    'strong_new', (SELECT count(*) FROM prospects WHERE stage = 'new' AND fit = 'strong' AND NOT do_not_contact AND contractor_id IS NULL),
    'check_again_due', (SELECT count(*) FROM prospects WHERE check_again_on IS NOT NULL AND check_again_on <= p_today AND stage = 'researching'),
    'contractors', (SELECT count(*) FROM prospects WHERE contractor_id IS NOT NULL),
    'checked', (SELECT count(*) FROM prospect_log WHERE kind = 'research' AND at >= p_from AND at < p_to),
    'companies_checked', (SELECT count(DISTINCT prospect_id) FROM prospect_log WHERE kind = 'research' AND at >= p_from AND at < p_to),
    'found_good', (SELECT count(*) FROM prospect_log WHERE kind = 'research' AND verdict = 'good_fit' AND at >= p_from AND at < p_to),
    'found_not_fit', (SELECT count(*) FROM prospect_log WHERE kind = 'research' AND verdict = 'not_fit' AND at >= p_from AND at < p_to),
    -- Companies (each once, however often it moved there) moved to each stage on these dates.
    'moved_to', COALESCE((SELECT jsonb_object_agg(stage_to, n) FROM (SELECT stage_to, count(DISTINCT prospect_id) AS n FROM prospect_log WHERE stage_to IS NOT NULL AND at >= p_from AND at < p_to GROUP BY stage_to) m), '{}'::jsonb),
    -- Companies in Won now that got there on these dates (what the Board's Won column shows).
    'won', (SELECT count(*) FROM prospects WHERE stage = 'won' AND stage_at >= p_from AND stage_at < p_to),
    'first_log_at', (SELECT min(at) FROM prospect_log),
    'first_imported_at', (SELECT min(imported_at) FROM prospects),
    'by_person', COALESCE((SELECT jsonb_agg(jsonb_build_object('name', name, 'n', n) ORDER BY n DESC) FROM (
      SELECT COALESCE(NULLIF(max(author_name), ''), author_email) AS name, count(*) AS n FROM prospect_log WHERE kind = 'research' AND at >= p_from AND at < p_to GROUP BY author_email ORDER BY n DESC LIMIT 8) p), '[]'::jsonb),
    'states', COALESCE((SELECT jsonb_agg(jsonb_build_object('state', state, 'n', n) ORDER BY n DESC) FROM (
      SELECT state, count(*) AS n FROM prospects WHERE state IS NOT NULL AND fit = 'strong' AND stage = 'new' GROUP BY state ORDER BY n DESC LIMIT 8) st), '[]'::jsonb),
    'state_list', COALESCE((SELECT jsonb_agg(state ORDER BY state) FROM (SELECT DISTINCT state FROM prospects WHERE state IS NOT NULL) sl), '[]'::jsonb)
  )
$function$;

REVOKE ALL ON FUNCTION public.prospect_research_stage(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prospect_log_research(BIGINT, JSONB, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prospect_set_stage(BIGINT, TEXT, TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prospect_claim_next(JSONB, JSONB, BIGINT[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prospect_set_do_not_contact(BIGINT, BOOLEAN, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prospect_summary(TIMESTAMPTZ, TIMESTAMPTZ, DATE) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prospect_research_stage(TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.prospect_log_research(BIGINT, JSONB, JSONB) TO service_role;
GRANT EXECUTE ON FUNCTION public.prospect_set_stage(BIGINT, TEXT, TEXT, TEXT, JSONB) TO service_role;
GRANT EXECUTE ON FUNCTION public.prospect_claim_next(JSONB, JSONB, BIGINT[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.prospect_set_do_not_contact(BIGINT, BOOLEAN, JSONB) TO service_role;
GRANT EXECUTE ON FUNCTION public.prospect_summary(TIMESTAMPTZ, TIMESTAMPTZ, DATE) TO service_role;

DO $$
BEGIN
  IF to_regclass('public.schema_migrations') IS NOT NULL THEN
    INSERT INTO public.schema_migrations (version, name, applied_at, applied_by)
    VALUES ('069', '069_prospects', NOW(), 'self')
    ON CONFLICT (version) DO NOTHING;
  END IF;
END $$;

COMMIT;
