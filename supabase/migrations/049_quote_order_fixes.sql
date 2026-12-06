-- ============================================================================
-- Quote fixes from the back-end check of 2026-12-05 (docs/statecharts/
-- quote-checkout), on top of 043_quote_rules.
--
-- 1. handoff 'specialist': a buyer's "Talk to a specialist" keeps the quote
--    with staff until staff act on it. Filling in a phone, or the buyer's own
--    refresh, used to drop it, because 'incomplete' is worked out again from
--    what's missing. quote_handoff (043) now marks a specialist request
--    'specialist', and an order on terms 'terms' when the quote had no reason
--    yet.
-- 2. link_quote_order (043's, unchanged otherwise): when the order a quote is
--    marked ordered by is cancelled or deleted in Shopify, another paid order
--    for the quote (not test, not cancelled, not linked to another quote)
--    takes its place; otherwise the quote is cancelled, its order and its
--    paid draft's columns cleared, so staff can reopen it, which 043's note
--    told them to do but which an ordered quote couldn't do.
-- 3. A paid order that was placed after the quote's live offer ended gets a
--    history line for staff to check the price. Shopify's invoices have no
--    expiry of their own.
--
-- Add-only and safe to re-run. Before this is applied the app works as before.
-- ============================================================================

BEGIN;

-- Gives up rather than queue behind a long write (which would hold up every read of these tables
-- behind it). If it times out, run it again at a quieter moment.
SET LOCAL lock_timeout = '5s';

ALTER TABLE quotes DROP CONSTRAINT IF EXISTS quotes_handoff_check;
ALTER TABLE quotes ADD CONSTRAINT quotes_handoff_check
  CHECK (handoff IS NULL OR handoff IN ('freight', 'terms', 'no_access', 'incomplete', 'specialist'));

-- ─── 2 and 3. Orders that pay a quote ───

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
  q_expires TIMESTAMPTZ;
  other_quote TEXT;
  note TEXT := '';
  reason TEXT;
  q_lines_json JSONB;
  q_lines NUMERIC;
  order_lines NUMERIC;
  gone_how TEXT;
  alt_id TEXT;
  alt_name TEXT;
  alt_at TIMESTAMPTZ;
BEGIN
  IF jsonb_typeof(NEW.custom_attributes) IS DISTINCT FROM 'array' THEN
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

    SELECT id, project_id, shopify_order_id, revision, total, shipping_total, number, lines, expires_at
      INTO q_id, q_project, q_order, q_revision, q_total, q_shipping, q_number, q_lines_json, q_expires
      FROM quotes WHERE id = quote_ref::UUID
      FOR UPDATE;  -- read and closed as one step: a reprice can't slip in between
    IF q_id IS NULL THEN
      RETURN NEW;
    END IF;

    -- A cancelled or deleted order never marks a quote ordered. If it is the order this quote was
    -- marked ordered by, another paid order for the quote takes its place; otherwise the quote is
    -- cancelled, so staff can reopen it if the buyer should be able to order again.
    IF NEW.cancelled_at IS NOT NULL OR NEW.deleted_at IS NOT NULL THEN
      IF q_order = NEW.shopify_id THEN
        gone_how := CASE WHEN NEW.deleted_at IS NOT NULL THEN 'deleted' ELSE 'cancelled' END;
        SELECT o.shopify_id, o.name, o.shopify_created_at INTO alt_id, alt_name, alt_at
          FROM shopify_orders o
         WHERE o.shopify_id <> NEW.shopify_id
           AND o.deleted_at IS NULL
           AND o.cancelled_at IS NULL
           AND NOT COALESCE(o.test, FALSE)
           AND upper(COALESCE(o.financial_status, '')) IN ('PAID', 'AUTHORIZED', 'PARTIALLY_REFUNDED')
           AND jsonb_typeof(o.custom_attributes) = 'array'
           AND o.custom_attributes @> jsonb_build_array(jsonb_build_object('key', 'cs_quote', 'value', q_id::TEXT))
           AND NOT EXISTS (SELECT 1 FROM quotes q2 WHERE q2.shopify_order_id = o.shopify_id)
         ORDER BY o.shopify_created_at NULLS LAST
         LIMIT 1;
        IF alt_id IS NOT NULL THEN
          UPDATE quotes
             SET shopify_order_id = alt_id,
                 ordered_at = COALESCE(alt_at, NOW()),
                 updated_at = NOW()
           WHERE id = q_id AND shopify_order_id = NEW.shopify_id;
          INSERT INTO quote_events (quote_id, kind, actor, summary, data)
          VALUES (q_id, 'ordered', 'Shopify',
                  'Order ' || COALESCE(NEW.name, '') || ' was ' || gone_how || ' in Shopify, so the quote is now ordered as ' || COALESCE(alt_name, 'its other paid order') || '.',
                  jsonb_build_object('shopify_order_id', alt_id, 'name', alt_name, 'replaces', NEW.shopify_id));
          IF q_project IS NOT NULL THEN
            INSERT INTO contractor_project_orders (project_id, shopify_order_id, linked_by)
            VALUES (q_project, alt_id, 'quote')
            ON CONFLICT DO NOTHING;
          END IF;
        ELSE
          -- The draft it was paid through goes too: a reopened quote starts a new checkout.
          UPDATE quotes
             SET status = 'cancelled',
                 shopify_order_id = NULL,
                 ordered_at = NULL,
                 shopify_draft_order_id = NULL,
                 invoice_url = NULL,
                 draft_revision = NULL,
                 lost_reason = 'Its Shopify order ' || COALESCE(NEW.name, NEW.shopify_id) || ' was ' || gone_how,
                 updated_at = NOW()
           WHERE id = q_id AND shopify_order_id = NEW.shopify_id;
          INSERT INTO quote_events (quote_id, kind, actor, summary, data)
          VALUES (q_id, 'order_cancelled', 'Shopify',
                  'Order ' || COALESCE(NEW.name, '') || ' was ' || gone_how || ' in Shopify, so the quote is cancelled. Reopen it if the buyer should be able to order again.',
                  jsonb_build_object('shopify_order_id', NEW.shopify_id, 'name', NEW.name, 'cancelled_at', NEW.cancelled_at, 'deleted_at', NEW.deleted_at));
        END IF;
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

    -- Placed after the live offer ended (Shopify's invoice was still payable): staff check the price.
    IF q_expires IS NOT NULL AND NEW.shopify_created_at IS NOT NULL AND NEW.shopify_created_at > q_expires THEN
      INSERT INTO quote_events (quote_id, kind, actor, summary, data)
      VALUES (q_id, 'checkout', 'Shopify',
              COALESCE(NEW.name, 'The order') || ' was paid after the quote''s offer ended. Check the price before it ships.',
              jsonb_build_object('shopify_order_id', NEW.shopify_id, 'expires_at', q_expires, 'paid_after_offer', true));
    END IF;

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

-- ─── 1. A request for staff, with its email ───

CREATE OR REPLACE FUNCTION public.quote_handoff(p_quote UUID, p_event JSONB, p_jobs JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public
AS $function$
DECLARE
  saved JSONB;
  ids JSONB;
  request TEXT := p_event->'data'->>'request';
BEGIN
  -- A specialist request becomes 'specialist' (only staff clear it); an order on terms is
  -- 'terms' when the quote had no reason yet; anything else keeps its reason, or 'incomplete'.
  UPDATE quotes AS q
     SET handoff = CASE
                     WHEN request = 'specialist' THEN 'specialist'
                     WHEN request = 'terms_order' THEN COALESCE(q.handoff, 'terms')
                     ELSE COALESCE(q.handoff, 'incomplete')
                   END,
         updated_at = CASE
                        WHEN q.handoff IS NULL OR (request = 'specialist' AND q.handoff <> 'specialist') THEN NOW()
                        ELSE q.updated_at
                      END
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
    VALUES ('049', '049_quote_order_fixes', NOW(), 'self')
    ON CONFLICT (version) DO NOTHING;
  END IF;
END $$;

COMMIT;
