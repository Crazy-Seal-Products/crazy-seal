-- ============================================================================
-- Quotes and contractor accounts: three business rules as settings, an audit
-- line for account changes, and a stricter "this order paid that quote" rule.
--
-- 1. pricing_settings gains three settings. Each one's default is what the
--    site did before, so applying this changes nothing until staff change one
--    in Admin → Pricing:
--      rep_max_discount_pct       the most a Sales rep can take off their own
--                                 quote (99.99: effectively no limit, as now)
--      account_terms_admin_only   only Admins and Developers can change a
--                                 contractor's pricing tier or card-vs-terms
--                                 (false: any staff role with Contractors, as
--                                 now)
--      close_expired_checkouts    when a quote's offer has ended and it still
--                                 has an unpaid Shopify invoice, the daily job
--                                 deletes that draft so the old price can't be
--                                 paid (false: the invoice stays payable, as
--                                 now)
--
-- 2. pricing_log also records changes to a contractor's account terms
--    (subject 'contractor'): their tier, their sales rep, card or terms.
--    Those changes were not logged anywhere.
--
-- 3. link_quote_order(), the trigger that marks a quote ordered when its
--    Shopify order arrives, trusted any order carrying cs_quote = <quote id>.
--    It now:
--      - ignores test orders and orders already cancelled when they arrive;
--      - closes the quote for an order Shopify says is paid (PAID,
--        AUTHORIZED, or PARTIALLY_REFUNDED: it was paid), as it always did.
--        An order that arrives unpaid is not linked: one line in the quote's
--        history (order_unmatched) says so, and it is linked when Shopify
--        later says it is paid;
--      - when the paid order was for another revision (cs_quote_rev, added to
--        new drafts) or its own lines come to a different amount than the
--        quote's lines (Shopify's subtotal: before the shipping and tax it
--        adds), the quote is still closed, and its history says so for staff
--        to check;
--      - when an order already linked to a quote is cancelled later, adds a
--        line to the quote's history. It doesn't reopen the quote by itself.
--    The trigger now also runs when an order's cancelled_at, test or
--    financial_status changes.
--
-- 5. quote_handoff(quote, event, jobs): a buyer or contractor asking for
--    staff (talk to a specialist, order on terms). Marks the quote for staff,
--    adds the request to its history and queues the staff email (outbox, 039)
--    in one transaction, so a request on record always has its email on the
--    way. Returns the quote and the queued email ids, or NULL when the quote is
--    no longer open or at checkout.
--
-- 4. quote_link_order(quote, order, actor, summary, data): staff linking an
--    order to a quote by hand (Admin → Quotes). The quote (closing its
--    draft), its project and the history line are saved together, or not at
--    all. Returns 'linked', 'quote_has_order' or 'order_taken'.
--
-- Add-only and safe to re-run. There are no quotes in production yet.
-- ============================================================================

BEGIN;

-- ─── 1. Settings ───

ALTER TABLE public.pricing_settings ADD COLUMN IF NOT EXISTS rep_max_discount_pct NUMERIC(5,2) NOT NULL DEFAULT 99.99;
ALTER TABLE public.pricing_settings ADD COLUMN IF NOT EXISTS account_terms_admin_only BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.pricing_settings ADD COLUMN IF NOT EXISTS close_expired_checkouts BOOLEAN NOT NULL DEFAULT FALSE;

DO $$
BEGIN
  ALTER TABLE public.pricing_settings
    ADD CONSTRAINT pricing_settings_rep_max_discount_check CHECK (rep_max_discount_pct >= 0 AND rep_max_discount_pct < 100);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- ─── 2. Audit subject ───

ALTER TABLE public.pricing_log DROP CONSTRAINT IF EXISTS pricing_log_subject_check;
ALTER TABLE public.pricing_log ADD CONSTRAINT pricing_log_subject_check CHECK (subject IN ('settings', 'cost', 'tier', 'contractor'));

-- ─── 3. Orders that pay a quote ───

CREATE OR REPLACE FUNCTION link_quote_order()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $function$
DECLARE
  quote_ref TEXT;
  paid_rev TEXT;
  q_id UUID;
  q_project UUID;
  q_order TEXT;
  q_revision INTEGER;
  q_total NUMERIC;
  q_shipping NUMERIC;
  q_number TEXT;
  other_quote TEXT;
  note TEXT := '';
  reason TEXT;
  q_lines_json JSONB;
  q_lines NUMERIC;
  order_lines NUMERIC;
