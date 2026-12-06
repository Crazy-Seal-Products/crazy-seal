-- Contractor record fixes from the back-end check of 2026-12-05 (docs/statecharts/contractor-records).
--
-- 1. edited_fields only grows: an update's list is joined with the row's list as it is at that
--    moment, so an admin's save and the contractor's brand-studio save at the same time can't
--    drop each other's fields (and the next dealer-list import then can't overwrite them).
-- 2. Linking and unlinking a contractor's Shopify customers are single updates in the database
--    (contractor_link_customer, contractor_unlink_customer, contractor_add_customers), so two
--    admin tabs, or an admin and the Shopify sync, can't write back each other's stale lists. The
--    sync's links skip customers an admin unlinked from that contractor, as they are now.
-- 3. release_auto_company (050) also deletes the automatic company it leaves, once it's empty,
--    so no second, empty row is left behind for the same person.

BEGIN;

-- Gives up rather than queue behind a long write (which would hold up every read of these tables
-- behind it). If it times out, run it again at a quieter moment.
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION contractors_keep_edited_fields()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $function$
BEGIN
  IF NEW.edited_fields IS DISTINCT FROM OLD.edited_fields THEN
    NEW.edited_fields := ARRAY(
      SELECT DISTINCT f FROM unnest(COALESCE(OLD.edited_fields, '{}') || COALESCE(NEW.edited_fields, '{}')) AS f ORDER BY f
    );
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS contractors_keep_edited_fields ON contractors;
CREATE TRIGGER contractors_keep_edited_fields
  BEFORE UPDATE OF edited_fields ON contractors
  FOR EACH ROW EXECUTE FUNCTION contractors_keep_edited_fields();

-- An admin links a customer: on this contractor's list, off its unlinked list. Returns linked,
-- already (it was on the list), taken (another contractor has it) or gone.
CREATE OR REPLACE FUNCTION contractor_link_customer(p_contractor UUID, p_customer TEXT)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  current_ids TEXT[];
BEGIN
  SELECT shopify_customer_ids INTO current_ids FROM contractors WHERE id = p_contractor FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN 'gone';
  END IF;
  IF p_customer = ANY(current_ids) THEN
    RETURN 'already';
  END IF;
  IF EXISTS (SELECT 1 FROM contractors WHERE id <> p_contractor AND p_customer = ANY(shopify_customer_ids)) THEN
    RETURN 'taken';
  END IF;
  UPDATE contractors
     SET shopify_customer_ids = array_append(shopify_customer_ids, p_customer),
         unlinked_customer_ids = array_remove(unlinked_customer_ids, p_customer)
   WHERE id = p_contractor;
  RETURN 'linked';
END;
$function$;

-- An admin unlinks a customer: off the list, and remembered so the sync won't link it here again.
CREATE OR REPLACE FUNCTION contractor_unlink_customer(p_contractor UUID, p_customer TEXT)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  UPDATE contractors
     SET shopify_customer_ids = array_remove(shopify_customer_ids, p_customer),
         unlinked_customer_ids = CASE WHEN p_customer = ANY(unlinked_customer_ids) THEN unlinked_customer_ids ELSE array_append(unlinked_customer_ids, p_customer) END
   WHERE id = p_contractor
  RETURNING TRUE;
$function$;

-- The Shopify sync links customers: added to the list, except any an admin has unlinked from
-- this contractor (as the row is when this runs). Returns which of the given ids are on the list
-- afterwards (added now or before).
CREATE OR REPLACE FUNCTION contractor_add_customers(p_contractor UUID, p_ids TEXT[])
RETURNS TEXT[]
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  added TEXT[];
BEGIN
  UPDATE contractors c
     SET shopify_customer_ids = c.shopify_customer_ids || ARRAY(
           SELECT DISTINCT i FROM unnest(p_ids) AS i
            WHERE NOT (i = ANY(c.shopify_customer_ids)) AND NOT (i = ANY(c.unlinked_customer_ids))
         )
   WHERE c.id = p_contractor
  RETURNING ARRAY(SELECT unnest(c.shopify_customer_ids) INTERSECT SELECT unnest(p_ids)) INTO added;
  RETURN COALESCE(added, '{}');
END;
$function$;

-- 050's release, now also deleting the automatic company it leaves (empty and nobody there).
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
  -- The seat first, then the company (the order every seat change takes), so they can't deadlock.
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
  -- The empty automatic company goes too (its activity lines with it). If anything still points
  -- at it, it stays, hidden and empty.
  BEGIN
    DELETE FROM contractors WHERE id = c_id;
  EXCEPTION WHEN foreign_key_violation THEN
    NULL;
  END;
  RETURN TRUE;
END;
$function$;

REVOKE ALL ON FUNCTION contractor_link_customer(UUID, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION contractor_unlink_customer(UUID, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION contractor_add_customers(UUID, TEXT[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION release_auto_company(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION contractor_link_customer(UUID, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION contractor_unlink_customer(UUID, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION contractor_add_customers(UUID, TEXT[]) TO service_role;
GRANT EXECUTE ON FUNCTION release_auto_company(UUID) TO service_role;

-- Into the record of applied migrations (045), when it is there: in this file's own transaction.
DO $$
BEGIN
  IF to_regclass('public.schema_migrations') IS NOT NULL THEN
    INSERT INTO public.schema_migrations (version, name, applied_at, applied_by)
    VALUES ('051', '051_contractor_records_guards', NOW(), 'self')
    ON CONFLICT (version) DO NOTHING;
  END IF;
END $$;

COMMIT;
