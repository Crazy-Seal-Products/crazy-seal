-- ============================================================================
-- Order tracking (Wave 1, brief 6): the "your order is on its way" email.
--
-- Thermo ships a big order as several boxes, one Shopify fulfillment per box,
-- a few seconds apart, and FedEx often delivers them on different days. The
-- customer gets one email per burst of boxes (src/lib/orders/shipment-email.ts),
-- never two for the same box, however many webhooks, refreshes and retries see
-- it.
--
-- order_shipment_notices: one row per shipment (Shopify fulfillment) that has
--   been put in an email, with the outbox row of that email. The primary key
--   is what makes "never two for the same box" hold.
-- order_shipment_notice(order, fulfillments, job): queues the email and claims
--   its shipments in one transaction, under a per-order lock. When any of the
--   shipments was already claimed it changes nothing and says which, so the
--   caller rebuilds the email without them.
-- idx_shopify_orders_number: "Track your order" and the website assistant
--   find an order by its number (src/lib/orders/lookup.ts).
--
-- Service role only, like every other table (029). Add-only and safe to run
-- twice (IF NOT EXISTS, CREATE OR REPLACE). Until it is applied the app sends
-- one email per shipment instead, kept to one by the outbox's dedupe key, and
-- logs "[shipment-email] … not applied".
-- ============================================================================

BEGIN;

-- Gives up rather than queue behind a long write. If it times out, run it again at a quieter moment.
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.order_shipment_notices (
  fulfillment_id TEXT PRIMARY KEY,
  order_shopify_id TEXT NOT NULL,
  outbox_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_order_shipment_notices_order ON public.order_shipment_notices (order_shopify_id);

ALTER TABLE public.order_shipment_notices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.order_shipment_notices FROM PUBLIC, anon, authenticated;

CREATE INDEX IF NOT EXISTS idx_shopify_orders_number ON public.shopify_orders (number);

CREATE OR REPLACE FUNCTION public.order_shipment_notice(p_order TEXT, p_fulfillments TEXT[], p_job JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public
AS $function$
DECLARE
  taken TEXT[];
  new_id UUID;
BEGIN
  IF p_order IS NULL OR COALESCE(cardinality(p_fulfillments), 0) = 0 THEN
    RETURN jsonb_build_object('status', 'empty');
  END IF;

  -- One caller per order at a time: two webhooks for the same order wait for each other here.
  PERFORM pg_advisory_xact_lock(hashtextextended('order_shipment_notice:' || p_order, 0));

  SELECT array_agg(n.fulfillment_id) INTO taken
    FROM order_shipment_notices n
   WHERE n.fulfillment_id = ANY (p_fulfillments);
  IF taken IS NOT NULL THEN
    RETURN jsonb_build_object('status', 'taken', 'taken', to_jsonb(taken));
  END IF;

  INSERT INTO outbox (kind, topic, dedupe_key, payload, subject_table, subject_id, max_attempts)
  VALUES (p_job->>'kind', p_job->>'topic', p_job->>'dedupe_key', p_job->'payload', p_job->>'subject_table', p_job->>'subject_id', COALESCE((p_job->>'max_attempts')::INTEGER, 10))
  ON CONFLICT (dedupe_key) DO NOTHING
  RETURNING id INTO new_id;

  -- Claimed either way: with no new row, an email with this key already went or is waiting.
  INSERT INTO order_shipment_notices (fulfillment_id, order_shopify_id, outbox_id)
  SELECT f, p_order, new_id FROM unnest(p_fulfillments) AS f
  ON CONFLICT (fulfillment_id) DO NOTHING;

  IF new_id IS NULL THEN
    RETURN jsonb_build_object('status', 'duplicate');
  END IF;
  RETURN jsonb_build_object('status', 'queued', 'outbox_id', new_id);
END;
$function$;

REVOKE ALL ON FUNCTION public.order_shipment_notice(TEXT, TEXT[], JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.order_shipment_notice(TEXT, TEXT[], JSONB) TO service_role;

-- Into the record of applied migrations (045), when it is there: in this file's own transaction.
DO $$
BEGIN
  IF to_regclass('public.schema_migrations') IS NOT NULL THEN
    INSERT INTO public.schema_migrations (version, name, applied_at, applied_by)
    VALUES ('062', '062_order_shipment_notices', NOW(), 'self')
    ON CONFLICT (version) DO NOTHING;
  END IF;
END $$;

COMMIT;