BEGIN
  IF NEW.deleted_at IS NOT NULL OR jsonb_typeof(NEW.custom_attributes) IS DISTINCT FROM 'array' THEN
    RETURN NEW;
  END IF;

  BEGIN
    SELECT a->>'value' INTO quote_ref
      FROM jsonb_array_elements(NEW.custom_attributes) a
      WHERE jsonb_typeof(a) = 'object' AND a->>'key' = 'cs_quote'
      LIMIT 1;
    IF quote_ref IS NULL OR quote_ref !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RETURN NEW;
    END IF;

    -- A test order is not a purchase.
    IF COALESCE(NEW.test, FALSE) THEN
      RETURN NEW;
    END IF;

    SELECT id, project_id, shopify_order_id, revision, total, shipping_total, number, lines
      INTO q_id, q_project, q_order, q_revision, q_total, q_shipping, q_number, q_lines_json
      FROM quotes WHERE id = quote_ref::UUID
      FOR UPDATE;  -- read and closed as one step: a reprice can't slip in between
    IF q_id IS NULL THEN
      RETURN NEW;
    END IF;

    -- A cancelled order never marks a quote ordered. If it is the order this quote was marked
    -- ordered by, tell staff once; whether the quote should be payable again is their call.
    IF NEW.cancelled_at IS NOT NULL THEN
      IF q_order = NEW.shopify_id AND NOT EXISTS (
        SELECT 1 FROM quote_events
         WHERE quote_id = q_id AND kind = 'order_cancelled' AND data->>'shopify_order_id' = NEW.shopify_id
      ) THEN
        INSERT INTO quote_events (quote_id, kind, actor, summary, data)
        VALUES (q_id, 'order_cancelled', 'Shopify',
                'Order ' || COALESCE(NEW.name, '') || ' was cancelled in Shopify. This quote still shows as ordered; reopen it if the buyer should be able to order again.',
                jsonb_build_object('shopify_order_id', NEW.shopify_id, 'name', NEW.name, 'cancelled_at', NEW.cancelled_at));
      END IF;
      RETURN NEW;
    END IF;

    IF q_order = NEW.shopify_id THEN
      RETURN NEW;
    END IF;

    -- This order already belongs to another quote (linked by hand), or this quote already has
    -- a different order: tell staff rather than move anything.
    SELECT number INTO other_quote FROM quotes WHERE shopify_order_id = NEW.shopify_id AND id <> q_id LIMIT 1;
    IF q_order IS NOT NULL OR other_quote IS NOT NULL THEN
      IF NOT EXISTS (
        SELECT 1 FROM quote_events
         WHERE quote_id = q_id AND kind = 'duplicate_order' AND data->>'shopify_order_id' = NEW.shopify_id
      ) THEN
        INSERT INTO quote_events (quote_id, kind, actor, summary, data)
        VALUES (q_id, 'duplicate_order', 'Shopify',
                'Another order arrived for this quote: ' || COALESCE(NEW.name, 'an order')
                  || CASE WHEN other_quote IS NOT NULL THEN ' (already linked to ' || other_quote || ')' ELSE '' END
                  || '. Check whether the buyer paid twice.',
                jsonb_build_object('shopify_order_id', NEW.shopify_id, 'name', NEW.name, 'total', NEW.total_price));
      END IF;
      RETURN NEW;
    END IF;

    -- Not paid yet: left for staff, with the reason, until Shopify says it is (the trigger runs
    -- again then).
    IF upper(COALESCE(NEW.financial_status, '')) NOT IN ('PAID', 'AUTHORIZED', 'PARTIALLY_REFUNDED') THEN
      reason := md5('unpaid:' || COALESCE(NEW.financial_status, ''));
      IF NOT EXISTS (
        SELECT 1 FROM quote_events
         WHERE quote_id = q_id AND kind = 'order_unmatched' AND data->>'shopify_order_id' = NEW.shopify_id AND data->>'reason' = reason
      ) THEN
        INSERT INTO quote_events (quote_id, kind, actor, summary, data)
        VALUES (q_id, 'order_unmatched', 'Shopify',
                'Order ' || COALESCE(NEW.name, '') || ' names this quote, but Shopify shows it as ' || COALESCE(lower(replace(NEW.financial_status, '_', ' ')), 'not paid')
                  || ', so the quote is not marked ordered yet. It will be once Shopify shows it paid; or link it by hand.',
                jsonb_build_object('shopify_order_id', NEW.shopify_id, 'name', NEW.name, 'total', NEW.total_price, 'financial_status', NEW.financial_status, 'reason', reason));
      END IF;
      RETURN NEW;
    END IF;

    -- Paid. Which revision's invoice it paid, and whether its lines come to the quote's: a
    -- difference is written in the quote's history for staff, and doesn't stop the close.
    SELECT a->>'value' INTO paid_rev
      FROM jsonb_array_elements(NEW.custom_attributes) a
      WHERE jsonb_typeof(a) = 'object' AND a->>'key' = 'cs_quote_rev'
      LIMIT 1;
    IF paid_rev ~ '^[0-9]{1,9}$' AND paid_rev::INTEGER <> q_revision THEN
      note := note || ' It paid the invoice for revision ' || paid_rev || '; the quote is now revision ' || q_revision || '.';
    END IF;
    -- The quote's own lines, and the order's (Shopify's subtotal: after discounts, before the
    -- shipping and tax it adds; worked out from the total when the copy doesn't have it).
    SELECT COALESCE(sum(CASE WHEN jsonb_typeof(l->'line_total') = 'number' THEN (l->>'line_total')::NUMERIC END), 0)
      INTO q_lines
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(q_lines_json) = 'array' THEN q_lines_json ELSE '[]'::jsonb END) l;
    order_lines := COALESCE(NEW.subtotal_price, NEW.total_price - COALESCE(NEW.total_tax, 0) - COALESCE(NEW.total_shipping, 0));
    IF order_lines IS NOT NULL AND q_lines > 0 AND abs(order_lines - q_lines) > 0.01 THEN
      note := note || ' Its items came to ' || to_char(order_lines, 'FM$999,999,990.00') || ', which differs from the quote''s (' || to_char(q_lines, 'FM$999,999,990.00') || ').';
    END IF;

    UPDATE quotes
       SET status = 'ordered',
           shopify_order_id = NEW.shopify_id,
           ordered_at = COALESCE(NEW.shopify_created_at, NOW()),
           updated_at = NOW()
     WHERE id = q_id
       AND shopify_order_id IS NULL;
    IF NOT FOUND THEN
      RETURN NEW;
    END IF;

    INSERT INTO quote_events (quote_id, kind, actor, summary, data)
    VALUES (q_id, 'ordered', 'Shopify',
            'Ordered as ' || COALESCE(NEW.name, 'a Shopify order') || CASE WHEN note <> '' THEN '.' || note || ' Check the amount.' ELSE '' END,
            jsonb_build_object('shopify_order_id', NEW.shopify_id, 'name', NEW.name, 'total', NEW.total_price, 'items', order_lines,
                               'paid_revision', paid_rev, 'quote_revision', q_revision, 'quote_items', q_lines, 'mismatch', note <> ''));

    IF q_project IS NOT NULL THEN
      INSERT INTO contractor_project_orders (project_id, shopify_order_id, linked_by)
      VALUES (q_project, NEW.shopify_id, 'quote')
      ON CONFLICT DO NOTHING;
      UPDATE contractor_projects
         SET stage = 'ordered', updated_at = NOW()
       WHERE id = q_project AND stage IN ('lead', 'quoted', 'won');
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'link_quote_order skipped order %: %', NEW.shopify_id, SQLERRM;
  END;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION link_quote_order() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION link_quote_order() TO service_role;

