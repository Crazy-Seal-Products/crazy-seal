-- NOTE (2026-12): the CREATE POLICY statements that gave signed-in users or the public key direct
-- access to this file's tables have been removed from it. 029_remove_direct_table_access.sql
-- dropped those policies from the live database; left in this file, re-running it would have put
-- them back (with public sign-up open, that meant any confirmed sign-up could read customer
-- records). The app reads and writes with the service role and never needed them. Policies that
-- only let the public read published content are kept. Nothing else in this file changed.

-- Admin-managed redirects, applied by src/proxy.ts at request time so
-- new redirects work without a deploy. Code-defined redirects stay in
-- src/lib/redirects.ts (compiled into next.config).
CREATE TABLE managed_redirects (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  source TEXT UNIQUE NOT NULL,        -- path, e.g. /old-page
  destination TEXT NOT NULL,          -- path or absolute URL
  permanent BOOLEAN DEFAULT TRUE,     -- 301 vs 302
  enabled BOOLEAN DEFAULT TRUE,
  notes TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE managed_redirects ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Public can read enabled redirects" ON managed_redirects
  FOR SELECT USING (enabled = TRUE);

-- (removed, see the note at the top: policy "Authenticated can manage redirects")
