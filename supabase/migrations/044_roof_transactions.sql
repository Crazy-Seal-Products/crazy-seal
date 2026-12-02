-- ============================================================================
-- Roofs: record an inspection, and move an estimate, as one change each.
--
-- Both were several separate writes from the app:
--   - an inspection inserted its row, then the problems found, then updated
--     the roof's condition and inspection dates. A failure in between left
--     part of it saved, a retried form made a second inspection, and two
--     inspections saved at once could leave the roof showing the older one;
--   - approving or declining an estimate changed its status first and moved
--     the problems it covers afterwards. If the second write failed, trying
--     again did nothing, because the status already matched.
--
-- roof_record_inspection(...): inserts the inspection and its problems and
--   updates the roof in one transaction, with the roof row locked. The roof's
--   condition and last inspection date are taken from its latest inspection
--   as stored (newest inspected_on, then newest created_at), not from what a
--   browser read earlier. p_request_id, a random id the form makes once,
--   makes a retry return the inspection already saved instead of a second
--   one (roof_inspections.request_id, unique per contractor).
-- roof_set_estimate_status(...): with the estimate row locked, checks it is
--   still in the status the caller saw, changes it, and moves the problems it
--   covers, all in one transaction. Called again with the status already
--   reached, it re-applies the move, so a half-finished change from before
--   this migration can be repaired by pressing the button again.
--
-- Both take the contractor id and only touch that contractor's rows. Service
-- role only. Add-only and safe to re-run. The Roofs tables are empty in
-- production. Until this is applied the app falls back to the separate
-- writes it used before.
-- ============================================================================

BEGIN;

ALTER TABLE public.roof_inspections ADD COLUMN IF NOT EXISTS request_id UUID;
CREATE UNIQUE INDEX IF NOT EXISTS idx_roof_inspections_request ON public.roof_inspections (contractor_id, request_id) WHERE request_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.roof_record_inspection(
  p_contractor UUID,
  p_roof UUID,
  p_kind TEXT,
  p_inspected_on DATE,
  p_inspector UUID,
  p_score INTEGER,
  p_summary TEXT,
  p_next DATE,
  p_actor UUID,
  p_problems JSONB DEFAULT '[]'::jsonb,
  p_request_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public
AS $function$
DECLARE
  roof roof_assets%ROWTYPE;
  inspection_id UUID;
  latest RECORD;
  added INTEGER := 0;
BEGIN
  -- The lock makes two inspections of one roof take turns.
  SELECT * INTO roof FROM roof_assets WHERE id = p_roof AND contractor_id = p_contractor FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'roof not found' USING ERRCODE = 'P0002';
  END IF;

  -- The same form sent twice: answer with what the first one saved.
  IF p_request_id IS NOT NULL THEN
    SELECT id INTO inspection_id FROM roof_inspections WHERE contractor_id = p_contractor AND request_id = p_request_id;
    IF inspection_id IS NOT NULL THEN
      RETURN jsonb_build_object('inspection_id', inspection_id, 'repeat', true, 'problems', 0);
    END IF;
  END IF;

  INSERT INTO roof_inspections (contractor_id, roof_asset_id, kind, inspected_on, inspector_id, condition_score, summary, assigned_to, created_by, request_id)
  VALUES (p_contractor, p_roof, p_kind, p_inspected_on, p_inspector, p_score, p_summary, COALESCE(p_inspector, p_actor), p_actor, p_request_id)
  RETURNING id INTO inspection_id;

  IF jsonb_typeof(p_problems) = 'array' AND jsonb_array_length(p_problems) > 0 THEN
    INSERT INTO roof_deficiencies (contractor_id, roof_asset_id, inspection_id, title, location, severity, status, est_cost, assigned_to, created_by)
    SELECT p_contractor, p_roof, inspection_id, left(btrim(p->>'title'), 160), NULLIF(left(btrim(COALESCE(p->>'location', '')), 200), ''),
           p->>'severity', 'open', NULLIF(p->>'est_cost', '')::NUMERIC, p_actor, p_actor
      FROM jsonb_array_elements(p_problems) p;
    GET DIAGNOSTICS added = ROW_COUNT;
  END IF;

  -- The roof follows its latest inspection as stored now, whichever request wrote it.
  SELECT i.inspected_on, i.condition_score INTO latest
    FROM roof_inspections i
   WHERE i.roof_asset_id = p_roof AND i.contractor_id = p_contractor
   ORDER BY i.inspected_on DESC, i.created_at DESC
   LIMIT 1;

  UPDATE roof_assets
     SET condition_score = COALESCE(latest.condition_score, condition_score),
         last_inspected_on = latest.inspected_on,
         next_inspection_on = CASE
           WHEN p_next IS NOT NULL THEN p_next
           -- A planned date that this inspection has now passed is done.
           WHEN next_inspection_on IS NOT NULL AND next_inspection_on <= p_inspected_on THEN NULL
           ELSE next_inspection_on
         END,
         updated_at = NOW()
   WHERE id = p_roof AND contractor_id = p_contractor;

  RETURN jsonb_build_object('inspection_id', inspection_id, 'repeat', false, 'problems', added);
END;
$function$;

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
       AND status = ANY (from_statuses);
    GET DIAGNOSTICS moved = ROW_COUNT;
  END IF;

  RETURN jsonb_build_object('ok', true, 'status', p_to, 'was', was, 'moved', moved);
END;
$function$;

REVOKE ALL ON FUNCTION public.roof_record_inspection(UUID, UUID, TEXT, DATE, UUID, INTEGER, TEXT, DATE, UUID, JSONB, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.roof_set_estimate_status(UUID, UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.roof_record_inspection(UUID, UUID, TEXT, DATE, UUID, INTEGER, TEXT, DATE, UUID, JSONB, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.roof_set_estimate_status(UUID, UUID, TEXT, TEXT, TEXT) TO service_role;

-- Into the record of applied migrations (045), when it is there: in this file's own transaction.
DO $$
BEGIN
  IF to_regclass('public.schema_migrations') IS NOT NULL THEN
    INSERT INTO public.schema_migrations (version, name, applied_at, applied_by)
    VALUES ('044', '044_roof_transactions', NOW(), 'self')
    ON CONFLICT (version) DO NOTHING;
  END IF;
END $$;

COMMIT;