DROP TRIGGER IF EXISTS shopify_orders_link_quote ON shopify_orders;
CREATE TRIGGER shopify_orders_link_quote
  AFTER INSERT OR UPDATE OF custom_attributes, deleted_at, cancelled_at, test, financial_status ON shopify_orders
  FOR EACH ROW EXECUTE FUNCTION link_quote_order();

-- ─── 4. Linking an order by hand ───

CREATE OR REPLACE FUNCTION public.quote_link_order(p_quote UUID, p_order TEXT, p_actor TEXT, p_summary TEXT, p_data JSONB DEFAULT NULL)
RETURNS TEXT
LANGUAGE plpgsql
SET search_path = public
AS $function$
DECLARE
  q_project UUID;
  placed_at TIMESTAMPTZ;
BEGIN
  IF EXISTS (SELECT 1 FROM quotes WHERE shopify_order_id = p_order AND id <> p_quote) THEN
    RETURN 'order_taken';
  END IF;
  SELECT shopify_created_at INTO placed_at FROM shopify_orders WHERE shopify_id = p_order;
  UPDATE quotes
     SET status = 'ordered',
         shopify_order_id = p_order,
         ordered_at = COALESCE(placed_at, NOW()),
         shopify_draft_order_id = NULL,
         invoice_url = NULL,
         draft_revision = NULL,
         updated_at = NOW()
   WHERE id = p_quote AND shopify_order_id IS NULL
  RETURNING project_id INTO q_project;
  IF NOT FOUND THEN
    RETURN 'quote_has_order';
  END IF;
  INSERT INTO quote_events (quote_id, kind, actor, summary, data)
  VALUES (p_quote, 'ordered', left(p_actor, 200), left(p_summary, 500), COALESCE(p_data, '{}'::jsonb) || jsonb_build_object('shopify_order_id', p_order, 'manual', true));
  IF q_project IS NOT NULL THEN
    INSERT INTO contractor_project_orders (project_id, shopify_order_id, linked_by)
    VALUES (q_project, p_order, left(p_actor, 200))
    ON CONFLICT DO NOTHING;
    UPDATE contractor_projects
       SET stage = 'ordered', updated_at = NOW()
     WHERE id = q_project AND stage IN ('lead', 'quoted', 'won');
  END IF;
  RETURN 'linked';
