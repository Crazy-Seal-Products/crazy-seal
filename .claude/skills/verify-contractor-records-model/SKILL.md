---
name: verify-contractor-records-model
description: Recheck the TLA+ models of contractor records (the dealer-list import, the admin's add and edit, the contractor's brand studio, the automatic companies Pro accounts get, the public pages at /contractor/<page address> including old addresses that redirect, and which Shopify customers are a contractor's) after a change to them. Use when a change touches scripts/import-contractors.mjs, src/lib/portal/admin/contractor-actions.ts (including Link and Unlink), src/lib/contractor/brand-actions.ts, src/lib/contractor/provision.ts, src/lib/contractors/slug.ts, getPublicContractor or currentAddressFor in src/lib/contractors/data.ts, src/app/contractor/[slug]/page.tsx, the Shopify sync (src/lib/contractors/shopify-sync.ts, shopify-match.ts), what the portal does with a contractor's linked customers (contractorCustomerIds in src/lib/contractor/orders.ts, src/lib/pricing/order-count.ts, the portal warranty routes), or the contractors and contractor_redirects tables (supabase/migrations/021_contractors.sql, 023_contractor_fixes.sql, 026_contractor_shopify_links.sql).
---

# Verify the contractor records models

Two TLA+ modules in `docs/statecharts/contractor-records/`. A pass covers the model, not the whole app.

`ContractorRecords.tla` models one dealer on the sheet (D, with a Pro account under D's first email) and another contact at the same company who is only ever added by hand. TLC checks every order of imports, the dealer's email changing on the sheet, an admin's save (a phone, a city or a page address, read and then written), an admin adding a contractor, D's account opening the portal (which links it to its contractor or gives it a hidden automatic company), D moving from that automatic company to a real one, the Shopify sync adding a hidden row for D, D saving the phone in the brand studio (read and then written), and someone sharing a page's address.

`ContractorLinks.tla` models one contractor, C, and two Shopify customers: x, already linked to C, with C's email; and z, another business that only shares C's phone (or its company and state). TLC checks every order of up to two sync runs (plan from a snapshot, read C's links, write them back) and admins' Link and Unlink (each a read and then a write) in two browser tabs.

## Rules

| Rule | Module | In plain words |
|---|---|---|
| `OnePagePerDealer` | Records | A dealer never ends up with two pages (contractor rows, listed or not). |
| `AdminEditsStick` | Records | A later import never undoes an admin's change. |
| `OwnerEditsStick` | Records | A later import never undoes a change the contractor made in the brand studio (`brand-actions.ts`). |
| `SharedLinksKeepWorking` | Records | An address someone shared keeps opening that contractor's page. |
| `AddressesUnique` | Records | No two pages have the same address. |
| `UnlinkedStaysUnlinked` | Links | A contractor never gets back a customer an admin unlinked from them (`shopify-match.ts` ~16). |
| `OrdersShownAreTheirs` | Links | A contractor's portal shows, counts toward its discount, and takes warranty registrations on only the orders of customers proved to be its own: its email, or a link an admin made. Weaker matches are never enough to hand someone a company (`link.ts` ~12-14) or a customer's orders (`orders.ts` ~71-73). |

## Coverage

Last confirmed against the uncommitted working tree on chore/nextjs-security-patch on 2026-12-05 (HEAD 81aa14d plus the working-tree changes); `saveBrand` re-confirmed on wave2/12-brand-studio on 2026-12-08 (the brand studio's website field, and its refusal of a new logo address the upload didn't make: today.cfg 707,048 states, no break; the three replays pass).

Last confirmed on 2026-12-14 against `bc78356d` (production `main`, the week's branches merged). The models didn't change, and every config, each rule alone with one worker, gave the results below (today.cfg 707,048 states, links-today.cfg 3,036, links-one-admin.cfg 144). What the week changed:

- View as's New contractor demo (`src/lib/contractor/demo.ts`) makes a hidden contractor row per staff member (`is_listed` false, `import_key` `demo:<staff email>`, an address `demo-<…>` made without `uniqueSlug`, a `.invalid` email no Shopify customer or dealer-list row has) and deletes it, with no redirect, at the next press. It is never listed, so its address is never shared; the import's keys and emails never match it; `listAdminContractors` leaves it out; and the sync never links a customer to it (`noNewLinks`, like automatic companies). None of the modeled actions touch it.
- An account moving from its automatic company to its real row takes its Getting started with it (`carryOnboarding`), which isn't a contractor field.
- `orders.ts` adds each order's boxes and tracking (`withShipments`) for the orders already loaded, and a Team member's own checkouts and jobs: which customers' orders show is still `contractorCustomerIds`, unchanged. The warranty route's order check is the same (now ~84-90); it files nothing for a demo.
- Fixed in this recheck: `shopify-sync.ts` imported `@/lib/contractor/demo` to find demos, which `scripts/sync-shopify-contractors.mjs` (plain Node, no `@/` paths) can't load, so the script stopped before doing anything. It now reads demos through the database client it's given (`tests/contractors/sync-script.test.mjs`; `contractor-records-sync.test.mjs`, "a View as demo company takes on no Shopify customer").

Name a newer commit here only after you confirm the models still describe the code.

| Config | Describes |
|---|---|
| `today.cfg` | `ContractorRecords` as the code is now (`Fixed`, `Portal` TRUE) |
| `before.cfg` | `ContractorRecords` before the 2026-11-10 fix, exactly as first modeled (`Portal = FALSE`: no brand studio, automatic companies or sync rows; an admin save in one step, which makes no difference while the admin is the only writer) |
| `links-today.cfg` | `ContractorLinks` as the code is now, two admin tabs |
| `links-one-admin.cfg` | the same with one admin tab, so an `UnlinkedStaysUnlinked` break has to come from the sync |

The charts in `charts/` predate this update and cover only `ContractorRecords` as it was (the pele renderer wasn't available on 2026-12-05); `view.mts` still treats `edited` as a yes/no and knows none of the new variables. Update the view before the next render.

| Model action | Code |
|---|---|
| `Import` | `scripts/import-contractors.mjs`, in one step: matches on `import_key` (segment, email or name, home state) and writes the listed fields not in `edited_fields`; with no match, links a contractor with the same email whose key no sheet row has (the first the unordered `select` returns, automatic companies included, and it doesn't set `is_listed`); else holds a row whose company, or name and state, is already there; else inserts with `uniqueSlug` over current and redirecting addresses |
| `EmailChanges` | the dealer's email changes on the sheet, so the next import's key is new |
| `AdminStartsSave`, `AdminFinishesSave` | `saveContractor` (`contractor-actions.ts` ~202-233): reads the row (~212) and checks a new address is free in `contractors` and `contractor_redirects` (`addressHolder`), then writes every field from the form and `edited_fields` = what it read plus the fields that changed (~217-222); the old address goes into `contractor_redirects`. The model's form holds the row as the save read it |
| `AdminEditsPhone`, `AdminRenames` | the same save in one step (`Portal = FALSE` only) |
| `BrandStartsSave`, `BrandFinishesSave` | `saveBrand` (`brand-actions.ts` ~96-202): reads the row (~133; without `website` until 067 is applied, ~137), refuses a new logo address that isn't on the media CDN (~144; it writes nothing, so it's a save that never finishes), then writes the phone, brand fields and `website` and `edited_fields` = what it read plus `phone` when it changed (~162-179; written again without `website` if that column is missing, same fields and `edited_fields`). `website` (067) is not a dealer-list field: the import never writes it, so it isn't one of the model's fields |
| `ProAccountOpensPortal` | `getViewerState` (`viewer.ts` ~106-117): exactly one contractor with the account's email (not an automatic company) and no owner → its owner; none or several → `provisionCompany` (`provision.ts` ~43-103): a hidden row (`is_listed` false, `import_key` `auto:<account id>`, the account's email, an address from `freeSlug`) with the account as owner |
| `MovesToRealCompany` | `viewer.ts` ~133-145: the owner of only an automatic company, once a real contractor with its email and no owner exists, `releaseAutoCompany` (deletes the membership, not the row) and `linkAsOwner` |
| `SyncAddsDealer` | `syncShopifyContractors` (`shopify-sync.ts` ~160-180): a hidden row for a Shopify dealer no contractor matches; automatic companies and View as demos are never matched (`noNewLinks`, ~114-124, read through the sync's own `db`) |
| `AdminAddsDealer`, `AdminAddsOtherContact` | `createContractor` with the address left blank: `uniqueSlug(slugify(name))` over current and redirecting addresses, no `import_key`, the filled fields in `edited_fields` |
| `Shares`, `Opens` | a listed page's address is shared; `src/app/contractor/[slug]/page.tsx`: `getPublicContractor` (the listed row with that slug), else `currentAddressFor` and a permanent redirect, else a 404 |
| `SyncPlans`, `SyncReads`, `SyncWrites` | `syncShopifyContractors` (`shopify-sync.ts` ~88-136): reads every contractor (with `unlinked_customer_ids`), customer, order and account, plans with `planShopifySync` (`shopify-match.ts` ~96-174: email, then a 10-digit phone, then company in a covered state, then (dealers) name in a covered state; never a contractor whose unlinked list has the customer), then per contractor reads `shopify_customer_ids` (~127) and writes them back with the planned ones added (~130-133). It never re-reads `unlinked_customer_ids` |
| `AdminStarts`, `AdminFinishes` | `linkContractorCustomer` and `unlinkContractorCustomer` (`contractor-actions.ts` ~272-316): read both lists, write both back changed |
| `OrdersShownAreTheirs` (what it checks) | `contractorCustomerIds` (`orders.ts` ~74-108) starts from `shopify_customer_ids`; the portal's Orders page (`loadPortalOrders`), the order count for the 26+/51+ discount (`order-count.ts` ~12-23, used by the quote builder and price list) and the warranty route's order check (`/api/portal/warranty/register` ~65-72) all use it |

Left out: more than three rows or two imports; an import that runs while someone saves (the import is one step here, though it reads every row's `edited_fields` once at its start); an admin's form opened before another save (the editor writes every field from the form, so it would also put back the old phone); two brand saves at once (both add `phone`); the import's name-based key for rows with no email; customers linked to other contractors; the sync's ambiguous matches. The contractor-team model (`docs/statecharts/contractor-team`, built separately) covers who owns a contractor, including automatic companies.

Since 2026-12-01 the Shopify sync links a customer by itself only on a verified email (Shopify's `verified_email`, or the email of a Pro Hub account tied to the customer); phone, company, name and unverified-email matches go to the admin's link-by-hand list, and a new dealer who shares only a phone, company or name with another new dealer is held for the next sync instead of merged into the same new row (`held`). That changes which links are made, not which rows or addresses exist. `tests/contractors/shopify-match.test.mjs` pins the linking rule, and `scripts/report-contractor-links.mjs` lists existing links that don't rest on an email (read-only).

## Check a change

1. Read the diff. If it touches nothing above, say so and stop.
2. Update the models so each action matches the new code, and keep `today.cfg` and `links-today.cfg` describing the code as it is.
3. Run TLC on each config: `~/.local/tlaplus/tlc -config today.cfg -metadir <scratch folder> -workers auto ContractorRecords.tla` for the state count (and `ContractorLinks.tla` with the `links-*` configs), then each rule alone (a copy of the config with one `INVARIANT` line) with `-workers 1` for its shortest path. Don't rely on `-continue`: it reports one rule per state, and on `today.cfg` TLC (tla2tools 1.7.4) threw an internal exception with it on 2026-12-05. With the pstack `/statechart` skill, give it `view.mts` as the view.
4. Compare with the expected results. When pele is available, copy the new chart and report into `charts/` and render the SVGs (`node ~/.local/share/pele/render.mjs charts/before.mmd charts/today.mmd`).
5. Replay against the real code, from `docs/statecharts/replay/crazy-seal/`:
   - `node --import ./contractor-records.register.mjs --test contractor-records.test.mjs` (7 tests): the import script, `createContractor`, `saveContractor`, `getPublicContractor` and `currentAddressFor`. Each former bug path asserts the rule now holds; two more pin the fix's trade-offs.
   - `node --import ./contractor-records-portal.register.mjs --test contractor-records-portal.test.mjs` (4 tests on 2026-12-14): `getViewerState`, `saveBrand` and `saveContractor` interleaved at their reads and writes, the Shopify sync and the import, with a portal session and the real admin sign-in.
   - `node --import ./contractor-records-portal.register.mjs --test contractor-records-sync.test.mjs` (5 tests on 2026-12-14): the sync, Link and Unlink interleaved, `contractorCustomerIds`, `loadPortalOrders`, `contractorOrderCount` and the portal warranty route, and the sync leaving View as demos alone.
   - `node scripts/run-tests.mjs tests/contractors/sync-script` (1 test): the sync's own script still loads the sync with plain Node. Nothing `shopify-sync.ts` imports may use the app's `@/` paths.
   The new breaks are asserted as they break (marked `BREAKS`; flip them when fixed). After the import or the admin actions change, also rerun the real import (`node --env-file=.env.local scripts/import-contractors.mjs <dealer list>`), which on 2026-11-10 printed 0 added, 133 updated, 0 linked, 0 held.

Expected results after the fixes of 2026-12-05 (`Guarded = TRUE` in today.cfg, `Atomic = TRUE` in the links configs: 051_contractor_records_guards.sql and the import script):

| Config | Rules that break |
|---|---|
| `today.cfg` | 707,048 states. None (`AutoGoesWhenMoved` added) |
| `links-today.cfg` | 3,036 states. `OrdersShownAreTheirs` (2 steps: the sync plans z for C by phone and writes it), left as it is on purpose (weak Shopify matches, the owner's call of 2026-12-05). `UnlinkedStaysUnlinked` holds |
| `links-one-admin.cfg` | 144 states. As links-today.cfg |
| `before-guards.cfg` | The portal code before the fixes: `OnePagePerDealer` (3 steps), `AdminEditsStick` (7), `AutoGoesWhenMoved` (3) |
| `before-links-today.cfg`, `before-links-one-admin.cfg` | Before the fix: `UnlinkedStaysUnlinked` (4 and 5 steps), `OrdersShownAreTheirs` |
| `before.cfg` | 978 states. `OnePagePerDealer`, `AdminEditsStick`, `SharedLinksKeepWorking` as before the 2026-11-10 fix |

The model has no records in automatic companies, so it doesn't see that an automatic company holding work is never released (the account keeps both; staff must move the work by hand). `OnePagePerDealer` was refined on 2026-12-05 to count the rows Crazy Seal keeps for a dealer, not a Pro account's automatic company (its own workspace: never listed, never matched by the sync or the import); `AutoGoesWhenMoved` checks that workspace is deleted once the account moves to its real row. The replays (`contractor-records-portal.test.mjs`, `contractor-records-sync.test.mjs`) assert the fixed rules on their old paths, and keep `OrdersShownAreTheirs` marked BREAKS.

## Bug or modeling error?

A new break is a finding until you show otherwise: replay its shortest path against the real code. If it doesn't reproduce, fix the model, not the rule. Never weaken a rule to make it pass, and don't change product code unless you were asked to.
