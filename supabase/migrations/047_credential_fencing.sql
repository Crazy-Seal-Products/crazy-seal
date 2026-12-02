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
-- pro_magic_links.credential_version: the account's version when the link
--   was sent. pro_reset_password(token_hash, hash): in one transaction, uses
--   the link, and only while the account's version is still the link's (the
--   password hasn't changed since it was sent) writes the new password, bumps
--   the version, deletes the sessions and voids the account's other links.
--   Returns the account and its new version, or NULL for a link that is
--   unknown, used, expired or older than the current password. Before, the
--   link was used up in one write and the password saved in another, so a
--   password change in between could be overwritten by the reset.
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
ALTER TABLE public.pro_magic_links ADD COLUMN IF NOT EXISTS credential_version INTEGER;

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

CREATE OR REPLACE FUNCTION public.pro_reset_password(p_token_hash TEXT, p_hash TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public
AS $function$
DECLARE
  l pro_magic_links%ROWTYPE;
  u_id UUID;
  u_version INTEGER;
  next_version INTEGER;
BEGIN
  IF p_hash IS NULL OR length(p_hash) < 20 THEN
    RAISE EXCEPTION 'pro_reset_password: no password hash';
  END IF;
  SELECT * INTO l FROM pro_magic_links
   WHERE token_hash = p_token_hash AND used_at IS NULL AND expires_at > now()
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  -- The account, locked: a password change at the same time waits for this one, or this one for it.
  SELECT id, credential_version INTO u_id, u_version FROM pro_users WHERE email = l.email FOR UPDATE;
  UPDATE pro_magic_links SET used_at = now() WHERE id = l.id;
  IF u_id IS NULL OR (l.credential_version IS NOT NULL AND l.credential_version <> u_version) THEN
    -- No account, or the password changed after the link was sent: the link is spent, nothing else.
    RETURN NULL;
  END IF;
  UPDATE pro_users
     SET password_hash = p_hash,
         credential_version = credential_version + 1,
         last_login_at = now()
   WHERE id = u_id
  RETURNING credential_version INTO next_version;
  DELETE FROM pro_sessions WHERE pro_user_id = u_id;
  UPDATE pro_magic_links SET used_at = now() WHERE email = l.email AND used_at IS NULL;
  RETURN jsonb_build_object('user_id', u_id, 'email', l.email, 'version', next_version);
END;
$function$;

REVOKE ALL ON FUNCTION public.pro_reset_password(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pro_reset_password(TEXT, TEXT) TO service_role;

DO $$
BEGIN
  IF to_regclass('public.schema_migrations') IS NOT NULL THEN
    INSERT INTO public.schema_migrations (version, name, applied_at, applied_by)
    VALUES ('047', '047_credential_fencing', NOW(), 'self')
    ON CONFLICT (version) DO NOTHING;
  END IF;
END $$;

COMMIT;
