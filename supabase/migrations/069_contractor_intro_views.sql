-- ============================================================================
-- The contractor portal's welcome page: each person watches at least half the welcome video first.
--
-- The user, 2026-12-14: an introductory page "that forces the watcher to at least watch half the
-- video before they can move on", saved so they aren't asked again. Each person on a contractor's
-- team gets it once, before the rest of the portal opens (/portal/welcome/), whenever staff have
-- added a welcome video in Admin > Contractors > Training. Watching it also finishes the company's
-- "watch the welcome video" step of getting started (contractor_onboarding_steps, 065).
--
--   contractor_intro_views   one row per person (a Pro account): when they first opened the
--                            welcome page, and when they got through it: 'watched' (half or
--                            more played) or 'could_not_play' (their phone or browser couldn't
--                            play the file, so they were let through rather than held back).
--
-- Per person, not per company: it stays with them when their account moves to another company
-- (contractor_id is only the company they were on, and is cleared if that company is deleted).
--
-- The app works before this runs: nobody is sent to the welcome page (src/lib/onboarding/intro.ts
-- logs the missing table).
--
-- Add-only. Safe to re-run: IF NOT EXISTS.
-- ============================================================================

BEGIN;

-- Gives up rather than queue behind a long write. If it times out, run it again at a quieter moment.
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS contractor_intro_views (
  pro_user_id UUID PRIMARY KEY REFERENCES pro_users(id) ON DELETE CASCADE,
  contractor_id UUID REFERENCES contractors(id) ON DELETE SET NULL,
  -- The first time they opened the welcome page (half the video can't be watched sooner than this allows).
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- When they got through it; empty while they haven't.
  done_at TIMESTAMPTZ,
  outcome TEXT CHECK (outcome IN ('watched', 'could_not_play')),
  -- Seconds of the video they had played (not skipped past) when it was saved.
  watched_seconds NUMERIC(8, 1) CHECK (watched_seconds IS NULL OR watched_seconds >= 0),
  -- The video they watched (a new video doesn't ask them again; this says which one they saw).
  video_url TEXT,
  CHECK ((done_at IS NULL) = (outcome IS NULL))
);

ALTER TABLE contractor_intro_views ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON contractor_intro_views FROM PUBLIC, anon, authenticated;

-- Into the record of applied migrations (045), when it is there: in this file's own transaction.
DO $$
BEGIN
  IF to_regclass('public.schema_migrations') IS NOT NULL THEN
    INSERT INTO public.schema_migrations (version, name, applied_at, applied_by)
    VALUES ('069', '069_contractor_intro_views', NOW(), 'self')
    ON CONFLICT (version) DO NOTHING;
  END IF;
END $$;

COMMIT;
