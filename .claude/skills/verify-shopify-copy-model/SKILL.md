---
name: verify-shopify-copy-model
description: Recheck the TLA+ model of Crazy Seal's local copy of Shopify orders (webhooks, the admin refresh, one-off fetches, deletes) after a change to it. Use when a change touches src/lib/shopify/sync.ts, src/lib/shopify/commerce-map.ts, the upsert_shopify_orders or upsert_shopify_customers SQL functions, src/app/api/shopify/webhooks/route.ts, src/lib/portal/admin/refresh.ts or its starting points in shopify_sync_state, src/lib/portal/admin/details.ts, the Pro Hub's on-demand customer fetch, or the Shopify backfill script.
---

# Verify the Shopify copy model

`docs/statecharts/shopify-copy/ShopifyCopy.tla` models two orders (one edited or deleted, one new) while the update webhook, the delete webhook, the admin refresh and a staff member opening a new order overlap. TLC checks every order of those steps. A pass covers the model, not the whole app. Customers follow the same pattern and aren't modeled separately.

## Rules

| Rule | In plain words |
|---|---|
| `NeverGoesBack` | Our copy of an order never goes back to an older version. |
| `DeletedStaysDeleted` | An order deleted in Shopify stays deleted in our copy. |
| `NothingLeftBehind` | When nothing is running, any order behind Shopify will be fetched by the next refresh. Checked without webhooks: `refresh.ts` says they may not be registered, and with them a skipped change arrives by webhook unless that delivery is missed. |

## Coverage

`Fixed = TRUE` describes the code on branch `fix/shopify-copy` (Crazy-Seal-Products/crazy-seal), last confirmed at the commit that added this version of the skill. `Fixed = FALSE` is `main` at `96e6068`, before the fix.

Last confirmed on 2026-12-14 against `bc78356d` (production `main`, with order tracking merged): the model didn't change, and TLC (run directly, each rule alone with one worker) gave `fixed.cfg` 14,721 states and `fixed-no-webhooks.cfg` 7,038, no rule broken. What the week changed, all already in the model since 2026-12-08's `ReadFetches`/`ReadWrites`:

