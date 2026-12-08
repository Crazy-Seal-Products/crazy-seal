-- ============================================================================
-- Brand studio (Wave 2, brief 12): the contractor's own website.
--
-- The brand studio puts a contractor's logo, colors and contact details on the
-- marketing kit they download and share (social posts, flyers, Crazy Seal's
-- brochures, video end cards). Their phone, email, logo, colors and tagline are
-- already on the contractors row; this adds the one contact detail it didn't
-- have: the address of their own website, if they have one.
--
-- Not a dealer-list field: the import (scripts/import-contractors.mjs) never
-- writes it, and the public page (/contractor/<slug>) doesn't show it.
--
-- Add-only and safe to run twice (ADD COLUMN IF NOT EXISTS). The app works
-- before it is applied: the brand studio saves everything else and leaves the
-- website off the materials until the column is there.
-- ============================================================================

BEGIN;

-- Gives up rather than queue behind a long write. If it times out, run it again at a quieter moment.
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.contractors ADD COLUMN IF NOT EXISTS website TEXT;

COMMENT ON COLUMN public.contractors.website IS
  'The contractor''s own website (https://…), set in the portal''s brand studio and printed on their marketing kit. Null when they have none.';

-- Into the record of applied migrations (045), when it is there: in this file's own transaction.
DO $$
BEGIN
  IF to_regclass('public.schema_migrations') IS NOT NULL THEN
    INSERT INTO public.schema_migrations (version, name, applied_at, applied_by)
    VALUES ('067', '067_contractor_website', NOW(), 'self')
    ON CONFLICT (version) DO NOTHING;
  END IF;
END $$;

COMMIT;
