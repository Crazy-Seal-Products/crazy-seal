-- ============================================================================
-- The simple contractor portal and a contractor's own team members (Wave 2,
-- brief 11, from the 2026-12-08 meeting).
--
-- 1. contractor_members.role may now be 'member': a Team member, the one tier
--    under a company's owners and admins. The owner picks what each one gets.
--    The old fixed roles (sales_manager, sales_rep, operations) stay valid, so
--    every row that has one keeps working; the app just stops offering them.
-- 2. contractor_members.access: a Team member's switches, the parts of the
--    portal their owner turned on for them (quotes, orders, warranties,
--    pipeline, customers, prices, everyone). Null for everyone else. The list
--    of switches lives in src/lib/contractor/roles.ts (ACCESS_KEYS): the app
--    ignores any it doesn't know, so adding one needs no migration.
-- 3. pro_users.portal_view: whether this person last chose the simple portal
--    (the default, also when null) or "View all", so the choice follows them
--    to every device they sign in on.
--
-- Before this file is applied the app still works: inviting a Team member is
-- refused with a plain message (owners and admins can still be added), access
-- reads as nothing switched on, and View all is remembered in the browser.
--
-- Add-only and safe to re-run: the role check is replaced by a wider one (every
-- value the old one allowed, plus 'member'); columns are ADD COLUMN IF NOT
-- EXISTS; the portal_view check is added only when it isn't there.
-- ============================================================================

BEGIN;

-- Gives up rather than queue behind a long write (replacing a check briefly locks the table).
-- If it times out, run it again at a quieter moment.
SET LOCAL lock_timeout = '5s';

-- 1. The role check, widened. 027 declared it inline, so Postgres named it
-- contractor_members_role_check; any other check on role (a hand-made one) goes too, so exactly
-- one remains.
DO $$
DECLARE
  c RECORD;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
     WHERE conrelid = 'public.contractor_members'::regclass
       AND contype = 'c'
       AND conname <> 'contractor_members_role_check'
       AND pg_get_constraintdef(oid) ~ '\mrole\M'
  LOOP
    EXECUTE format('ALTER TABLE public.contractor_members DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
ALTER TABLE contractor_members DROP CONSTRAINT IF EXISTS contractor_members_role_check;
ALTER TABLE contractor_members
  ADD CONSTRAINT contractor_members_role_check
  CHECK (role IN ('owner', 'admin', 'member', 'sales_manager', 'sales_rep', 'operations'));

-- 2. A Team member's switches.
ALTER TABLE contractor_members ADD COLUMN IF NOT EXISTS access TEXT[];
COMMENT ON COLUMN contractor_members.access IS
  'A Team member''s switches (role = member): the parts of the portal their owner turned on, from ACCESS_KEYS in src/lib/contractor/roles.ts. Null for other roles. Unknown values are ignored.';

-- 3. Simple portal or View all, per person.
ALTER TABLE pro_users ADD COLUMN IF NOT EXISTS portal_view TEXT;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conrelid = 'public.pro_users'::regclass AND conname = 'pro_users_portal_view_check'
  ) THEN
    ALTER TABLE public.pro_users ADD CONSTRAINT pro_users_portal_view_check CHECK (portal_view IS NULL OR portal_view IN ('simple', 'full'));
  END IF;
END $$;
COMMENT ON COLUMN pro_users.portal_view IS
  'The contractor portal this person last chose: simple (the default, also when null) or full ("View all").';

-- Into the record of applied migrations (045), when it is there: in this file's own transaction.
DO $$
BEGIN
  IF to_regclass('public.schema_migrations') IS NOT NULL THEN
    INSERT INTO public.schema_migrations (version, name, applied_at, applied_by)
    VALUES ('066', '066_simple_portal_team', NOW(), 'self')
    ON CONFLICT (version) DO NOTHING;
  END IF;
END $$;

COMMIT;
