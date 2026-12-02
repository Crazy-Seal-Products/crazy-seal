-- NOTE (2026-12): the CREATE POLICY statements that gave signed-in users or the public key direct
-- access to this file's tables have been removed from it. 029_remove_direct_table_access.sql
-- dropped those policies from the live database; left in this file, re-running it would have put
-- them back (with public sign-up open, that meant any confirmed sign-up could read customer
-- records). The app reads and writes with the service role and never needed them. Policies that
-- only let the public read published content are kept. Nothing else in this file changed.

-- Staff pipeline for live lead forms (contact, kit builder, dealer, etc.)
-- Mirrors warranty admin: status + authenticated update.

ALTER TABLE leads
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'new';

ALTER TABLE leads
  DROP CONSTRAINT IF EXISTS leads_status_check;

ALTER TABLE leads
  ADD CONSTRAINT leads_status_check
  CHECK (status IN ('new', 'contacted', 'qualified', 'closed', 'spam'));

CREATE INDEX IF NOT EXISTS idx_leads_status ON leads(status);

-- (removed, see the note at the top: policy "Authenticated can update leads")
