---
name: verify-quote-checkout-model
description: Recheck the TLA+ model of a quote's life from price to order (checkout through a Shopify draft order, the live offer ending, reprices and refreshes, buyer details and specialist requests, staff overrides, closing, reopening and linking an order by hand, a contractor's Place order, proposal, Save changes and Delete quote, and link_quote_order marking the quote ordered) after a change to it. Use when a change touches src/lib/quotes/checkout.ts, create.ts (repriceQuote, updateBuyerInfo), handoff.ts, admin-actions.ts, portal-actions.ts (including updatePortalQuote and deletePortalQuote), locks.ts, followups.ts, the Needs staff filter in src/lib/quotes/data.ts, src/app/api/quotes/[token]/*, decideHandoff in src/lib/pricing/engine.ts, the printable proposal (src/app/print/proposal/[id]/page.tsx, src/lib/quotes/proposal.ts), the portal's or the buyer's quote actions (src/components/quotes/PortalQuoteActions.tsx, BuyerQuoteActions.tsx, the builder's save box QuoteSavePanel.tsx, DeleteQuote.tsx), or link_quote_order in supabase/migrations/033_quotes.sql.
---

# Verify the quote checkout model

`docs/statecharts/quote-checkout/QuoteCheckout.tla` models one quote, public or a contractor's, from its first price to its order. TLC checks every order of: checkout (up to two requests at once, each claiming the quote, asking Shopify for a draft, then saving it or giving the claim back), Shopify refusing a draft, the offer's 72 hours ending, the two-minute claim going stale, refreshes and reprices (the public link, the portal, staff, the follow-up cron), filling in missing details, "Talk to a specialist", a contractor moving between card and payment terms, Place order, the proposal, the builder's Save changes and Delete quote, Mark lost and Cancel, Link order, Reopen, two staff overriding the price, the buyer paying any invoice they were given, the order reaching `shopify_orders` (and `link_quote_order` running), and the order being cancelled or deleted. Prices are revisions. A pass covers the model, not the whole flow.

## Rules

| Rule | In plain words | Where the code promises it |
|---|---|---|
| `ClosedQuotesCantBePaid` | After a quote is marked lost or cancelled, its invoice can't be paid. | `close()` in admin-actions.ts: "so the invoice link can't be paid" |
| `OldInvoicesCantBePaid` | While a quote is open or at checkout, only its current invoice can be paid, not one from an older revision or older buyer details. | checkout.ts header: a draft is closed "whenever the quote it was made from stops being what the buyer would pay for" |
| `PaidOnce` | A quote is paid for once: after one of its invoices is paid, or once it has its order, no other invoice of it can be paid. | checkout.ts: "Two clicks at once can't make two drafts", "One draft per revision"; the trigger logs a second order as "Check whether the buyer paid twice" |
| `EndedOffersCantBePaid` | A quote's price can only be paid while its offer is live. | checkoutBlocker: "These prices have expired. Refresh them first."; create.ts: "A quote's price is a live offer". The header doesn't list the offer ending among the things that close a draft, so this one is the product's call |
| `OneInvoiceAtATime` | A quote has at most one invoice the buyer can pay. | checkout.ts: "Two clicks at once can't make two drafts" |
| `DeletedQuotesCantBePaid` | After a quote is deleted (by a contractor, or by staff), none of its invoices can be paid. | deletePortalQuote, deleteQuoteAsStaff: "Its checkout is closed in Shopify first, so no invoice for it can be paid once it's gone" |
| `HandedOffQuotesAreListed` | A quote handed to staff with no invoice out shows in Admin > Quotes > Needs staff (status open, handoff set). Checked when no checkout is in flight. | checkout.ts: "When Shopify fails, the quote goes to staff (handoff no_access)"; data.ts's filter |
| `OverrideKept` | Once no override is in progress, the stored staff override is the one the current price was made with. | repriceQuote "Keeps any staff override"; overrideQuotePrice's rollback |
| `OrderedStaysOrdered` | A quote with an order stays ordered. | reopenQuote: "Only a lost or cancelled quote can be reopened." |
| `PlaceOrderIsHeard` | Place order is never answered with "Crazy Seal will invoice you" while nobody at Crazy Seal is told. | placePortalOrder: terms contractors have Crazy Seal invoice them "(staff are told)"; everyone else gets checkout |
| `LinkIsNoWayAroundThePortal` | Nothing through the quote's public link changes a contractor's quote. | the checkout route: "its link (resent or forwarded) must not be a way around" the portal's permissions. The code only keeps that promise for checkout |
| `SavedProposalMatchesPrint` | A saved proposal's total is the one the printable proposal shows. | savePortalProposal: "so the saved total is the one the printable proposal shows". Holds since 2026-12-05: the proposal saves the materials it priced and the printable proposal prints from them (`proposalMaterials`); the builder says when the quote was repriced since (`repricedSinceSaved`) |

`questions.cfg` checks two rules the code never promises; a break there is a question for whoever owns the product:

| Rule | In plain words |
|---|---|
| `OrderedMeansAnOrderStands` | A quote marked ordered has an order that hasn't been cancelled or deleted. |
| `SpecialistRequestsStayWithStaff` | Once the buyer asks for a specialist, the quote stays with staff until staff act on it. |

`UntouchedClaimHolds` is a check of the model itself, not a rule: a checkout request nothing has written over still holds its claim.

## Coverage

Last confirmed against the working tree on `chore/nextjs-security-patch` with the fixes of 2026-12-05 and the builder's Save changes and Delete quote added the same evening (uncommitted; `Fixed = TRUE`; the header of `QuoteCheckout.tla` lists what they changed), and the code before them at 81aa14d (`Fixed = FALSE`; Save changes and Delete quote only exist with `Fixed`). Rechecked on 2026-12-08 on `wave1/1-sales-quote-flow` (Wave 1, the sales rep's phone-call flow): staff Edit before checkout was added to the model (`StaffEditsDetails`, `StaffEditsQuote`, actor `staffedit`, two new configs; `FillsIn` is now written through `ChangesDetails(m)` with the same behaviour), and every existing config gave the same states and results as before. The rep's Send and Resend (`sendQuoteToBuyer`) open the checkout through `createCheckout` as staff, which is `StaffChecksOut`; they send nothing once the lock has ended, and Reprice and send (`sendStaffQuote` with `reprice`) is `StaffReprices` then `StaffChecksOut`. Edit's notes-only change and a contractor's own portal quote's Email the link again write nothing the model has. The follow-up cron now also skips staff quotes nobody sent, which only narrows `CronReoffers`. A rep who sends a website quote no rep has, or opens its checkout with Create checkout, takes it (`rep_id`, and Shopify tags on its draft), which no rule here reads. Rechecked on 2026-12-13 on `wave1/3-curtis-support-agent` (uncommitted): staff's Delete quote (`deleteQuoteAsStaff`, Admins and Developers, for test quotes) was added to the model as `StaffDeletes` (actor `close`, any quote, public or a contractor's), sharing `GuardedDelete` with `ContractorDeletes`; `DeletedQuotesCantBePaid` is now also checked in `today-paying.cfg`, `today-staff.cfg` and `faults.cfg`. Every rule gave the same result as before (the public configs have more states; `today-contractor-faults.cfg` has the same, since staff's delete of a contractor quote is the contractor's own transition).

Last confirmed on 2026-12-14 against `bc78356d` (production `main`: the week's branches merged together, among them the staff quote flow, Curtis Live, order tracking, hybrid installs, the onboarding gate and View as's New contractor demo). The model didn't change: every config, each rule alone with one worker, gave the same states and results as the table below. What changed in the code, and why the model still describes it:

- A View as demo's quote (`src/lib/contractor/demo.ts`) never reaches Shopify: `createCheckout` refuses it first (and refuses, writing nothing, when it can't tell), Place order and `requestHandoff` refuse it, Needs staff leaves demo companies out, and the demo's reset deletes its quotes with no checkout to close. The model's one quote is never a demo's.
- `createCheckout` reads the rep's name for the draft's tags (`staffOrderTags`) between the claim and Shopify: a read. `takeForRep` (Send and Create checkout by a rep on a website quote no rep has) writes `rep_id` without `updated_at`, so it touches no checkout in flight.
- Email the link again (`resendQuoteLink`) is now the staff send for every quote but a contractor's own portal quote: `StaffChecksOut`.
- The portal's early Refresh (Qualified, `lockedSincePriced`) now also refuses after a terms order (`editLock`) and when it wouldn't lower the price: it narrows `ContractorRefreshes`. Place order reads the quote through `getPortalQuote` (only the viewer's own unless they see everyone's work): narrower too.
- `updateBuyerInfo` takes a new email from staff's Edit; a new email closes the checkout first like the other details (`ChangesDetails`). `createQuote` can save a staff price with the first price, which is `Init` with the override already stored.
- Hybrid installs change the materials, not `decideHandoff`. The portal's Save changes and, since this recheck's fix, staff's Edit count a new direct-to-deck part as a new roof (before the fix, Edit said "Nothing changed" and kept, or sent, the old price: `staff-quote-flow.test.mjs`, "Edit of a hybrid roof's direct-to-deck part reprices it").
- Curtis Live makes quotes only through `createAdminQuote` (a new quote, then `StaffChecksOut` when it sends). The order confirmation only reads quotes. Order tracking writes an order to `shopify_orders` more often (fulfillment webhooks, the shipment email's second read, the order page), and `link_quote_order` does nothing new for an order the quote already has: still `OrderArrives`.

Name a newer commit here only after you confirm the model still describes the code.

Every config describes the code as it is. To keep each run small, `Actors` switches groups of actions on, and each config takes the ones its rules need:

| Config | Quotes, requests, staff | Actors | Shopify and database |
|---|---|---|---|
| `today-paying.cfg` | public, 2 checkouts at once | checkout, reprice, details, close (with staff's Delete quote), pay | every call works (Shopify may refuse a draft) |
| `today-staff.cfg` | public, 1 checkout, staff A and B | checkout, reprice, close, override, pay | every call works |
| `today-overrides.cfg` | public, staff A and B | override only | every call works |
| `today-staff-edits.cfg` | public, 1 checkout, staff A and B | checkout, staffedit, override, pay | every call works |
| `today-staff-edits-faults.cfg` | contractor, 2 checkouts at once | checkout, staffedit, contractor, pay | as `faults.cfg` |
| `today-contractor.cfg` | contractor, 1 checkout | checkout, reprice (with Save changes), details, contractor (with Delete quote), pay | every call works |
| `today-contractor-faults.cfg` | contractor, 2 checkouts at once | checkout, reprice, contractor, close, pay | as `faults.cfg` |
| `faults.cfg` | as `today-paying.cfg` | as `today-paying.cfg` | a draft delete can fail, the claim's release write can fail, a checkout can stop part-way |
| `questions.cfg` | public and contractor, 1 checkout | checkout, reprice, details, close, pay | every call works |

| Model action | Code |
|---|---|
| `BuyerChecksOut`, `ContractorChecksOut`, `StaffChecksOut` (`Claims`) | `POST /api/quotes/<token>/checkout` (403 for a contractor quote), `placePortalOrder`'s card branch, `createQuoteCheckout`; then `createCheckout` up to the claim: `checkoutBlocker` (active, not expired, nothing missing, no handoff unless staff), reuse of the current invoice, the wait while another fresh claim holds it, `claimForCheckout` |
| `ShopifyMakesDraft`, `ShopifyRefuses` | `draftOrderCreate` |
| `FinishesCreated` | the save (only with revision, status, `checkout_at`, `updated_at` unchanged and no draft); otherwise `discardDraft` and `releaseClaim` |
| `FinishesFailed` | `releaseClaim(..., { handoff: 'no_access' })`, and when that updates no row, the fallback that sets `no_access` wherever the quote is open or at checkout; `emailStaff` |
| `RequestStops` | the function ending (a timeout) after its claim |
| `OfferEnds`, `ClaimGoesStale` | `expires_at` passing (`isExpired`); `CLAIM_MS`, two minutes |
| `ContractorEdits` (`RepricesWith`) | the builder's Save changes (`updatePortalQuote`, `/portal/quotes/<id>/edit`): `repriceQuote` with `changes` (the new roof, ship-to, notes and project saved in the same conditional update, from the revision the builder opened), live offer or not; the new ship-to may fill in or take out what's missing. The same answers make no new revision (no step) |
| `StaffDeletes` | staff's Delete quote (`deleteQuoteAsStaff`, the bin on Admin > Quotes > a quote, 2026-12-13): Admins and Developers only, not an ordered quote, then the same `closeCheckoutFirst` and conditional delete as the portal's (`GuardedDelete`), on any quote; no terms-order lock |
| `ContractorDeletes` | Delete quote (`deletePortalQuote`, from the quote page, the builder and the All quotes list): `deleteLock` (not ordered), `closeCheckoutFirst` (paid: ordered and kept; failed: nothing deleted), then one conditional delete (status open, checkout, lost or cancelled, no draft, no order, not a fresh claim). A checkout request in flight then can't save its draft (`dropUnsavedDraft`), and `link_quote_order` finds no quote for an order |
| `StaffEditsDetails`, `StaffEditsQuote` | Edit before checkout (`updateStaffQuote`, src/lib/quotes/staff-edit.ts, 2026-12-08): the buyer's details through `updateBuyerInfo` (the draft closed first; what's missing worked out again, so it may be needed again), the roof, ship-to, notes or staff price through `repriceQuote` with the changes by staff, saving the staff price it priced with in the same update. The code refuses a contractor's own portal quote (source `portal`), which the model doesn't tell apart |
| `RefreshOnLink`, `ContractorRefreshes`, `StaffReprices`, `CronReoffers` (`Reprices`) | `/api/quotes/<token>/refresh` (no audience check), `refreshPortalQuote` (once the offer ends, or since 2026-12-08 earlier when the quote was priced without a discount that needed onboarding's Qualified and the contractor is Qualified now: `lockedSincePriced`, which the model lets happen any time, the same step as Save changes with the same answers), `repriceQuoteAsStaff`, the re-offer in `runQuoteFollowups` (public, status open, no handoff); each `repriceQuote`: revision + 1, new offer, status open, handoff decided again, the draft's columns cleared and the draft deleted |
| `FillsInOnLink`, `ContractorFillsIn` | `/api/quotes/<token>/info` (no audience check), `savePortalQuoteInfo`; `updateBuyerInfo` decides the handoff again (keeps only `no_access`) and closes an open checkout |
| `AsksForSpecialist` | `/api/quotes/<token>/specialist` (no audience check): `requestHandoff('specialist')` |
| `ContractorOrdersOnTerms`, `ContractorOrderRefused` | `placePortalOrder`: on terms now, `requestHandoff('terms_order')`; on card now with the stored handoff still `terms`, `checkoutBlocker`'s "Crazy Seal will invoice you for this order." (the portal shows Place order: its handoff notes cover only freight and no_access) |
| `TermsChange`, `SavesProposal` | staff editing `contractors.payment_terms`; `savePortalProposal`, which saves the materials it priced (`proposal.materials`, `proposal.freight`); the printable proposal (`src/app/print/proposal/[id]/page.tsx`) prints from them (`PrintedFrom`) |
| `Closes`, `LinksOrder`, `ReopenReads` / `ReopenWrites` | `markQuoteLost` / `cancelQuote`; `linkQuoteOrder` (any status, leaves the draft); `reopenQuote` (reads, then writes open with no condition) |
| `OverrideWrites`, `OverrideReprices` | `overrideQuotePrice`: writes `price_override` with no condition, reprices, and on failure writes back what it read (`clearQuoteOverride` has the same shape) |
| `Pays` | the buyer paying a Shopify invoice they were given |
| `OrderArrives`, `OrderGone` | the order reaching `shopify_orders` (webhook or the admin refresh) and `link_quote_order` (ordered whatever the status; a second order gets `duplicate_order`); `orders/cancelled` or `orders/delete`, which the trigger skips |

Left out: `editLock` and `deleteLock`'s refusal once a contractor on terms asked Crazy Seal to invoice the quote (the model allows those edits and deletes, so it checks more than the code allows), freight handoffs and the freight amount, materials the store can't price, the reminder email, the offer's exact length, the claim's 8 tries 750 ms apart (a busy answer and a later reuse are the same to the model), `closeOldDraft` (unreachable in the model: every new revision and details change clears the draft in the same update), staff deleting a draft by hand in Shopify, an order cancelled before it reaches the copy (the SQL check covers it), `clearQuoteOverride` on its own, Sales reps' scoping, rate limits, and what the pages show beyond the buttons named above.

## Check a change

1. Read the diff. If it touches nothing above, say so and stop.
2. Update the model so each action matches the new code, and keep every config describing the code as it is.
3. Check each rule on its own (TLC stops at the first broken rule, and `-continue` floods the output because a broken rule's flag stays set). From `docs/statecharts/quote-checkout/`, with a scratch folder for TLC's files:

   ```bash
   SCRATCH=<a scratch folder>
   for cfg in today-paying today-staff today-overrides today-contractor today-contractor-faults today-staff-edits today-staff-edits-faults faults questions; do   # before-* for the code before the fixes
     for inv in $(awk '/^INVARIANT/{print $2}' $cfg.cfg); do
       mkdir -p $SCRATCH/$cfg && { grep -v '^INVARIANT' $cfg.cfg; echo "INVARIANT $inv"; } > $SCRATCH/$cfg/$inv.cfg
       cp QuoteCheckout.tla $SCRATCH/$cfg/
       (cd $SCRATCH/$cfg && ~/.local/tlaplus/tlc -config $inv.cfg -metadir $SCRATCH/$cfg/meta-$inv -workers 1 QuoteCheckout.tla > $inv.out 2>&1)
       echo "$cfg $inv: $(grep -q 'is violated' $SCRATCH/$cfg/$inv.out && echo "breaks, $(grep -c '^State [0-9]*:' $SCRATCH/$cfg/$inv.out) states" || grep -o '[0-9]* distinct states found' $SCRATCH/$cfg/$inv.out | tail -1)"
     done
   done
   ```

   One worker makes the search breadth-first, so each trace is a shortest one. A rule that holds explores the whole config with one worker (`today-staff.cfg` and `faults.cfg` take a few minutes each); `-workers auto` is faster for those. `~/.local/tlaplus/tlc` is the official `tla2tools.jar` (1.7.4) with a user-local Java 21. There is no chart for this model yet (no `view.mts`); the pstack `/statechart` skill can draw one if it is installed.
4. Compare with the expected results below. A trace has one more state than steps.
5. Replay against the real code: from `docs/statecharts/replay/crazy-seal/`, run `node --import ./quote-checkout.register.mjs --test quote-checkout.test.mjs` (50 tests as of 2026-12-14: the code of 2026-12-05 with its fixes, Save changes and Delete quote, the 2026-12-08 additions, and staff's Delete quote). It runs the public link's routes, `createCheckout`, `repriceQuote`, `updateBuyerInfo`, `requestHandoff`, the admin's and the portal's quote actions (Save changes and Delete quote among them), the follow-up cron and the Needs staff list with a fake database, a fake Shopify (`pay()` is the buyer paying an invoice) and a clock the test moves; `link_quote_order` runs as its JavaScript copy in `quote-checkout.fakes.mjs`. Interleavings are played with the fake database's hooks. A test named "holds" asserts the rule on the path where it used to break; a test named "still" asserts a by-design case.
6. If the trigger changed, check its SQL against the JavaScript copy in PGlite: `npm install --prefix <dir> @electric-sql/pglite` (outside the repo), then `PGLITE_DIR=<dir> node --test quote-checkout.sql-check.mjs`. All 16 pass on 049_quote_order_fixes.sql (rerun 2026-12-14 with PGlite 0.6.3; the trigger didn't change that week).

Expected results after the fixes of 2026-12-05 (`Fixed = TRUE`; TLC with 4 workers, so a trace may be longer than the shortest):

| Config | States | Rules that break | Rules that hold |
|---|---|---|---|
| `today-paying.cfg` | 392,504 | `EndedOffersCantBePaid` (5 steps: check out, draft, save, the offer ends, the buyer pays before a sweep) | all the others it checks |
| `today-staff.cfg` | 284,784 | `EndedOffersCantBePaid` (as above) | all the others, `OverrideKept` among them |
| `today-overrides.cfg` | 96 | | `OverrideKept` |
| `today-staff-edits.cfg` | 36,332 | `EndedOffersCantBePaid` (as above: the offer ends around the draft's save, the buyer pays before a sweep) | `OverrideKept`, `OldInvoicesCantBePaid`, `PaidOnce`, `OneInvoiceAtATime`, `HandedOffQuotesAreListed`, `OrderedStaysOrdered`, `UntouchedClaimHolds` |
| `today-staff-edits-faults.cfg` | 560,208 | | `DeletedQuotesCantBePaid`, `HandedOffQuotesAreListed`, `OldInvoicesCantBePaid`, `OneInvoiceAtATime`, `OrderedStaysOrdered`, `PaidOnce`, `UntouchedClaimHolds` |
| `today-contractor.cfg` | 18,384 | `EndedOffersCantBePaid` (as above) | `DeletedQuotesCantBePaid`, `LinkIsNoWayAroundThePortal`, `PlaceOrderIsHeard`, `PaidOnce`, `SavedProposalMatchesPrint` and the rest |
| `today-contractor-faults.cfg` | 2,581,220 | | `DeletedQuotesCantBePaid`, `HandedOffQuotesAreListed`, `OldInvoicesCantBePaid`, `OneInvoiceAtATime`, `OrderedStaysOrdered`, `PaidOnce`, `UntouchedClaimHolds` |
| `faults.cfg` | 925,862 | `ClosedQuotesCantBePaid` (5: check out, draft, save, Cancel while Shopify can't delete, pay), `EndedOffersCantBePaid` | `DeletedQuotesCantBePaid`, `HandedOffQuotesAreListed`, `OldInvoicesCantBePaid`, `OneInvoiceAtATime`, `PaidOnce`, `OrderedStaysOrdered`, `UntouchedClaimHolds` |
| `questions.cfg` | 88,312 | | `OrderedMeansAnOrderStands`, `SpecialistRequestsStayWithStaff` |

The public configs' counts are the same with or without Save changes and Delete quote (they're contractor-only); the counts this table had before 2026-12-05's evening (320,294, 233,384, 13,760, 782,646, 68,148) didn't match the model as it stood then either (310,736, 227,408, 11,272, 753,486, 66,324), so they came from an earlier version of it. A mutation check: with Delete quote not closing the checkout first, `DeletedQuotesCantBePaid` breaks in 5 steps (Place order, draft, save, delete, pay); with staff's Delete quote not closing it first, in `today-paying.cfg`, also in 5 (check out, draft, save, staff delete, pay). Before staff's Delete quote (2026-12-13) the public configs had 310,736 (`today-paying`), 227,408 (`today-staff`), 753,486 (`faults`) and 69,656 (`questions`) states.

Both remaining breaks are by design. Shopify drafts don't expire, so an ended offer can be paid until the next sweep (`SweepsEnded`: after any quote page's or link's response, at most a minute apart per server, and the daily cron at 15:00 UTC, so up to about a day on a quiet site); the payment is then noted as late (by link_quote_order, or by `recordPaidDraft` when the app finds the paid draft first). And no code can close an invoice while Shopify refuses to delete it: the cancelled quote keeps pointing at the draft, staff are emailed, Needs staff lists it, and Close old checkout retries.

`before-*.cfg` are the same configs with `Fixed = FALSE` (the code at 81aa14d). They reproduce the results of the morning's check: `PaidOnce`, `EndedOffersCantBePaid`, `OrderedStaysOrdered` (before-paying), `OverrideKept` (before-overrides), `LinkIsNoWayAroundThePortal`, `PlaceOrderIsHeard`, `PaidOnce` (before-contractor), the four fault breaks (before-faults) and both questions.

The phone-call flow has its own replay on the same fakes, run by `npm test`: `node --import ./quote-checkout.register.mjs --test staff-quote-flow.test.mjs` (34 tests as of 2026-12-14, the last an Edit of a hybrid roof's direct-to-deck part; 33 on 2026-12-08: Send with the pay link and the rep's tags, the paid order landing on the quote, the one order confirmation, no pay link when it can't be paid or the kit isn't fully priced, Resend reusing the pay link, Edit closing the old invoice first, a contractor on card and on terms, the customer search and Your day, an ended lock (refused, then Reprice and send), a rep keeping an Admin's discount, a notes-only edit, follow-ups skipping unsent staff quotes, the confirmation waiting for its tracking link, a portal quote's resend, a pay link texted by hand still confirmed, the kept discount with freight or a changed roof, follow-ups reading past unsent staff quotes and counting the old code's sends, a rep taking a website quote by sending it (and tagging the checkout the buyer already opened), a taken quote, or one that already had a rep, paid through a pay link texted when the email failed still confirmed, what the quote page says after each kind of Edit save (also a Save and send that went without a pay link), Create checkout by a rep taking a website quote and by an Admin handing over the buyer's own pay link (both confirmed), a failed tagging made good on the next Resend, no confirmation for an order linked by hand, and Send refusing a contractor's own portal quote). `globalThis.__cs.mailDown` makes the fake Gmail refuse every email; `shop.tagsDown` makes the fake Shopify refuse tagsAdd. Both replays are in `npm test` since then. Curtis Live's quotes have a third on the same fakes, also in `npm test`: `node --import ./quote-checkout.register.mjs --test curtis-live-quotes.test.mjs` (10 tests on 2026-12-14).

The replay (`quote-checkout.test.mjs`, 50 tests as of 2026-12-14) asserts each rule on the path where it used to break, and `DeletedQuotesCantBePaid` on both Delete quotes' paths (an open checkout, a draft just paid, a checkout opening with a fresh or a stale claim, Shopify failing to delete; for staff's, also that only Admins and Developers can, and that it may delete a quote a contractor on terms asked us to invoice, with a line in their Activity); tests named "still" assert the two by-design cases. `quote-checkout.sql-check.mjs` (16 cases) runs link_quote_order in PGlite against its JavaScript copy.

## Bug or modeling error?

A new break in a `today-*.cfg` is a finding until you show otherwise: replay its shortest path against the real code. If it doesn't reproduce, fix the model, not the rule. Never weaken a rule to make it pass, and don't change product code unless you were asked to.
