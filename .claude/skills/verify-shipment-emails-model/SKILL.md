---
name: verify-shipment-emails-model
description: Recheck the TLA+ model of the "your order is on its way" email (one email per box, however many Shopify webhooks, retries, duplicates and admin refreshes read the order; off until SHIPMENT_EMAILS_FROM; never about old boxes) after a change to it. Use when a change touches src/lib/orders/shipment-email.ts (shipmentEmailPlan, queueShipmentEmails, covered, queuePerBox), what it reads from src/lib/orders/shipments.ts (shipmentsFromFulfillments, boxesOf, which fulfillments count as cancelled), the fulfillment and order topics in src/app/api/shopify/webhooks/route.ts (emailAboutShipments, its wait and second read), the refresh's call in src/lib/portal/admin/refresh.ts, the outbox's queue or dedupe keys (src/lib/outbox/index.ts), or order_shipment_notice and order_shipment_notices (supabase/migrations/062_order_shipment_notices.sql).
---

# Verify the shipment emails model

`docs/statecharts/shipment-emails/ShipmentEmails.tla` models one order, its Shopify fulfillments (Thermo makes one per box) and the readers that queue the "on its way" email: each webhook delivery (Shopify's retries and duplicates included) and each admin refresh. A reader reads the order (its copy), looks at which boxes are already in an email (`covered()`), and calls 062's `order_shipment_notice`, which under a per-order lock either refuses ("taken": it looks again, three tries in all) or queues the email and claims its boxes in one transaction. Shopify makes boxes, gives them tracking numbers, changes a number, and voids a box, in any order the configs allow. Each request is cut at the awaits that matter: the read of the order, the read of what's covered, then the database call. A pass covers the model, not the whole app.

## Rules

| Rule | In plain words |
|---|---|
| `OnePerShipment` | A Shopify fulfillment is in at most one "on its way" email (062: "never two for the same box"). |
| `OnePerTrackingNumber` | A tracking number is in at most one email. Boxes are counted by tracking number: a fulfillment Shopify split off a box, or a box voided and made again with the same number, is already told (shipment-email.ts). |
| `OnlyWhenSwitchedOn` | No email while `SHIPMENT_EMAILS_FROM` is unset, and never about a box shipped before it or more than three days ago. |
| `NoBoxClaimedUntold` | A box is never claimed without an email that gives its number (062's "duplicate" answer claims boxes and sends nothing). |
| `NewNumberSendsNothing` | A tracking number a box gets after it was emailed about sends nothing: once per box, as the code means it. The customer's email keeps the old number; the order page shows the new one. |

## Coverage

Built and checked against `bc78356d` (the 2026-12-14 deploy) on 2026-12-14. `OnePerTrackingNumber` broke there (9 steps, `today.cfg`): reader A read the order before Thermo voided box F1 and made it again as F3 with the same number T; reader B read it after. Each looked at what was covered before either claimed anything; A claimed F1 and B claimed F3, nobody had claimed either, so two emails gave T. The same happens without two readers at once when a reader's copy is old: the webhook waits about a minute for the burst of boxes, reads the order again, and if that second read fails it goes on with its first copy, from before the void, after a refresh has already emailed about F3. With the settle wait both paths need unlucky timing (a void and remake within seconds of the box, and a refresh or a failed read in that minute), so it is rare, but the code promised it and the fix is small.

The fix (`Fixed = TRUE`, in `queueShipmentEmails` since this check): the boxes claimed with an email are the fresh ones plus every other fulfillment in the same copy that shares a tracking number with one of them and isn't covered yet, cancelled ones too. Fulfillments are never deleted, so the older of two copies' fulfillments with that number are in the newer copy too: both readers ask to claim one row in common, the lock answers "taken" to the second, and it looks again and finds the number told. All `fixed*.cfg` hold. The replay's two tests of that path failed on `bc78356d` (two emails with T) and pass with the fix. Name a newer commit here only after you confirm the model still describes the code.

| Config | What happens in Shopify | Readers |
|---|---|---|
| `today.cfg` | F1 ships with T, is voided and made again as F3 with T; F2 ships with U | three |
| `today-split.cfg` | Shopify splits one box into F1 and F2 (both T); F3 ships with U | three |
| `today-tracking.cfg` | F1 ships with no tracking, gets T, then its number changes to U; F2 ships with V | three |
| `today-window.cfg` | as `today.cfg`, with F2 shipped before `SHIPMENT_EMAILS_FROM` (or over three days ago) | three |
| `today-off.cfg` | as `today.cfg`, with `SHIPMENT_EMAILS_FROM` unset | three |
| `fixed.cfg`, `fixed-split.cfg`, `fixed-tracking.cfg` | as the `today` configs of the same name, with the fix | three |

| Model action | Code |
|---|---|
| `Shopify(e)` | Shopify itself: a fulfillment made (fulfillments/create), its tracking number set or changed, or voided (fulfillments/update, a status Shopify reads as cancelled: `parseShipment` in shipments.ts). Each sends webhooks, which are readers |
| `Reads(x)` | A reader's copy of the order and `shipmentEmailPlan` (live, with a tracking number, shipped since `SHIPMENT_EMAILS_FROM` and in the last three days; nothing to do stops here). The webhook route's `emailAboutShipments`: `fetchAndUpsertOrder`, the wait for the burst, the second read (or the first copy if it fails). The refresh: each order of a page from Shopify (`refresh.ts`, `queueShipmentEmailsQuietly(node, { settleMs: REFRESH_SETTLE_MS })`) |
| `Covered(x)` | `covered()` (order_shipment_notices for the order and outbox keys `order.shipment:<id>`), then `told` (the numbers of covered fulfillments in this copy, cancelled ones too) and `fresh`; with the fix, `twins` |
| `Notice(x)` | `order_shipment_notice` in 062, whole (the advisory lock): "taken" sends the reader back to `Covered` (three tries in `queueShipmentEmails`), "duplicate" claims and sends nothing, "queued" claims and queues one outbox row keyed on the first fresh box |

The model leaves out: time (any reader may read and go on at any moment; the settle wait and the three-day window only stop a reader sooner, so a break here can need timing that is rare in practice, as above); covered()'s two reads as two steps (the database call checks the boxes again anyway); more than one tracking number per fulfillment; the email's content (tests/email/order-emails.test.mjs and the golden emails); before 062 (`queuePerBox`, one email per box kept to one by the outbox key: tests/orders/shipment-email.test.mjs); and the outbox's delivery, which is at least once (a server that stops after Gmail took the message but before the row is marked sent sends it again when the lock runs out: src/lib/outbox/index.ts, documented there).

Outside the model, covered by tests rather than TLA+ because nothing in them depends on order:

| What | Where |
|---|---|
| Order page links can't be made for another order or by a certificate's signature, and old links keep working through a change of `ORDER_PAGE_SECRET` while the old value is in `ORDER_PAGE_SECRET_PREVIOUS` (and stop two changes back) | `tests/orders/links.test.mjs` (7) |
| /track-order and Curtis's "Track my order" (`/api/orders/track`) show an order only when its number and its email or phone both match, give the same "no match" otherwise, never show trade orders, and are limited per IP, order number and contact detail | `tests/orders/track-order.test.mjs` (18) |
| The website assistant's order lookup: the same match and the same limits, per chat and per IP | `tests/assistant/order-lookup.test.mjs` (11) |
| One email per burst, switched off, old, test or cancelled orders, before 062, the outbox unavailable, Send again | `tests/orders/shipment-email.test.mjs` (17) |

## Check a change

1. Read the diff. If it touches nothing above, say so and stop.
2. Update the model so each action matches the new code. If you fix a bug, add a constant and `fixed*.cfg` configs rather than changing what the `today*.cfg` configs describe, until the fix ships; once it has shipped, make it the `today` behaviour.
3. Run TLC from `docs/statecharts/shipment-emails/`. Run each config once with no `INVARIANT` lines and `-workers auto` for the whole state space, then each rule alone with one worker, so each trace is a shortest one:

   ```bash
   grep -v '^INVARIANT' today.cfg > one.cfg && echo 'INVARIANT OnePerTrackingNumber' >> one.cfg
   ~/.local/tlaplus/tlc -config one.cfg -metadir <scratch folder> -workers 1 ShipmentEmails.tla
   ```

4. Replay against the real code: from `docs/statecharts/replay/crazy-seal/`, run `node --import ./shipment-emails.register.mjs --test shipment-emails.test.mjs` (also in `npm test`). It runs the real `queueShipmentEmails`, as the refresh calls it, and the real webhook route, against the fake database of `tests/helpers.mjs` (whose `order_shipment_notice` plays 062's function whole) and a fake Shopify that answers with whatever copy of the order a step needs, including failing. A race is played by holding one reader's call to `order_shipment_notice` until another has finished. Then run `node scripts/run-tests.mjs tests/orders tests/email/order-emails tests/assistant/order-lookup`.

Expected results (2026-12-14):

| Config | Distinct states | Rules that break |
|---|---|---|
| `today.cfg` | 74,066 | `OnePerTrackingNumber` (9 steps) |
| `today-split.cfg` | 22,545 | none |
| `today-tracking.cfg` | 51,452 | none |
| `today-window.cfg` | 44,886 | `OnePerTrackingNumber` (9 steps) |
| `today-off.cfg` | 2,316 | none |
| `fixed.cfg` | 75,887 | none |
| `fixed-split.cfg` | 22,545 | none |
| `fixed-tracking.cfg` | 51,452 | none |

The replay (`shipment-emails.test.mjs`, 4 tests) plays the break both ways (two readers at once; a webhook's failed second read after a refresh) and asserts the rule, which failed on `bc78356d` and passes with the fix; and asserts the rules that hold: a split box read by two readers at once is one email, and a webhook and a refresh at once, then a changed tracking number, send one email.

## Bug or modeling error?

A new break is a finding until you show otherwise: replay its shortest path against the real code. If it doesn't reproduce, fix the model, not the rule. Never weaken a rule to make it pass. Say what timing a break needs: the model has no clock, and the settle wait makes some paths rare.
