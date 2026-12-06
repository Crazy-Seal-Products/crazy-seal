-- ============================================================================
-- Roof estimates (back-end check of 2026-12-05, on top of 044_roof_transactions).
--
-- roof_set_estimate_status: declining an estimate put every problem it covered
-- back to open, including problems another draft or sent estimate of the same
-- roof still covers, which then showed as open while that estimate went out.
-- Now those stay "In an estimate". Everything else is 044's.
--
-- Safe to re-run (CREATE OR REPLACE, same signature).
-- ============================================================================

BEGIN;

-- Gives up rather than queue behind a long write. If it times out, run it again at a quieter moment.
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.roof_set_estimate_status(
  p_contractor UUID,
  p_estimate UUID,
  p_from TEXT,
  p_to TEXT,
  p_note TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public
AS $function$
DECLARE
  est roof_estimates%ROWTYPE;
  was TEXT;
  moved INTEGER := 0;
  from_statuses TEXT[];
  to_status TEXT;
BEGIN
  SELECT * INTO est FROM roof_estimates WHERE id = p_estimate AND contractor_id = p_contractor FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'estimate not found' USING ERRCODE = 'P0002';
  END IF;
  was := est.status;

  -- Someone else changed it since the page was loaded. Already where the caller wanted it is fine
  -- (the same click twice, or finishing a change that was cut off).
  IF was <> p_from AND was <> p_to THEN
    RETURN jsonb_build_object('ok', false, 'status', was);
  END IF;

  IF was <> p_to THEN
    UPDATE roof_estimates
       SET status = p_to,
           approved_at = CASE WHEN p_to IN ('approved', 'declined') THEN NOW() ELSE NULL END,
           approval_note = CASE WHEN p_to IN ('approved', 'declined') THEN p_note ELSE NULL END,
           updated_at = NOW()
     WHERE id = p_estimate;
  END IF;

  -- The problems the estimate covers move with it.
  IF p_to = 'approved' THEN
    from_statuses := ARRAY['open', 'scoped']; to_status := 'scheduled';
  ELSIF p_to = 'declined' THEN
    from_statuses := ARRAY['scoped']; to_status := 'open';
  ELSIF p_to = 'sent' AND p_from = 'approved' THEN
    from_statuses := ARRAY['scheduled']; to_status := 'scoped';
  ELSIF p_to = 'draft' AND p_from = 'declined' THEN
    from_statuses := ARRAY['open']; to_status := 'scoped';
  END IF;

  IF to_status IS NOT NULL AND cardinality(est.deficiency_ids) > 0 THEN
    UPDATE roof_deficiencies
       SET status = to_status, updated_at = NOW()
     WHERE contractor_id = p_contractor
       AND roof_asset_id = est.roof_asset_id
       AND id = ANY (est.deficiency_ids)
       AND status = ANY (from_statuses)
       -- Declined: a problem another draft or sent estimate of the roof still covers stays with it.
       AND NOT (p_to = 'declined' AND EXISTS (
             SELECT 1 FROM roof_estimates other
              WHERE other.contractor_id = p_contractor
                AND other.roof_asset_id = est.roof_asset_id
                AND other.id <> p_estimate
                AND other.status IN ('draft', 'sent')
                AND roof_deficiencies.id = ANY (other.deficiency_ids)));
    GET DIAGNOSTICS moved = ROW_COUNT;
  END IF;

  RETURN jsonb_build_object('ok', true, 'status', p_to, 'was', was, 'moved', moved);
END;
$function$;

REVOKE ALL ON FUNCTION public.roof_set_estimate_status(UUID, UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.roof_set_estimate_status(UUID, UUID, TEXT, TEXT, TEXT) TO service_role;

-- Into the record of applied migrations (045), when it is there: in this file's own transaction.
DO $$
BEGIN
  IF to_regclass('public.schema_migrations') IS NOT NULL THEN
    INSERT INTO public.schema_migrations (version, name, applied_at, applied_by)
    VALUES ('056', '056_roof_estimate_cover', NOW(), 'self')
    ON CONFLICT (version) DO NOTHING;
  END IF;
END $$;

COMMIT;
