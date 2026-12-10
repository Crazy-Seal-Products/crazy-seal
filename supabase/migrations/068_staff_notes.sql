-- ============================================================================
-- Staff notes: calls, notes and follow-ups staff log about anything in the
-- admin (Curtis Live, docs/agents/architecture.md section 8).
--
-- staff_notes  one row per thing logged: what it's about (a lead, quote,
--              customer, contractor, order, warranty, project, or other), the
--              kind (call, note, email, text, visit, meeting), the words, an
--              optional follow-up day and when it was done, who logged it, and
--              the pictures or PDFs that came with it (links).
--   record_id  text, not a uuid: customers and orders are Shopify ids. The
--              admin link is worked out from record_type and record_id.
--
-- Written and read by the server with the service role only: RLS on, no
-- policies, nothing granted to anon or authenticated (see 029). Staff notes
-- never show in the contractor portal or to customers.
--
-- Add-only and safe to re-run (IF NOT EXISTS). Before it is applied Curtis
-- Live says logging isn't switched on yet; nothing else uses it.
-- ============================================================================

BEGIN;

-- Gives up rather than queue behind a long write. If it times out, run it again at a quieter moment.
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.staff_notes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  record_type TEXT NOT NULL CHECK (record_type IN ('lead', 'quote', 'customer', 'contractor', 'order', 'warranty', 'project', 'other')),
  record_id TEXT CHECK (record_id IS NULL OR char_length(record_id) BETWEEN 1 AND 64),
  -- What the record was called when the note was logged ("Dana Lopez", "Q-1042"), so the note still reads after it changes.
  record_label TEXT NOT NULL DEFAULT '' CHECK (char_length(record_label) <= 200),
  kind TEXT NOT NULL CHECK (kind IN ('call', 'note', 'email', 'text', 'visit', 'meeting')),
  body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000),
  -- A day to come back to it (store time), shown on the person's dashboard until it's marked done.
  follow_up_on DATE,
  follow_up_done_at TIMESTAMPTZ,
  author_email TEXT NOT NULL CHECK (char_length(author_email) BETWEEN 3 AND 160),
  author_name TEXT NOT NULL DEFAULT '' CHECK (char_length(author_name) <= 120),
  -- 'curtis_live': logged by talking to Curtis Live; 'admin': typed on a page.
  source TEXT NOT NULL DEFAULT 'curtis_live' CHECK (source IN ('curtis_live', 'admin')),
  -- [{ "kind": "image" | "pdf", "url": "...", "name": "..." }]
  files JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(files) = 'array'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- A record's notes, newest first.
CREATE INDEX IF NOT EXISTS idx_staff_notes_record ON public.staff_notes (record_type, record_id, created_at DESC);
-- A person's open follow-ups, by day.
CREATE INDEX IF NOT EXISTS idx_staff_notes_follow_ups ON public.staff_notes (author_email, follow_up_on) WHERE follow_up_on IS NOT NULL AND follow_up_done_at IS NULL;
-- A person's own recent notes.
CREATE INDEX IF NOT EXISTS idx_staff_notes_author ON public.staff_notes (author_email, created_at DESC);

ALTER TABLE public.staff_notes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.staff_notes FROM PUBLIC, anon, authenticated;

-- Into the record of applied migrations (045), when it is there: in this file's own transaction.
DO $$
BEGIN
  IF to_regclass('public.schema_migrations') IS NOT NULL THEN
    INSERT INTO public.schema_migrations (version, name, applied_at, applied_by)
    VALUES ('068', '068_staff_notes', NOW(), 'self')
    ON CONFLICT (version) DO NOTHING;
  END IF;
END $$;

COMMIT;
