-- Contractor team fixes from the back-end check of 2026-12-05 (docs/statecharts/contractor-team).
-- Every change to a team now takes a lock on its contractors row (FOR NO KEY UPDATE, so rows that
-- only reference the contractor aren't held up), so changes made at the
-- same moment run one after the other and each sees the other's result:
--
-- 1. A team that has an active owner always keeps one: an update or delete that would leave a
--    real company with no active owner is refused (error 'last_active_owner'), however many
--    people change it at once. Automatic companies (import_key 'auto:...') are exempt, since
--    their owner leaving is how they're released; so is an account or company being deleted.
-- 2. accepted_at: when someone first became active on the team. Turning access back on makes a
--    person active only if they had accepted; otherwise they're invited again.
-- 3. contractor_member_removals: someone taken off a team isn't linked back by their email
--    (claim_contractor_owner) until they're invited again.
-- 4. claim_contractor_owner: linking an account as a contractor's owner by its email checks
--    "no active owner, and not taken off this team" and adds the row in one locked step.
-- 5. release_auto_company: leaving an automatic company checks "nobody else and nothing made
--    there" and removes the seat in one locked step; contractor_record_guard refuses anything
--    made in an automatic company after its owner left, so nothing is stranded there.

BEGIN;

-- Gives up rather than queue behind a long write (which would hold up every read of these tables
-- behind it). If it times out, run it again at a quieter moment.
SET LOCAL lock_timeout = '5s';

ALTER TABLE contractor_members ADD COLUMN IF NOT EXISTS accepted_at TIMESTAMPTZ;
UPDATE contractor_members SET accepted_at = COALESCE(updated_at, created_at) WHERE status = 'active' AND accepted_at IS NULL;
COMMENT ON COLUMN contractor_members.accepted_at IS 'When this person first became active on the team (accepted, or linked as owner). Null: never accepted.';

CREATE TABLE IF NOT EXISTS contractor_member_removals (
  contractor_id UUID NOT NULL REFERENCES contractors(id) ON DELETE CASCADE,
  pro_user_id UUID NOT NULL REFERENCES pro_users(id) ON DELETE CASCADE,
  removed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  removed_by TEXT,
  PRIMARY KEY (contractor_id, pro_user_id)
);
ALTER TABLE contractor_member_removals ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION contractor_members_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $function$
DECLARE
  c_id UUID;
  c_auto BOOLEAN;
  others INTEGER;
BEGIN
  c_id := CASE WHEN TG_OP = 'INSERT' THEN NEW.contractor_id ELSE OLD.contractor_id END;
  -- One change to a team at a time.
  SELECT COALESCE(import_key LIKE 'auto:%', FALSE) INTO c_auto FROM contractors WHERE id = c_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    -- The contractor is being deleted (its rows go with it).
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  IF TG_OP <> 'DELETE' AND NEW.status = 'active' AND NEW.accepted_at IS NULL THEN
    NEW.accepted_at := NOW();
  END IF;

  IF TG_OP <> 'INSERT' AND OLD.role = 'owner' AND OLD.status = 'active' AND NOT c_auto
     AND (TG_OP = 'DELETE' OR NEW.role <> 'owner' OR NEW.status <> 'active' OR NEW.contractor_id <> OLD.contractor_id) THEN
    -- An account deleted outright takes its seat with it.
    IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM pro_users WHERE id = OLD.pro_user_id) THEN
      RETURN OLD;
    END IF;
    SELECT COUNT(*) INTO others
      FROM contractor_members
     WHERE contractor_id = c_id AND role = 'owner' AND status = 'active' AND pro_user_id <> OLD.pro_user_id;
    IF others = 0 THEN
      RAISE EXCEPTION 'last_active_owner' USING ERRCODE = 'P0001', HINT = 'A team always keeps an active owner.';
    END IF;
  END IF;

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$function$;

DROP TRIGGER IF EXISTS contractor_members_guard ON contractor_members;
CREATE TRIGGER contractor_members_guard
  BEFORE INSERT OR UPDATE OR DELETE ON contractor_members
  FOR EACH ROW EXECUTE FUNCTION contractor_members_guard();

