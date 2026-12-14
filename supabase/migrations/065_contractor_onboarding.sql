-- ============================================================================
-- Contractor onboarding that unlocks discounts (Wave 2, brief 10; the 2026-12-08 meeting).
--
-- A contractor works through a short onboarding in their portal (/portal/get-started/): the
-- welcome video, their marketing, their customer page, then a practice kit quote, a practice
-- order and a practice warranty. Practice never makes a quote, an order, a warranty, an email or
-- anything in Shopify: what they did is kept here. Finishing makes the contractor Qualified;
-- staff can also mark them Qualified, or take it away, by hand.
--
--   contractor_onboarding          one row per contractor: Qualified (when, and who: 'onboarding'
--                                  when they finished it, or the staff member's email), and
--                                  whether they keep their discounts while they get started:
--                                  contractors who already get a contractor discount when Pricing
--                                  first says it needs Qualified keep it (and still get started)
--   contractor_onboarding_steps    one row per step a contractor finished, with who did it and
--                                  what they did (the practice kit, order and warranty)
--   pricing_settings.qualified_discounts
--                                  the contractor discounts that need Qualified: 'jobs' (the
--                                  order-count levels) and 'tier' (an assigned contractor tier).
--                                  Empty by default, so nothing changes in pricing until staff
--                                  tick a box in Admin > Pricing.
--   accelerator_program.intro_video
--                                  the portal's welcome video (a link or an uploaded file), edited
--                                  in Admin > Contractors > Training. Null means "coming soon".
--
-- The app works before this runs: the onboarding pages say it isn't switched on yet, no discount
-- is locked, and the video shows "coming soon" (src/lib/onboarding/data.ts logs the missing
-- tables).
--
-- Add-only. Safe to re-run: IF NOT EXISTS, and constraints added only when missing.
-- ============================================================================

BEGIN;

-- Gives up rather than queue behind a long write. If it times out, run it again at a quieter moment.
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS contractor_onboarding (
  contractor_id UUID PRIMARY KEY REFERENCES contractors(id) ON DELETE CASCADE,
  qualified_at TIMESTAMPTZ,
  -- 'onboarding' when the contractor finished it; otherwise the staff member who marked it.
  qualified_by TEXT,
  -- Staff's reason when they mark or clear it by hand.
  note TEXT,
  -- Set: their discounts that need Qualified apply anyway (they already had one when Pricing ticked it,
  -- or staff kept them). They still go through getting started.
  discounts_kept_at TIMESTAMPTZ,
  -- 'already_had' when Pricing's tick kept them; otherwise the staff member's email.
  discounts_kept_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by TEXT
);

-- For a table made by an earlier draft of this file (local test databases only).
ALTER TABLE contractor_onboarding ADD COLUMN IF NOT EXISTS discounts_kept_at TIMESTAMPTZ;
ALTER TABLE contractor_onboarding ADD COLUMN IF NOT EXISTS discounts_kept_by TEXT;

CREATE TABLE IF NOT EXISTS contractor_onboarding_steps (
  contractor_id UUID NOT NULL REFERENCES contractors(id) ON DELETE CASCADE,
  -- video | marketing | page | quote | order | warranty (src/lib/onboarding/steps.ts)
  step TEXT NOT NULL CHECK (step ~ '^[a-z_]{1,32}$'),
  completed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_by UUID REFERENCES pro_users(id) ON DELETE SET NULL,
  completed_by_name TEXT,
  -- What they did in practice (the kit's answers and price, the practice order's number…).
  data JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(data) = 'object'),
  PRIMARY KEY (contractor_id, step)
);

CREATE INDEX IF NOT EXISTS idx_contractor_onboarding_qualified ON contractor_onboarding (qualified_at) WHERE qualified_at IS NOT NULL;

ALTER TABLE contractor_onboarding ENABLE ROW LEVEL SECURITY;
ALTER TABLE contractor_onboarding_steps ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON contractor_onboarding FROM PUBLIC, anon, authenticated;
REVOKE ALL ON contractor_onboarding_steps FROM PUBLIC, anon, authenticated;

ALTER TABLE pricing_settings ADD COLUMN IF NOT EXISTS qualified_discounts JSONB NOT NULL DEFAULT '[]'::jsonb;

DO $$
BEGIN
  ALTER TABLE pricing_settings ADD CONSTRAINT pricing_settings_qualified_discounts_check
    CHECK (jsonb_typeof(qualified_discounts) = 'array' AND qualified_discounts <@ '["jobs", "tier"]'::jsonb);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE accelerator_program ADD COLUMN IF NOT EXISTS intro_video JSONB;

DO $$
BEGIN
  ALTER TABLE accelerator_program ADD CONSTRAINT accelerator_program_intro_video_check
    CHECK (intro_video IS NULL OR jsonb_typeof(intro_video) = 'object');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Into the record of applied migrations (045), when it is there: in this file's own transaction.
DO $$
BEGIN
  IF to_regclass('public.schema_migrations') IS NOT NULL THEN
    INSERT INTO public.schema_migrations (version, name, applied_at, applied_by)
    VALUES ('065', '065_contractor_onboarding', NOW(), 'self')
    ON CONFLICT (version) DO NOTHING;
  END IF;
END $$;

COMMIT;
