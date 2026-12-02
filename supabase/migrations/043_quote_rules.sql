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
--      - reads cs_quote_rev (the quote revision the invoice was made for,
--        added to new drafts) and, when the order paid an older revision's
--        invoice or a different total, still marks the quote ordered (the
--        buyer did pay) but says so in the quote's history for staff;
--      - when an order already linked to a quote is cancelled later, adds a
--        line to the quote's history. It doesn't reopen the quote by itself.
--    The trigger now also runs when an order's cancelled_at or test changes.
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
  q_number TEXT;
  other_quote TEXT;
  note TEXT := '';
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

    SELECT id, project_id, shopify_order_id, revision, total, number
      INTO q_id, q_project, q_order, q_revision, q_total, q_number
      FROM quotes WHERE id = quote_ref::UUID;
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

    -- Which revision's invoice was paid, and for how much. The buyer paid, so the quote is
    -- ordered either way; a mismatch is recorded for staff to settle.
    SELECT a->>'value' INTO paid_rev
      FROM jsonb_array_elements(NEW.custom_attributes) a
      WHERE jsonb_typeof(a) = 'object' AND a->>'key' = 'cs_quote_rev'
      LIMIT 1;
    IF paid_rev ~ '^[0-9]{1,9}$' AND paid_rev::INTEGER <> q_revision THEN
      note := note || ' It paid the invoice for revision ' || paid_rev || '; the quote is now revision ' || q_revision || '.';
    END IF;
    IF NEW.total_price IS NOT NULL AND q_total IS NOT NULL AND abs(NEW.total_price - q_total) > 0.01 THEN
      note := note || ' The order total (' || to_char(NEW.total_price, 'FM$999,999,990.00') || ') differs from the quote (' || to_char(q_total, 'FM$999,999,990.00') || ').';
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
            jsonb_build_object('shopify_order_id', NEW.shopify_id, 'name', NEW.name, 'total', NEW.total_price,
                               'paid_revision', paid_rev, 'quote_revision', q_revision, 'quote_total', q_total, 'mismatch', note <> ''));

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
  AFTER INSERT OR UPDATE OF custom_attributes, deleted_at, cancelled_at, test ON shopify_orders
  FOR EACH ROW EXECUTE FUNCTION link_quote_order();

COMMIT;
