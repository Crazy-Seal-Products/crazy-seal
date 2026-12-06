-- "There's always one active Developer left" (src/lib/portal/admin/staff-actions.ts), now kept by
-- the database too (back-end check of 2026-12-05): the app counts and then writes, so two
-- Developers switching each other off or demoting each other at the same moment could both pass
-- its count. Every change to who is an active Developer (or an active staff member at all) now
-- takes one lock and checks again as it writes. Error 'last_developer' or 'last_active_staff'.

BEGIN;

-- Gives up rather than queue behind a long write (which would hold up every read of these tables
-- behind it). If it times out, run it again at a quieter moment.
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION staff_keeps_a_developer()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $function$
DECLARE
  was_top BOOLEAN;
  still_top BOOLEAN;
  left_top INTEGER;
  left_active INTEGER;
BEGIN
  IF NOT COALESCE(OLD.is_active, FALSE) THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  was_top := lower(trim(COALESCE(OLD.role, ''))) IN ('developer', 'super_admin');
  still_top := TG_OP = 'UPDATE' AND COALESCE(NEW.is_active, FALSE) AND lower(trim(COALESCE(NEW.role, ''))) IN ('developer', 'super_admin');
  IF TG_OP = 'UPDATE' AND COALESCE(NEW.is_active, FALSE) AND (still_top OR NOT was_top) THEN
    RETURN NEW;
  END IF;

  -- One change at a time to who's left.
  PERFORM pg_advisory_xact_lock(hashtext('staff_keeps_a_developer'));

  IF TG_OP = 'DELETE' OR NOT COALESCE(NEW.is_active, FALSE) THEN
    SELECT COUNT(*) INTO left_active FROM staff WHERE is_active AND id <> OLD.id;
    IF left_active = 0 THEN
      RAISE EXCEPTION 'last_active_staff' USING ERRCODE = 'P0001', HINT = 'Keep at least one active admin.';
    END IF;
  END IF;
  IF was_top AND NOT still_top THEN
    SELECT COUNT(*) INTO left_top FROM staff WHERE is_active AND lower(trim(COALESCE(role, ''))) IN ('developer', 'super_admin') AND id <> OLD.id;
    IF left_top = 0 THEN
      RAISE EXCEPTION 'last_developer' USING ERRCODE = 'P0001', HINT = 'Keep at least one active Developer.';
    END IF;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$function$;

DROP TRIGGER IF EXISTS staff_keeps_a_developer ON staff;
CREATE TRIGGER staff_keeps_a_developer
  BEFORE UPDATE OF is_active, role OR DELETE ON staff
  FOR EACH ROW EXECUTE FUNCTION staff_keeps_a_developer();

-- Into the record of applied migrations (045), when it is there: in this file's own transaction.
DO $$
BEGIN
  IF to_regclass('public.schema_migrations') IS NOT NULL THEN
    INSERT INTO public.schema_migrations (version, name, applied_at, applied_by)
    VALUES ('052', '052_staff_keeps_a_developer', NOW(), 'self')
    ON CONFLICT (version) DO NOTHING;
  END IF;
END $$;

COMMIT;
