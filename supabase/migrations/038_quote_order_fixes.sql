-- Quote fixes from the back-end check of 2026-12-05 (docs/statecharts/quote-checkout):
--
-- 1. handoff 'specialist': a buyer's "Talk to a specialist" keeps the quote with
--    staff until staff act on it (filling in a phone or the buyer's own refresh
--    used to drop it, since 'incomplete' is worked out again from what's missing).
-- 2. link_quote_order also runs when an order is cancelled. An order that is
--    cancelled or deleted no longer leaves its quote marked ordered: another
--    standing order for the quote takes its place, or the quote is cancelled
--    (shopify_order_id and the paid draft's columns cleared, so staff can reopen
--    it, a new checkout starts, and a new order links).
--    An order that arrives already cancelled doesn't mark the quote ordered.
-- 3. An order paid after the quote's live offer ended gets a history line for
--    staff (the app closes an ended offer's checkout, but Shopify has no expiry
--    of its own, so one could be paid before that ran).

BEGIN;

-- Gives up rather than queue behind a long write (which would hold up every read of these tables
-- behind it). If it times out, run it again at a quieter moment.
SET LOCAL lock_timeout = '5s';

ALTER TABLE quotes DROP CONSTRAINT IF EXISTS quotes_handoff_check;
ALTER TABLE quotes ADD CONSTRAINT quotes_handoff_check
  CHECK (handoff IS NULL OR handoff IN ('freight', 'terms', 'no_access', 'incomplete', 'specialist'));

CREATE OR REPLACE FUNCTION link_quote_order()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $function$
DECLARE
  quote_ref TEXT;
  q_id UUID;
  q_project UUID;
  q_order TEXT;
  q_expires TIMESTAMPTZ;
  other_quote TEXT;
  alt_id TEXT;
  alt_name TEXT;
  alt_at TIMESTAMPTZ;
  standing BOOLEAN;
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

    SELECT id, project_id, shopify_order_id, expires_at INTO q_id, q_project, q_order, q_expires FROM quotes WHERE id = quote_ref::UUID;
    IF q_id IS NULL THEN
      RETURN NEW;
    END IF;

    standing := NEW.deleted_at IS NULL AND NEW.cancelled_at IS NULL;

    -- The quote's order was cancelled or deleted: another standing order for the quote
    -- (not linked to any quote) takes its place; otherwise the quote is cancelled.
    IF NOT standing THEN
      IF q_order = NEW.shopify_id THEN
        SELECT o.shopify_id, o.name, o.shopify_created_at INTO alt_id, alt_name, alt_at
          FROM shopify_orders o
         WHERE o.shopify_id <> NEW.shopify_id
           AND o.deleted_at IS NULL
           AND o.cancelled_at IS NULL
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
                  COALESCE(NEW.name, 'Its order') || ' was ' || CASE WHEN NEW.deleted_at IS NOT NULL THEN 'deleted' ELSE 'cancelled' END
                    || ', so the quote is now ordered as ' || COALESCE(alt_name, 'its other order') || '.',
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
                 lost_reason = 'Its Shopify order ' || COALESCE(NEW.name, NEW.shopify_id) || ' was '
                   || CASE WHEN NEW.deleted_at IS NOT NULL THEN 'deleted' ELSE 'cancelled' END,
                 updated_at = NOW()
           WHERE id = q_id AND shopify_order_id = NEW.shopify_id;
          INSERT INTO quote_events (quote_id, kind, actor, summary, data)
          VALUES (q_id, 'cancelled', 'Shopify',
                  COALESCE(NEW.name, 'Its order') || ' was ' || CASE WHEN NEW.deleted_at IS NOT NULL THEN 'deleted' ELSE 'cancelled' END
                    || ' in Shopify, so the quote is cancelled. Reopen it to sell it again.',
                  jsonb_build_object('shopify_order_id', NEW.shopify_id, 'name', NEW.name));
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
    VALUES (q_id, 'ordered', 'Shopify', 'Ordered as ' || COALESCE(NEW.name, 'a Shopify order'),
            jsonb_build_object('shopify_order_id', NEW.shopify_id, 'name', NEW.name, 'total', NEW.total_price));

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
  AFTER INSERT OR UPDATE OF custom_attributes, deleted_at, cancelled_at ON shopify_orders
  FOR EACH ROW EXECUTE FUNCTION link_quote_order();

COMMIT;
