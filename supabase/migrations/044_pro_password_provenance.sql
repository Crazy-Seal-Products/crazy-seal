-- Which Pro Hub passwords and sessions come from someone who proved they control the account's email
-- (back-end check of 2026-12-05, pro-access model). Before 2026-11 sign-up could set a password on
-- an email without any link, so some accounts may hold a stranger's password, even accounts whose
-- owner had opened sign-in links before. From now on:
--   pro_users.password_set_at: when the password was set by someone who had proved the email (from
--     an emailed link, or on the Account page in such a session). Null with a password: unknown,
--     and that password is cleared the next time a link sent to the email is opened.
--   pro_sessions.via: how the session was made, 'link' or 'password'. Null: before this migration.
-- Only a session from a link, or from a password set that way, is linked to the contractor with the
-- account's email or accepts an invitation (src/lib/pro/auth.ts sessionTrusted). Nobody is signed out
-- by this migration.

BEGIN;

-- Gives up rather than queue behind a long write (which would hold up every read of these tables
-- behind it). If it times out, run it again at a quieter moment.
SET LOCAL lock_timeout = '5s';

ALTER TABLE pro_users ADD COLUMN IF NOT EXISTS password_set_at TIMESTAMPTZ;
ALTER TABLE pro_sessions ADD COLUMN IF NOT EXISTS via TEXT;
ALTER TABLE pro_sessions DROP CONSTRAINT IF EXISTS pro_sessions_via_check;
ALTER TABLE pro_sessions ADD CONSTRAINT pro_sessions_via_check CHECK (via IS NULL OR via IN ('link', 'password'));

COMMIT;