-- Returns linked, has_owner (an active owner already), removed (taken off this team), on_team
-- (the account is already on a team) or gone (no such contractor).
CREATE OR REPLACE FUNCTION claim_contractor_owner(p_user UUID, p_contractor UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN
  PERFORM 1 FROM contractors WHERE id = p_contractor FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN 'gone';
  END IF;
  IF EXISTS (SELECT 1 FROM contractor_member_removals WHERE contractor_id = p_contractor AND pro_user_id = p_user) THEN
    RETURN 'removed';
  END IF;
  IF EXISTS (SELECT 1 FROM contractor_members WHERE contractor_id = p_contractor AND role = 'owner' AND status = 'active') THEN
    RETURN 'has_owner';
  END IF;
  INSERT INTO contractor_members (pro_user_id, contractor_id, role, status) VALUES (p_user, p_contractor, 'owner', 'active');
  RETURN 'linked';
EXCEPTION WHEN unique_violation THEN
  RETURN 'on_team';
END;
$function$;

-- Whether anything has been made in this company (activity lines don't count).
CREATE OR REPLACE FUNCTION contractor_has_records(p_contractor UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $function$
  SELECT EXISTS (SELECT 1 FROM contractor_projects WHERE contractor_id = p_contractor)
      OR EXISTS (SELECT 1 FROM contractor_customers WHERE contractor_id = p_contractor)
      OR EXISTS (SELECT 1 FROM contractor_opportunities WHERE contractor_id = p_contractor)
      OR EXISTS (SELECT 1 FROM contractor_quotes WHERE contractor_id = p_contractor)
      OR EXISTS (SELECT 1 FROM contractor_jobs WHERE contractor_id = p_contractor)
      OR EXISTS (SELECT 1 FROM contractor_lead_imports WHERE contractor_id = p_contractor)
      OR EXISTS (SELECT 1 FROM quotes WHERE contractor_id = p_contractor)
      OR EXISTS (SELECT 1 FROM media_assets WHERE contractor_id = p_contractor)
      OR EXISTS (SELECT 1 FROM warranty_registrations WHERE contractor_id = p_contractor)
      OR EXISTS (SELECT 1 FROM warranty_claims WHERE contractor_id = p_contractor)
      OR EXISTS (SELECT 1 FROM roof_facilities WHERE contractor_id = p_contractor)
      OR EXISTS (SELECT 1 FROM roof_documents WHERE contractor_id = p_contractor);
$function$;

-- Removes this account's seat on its automatic company, only while nobody else works there and
-- nothing has been made there. True when the account is on no team afterwards.
CREATE OR REPLACE FUNCTION release_auto_company(p_user UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  c_id UUID;
  c_now UUID;
  c_auto BOOLEAN;
BEGIN
  -- The seat first, then the company: the same order as any change to a seat (whose guard locks
  -- the company after the row), so the two can't deadlock.
  SELECT contractor_id INTO c_id FROM contractor_members WHERE pro_user_id = p_user FOR UPDATE;
  IF c_id IS NULL THEN
    RETURN TRUE;
  END IF;
  SELECT COALESCE(import_key LIKE 'auto:%', FALSE) INTO c_auto FROM contractors WHERE id = c_id FOR NO KEY UPDATE;
  IF NOT FOUND OR NOT c_auto THEN
    RETURN FALSE;
  END IF;
  SELECT contractor_id INTO c_now FROM contractor_members WHERE pro_user_id = p_user;
  IF c_now IS NULL THEN
    RETURN TRUE;
  END IF;
  IF c_now <> c_id
     OR EXISTS (SELECT 1 FROM contractor_members WHERE contractor_id = c_id AND pro_user_id <> p_user)
     OR contractor_has_records(c_id) THEN
    RETURN FALSE;
  END IF;
  DELETE FROM contractor_members WHERE pro_user_id = p_user AND contractor_id = c_id;
  RETURN TRUE;
END;
$function$;

-- Anything made in an automatic company waits for a release in progress, and is refused once
-- nobody works there any more (its owner moved to a real contractor), so nothing is stranded.
CREATE OR REPLACE FUNCTION contractor_record_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $function$
DECLARE
  c_auto BOOLEAN;
BEGIN
  IF NEW.contractor_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT COALESCE(import_key LIKE 'auto:%', FALSE) INTO c_auto FROM contractors WHERE id = NEW.contractor_id FOR SHARE;
  IF c_auto AND NOT EXISTS (SELECT 1 FROM contractor_members WHERE contractor_id = NEW.contractor_id AND status <> 'disabled') THEN
    RAISE EXCEPTION 'company_moved' USING ERRCODE = 'P0001', HINT = 'This company was moved to another contractor. Reload the page.';
  END IF;
  RETURN NEW;
END;
$function$;

DO $do$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'contractor_projects', 'contractor_customers', 'contractor_opportunities', 'contractor_quotes', 'contractor_jobs',
    'contractor_lead_imports', 'quotes', 'media_assets', 'warranty_registrations', 'warranty_claims',
    'roof_facilities', 'roof_assets', 'roof_inspections', 'roof_deficiencies', 'roof_estimates', 'roof_plans', 'roof_documents'
  ] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_contractor_guard', t);
    EXECUTE format(
      'CREATE TRIGGER %I BEFORE INSERT OR UPDATE OF contractor_id ON %I FOR EACH ROW EXECUTE FUNCTION contractor_record_guard()',
      t || '_contractor_guard', t
    );
  END LOOP;
END;
$do$;

REVOKE ALL ON FUNCTION claim_contractor_owner(UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION release_auto_company(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION contractor_has_records(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION claim_contractor_owner(UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION release_auto_company(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION contractor_has_records(UUID) TO service_role;

-- Into the record of applied migrations (045), when it is there: in this file's own transaction.
DO $$
BEGIN
  IF to_regclass('public.schema_migrations') IS NOT NULL THEN
    INSERT INTO public.schema_migrations (version, name, applied_at, applied_by)
    VALUES ('050', '050_contractor_team_guards', NOW(), 'self')
    ON CONFLICT (version) DO NOTHING;
  END IF;
END $$;

COMMIT;
