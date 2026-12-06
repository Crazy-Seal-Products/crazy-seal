-- warranty_claims.notified_status is the last status the person who filed a claim was emailed about
-- (032). Nothing wrote it until 2026-12-05, when saving a claim started emailing on a status change
-- (saveClaim in src/lib/portal/admin/warranty-actions.ts). Every claim that exists now is marked as
-- already told about its current status, so editing an old claim doesn't email its customer.

BEGIN;

-- Gives up rather than queue behind a long write (which would hold up every read of these tables
-- behind it). If it times out, run it again at a quieter moment.
SET LOCAL lock_timeout = '5s';

UPDATE warranty_claims SET notified_status = COALESCE(status, 'submitted') WHERE notified_status IS NULL;

-- Into the record of applied migrations (045), when it is there: in this file's own transaction.
DO $$
BEGIN
  IF to_regclass('public.schema_migrations') IS NOT NULL THEN
    INSERT INTO public.schema_migrations (version, name, applied_at, applied_by)
    VALUES ('054', '054_claim_notified_backfill', NOW(), 'self')
    ON CONFLICT (version) DO NOTHING;
  END IF;
END $$;

COMMIT;
