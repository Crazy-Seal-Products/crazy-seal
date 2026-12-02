-- ============================================================================
-- Warranty registrations: record whether the order number is a real order.
--
-- A registration was accepted, and its certificate issued, for any order
-- number at all. Now the form looks the number up in the local copy of
-- Shopify orders and records what it found, so staff reviewing a
-- registration can see it at a glance:
--
--   order_check        matched         an order with this number, bought with
--                                      the same email
--                      matched_other   an order with this number, bought with
--                                      a different email (a gift, a contractor
--                                      ordering for a customer, or a guess)
--                      not_found       no such order in the copy (bought from
--                                      a dealer or before the copy began, or a
--                                      made-up number)
--                      unchecked       the lookup could not run
--                      NULL            registered before this check existed
--   order_checked_at   when
--   order_shopify_id   the matching order, when there is one
--
-- Nothing is refused on this alone: plenty of real customers buy through a
-- dealer and have no Shopify order. Whether a certificate shows as covered
-- before staff approve it is a separate setting
-- (WARRANTY_CERTIFICATES_NEED_APPROVAL, off by default).
--
-- Add-only; existing rows keep NULL. No backfill: scripts/check-warranty-orders.mjs
-- can fill it in for old rows if staff want that. Safe to re-run.
-- ============================================================================

BEGIN;

ALTER TABLE public.warranty_registrations ADD COLUMN IF NOT EXISTS order_check TEXT;
ALTER TABLE public.warranty_registrations ADD COLUMN IF NOT EXISTS order_checked_at TIMESTAMPTZ;
ALTER TABLE public.warranty_registrations ADD COLUMN IF NOT EXISTS order_shopify_id TEXT;

DO $$
BEGIN
  ALTER TABLE public.warranty_registrations
    ADD CONSTRAINT warranty_registrations_order_check_check
    CHECK (order_check IS NULL OR order_check IN ('matched', 'matched_other', 'not_found', 'unchecked'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

COMMIT;
