-- ============================================================================
-- Which Pro Hub passwords and sessions come from someone who proved they
-- control the account's email (back-end check of 2026-12-05, pro-access
-- model), on top of 047_credential_fencing.
--
-- Before 2026-11 sign-up could set a password on an email without any link,
-- so some accounts may hold a stranger's password, even accounts whose owner
-- had opened sign-in links before. From now on:
--   pro_users.password_set_at  when the password was set by someone who had
--                              proved the email (from an emailed link, or on
--                              the Account page in such a session). Null with
--                              a password: unknown, and that password is
--                              cleared the next time a link sent to the email
--                              is opened.
--   pro_sessions.via           how the session was made, 'link' or
--                              'password'. Null: before this migration.
-- Only a session from a link, or from a password set that way, is linked to
-- the contractor with the account's email or accepts an invitation
-- (sessionTrusted in src/lib/pro/auth.ts).
--
-- pro_set_password(user, hash, proven): 047's, with `proven` recorded as
--   password_set_at (now, or null). The two-argument call (the code before
--   this deploy) still works: proven is false then.
-- pro_reset_password(token_hash, hash): 047's; a link proves the email, so
--   password_set_at is set. The account's other links are voided by expiry
--   rather than marked used: used_at means someone opened the link.
-- pro_secure_link_sign_in(user): run when someone opens a link sent to the
--   account's email. A password nobody proved goes, with every session, and
--   the credential version goes up (so a sign-in with that password already
--   under way can't hand out a session either). Returns the account's
--   credential version for the new session.
--
-- Nobody is signed out by this migration. Safe to re-run.
-- ============================================================================

BEGIN;

-- Gives up rather than queue behind a long write (which would hold up every read of these tables
-- behind it). If it times out, run it again at a quieter moment.
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.pro_users ADD COLUMN IF NOT EXISTS password_set_at TIMESTAMPTZ;
ALTER TABLE public.pro_sessions ADD COLUMN IF NOT EXISTS via TEXT;
ALTER TABLE public.pro_sessions DROP CONSTRAINT IF EXISTS pro_sessions_via_check;
ALTER TABLE public.pro_sessions ADD CONSTRAINT pro_sessions_via_check CHECK (via IS NULL OR via IN ('link', 'password'));

-- 047's two-argument version goes: one function, so a call with two arguments isn't ambiguous.
DROP FUNCTION IF EXISTS public.pro_set_password(UUID, TEXT);

CREATE OR REPLACE FUNCTION public.pro_set_password(p_user UUID, p_hash TEXT, p_proven BOOLEAN DEFAULT FALSE)
RETURNS INTEGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $function$
DECLARE
  next_version INTEGER;
BEGIN
  IF p_hash IS NULL OR length(p_hash) < 20 THEN
    RAISE EXCEPTION 'pro_set_password: no password hash';
  END IF;
  UPDATE pro_users
     SET password_hash = p_hash,
         password_set_at = CASE WHEN p_proven THEN now() ELSE NULL END,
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

REVOKE ALL ON FUNCTION public.pro_set_password(UUID, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pro_set_password(UUID, TEXT, BOOLEAN) TO service_role;

CREATE OR REPLACE FUNCTION public.pro_reset_password(p_token_hash TEXT, p_hash TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public, pg_temp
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
         password_set_at = now(),
         credential_version = credential_version + 1,
         last_login_at = now()
   WHERE id = u_id
  RETURNING credential_version INTO next_version;
  DELETE FROM pro_sessions WHERE pro_user_id = u_id;
  -- The other links stop working (by expiry: used_at means someone opened one).
  UPDATE pro_magic_links SET expires_at = now() WHERE email = l.email AND used_at IS NULL AND expires_at > now();
  RETURN jsonb_build_object('user_id', u_id, 'email', l.email, 'version', next_version);
END;
$function$;

REVOKE ALL ON FUNCTION public.pro_reset_password(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pro_reset_password(TEXT, TEXT) TO service_role;

CREATE OR REPLACE FUNCTION public.pro_secure_link_sign_in(p_user UUID)
RETURNS INTEGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $function$
DECLARE
  v INTEGER;
BEGIN
  UPDATE pro_users
     SET password_hash = NULL,
         credential_version = credential_version + 1
   WHERE id = p_user AND password_hash IS NOT NULL AND password_set_at IS NULL
  RETURNING credential_version INTO v;
  IF FOUND THEN
    DELETE FROM pro_sessions WHERE pro_user_id = p_user;
    RETURN v;
  END IF;
  SELECT credential_version INTO v FROM pro_users WHERE id = p_user;
  RETURN v;
END;
$function$;

REVOKE ALL ON FUNCTION public.pro_secure_link_sign_in(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pro_secure_link_sign_in(UUID) TO service_role;

-- Into the record of applied migrations (045), when it is there: in this file's own transaction.
DO $$
BEGIN
  IF to_regclass('public.schema_migrations') IS NOT NULL THEN
    INSERT INTO public.schema_migrations (version, name, applied_at, applied_by)
    VALUES ('055', '055_pro_password_provenance', NOW(), 'self')
    ON CONFLICT (version) DO NOTHING;
  END IF;
END $$;

COMMIT;
