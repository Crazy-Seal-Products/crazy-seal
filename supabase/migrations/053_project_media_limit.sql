-- A project holds at most 500 photos and videos (MAX_PER_PROJECT in src/lib/contractor/media-shared.ts).
-- The app counts and then inserts, so uploads started at the same moment could each pass its
-- count (back-end check of 2026-12-05). Now each insert for a project waits its turn on the
-- project row and counts again: error 'project_media_full'.

BEGIN;

-- Gives up rather than queue behind a long write (which would hold up every read of these tables
-- behind it). If it times out, run it again at a quieter moment.
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION media_assets_project_limit()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $function$
DECLARE
  n INTEGER;
BEGIN
  IF NEW.project_id IS NULL THEN
    RETURN NEW;
  END IF;
  PERFORM 1 FROM contractor_projects WHERE id = NEW.project_id FOR NO KEY UPDATE;
  SELECT COUNT(*) INTO n FROM media_assets WHERE project_id = NEW.project_id;
  -- 500: MAX_PER_PROJECT in src/lib/contractor/media-shared.ts.
  IF n >= 500 THEN
    RAISE EXCEPTION 'project_media_full' USING ERRCODE = 'P0001', HINT = 'This project holds 500 photos and videos, the most it can.';
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS media_assets_project_limit ON media_assets;
CREATE TRIGGER media_assets_project_limit
  BEFORE INSERT ON media_assets
  FOR EACH ROW EXECUTE FUNCTION media_assets_project_limit();

-- Into the record of applied migrations (045), when it is there: in this file's own transaction.
DO $$
BEGIN
  IF to_regclass('public.schema_migrations') IS NOT NULL THEN
    INSERT INTO public.schema_migrations (version, name, applied_at, applied_by)
    VALUES ('053', '053_project_media_limit', NOW(), 'self')
    ON CONFLICT (version) DO NOTHING;
  END IF;
END $$;

COMMIT;
