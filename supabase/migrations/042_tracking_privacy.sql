-- ============================================================================
-- Visitor analytics: remove the secret links it has been storing, and stop
-- the public key reading redirect notes.
--
-- 1. The site's own analytics recorded the full address of every page,
--    including pages whose address is a key: warranty certificates
--    (?t=<signature>), Pro Hub and staff set-password links (?token=...) and
--    quote links (/quote/<token>/). 294 page_views rows held one. The app no
--    longer records those pages (src/lib/tracking/private-paths.ts); this
--    cleans what is already stored:
--      - the value of any secret parameter becomes [removed]
--        (t, token, access_token, refresh_token, code, key, secret,
--        signature, password, grant, email);
--      - a quote token in a path becomes [token];
--      - anything after # is dropped (Supabase recovery links keep their
--        tokens there);
--      - the same keys are removed from the stored URL-parameter objects.
--    The rows themselves stay, so visit and page counts don't change.
--    This does not make an exposed link stop working: a certificate link is
--    valid until PDF_SECRET changes (see PDF_SECRET_PREVIOUS in
--    src/lib/warranty/certificate.ts for changing it without breaking every
--    customer's link at once), and reset links expire by themselves.
--
-- 2. managed_redirects.notes (staff's private note on a redirect) was
--    readable with the site's public key, along with every other column of
--    an enabled redirect. The public key now reads only what the redirect
--    lookup needs: source, destination, permanent and enabled.
--
-- Safe to re-run: the updates match nothing the second time, and the grants
-- are restated in full. The updates scan page_views, sessions and visitors
-- once each (about a second per 100,000 rows) and lock only the rows they
-- change.
-- ============================================================================

BEGIN;

-- ─── 1. Stored URLs ───

DO $$
DECLARE
  secret_param CONSTANT TEXT := '([?&](t|token|access_token|refresh_token|code|key|secret|signature|password|grant|email)=)[^&#]*';
  has_secret CONSTANT TEXT := '[?&](t|token|access_token|refresh_token|code|key|secret|signature|password|grant|email)=';
  quote_token CONSTANT TEXT := '(/quote/)[^/?#\[]+';
  secret_keys CONSTANT TEXT[] := ARRAY['t', 'token', 'access_token', 'refresh_token', 'code', 'key', 'secret', 'signature', 'password', 'grant', 'email'];
  n BIGINT;
BEGIN
  -- page_views: the page's full URL and its path
  UPDATE page_views
     SET page_url = regexp_replace(regexp_replace(split_part(page_url, '#', 1), secret_param, '\1[removed]', 'gi'), quote_token, '\1[token]', 'i'),
         page_path = regexp_replace(split_part(split_part(page_path, '#', 1), '?', 1), '^' || quote_token, '\1[token]', 'i')
   WHERE page_url ~* has_secret OR page_url LIKE '%#%' OR page_url ~* '/quote/[^/?#\[]+' OR page_path ~* '^/quote/[^/?#\[]+' OR page_path ~ '[?#]';
  GET DIAGNOSTICS n = ROW_COUNT;
  RAISE NOTICE 'page_views cleaned: %', n;

  -- sessions: where the visit landed, where it came from, and the landing URL's parameters
  UPDATE sessions
     SET landing_page = regexp_replace(split_part(split_part(landing_page, '#', 1), '?', 1), '^' || quote_token, '\1[token]', 'i'),
         referrer = regexp_replace(regexp_replace(split_part(referrer, '#', 1), secret_param, '\1[removed]', 'gi'), quote_token, '\1[token]', 'i'),
         url_params = COALESCE(url_params, '{}'::jsonb) - secret_keys
   WHERE landing_page ~ '[?#]' OR landing_page ~* '^/quote/[^/?#\[]+'
      OR referrer ~* has_secret OR referrer LIKE '%#%' OR referrer ~* '/quote/[^/?#\[]+'
      OR url_params ?| secret_keys;
  GET DIAGNOSTICS n = ROW_COUNT;
  RAISE NOTICE 'sessions cleaned: %', n;

  -- visitors: the same, for their first and latest visit
  UPDATE visitors
     SET first_landing_page = regexp_replace(split_part(split_part(first_landing_page, '#', 1), '?', 1), '^' || quote_token, '\1[token]', 'i'),
         last_landing_page = regexp_replace(split_part(split_part(last_landing_page, '#', 1), '?', 1), '^' || quote_token, '\1[token]', 'i'),
         first_referrer = regexp_replace(regexp_replace(split_part(first_referrer, '#', 1), secret_param, '\1[removed]', 'gi'), quote_token, '\1[token]', 'i'),
         first_url_params = COALESCE(first_url_params, '{}'::jsonb) - secret_keys
   WHERE first_landing_page ~ '[?#]' OR first_landing_page ~* '^/quote/[^/?#\[]+'
      OR last_landing_page ~ '[?#]' OR last_landing_page ~* '^/quote/[^/?#\[]+'
      OR first_referrer ~* has_secret OR first_referrer LIKE '%#%' OR first_referrer ~* '/quote/[^/?#\[]+'
      OR first_url_params ?| secret_keys;
  GET DIAGNOSTICS n = ROW_COUNT;
  RAISE NOTICE 'visitors cleaned: %', n;

  -- journey_events: the page an event happened on
  UPDATE journey_events
     SET page_path = regexp_replace(split_part(split_part(page_path, '#', 1), '?', 1), '^' || quote_token, '\1[token]', 'i')
   WHERE page_path ~ '[?#]' OR page_path ~* '^/quote/[^/?#\[]+';
  GET DIAGNOSTICS n = ROW_COUNT;
  RAISE NOTICE 'journey_events cleaned: %', n;
END $$;

-- ─── 2. Redirect notes ───

REVOKE SELECT ON public.managed_redirects FROM anon, authenticated;
GRANT SELECT (source, destination, permanent, enabled) ON public.managed_redirects TO anon, authenticated;

-- Into the record of applied migrations (045), when it is there: in this file's own transaction.
DO $$
BEGIN
  IF to_regclass('public.schema_migrations') IS NOT NULL THEN
    INSERT INTO public.schema_migrations (version, name, applied_at, applied_by)
    VALUES ('042', '042_tracking_privacy', NOW(), 'self')
    ON CONFLICT (version) DO NOTHING;
  END IF;
END $$;

COMMIT;
