-- warranty_claims.notified_status is the last status the person who filed a claim was emailed about
-- (032). Nothing wrote it until 2026-12-05, when saving a claim started emailing on a status change
-- (saveClaim in src/lib/portal/admin/warranty-actions.ts). Every claim that exists now is marked as
-- already told about its current status, so editing an old claim doesn't email its customer.

BEGIN;

-- Gives up rather than queue behind a long write (which would hold up every read of these tables
-- behind it). If it times out, run it again at a quieter moment.
SET LOCAL lock_timeout = '5s';

UPDATE warranty_claims SET notified_status = COALESCE(status, 'submitted') WHERE notified_status IS NULL;

COMMIT;
