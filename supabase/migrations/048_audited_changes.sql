-- ============================================================================
-- Pricing changes and their change-log line, saved together.
--
-- A contractor's account terms (pricing tier, sales rep, card or terms) and
-- the pricing settings were saved with one write and logged in pricing_log
-- with a second. A failed second write left a change nobody could see in the
-- log; and the account save wrote all three fields, so someone changing only
-- the rep could put back terms an Admin had changed a moment earlier, with a
-- log line that mentioned only the rep.
--
-- pricing_change(table, id, patch, expected, log): in one transaction,
--   - updates only the columns named in `patch`,
--   - only while the row still has the values in `expected` (what the editor
--     read); otherwise nothing is written and it returns false,
--   - and adds `log` to pricing_log.
-- Only the two tables that are logged this way: contractors and
-- pricing_settings.
--
-- Add-only and safe to re-run. Until it is applied the app saves as before:
-- only the changed columns, with the same check, and then the log line.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.pricing_change(p_table TEXT, p_id TEXT, p_patch JSONB, p_expected JSONB, p_log JSONB)
RETURNS BOOLEAN
LANGUAGE plpgsql
SET search_path = public
AS $function$
DECLARE
  cols TEXT;
  vals TEXT;
  checks TEXT := '';
  k TEXT;
  changed INTEGER;
  id_type TEXT;
BEGIN
  IF p_table NOT IN ('contractors', 'pricing_settings') THEN
    RAISE EXCEPTION 'pricing_change: % is not a logged table', p_table;
  END IF;
  IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' OR p_patch = '{}'::jsonb THEN
    RAISE EXCEPTION 'pricing_change: nothing to change';
  END IF;
  id_type := CASE p_table WHEN 'contractors' THEN 'uuid' ELSE 'boolean' END;

  -- Only columns that exist on the table (quoted), typed by the table's own definition.
  FOR k IN SELECT jsonb_object_keys(p_patch) LOOP
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = p_table AND column_name = k) THEN
      RAISE EXCEPTION 'pricing_change: no column %.%', p_table, k;
    END IF;
  END LOOP;
  SELECT string_agg(format('%I', key), ', '), string_agg(format('r.%I', key), ', ')
    INTO cols, vals
    FROM jsonb_object_keys(p_patch) AS key;

  IF p_expected IS NOT NULL AND jsonb_typeof(p_expected) = 'object' THEN
    FOR k IN SELECT jsonb_object_keys(p_expected) LOOP
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = p_table AND column_name = k) THEN
        RAISE EXCEPTION 'pricing_change: no column %.%', p_table, k;
      END IF;
      checks := checks || format(' AND t.%1$I IS NOT DISTINCT FROM e.%1$I', k);
    END LOOP;
  END IF;

  EXECUTE format(
    'UPDATE public.%1$I AS t SET (%2$s) = (SELECT %3$s FROM jsonb_populate_record(NULL::public.%1$I, $1) AS r)
       FROM jsonb_populate_record(NULL::public.%1$I, $2) AS e
      WHERE t.id = $3::%4$s%5$s',
    p_table, cols, vals, id_type, checks
  ) USING p_patch, COALESCE(p_expected, '{}'::jsonb), p_id;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed = 0 THEN
    RETURN FALSE;
  END IF;

  INSERT INTO pricing_log (actor_email, actor_name, subject, subject_id, summary, changes)
  VALUES (
    p_log->>'actor_email',
    p_log->>'actor_name',
    p_log->>'subject',
    p_log->>'subject_id',
    left(COALESCE(p_log->>'summary', 'Changed'), 500),
    CASE WHEN p_log ? 'changes' AND p_log->'changes' <> 'null'::jsonb THEN p_log->'changes' ELSE NULL END
  );
  RETURN TRUE;
END;
$function$;

REVOKE ALL ON FUNCTION public.pricing_change(TEXT, TEXT, JSONB, JSONB, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pricing_change(TEXT, TEXT, JSONB, JSONB, JSONB) TO service_role;

DO $$
BEGIN
  IF to_regclass('public.schema_migrations') IS NOT NULL THEN
    INSERT INTO public.schema_migrations (version, name, applied_at, applied_by)
    VALUES ('048', '048_audited_changes', NOW(), 'self')
    ON CONFLICT (version) DO NOTHING;
  END IF;
END $$;

COMMIT;