- The orders/* webhook writes the order (`fetchAndUpsertOrder`), then after its answer queues the shipment email, which may read and write the order again a minute later (`ReadFetches`, `ReadWrites`), and the quote's order confirmation, which only reads quotes and writes their history.
- The `fulfillments/*` and `fulfillment_events/*` webhooks write the whole order the same way (`HookFetches`, `HookWrites`; with nothing new in Shopify, a read like `ReadFetches`).
- The admin refresh writes each order, then queues its shipment email (`queueShipmentEmailsQuietly`, which never throws), so where it starts next is decided as before. `details.ts` only adds reading each order's boxes for the customer page. The order fields (`ORDER_NODE_FIELDS`) now carry each box's items and scan events, stored in `fulfillments` by the same `upsert_shopify_orders`.
- The SQL functions didn't change; `shopify-copy-sql.check.mjs` passes (10 cases, PGlite 0.6.3).

The gap below (an order deleted before it was ever copied) now has more ways in, since more requests fetch an order, but it still needs an order deleted in Shopify while one of those fetches is in flight.

Added on 2026-12-14 (the quote order confirmation now links our own order page, which can be emailed before the order is copied), not rechecked with TLC: the customer's order page (`loadOrderPage` in `src/lib/orders/customer-order.ts`), opened with a signed link to an order that isn't in the copy, fetches and writes that one order with `fetchAndUpsertOrder`, the same call `details.ts` makes, so it is the model's `StaffOpensNew` (an order not copied yet, fetched then written through `upsert_shopify_orders`). It doesn't run for an order deleted in the copy, only where the site is deployed (`VERCEL`), at most 10 times per order in 10 minutes (`order-page-new-order` in `rate_limits`), and the page waits at most 5 seconds; a fetch still in flight then may write later, as any slow fetch can. It never moves the refresh's starting point. The model didn't change; `tests/orders/order-page.test.mjs` covers the page with a fake Shopify and database. It is one more way into the gap below.

Name a newer commit here only after you confirm the model still describes the code.

| Model action | Code |
|---|---|
| `Write` | `upsertShopifyOrder` in `src/lib/shopify/sync.ts`, which calls `upsert_shopify_orders` (`supabase/migrations/019b_shopify_copy_newest_wins.sql`): replace only when Shopify's `updated_at` is the same or newer, never when `deleted_at` is set, line items in the same transaction. `orderRow` in `commerce-map.ts` no longer sends `deleted_at`. |
| `HookFetches`, `HookWrites` | `fetchAndUpsertOrder`, called by the orders/* webhook: ask Shopify, then write |
| `DeleteO` with webhooks | `markShopifyDeleted` from orders/delete |
| `RefreshFetches`, `RefreshWrites`, `RefreshEnds` | `src/lib/portal/admin/refresh.ts`: start from its own row in `shopify_sync_state` (`orders_refresh`), fetch, write in batches, and when it reads to the end save the time it asked Shopify less 60 seconds (`cursor := pulledAt`, read from `From - 1`) |
| `StaffOpensNew` | `src/lib/portal/admin/details.ts` fetching an order that isn't copied yet (the Pro Hub's customer fetch in `src/lib/shopify/commerce.ts` writes the same way, and so does the customer's order page for a signed link to an order not copied yet, `loadOrderPage` in `src/lib/orders/customer-order.ts`; none moves the refresh's starting point now) |
| `ReadFetches`, `ReadWrites` | Other `fetchAndUpsertOrder` calls on an order already copied, with or without webhooks: the customer's order page refreshing an order still on its way when the copy is ten minutes old (`src/lib/orders/customer-order.ts`), and the webhook's second read a minute later for the shipment email (`emailAboutShipments` in the webhook route). The `fulfillments/*` and `fulfillment_events/*` webhooks call `fetchAndUpsertOrder` for the order, the same as `HookFetches`/`HookWrites`. The refresh also queues the shipment email after each write; that writes nothing to the copy. |

Not modeled, and covered elsewhere:

- A refresh that stops at its page cap saves the last change it wrote and continues from there; one that fails keeps its starting point. The replays cover both.
- Line items are replaced inside `upsert_shopify_orders`, in the order's transaction, so two versions of one order can no longer delete each other's items. `shopify-copy-sql.check.mjs` checks the SQL.
- Not covered anywhere: an order deleted in Shopify before it was ever copied, then written by a fetch made before the delete. The delete has no row to mark, so that write adds the order.

## Check a change

1. Read the diff. If it touches nothing above, say so and stop.
2. Update the model so each action matches the new code. `Fixed = TRUE` in `fixed*.cfg` describes the code; `before-fix*.cfg` keep the old code for comparison.
3. Run each config with the pstack `/statechart` skill, giving it `view.mts` as the view. On Eric's Windows machine the command is `statechart` (or `statechart-wsl`), for example `statechart ShopifyCopy.tla --config fixed.cfg --view view.mts --out <new folder>`.
4. Compare with the expected results, then copy the new chart and report into `charts/`.
5. Replay against the real code: from `docs/statecharts/replay/crazy-seal/`, run `node --import ./register.mjs --test shopify-copy.test.mjs`. It runs the real `fetchAndUpsertOrder`, `markShopifyDeleted` and admin refresh with a fake Shopify and a fake database whose `.rpc()` runs a JavaScript copy of the SQL functions (`shopify-copy-sql.mjs`). All five tests pass on the fix and fail on `96e6068`.
6. If the SQL functions changed, update `shopify-copy-sql.mjs` to match and check the SQL itself in PGlite: install `@electric-sql/pglite` in a folder outside the repo, then from the same replay folder run `PGLITE_DIR=<that folder> node --import ./register.mjs --test shopify-copy-sql.check.mjs`. It runs migrations 015 and 019 and writes rows built by the real `commerce-map.ts`.

Expected results:

| Config | Rules that break |
|---|---|
| `fixed.cfg` (webhooks) | none |
| `fixed-no-webhooks.cfg` | none |
| `before-fix.cfg` (webhooks) | `NeverGoesBack`, `DeletedStaysDeleted` |
| `before-fix-no-webhooks.cfg` | `NothingLeftBehind`; checked alone, also `NeverGoesBack` (5 steps: the order page reads O, O is edited, the refresh reads and writes it, the order page writes its older copy), a path the reads added on 2026-12-08 give the code before the fix |

## Bug or modeling error?

A new break is a finding until you show otherwise: replay its shortest path against the real code. If it doesn't reproduce, fix the model, not the rule. Never weaken a rule to make it pass, and don't change product code unless you were asked to.