END;
$function$;

REVOKE ALL ON FUNCTION public.quote_link_order(UUID, TEXT, TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quote_link_order(UUID, TEXT, TEXT, TEXT, JSONB) TO service_role;

-- ─── 5. A request for staff, with its email ───

CREATE OR REPLACE FUNCTION public.quote_handoff(p_quote UUID, p_event JSONB, p_jobs JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public
AS $function$
DECLARE
  saved JSONB;
  ids JSONB;
BEGIN
  UPDATE quotes AS q
     SET handoff = COALESCE(q.handoff, 'incomplete'),
         updated_at = CASE WHEN q.handoff IS NULL THEN NOW() ELSE q.updated_at END
   WHERE q.id = p_quote AND q.status IN ('open', 'checkout')
  RETURNING to_jsonb(q.*) INTO saved;
  IF saved IS NULL THEN
    RETURN NULL;
  END IF;

  INSERT INTO quote_events (quote_id, kind, actor, summary, data)
  VALUES (p_quote, 'handoff', left(p_event->>'actor', 200), left(COALESCE(p_event->>'summary', 'Asked for staff'), 2500), p_event->'data');

  WITH added AS (
    INSERT INTO outbox (kind, topic, dedupe_key, payload, subject_table, subject_id, max_attempts)
    SELECT j->>'kind', j->>'topic', j->>'dedupe_key', j->'payload', j->>'subject_table', j->>'subject_id', COALESCE((j->>'max_attempts')::INTEGER, 10)
      FROM jsonb_array_elements(COALESCE(p_jobs, '[]'::jsonb)) AS j
    ON CONFLICT (dedupe_key) DO NOTHING
    RETURNING id
  )
  SELECT COALESCE(jsonb_agg(id), '[]'::jsonb) INTO ids FROM added;

  RETURN jsonb_build_object('quote', saved, 'outbox_ids', ids);
END;
$function$;

REVOKE ALL ON FUNCTION public.quote_handoff(UUID, JSONB, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quote_handoff(UUID, JSONB, JSONB) TO service_role;

-- Into the record of applied migrations (045), when it is there: in this file's own transaction.
DO $$
BEGIN
  IF to_regclass('public.schema_migrations') IS NOT NULL THEN
    INSERT INTO public.schema_migrations (version, name, applied_at, applied_by)
    VALUES ('043', '043_quote_rules', NOW(), 'self')
    ON CONFLICT (version) DO NOTHING;
  END IF;
END $$;

COMMIT;
