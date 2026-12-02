-- NOTE (2026-12): the CREATE POLICY statements that gave signed-in users or the public key direct
-- access to this file's tables have been removed from it. 029_remove_direct_table_access.sql
-- dropped those policies from the live database; left in this file, re-running it would have put
-- them back (with public sign-up open, that meant any confirmed sign-up could read customer
-- records). The app reads and writes with the service role and never needed them. Policies that
-- only let the public read published content are kept. Nothing else in this file changed.

-- Admin (authenticated staff) read/write access.
-- Only staff members are issued Supabase auth accounts, so the
-- authenticated role is treated as staff.

-- Leads
-- (removed, see the note at the top: policy "Authenticated can read leads")

-- Warranty tables
-- (removed, see the note at the top: policy "Authenticated can read warranty registrations")
-- (removed, see the note at the top: policy "Authenticated can update warranty registrations")

-- (removed, see the note at the top: policy "Authenticated can read warranty transfers")
-- (removed, see the note at the top: policy "Authenticated can update warranty transfers")

-- (removed, see the note at the top: policy "Authenticated can read warranty claims")
-- (removed, see the note at the top: policy "Authenticated can update warranty claims")

-- Content requests
-- (removed, see the note at the top: policy "Authenticated can read content requests")

-- Content management (FAQ + gallery): staff can see and manage everything
-- (removed, see the note at the top: policy "Authenticated can read all FAQ items")
-- (removed, see the note at the top: policy "Authenticated can manage FAQ items")

-- (removed, see the note at the top: policy "Authenticated can read all gallery images")
-- (removed, see the note at the top: policy "Authenticated can manage gallery images")

-- Legacy GF archive (admin browsing)
-- (removed, see the note at the top: policy "Authenticated can read legacy GF entries")
