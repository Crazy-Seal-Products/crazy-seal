-- ============================================================================
-- A record of which migrations have been applied.
--
-- Migrations here are applied by hand with psql or scripts/apply-migration.mjs,
-- and nothing recorded which ones a database had. Two reviews had to work it
-- out by looking for each migration's tables.
--
-- schema_migrations: one row per migration file that has been applied.
--   version      the file's number, e.g. '038', '019b'
--   name         the file name without .sql
--   applied_at   when; NULL for the baseline rows below, which were applied
--                before this table existed
--   applied_by   who or what applied it
--   note         anything worth knowing
-- From here on scripts/apply-migration.mjs writes a row for every file it
-- applies and refuses a file that already has one (pass --force to re-apply).
--
-- Backfill, in this file:
--   - 001 to 037 are recorded as the baseline. Both reviews confirmed from
--     the live schema that they are all applied (029 and 037 were checked by
--     name), and README.md records 027, 031 to 033, 035 and 036.
--   - 038 to 044, and 046 to 048, are recorded only when what they create is
--     present, so this file gives the right answer whichever order it is
--     applied in.
-- Apply this file FIRST of the new batch: every later file (038 to 048)
-- then records itself in its own transaction, so a run that stops part way
-- leaves an accurate record.
-- If you apply this to a database that is NOT the production database or a
-- copy of it, the baseline rows will be wrong for it: delete them.
--
-- Service role only. Safe to re-run (it adds only rows that are missing).
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  version TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at TIMESTAMPTZ,
  applied_by TEXT,
  note TEXT
);

ALTER TABLE public.schema_migrations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.schema_migrations FROM PUBLIC, anon, authenticated;

-- ─── Baseline: applied before this table existed ───

INSERT INTO public.schema_migrations (version, name, applied_at, applied_by, note)
SELECT v.version, v.name, NULL, 'baseline', 'Applied before the ledger existed (confirmed from the live schema, 2026-12-01).'
  FROM (VALUES
    ('001', '001_initial_schema'),
    ('002', '002_tracking_enhancements'),
    ('003', '003_crazy_seal_fields'),
    ('004', '004_admin_policies'),
    ('005', '005_leads_how_heard'),
    ('006', '006_projects'),
    ('007', '007_managed_redirects'),
    ('008', '008_warranty_rating'),
    ('009', '009_leads_admin'),
    ('009b', '009b_warranty_before_after_photos'),
    ('010', '010_warranty_classification'),
    ('010b', '010b_warranty_marketing_review'),
    ('011', '011_warranty_lucid_link'),
    ('011b', '011b_warranty_photo_meta'),
    ('012', '012_warranty_favorite_photos'),
    ('013', '013_pro_hub'),
    ('013b', '013b_warranty_edited_photos'),
    ('014', '014_pro_passwords'),
    ('015', '015_shopify_commerce'),
    ('016', '016_admin_view_as_log'),
    ('017', '017_accelerator_program'),
    ('018', '018_admin_roles'),
    ('019', '019_ai_support'),
    ('019b', '019b_shopify_copy_newest_wins'),
    ('020', '020_marketing_report'),
    ('021', '021_contractors'),
    ('022', '022_contractor_leads'),
    ('023', '023_contractor_fixes'),
    ('024', '024_quote_retry_throttle'),
    ('025', '025_sales_reps'),
    ('026', '026_contractor_shopify_links'),
    ('027', '027_contractor_portal'),
    ('028', '028_developer_role'),
    ('029', '029_remove_direct_table_access'),
    ('030', '030_staff_password_setup'),
    ('031', '031_pricing'),
    ('032', '032_contractor_projects'),
    ('033', '033_quotes'),
    ('034', '034_pro_signup_flags'),
    ('035', '035_import_leads_safe_size'),
    ('036', '036_price_list'),
    ('037', '037_roof_platform')
  ) AS v(version, name)
ON CONFLICT (version) DO NOTHING;

-- ─── 038 to 044 and 046 to 048: recorded when what they create is there ───

INSERT INTO public.schema_migrations (version, name, applied_at, applied_by, note)
SELECT v.version, v.name, NOW(), 'recorded by 045', 'Found already applied when the ledger was created.'
  FROM (VALUES
    ('038', '038_rate_limits', to_regclass('public.rate_limits') IS NOT NULL),
    ('039', '039_outbox', to_regclass('public.outbox') IS NOT NULL),
    ('040', '040_warranty_order_check', EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'warranty_registrations' AND column_name = 'order_check')),
    ('041', '041_error_events', to_regclass('public.error_events') IS NOT NULL),
    -- 042 changes rows and grants, not structure: the public key can no longer read redirect notes.
    ('042', '042_tracking_privacy', NOT has_column_privilege('anon', 'public.managed_redirects', 'notes', 'SELECT')),
    ('043', '043_quote_rules', EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'pricing_settings' AND column_name = 'rep_max_discount_pct')),
    ('044', '044_roof_transactions', EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'roof_inspections' AND column_name = 'request_id')),
    ('046', '046_scheduled_jobs', to_regclass('public.scheduled_jobs') IS NOT NULL),
    ('047', '047_credential_fencing', EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'pro_users' AND column_name = 'credential_version')),
    ('048', '048_audited_changes', to_regprocedure('public.pricing_change(text, text, jsonb, jsonb, jsonb)') IS NOT NULL)
  ) AS v(version, name, present)
 WHERE v.present
ON CONFLICT (version) DO NOTHING;

INSERT INTO public.schema_migrations (version, name, applied_at, applied_by)
VALUES ('045', '045_schema_migrations', NOW(), 'self')
ON CONFLICT (version) DO NOTHING;

COMMIT;
