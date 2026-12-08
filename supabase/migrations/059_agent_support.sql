-- ============================================================================
-- Crazy Curtis, the staff support agent, and staff tickets (Wave 1, brief 3).
-- See docs/agents/architecture.md.
--
-- support_tickets
--   kind         two new kinds for staff: 'bug' and 'staff_support' ("something
--                isn't working for me"). The check is widened, nothing removed.
--   staff_unread the staff member who filed it has a reply or a status change
--                they haven't opened yet (shown as a dot on Support).
--   meta         what the ticket was filed from: page, browser, role, urgency,
--                how sure the classifier was, and the chat it came from.
--
-- support_attachments  screenshots and videos on a ticket (or on a Curtis chat
--                      before a ticket exists). The files are in S3 under
--                      user-uploads/support/; this is the record of them.
-- agent_actions        what an agent asked a person to confirm (a ticket to
--                      file, an email to resend), and what happened: proposed,
--                      confirmed and done, cancelled, failed, expired or blocked.
-- agent_audit          one row per tool call and per decision an agent made:
--                      who, which tool, the outcome, how long, and what it cost.
-- agent_settings       one row: the switch that turns Curtis off for everyone
--                      (staff get the plain ticket form) and limit overrides.
--
-- Written by the server with the service role only: RLS on, no policies,
-- nothing granted to anon or authenticated (see 029).
--
-- Add-only and safe to re-run (IF NOT EXISTS, a widened check, ON CONFLICT DO
-- NOTHING). Before it is applied the app works: staff tickets are filed as
-- Feedback or Feature request with the type in the subject, attachments are
-- linked in the ticket's text, and the audit goes to the server log.
-- ============================================================================

BEGIN;

-- Gives up rather than queue behind a long write. If it times out, run it again at a quieter moment.
SET LOCAL lock_timeout = '5s';

-- ─── Staff tickets ───

ALTER TABLE public.support_tickets DROP CONSTRAINT IF EXISTS support_tickets_kind_check;
ALTER TABLE public.support_tickets ADD CONSTRAINT support_tickets_kind_check
  CHECK (kind IN ('customer_handoff', 'auto_flag', 'review_sample', 'dealer_support', 'general_feedback', 'feature_request', 'bug', 'staff_support'));

ALTER TABLE public.support_tickets ADD COLUMN IF NOT EXISTS staff_unread BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.support_tickets ADD COLUMN IF NOT EXISTS meta JSONB;

-- My tickets: one person's tickets, newest first.
CREATE INDEX IF NOT EXISTS idx_support_tickets_staff ON public.support_tickets (staff_email, created_at DESC);

-- ─── Attachments ───

CREATE TABLE IF NOT EXISTS public.support_attachments (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  ticket_id UUID REFERENCES public.support_tickets(id) ON DELETE CASCADE,
  conversation_id UUID REFERENCES public.ai_conversations(id) ON DELETE SET NULL,
  -- screenshot: a picture of the admin page. video: a screen or camera recording.
  kind TEXT NOT NULL CHECK (kind IN ('screenshot', 'video')),
  s3_key TEXT NOT NULL UNIQUE,
  url TEXT NOT NULL,
  mime TEXT NOT NULL,
  bytes BIGINT NOT NULL CHECK (bytes > 0),
  -- Videos: how long, as the browser recorded it (screen: the person's screen; camera: their phone's camera).
  duration_ms INTEGER CHECK (duration_ms IS NULL OR duration_ms >= 0),
  source TEXT CHECK (source IS NULL OR source IN ('page', 'screen', 'camera', 'file')),
  -- The admin page it was taken on.
  page_path TEXT,
  uploaded_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_support_attachments_ticket ON public.support_attachments (ticket_id, created_at);
CREATE INDEX IF NOT EXISTS idx_support_attachments_conversation ON public.support_attachments (conversation_id);
ALTER TABLE public.support_attachments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.support_attachments FROM PUBLIC, anon, authenticated;

-- ─── What an agent asked a person to confirm ───

CREATE TABLE IF NOT EXISTS public.agent_actions (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  -- Which agent: 'curtis-staff' now; 'curtis-dealer' and others later.
  agent TEXT NOT NULL,
  conversation_id UUID REFERENCES public.ai_conversations(id) ON DELETE CASCADE,
  -- Who it was proposed to, and (in View as) the staff member behind the account.
  actor_email TEXT NOT NULL,
  actor_role TEXT,
  view_as_admin TEXT,
  tool TEXT NOT NULL,
  risk TEXT NOT NULL CHECK (risk IN ('write', 'destructive')),
  -- The exact arguments the person is confirming, and the card they saw.
  input JSONB NOT NULL,
  summary JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'running', 'done', 'cancelled', 'failed', 'expired', 'blocked')),
  result JSONB,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  decided_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_agent_actions_conversation ON public.agent_actions (conversation_id, created_at);
CREATE INDEX IF NOT EXISTS idx_agent_actions_actor ON public.agent_actions (actor_email, created_at DESC);
ALTER TABLE public.agent_actions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agent_actions FROM PUBLIC, anon, authenticated;

-- ─── Every tool call and decision ───

CREATE TABLE IF NOT EXISTS public.agent_audit (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  agent TEXT NOT NULL,
  conversation_id UUID REFERENCES public.ai_conversations(id) ON DELETE SET NULL,
  actor_email TEXT,
  actor_role TEXT,
  view_as_admin TEXT,
  -- A tool's name, or decisions:<task> for a decision.
  tool TEXT NOT NULL,
  risk TEXT CHECK (risk IS NULL OR risk IN ('read', 'write', 'destructive', 'decision')),
  -- ok | denied | invalid | error | timeout | capped | proposed | confirmed | cancelled | blocked | failed
  outcome TEXT NOT NULL,
  -- The arguments, trimmed (never a whole document).
  input JSONB,
  detail TEXT,
  action_id UUID,
  ms INTEGER,
  -- Decisions: which provider and model answered, tokens, and the estimated cost.
  provider TEXT,
  model TEXT,
  input_tokens INTEGER,
  cost_usd NUMERIC(12, 6),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_agent_audit_created ON public.agent_audit (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_audit_actor ON public.agent_audit (actor_email, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_audit_conversation ON public.agent_audit (conversation_id);
ALTER TABLE public.agent_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agent_audit FROM PUBLIC, anon, authenticated;

-- ─── The switch and limit overrides ───

CREATE TABLE IF NOT EXISTS public.agent_settings (
  id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  -- Off: every staff member gets the plain "Just file a ticket" form instead of Curtis.
  curtis_on BOOLEAN NOT NULL DEFAULT TRUE,
  -- Overrides for the defaults in src/lib/agent/limits.ts, e.g. {"userCostPerDayUsd": 3}.
  limits JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO public.agent_settings (id) VALUES (TRUE) ON CONFLICT (id) DO NOTHING;
ALTER TABLE public.agent_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agent_settings FROM PUBLIC, anon, authenticated;

-- Into the record of applied migrations (045), when it is there: in this file's own transaction.
DO $$
BEGIN
  IF to_regclass('public.schema_migrations') IS NOT NULL THEN
    INSERT INTO public.schema_migrations (version, name, applied_at, applied_by)
    VALUES ('059', '059_agent_support', NOW(), 'self')
    ON CONFLICT (version) DO NOTHING;
  END IF;
END $$;

COMMIT;
