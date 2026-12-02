-- ============================================================================
-- Sign-in credentials: a password change ends every earlier session at once,
-- including one still being created when the password changed.
--
-- Pro Hub (contractor portal) accounts:
--   pro_users.credential_version     bumped every time the password changes
--   pro_sessions.credential_version  the account's version when the session
--                                    was created
--   A session whose version is older than the account's is not a session any
--   more (src/lib/pro/auth.ts). A sign-in that checked the old password just
--   before it changed therefore can't hand out a working session after it.
--
-- pro_set_password(user, hash): in one transaction, saves the new password,
--   bumps the version and deletes the account's sessions; returns the new
--   version for the session that signs this browser back in. Before, the
--   password and the session clean-up were separate writes, and a failure
--   between them left the old sessions working.
--
-- Staff (the admin):
--   staff.sessions_valid_from  set when a login is attached to a staff row.
--   A Supabase session token issued before it is refused (src/lib/portal/
--   admin/auth.ts), so a token someone held for a login before it was made a
--   staff login can't use the new role.
--
-- Add-only (defaults keep every existing session valid) and safe to re-run.
-- Until it is applied the app works as before (it checks for the columns).
-- ============================================================================

BEGIN;

ALTER TABLE public.pro_users ADD COLUMN IF NOT EXISTS credential_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.pro_sessions ADD COLUMN IF NOT EXISTS credential_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.staff ADD COLUMN IF NOT EXISTS sessions_valid_from TIMESTAMPTZ;

CREATE OR REPLACE FUNCTION public.pro_set_password(p_user UUID, p_hash TEXT)
RETURNS INTEGER
LANGUAGE plpgsql
SET search_path = public
AS $function$
DECLARE
  next_version INTEGER;
BEGIN
  IF p_hash IS NULL OR length(p_hash) < 20 THEN
    RAISE EXCEPTION 'pro_set_password: no password hash';
  END IF;
  UPDATE pro_users
     SET password_hash = p_hash,
         credential_version = credential_version + 1,
         last_login_at = now()
   WHERE id = p_user
  RETURNING credential_version INTO next_version;
  IF next_version IS NULL THEN
    RAISE EXCEPTION 'pro_set_password: no such account';
  END IF;
  DELETE FROM pro_sessions WHERE pro_user_id = p_user;
  RETURN next_version;
END;
$function$;

REVOKE ALL ON FUNCTION public.pro_set_password(UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pro_set_password(UUID, TEXT) TO service_role;

DO $$
BEGIN
  IF to_regclass('public.schema_migrations') IS NOT NULL THEN
    INSERT INTO public.schema_migrations (version, name, applied_at, applied_by)
    VALUES ('047', '047_credential_fencing', NOW(), 'self')
    ON CONFLICT (version) DO NOTHING;
  END IF;
END $$;

COMMIT;
