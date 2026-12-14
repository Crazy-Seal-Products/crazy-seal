---- MODULE QuoteCheckout ----
\* A quote's life from its price to its order: checkout (a Shopify draft order whose invoice the
\* buyer pays), the live offer running out, reprices, buyer details, staff closing, reopening,
\* overriding the price or linking an order by hand, the order arriving and link_quote_order
\* marking the quote ordered, and a contractor's portal next to the quote's public link.
\*
\* Fixed = FALSE is the code as it was at 81aa14d (2026-12-05, before the day's fixes); Fixed = TRUE
\* is the code after them (the today-*.cfg configs). What the fixes changed:
\*   - a draft is closed in Shopify before anything makes it out of date (closeCheckoutFirst /
\*     retireDraft): a paid draft makes the quote ordered instead and the change doesn't happen; a
\*     delete Shopify refuses leaves the quote pointing at the draft (no new checkout beside it) and
\*     the change doesn't happen, except Mark lost and Cancel, which close the quote anyway;
\*   - ended offers' checkouts are closed by a sweep (SweepsEnded: pages, links and the daily cron);
\*   - linking an order by hand closes the checkout first; Reopen only from the status it read and
\*     with no order; an override is saved in the same update as the price made with it;
\*   - Place order works a terms handoff out again from today's terms; the public link refuses
\*     contractor quotes; "Talk to a specialist" sets handoff specialist, which only staff clear;
\*   - Needs staff lists a handed-off quote at checkout with no invoice out too;
\*   - link_quote_order cancels the quote when its order is cancelled or deleted (038).
\* Added the same day, on top of the fixes (so only when Fixed): the portal's builder can change a
\* saved quote (ContractorEdits: Save changes) and delete one (ContractorDeletes: Delete quote).
\* Added 2026-12-08 (Wave 1, the sales rep's phone-call flow; only when Fixed): staff Edit before
\* checkout (StaffEditsDetails, StaffEditsQuote; actor "staffedit"). The rep's Send and Resend
\* open the checkout as staff (StaffChecksOut) and email it, which the model doesn't need to tell
\* apart from Create checkout.
\* Added 2026-12-13 (only when Fixed): staff's Delete quote (StaffDeletes, actor "close"), for test
\* quotes, on any quote, public or a contractor's, with the same guarded delete as the portal's.
\*
\* Code this model describes (chore/nextjs-security-patch, 2026-12-05):
\*   src/lib/quotes/checkout.ts         createCheckout (claim, Shopify, save or release), discardDraft, checkoutBlocker
\*   src/lib/quotes/create.ts           repriceQuote, updateBuyerInfo; handoffs from decideHandoff (src/lib/pricing/engine.ts)
\*   src/lib/quotes/handoff.ts          requestHandoff ("Talk to a specialist", a terms contractor's order)
\*   src/lib/quotes/admin-actions.ts    overrideQuotePrice, repriceQuoteAsStaff, markQuoteLost / cancelQuote,
\*                                      reopenQuote, createQuoteCheckout, linkQuoteOrder, resendQuoteLink,
\*                                      deleteQuoteAsStaff (Delete quote, 2026-12-13)
\*   src/lib/quotes/send.ts             sendQuoteToBuyer (Send / Resend: createCheckout as staff, then the email)
\*   src/lib/quotes/staff-edit.ts       updateStaffQuote (Edit before checkout)
\*   src/lib/quotes/portal-actions.ts   placePortalOrder, refreshPortalQuote, savePortalQuoteInfo, savePortalProposal,
\*                                      updatePortalQuote (Save changes), deletePortalQuote (Delete quote)
\*   src/lib/quotes/followups.ts        the quote-followups cron's re-offer
\*   src/lib/quotes/data.ts             the admin list's "Needs staff" filter (status open, handoff set)
\*   src/app/api/quotes/[token]/{checkout,refresh,info,specialist}/route.ts   the quote's public link
\*   supabase/migrations/033_quotes.sql link_quote_order, run when an order is written to shopify_orders
\*                                      (049_quote_order_fixes.sql's when Fixed)
\* Assumed: Shopify won't delete a draft that was paid (the code's second look after a failed
\* delete then finds it paid), so closing a draft is one step: paid, deleted, or (ShopifyFails) not.
\*
\* ShopifyFails = TRUE lets a draft delete fail in Shopify (discardDraft logs it in the quote's
\* history and goes on). ServerFails = TRUE lets the write that gives a failed checkout's claim back
\* fail, and a checkout request stop part-way (a timeout), leaving its claim. The today-*.cfg
\* configs have neither: every call works, except that Shopify may refuse to make a draft, which
\* the code treats as a normal outcome (the quote goes to staff as no_access). faults.cfg has both.
\*
\* To keep each run small, Actors switches groups of actions on: "checkout" (the buyer's, the
\* contractor's and staff's checkout, Shopify's answer, the claim going stale), "reprice" (the
\* link's and the portal's Refresh, staff's Reprice, the cron's re-offer, the portal's Save
\* changes), "details" (filling in missing details, "Talk to a specialist"), "contractor" (payment
\* terms changing, Place order on terms, the proposal, Delete quote), "close" (Mark lost, Cancel,
\* Link order, Reopen, staff's Delete quote), "override" (staff's price
\* override), "staffedit" (staff's Edit before checkout) and "pay" (the buyer paying an invoice, the order arriving, the order cancelled or
\* deleted). The offer can always end. Each config names the actors its rules need.
\*
\* Abstractions: one quote. Prices are revisions (a reprice is revision + 1, a new live offer);
\* "live" is whether the offer's expires_at is still ahead. Up to Requests checkout requests run at
\* once (a double click, or the buyer and staff), each in three steps: the claim (with
\* checkoutBlocker and the reuse check before it), Shopify's answer, and the save or the claim's
\* release. Every other write is one step (its read and its conditional update together), except
\* two that write without checking what they read: staff's override (the read and the override's
\* write are one step; the reprice, or writing back what it read, is the next) and Reopen (the
\* read, then the write). "missing" is whether the phone or ship-to address is
\* still needed; filling it in is the details change. Handoffs: none, incomplete (missing details or
\* a request), terms (a contractor on payment terms) and no_access (checkout failed); freight and
\* materials the store can't price are left out. The buyer can pay any draft whose invoice link
\* createCheckout handed out (the link stays in their browser) while it is live in Shopify; a draft
\* whose save failed was never handed out. A paid draft's order reaches shopify_orders later (a
\* webhook, or a refresh when webhooks aren't registered) and then the trigger runs.
EXTENDS Naturals, FiniteSets

CONSTANTS
    Fixed,          \* the code after the fixes of 2026-12-05 (FALSE: as it was at 81aa14d)
    ShopifyFails,   \* draft deletes can fail
    ServerFails,    \* a failed checkout's claim release can fail; a checkout request can stop part-way
    Audiences,      \* which quotes: {"public"}, {"contractor"} or both
    Requests,       \* checkout requests that can run at once (1 or 2)
    Staff,          \* staff who can override the price at the same time ({"A"} or {"A", "B"})
    Actors,         \* the groups of actions switched on (see above)
    MaxRev,         \* revisions the model allows (1 + reprices)
    MaxDrafts       \* Shopify drafts the model allows

Reqs == 1..Requests
Gone == Requests + 1     \* claimBy: a claim whose request stopped
Drafts == 1..MaxDrafts
NoDraft == [rev |-> 0, st |-> "none", given |-> FALSE]
NoReq == [pc |-> "idle", rev |-> 0, draft |-> 0, touched |-> FALSE]
IdleOv == [pc |-> "idle", rev |-> 0, draft |-> 0, prev |-> "none"]

VARIABLES
    audience,       \* "public" (the builder's buyer) or "contractor" (made in the portal)
    terms,          \* the contractor's payment_terms is 'terms' now
    status,         \* quotes.status: open, checkout, ordered, lost, cancelled; "deleted": the row is gone
    rev,            \* quotes.revision
    live,           \* the offer hasn't ended (now < expires_at)
    missing,        \* quotes.missing isn't empty
    handoff,        \* quotes.handoff: none, incomplete, terms, no_access, specialist (Fixed)
    qDraft,         \* quotes.shopify_draft_order_id (with invoice_url and draft_revision): 0 or a draft
    claimBy,        \* whose claim checkout_at is: 0, a request, or Gone
    claimFresh,     \* that claim is under two minutes old
    drafts,         \* drafts[d]: the revision it was made from, st (none, live, deleted, paid), and whether its link was handed out
    pending,        \* paid drafts whose orders haven't reached shopify_orders yet
    order,          \* quotes.shopify_order_id: none, "draft" (set by the trigger) or "manual" (linked by hand)
    orderLive,      \* that order hasn't been cancelled or deleted in Shopify
    overrideStored, \* quotes.price_override: none, A's or B's
    pricedWith,     \* the override the current revision was priced with
    ov,             \* ov[s]: staff s's override in progress (what it read)
    reopening,      \* staff pressed Reopen and the read is done, the write not yet
    proposalRev,    \* the revision the contractor's saved proposal was priced from (0: none saved)
    reoffered,      \* reoffered_at is set (the cron re-offers once)
    asked,          \* the buyer asked for a specialist and staff haven't acted on the quote since
    req,            \* req[r]: a checkout request in flight
    paidClosed,     \* an invoice was paid while the quote was lost or cancelled
    paidOld,        \* an invoice other than the quote's current one was paid while it was open or at checkout
    paidTwice,      \* an invoice was paid after another one was, or after the quote had its order
    paidExpired,    \* the quote's current invoice was paid after its offer ended
    orderUnheard,   \* a contractor pressed Place order and was told "Crazy Seal will invoice you", with no one told
    linkChanged,    \* a contractor's quote was changed through the public link
    paidDeleted     \* an invoice was paid after its quote was deleted

quote == <<status, rev, live, missing, handoff, qDraft, claimBy, claimFresh>>
shop == <<drafts, pending, order, orderLive>>
staffVars == <<overrideStored, pricedWith, ov, reopening>>
others == <<audience, terms, proposalRev, reoffered, asked>>
flags == <<paidClosed, paidOld, paidTwice, paidExpired, orderUnheard, linkChanged, paidDeleted>>
vars == <<quote, shop, staffVars, others, req, flags>>

Active == status \in {"open", "checkout"}
Payable(d) == drafts[d].st = "live" /\ drafts[d].given
InvoiceOut == qDraft # 0 /\ drafts[qDraft].st \in {"live", "paid"}
InFlight(r) == req[r].pc # "idle"
Quiet == \A r \in Reqs : ~InFlight(r)

\* decideHandoff, without freight and unpriceable materials: terms first, then missing details.
Decide(t, m) == IF audience = "contractor" /\ t THEN "terms" ELSE IF m THEN "incomplete" ELSE "none"

\* Every write to quotes except overrideQuotePrice's price_override sets updated_at, so a checkout
\* request in flight (whose save needs updated_at unchanged) is touched by it.
Touch(except) == [r \in Reqs |-> IF r # except /\ InFlight(r) THEN [req[r] EXCEPT !.touched = TRUE] ELSE req[r]]

\* discardDraft(d): deleted in Shopify unless already paid; with ShopifyFails the delete can fail,
\* which only writes a line in the quote's history.
Discards(d) ==
    IF d = 0 THEN {drafts}
    ELSE IF drafts[d].st # "live" THEN {drafts}
    ELSE {[drafts EXCEPT ![d].st = "deleted"]} \cup (IF ShopifyFails THEN {drafts} ELSE {})

\* Fixed: closeCheckoutFirst on the quote's draft d. Shopify says it was paid (the quote becomes
\* ordered with its order, PaidNow), or it is deleted (or was gone), or with ShopifyFails the delete
\* fails and the quote keeps pointing at it.
RetireOutcomes(d) ==
    IF d = 0 THEN {[kind |-> "closed", ds |-> drafts]}
    ELSE IF drafts[d].st = "paid" THEN {[kind |-> "paid", ds |-> drafts]}
    ELSE IF drafts[d].st = "live"
         THEN {[kind |-> "closed", ds |-> [drafts EXCEPT ![d].st = "deleted"]]} \cup (IF ShopifyFails THEN {[kind |-> "failed", ds |-> drafts]} ELSE {})
    ELSE {[kind |-> "closed", ds |-> drafts]}
\* recordPaidDraft: the quote is ordered with the paid draft's order (link_quote_order later finds it linked).
PaidNow == status' = "ordered" /\ order' = "draft" /\ orderLive' = TRUE /\ qDraft' = 0 /\ claimBy' = 0

Init ==
    /\ audience \in Audiences
    /\ terms \in (IF audience = "contractor" THEN BOOLEAN ELSE {FALSE})
    /\ missing \in BOOLEAN
    /\ handoff = Decide(terms, missing)
    /\ status = "open" /\ rev = 1 /\ live = TRUE
    /\ qDraft = 0 /\ claimBy = 0 /\ claimFresh = FALSE
    /\ drafts = [d \in Drafts |-> NoDraft] /\ pending = {}
    /\ order = "none" /\ orderLive = FALSE
    /\ overrideStored = "none" /\ pricedWith = "none"
    /\ ov = [s \in Staff |-> IdleOv] /\ reopening = FALSE
    /\ proposalRev = 0 /\ reoffered = FALSE /\ asked = FALSE
    /\ req = [r \in Reqs |-> NoReq]
    /\ paidClosed = FALSE /\ paidOld = FALSE /\ paidTwice = FALSE /\ paidExpired = FALSE
    /\ orderUnheard = FALSE /\ linkChanged = FALSE /\ paidDeleted = FALSE

\* ---------------------------------------------------------------- repricing
\* repriceQuote: revision + 1, a new live offer, status open, the handoff decided again (the
\* contractor's terms as they are now), the draft's columns cleared in the same update and the
\* draft deleted. The update needs the revision and draft it read, so it is one step here. With the
\* portal's Save changes (`changes`), the new answers are saved in the same update and m is whether
\* they still lack the ship-to address (the phone is the contractor's own).
RepricesWith(priced, byStaff, storeOv, m) ==
    /\ Active /\ rev < MaxRev
    /\ IF ~Fixed
       THEN /\ rev' = rev + 1 /\ live' = TRUE /\ status' = "open"
            /\ handoff' = Decide(terms, m) /\ missing' = m
            /\ qDraft' = 0 /\ drafts' \in Discards(qDraft) /\ claimBy' = 0
            /\ pricedWith' = priced /\ overrideStored' = storeOv
            /\ req' = Touch(0)
            /\ UNCHANGED <<order, orderLive>>
       ELSE \E o \in RetireOutcomes(qDraft) :
            /\ drafts' = o.ds
            /\ IF o.kind = "closed"
               THEN /\ rev' = rev + 1 /\ live' = TRUE /\ status' = "open"
                    \* A buyer's own refresh keeps a specialist request with staff.
                    /\ handoff' = IF handoff = "specialist" /\ ~byStaff THEN "specialist" ELSE Decide(terms, m)
                    /\ missing' = m
                    /\ qDraft' = 0 /\ claimBy' = 0
                    /\ pricedWith' = priced /\ overrideStored' = storeOv
                    /\ req' = Touch(0)
                    /\ UNCHANGED <<order, orderLive>>
               ELSE IF o.kind = "paid"
               THEN PaidNow /\ req' = Touch(0) /\ UNCHANGED <<rev, live, handoff, missing, pricedWith, overrideStored>>
               ELSE UNCHANGED <<rev, live, status, handoff, missing, qDraft, claimBy, pricedWith, overrideStored, req, order, orderLive>>
    /\ UNCHANGED <<claimFresh, pending, reopening, audience, terms, proposalRev>>
    /\ UNCHANGED <<paidClosed, paidOld, paidTwice, paidExpired, orderUnheard, paidDeleted>>
Reprices(priced, byStaff, storeOv) == RepricesWith(priced, byStaff, storeOv, missing)

\* "Refresh my price" on the public link (/api/quotes/<token>/refresh): only once the offer has
\* ended. Before the fix it didn't check the audience, so it repriced a contractor's quote too.
RefreshOnLink ==
    /\ "reprice" \in Actors /\ ~live /\ (Fixed => audience = "public") /\ Reprices(overrideStored, FALSE, overrideStored)
    /\ linkChanged' = (linkChanged \/ audience = "contractor")
    /\ UNCHANGED <<ov, reoffered, asked>>

\* The portal's Refresh (refreshPortalQuote, quotes.create): once the offer has ended, or (since
\* 2026-12-08, Fixed) while it's live when the quote was priced without a contractor discount that
\* needed onboarding's Qualified and the contractor is Qualified now (lockedSincePriced). The model
\* doesn't track Qualified, so it lets that early refresh happen any time; it's the same step as
\* Save changes with the same answers (ContractorEdits), so it adds no state.
ContractorRefreshes ==
    /\ "reprice" \in Actors /\ audience = "contractor" /\ (~live \/ Fixed) /\ Reprices(overrideStored, FALSE, overrideStored)
    /\ UNCHANGED <<ov, reoffered, asked, linkChanged>>

\* The portal builder's Save changes (updatePortalQuote, quotes.create): repriceQuote with the new
\* answers, live offer or not, while the quote is open or at checkout; the ship-to address may be
\* filled in or taken out. Answers the same as saved make no new revision (no step here). The code
\* also refuses once a contractor on terms asked Crazy Seal to invoice it (editLock), which the model
\* leaves out, so it allows more edits than the code does.
ContractorEdits ==
    /\ Fixed /\ "reprice" \in Actors /\ audience = "contractor"
    /\ \E m \in BOOLEAN : RepricesWith(overrideStored, FALSE, overrideStored, m)
    /\ UNCHANGED <<ov, reoffered, asked, linkChanged>>

\* Staff's Reprice (repriceQuoteAsStaff): any time.
StaffReprices ==
    /\ "reprice" \in Actors /\ Reprices(overrideStored, TRUE, overrideStored) /\ asked' = FALSE
    /\ UNCHANGED <<ov, reoffered, linkChanged>>

\* The quote-followups cron's re-offer: public, status open, no handoff, offer ended, once.
CronReoffers ==
    /\ "reprice" \in Actors /\ audience = "public" /\ status = "open" /\ handoff = "none" /\ ~live /\ ~reoffered
    /\ Reprices(overrideStored, FALSE, overrideStored) /\ reoffered' = TRUE
    /\ UNCHANGED <<ov, asked, linkChanged>>

\* ---------------------------------------------------------------- checkout
\* createCheckout up to the claim: checkoutBlocker (active, offer live, nothing missing, no handoff
\* unless staff), then the current invoice is reused (no change: every new revision or details
\* change clears the draft, so a recorded draft is always the current one), or, when another
\* fresh claim holds the quote, the request waits and answers busy (no change), or it claims:
\* status checkout and checkout_at now, only while there's no draft and no fresh claim.
ClaimBody(r) ==
    /\ status' = "checkout" /\ claimBy' = r /\ claimFresh' = TRUE /\ qDraft' = 0
    /\ req' = [Touch(r) EXCEPT ![r] = [pc |-> "claimed", rev |-> rev, draft |-> 0, touched |-> FALSE]]
\* Fixed: a draft on the quote that isn't reused (an older revision's, or one being closed) is
\* closed in Shopify first; the model lets any recorded draft be closed here (reusing a current one
\* changes nothing). If it was paid, the quote is ordered instead of claimed.
Claims(r, byStaff) ==
    /\ "checkout" \in Actors /\ req[r].pc = "idle"
    /\ Active /\ live /\ ~missing /\ (handoff = "none" \/ byStaff)
    /\ ~(status = "checkout" /\ claimBy # 0 /\ claimFresh)
    \* Staff opening checkout acts on a buyer's request for a specialist.
    /\ handoff' = IF Fixed /\ byStaff /\ handoff = "specialist" THEN "none" ELSE handoff
    /\ IF qDraft = 0
       THEN ClaimBody(r) /\ UNCHANGED <<drafts, order, orderLive>>
       ELSE /\ Fixed
            /\ \E o \in RetireOutcomes(qDraft) :
                 /\ o.kind # "failed" /\ drafts' = o.ds
                 /\ IF o.kind = "closed" THEN ClaimBody(r) /\ UNCHANGED <<order, orderLive>>
                    ELSE PaidNow /\ req' = Touch(0) /\ UNCHANGED claimFresh
    /\ UNCHANGED <<rev, live, missing, pending, staffVars, audience, terms, proposalRev, reoffered, flags>>

\* The buyer's Check out on the public link: the route refuses contractor quotes.
BuyerChecksOut(r) == audience = "public" /\ Claims(r, FALSE) /\ UNCHANGED asked
\* Place order in the portal by a contractor who pays by card (placePortalOrder's card branch).
ContractorChecksOut(r) == audience = "contractor" /\ ~terms /\ Claims(r, FALSE) /\ UNCHANGED asked
\* Staff's Create checkout (createQuoteCheckout): staff pass a handoff.
StaffChecksOut(r) == Claims(r, TRUE) /\ asked' = FALSE

\* Shopify makes the draft (draftOrderCreate), or refuses or fails.
ShopifyMakesDraft(r) ==
    /\ req[r].pc = "claimed"
    /\ \E d \in Drafts :
         /\ drafts[d].st = "none"
         /\ \A e \in Drafts : e < d => drafts[e].st # "none"
         /\ drafts' = [drafts EXCEPT ![d] = [rev |-> req[r].rev, st |-> "live", given |-> FALSE]]
         /\ req' = [req EXCEPT ![r].pc = "created", ![r].draft = d]
    /\ UNCHANGED <<quote, pending, order, orderLive, staffVars, others, flags>>
ShopifyRefuses(r) ==
    /\ req[r].pc = "claimed"
    /\ req' = [req EXCEPT ![r].pc = "failed"]
    /\ UNCHANGED <<quote, shop, staffVars, others, flags>>

\* The save: only while nothing wrote the quote since the claim (revision, status checkout,
\* checkout_at and updated_at its own, no draft); then the invoice link goes to the buyer.
\* Otherwise the draft is deleted and the claim given back (releaseClaim: status checkout,
\* checkout_at its own, no draft), and the buyer is told the quote changed.
FinishesCreated(r) ==
    /\ req[r].pc = "created"
    /\ LET d == req[r].draft IN
       IF ~req[r].touched
       THEN /\ qDraft' = d /\ claimBy' = 0
            /\ drafts' = [drafts EXCEPT ![d].given = TRUE]
            /\ req' = [Touch(r) EXCEPT ![r] = NoReq]
            /\ UNCHANGED status
       ELSE /\ drafts' \in Discards(d)
            /\ UNCHANGED qDraft
            /\ IF status = "checkout" /\ claimBy = r /\ qDraft = 0
               THEN status' = "open" /\ claimBy' = 0 /\ req' = [Touch(r) EXCEPT ![r] = NoReq]
               ELSE UNCHANGED <<status, claimBy>> /\ req' = [req EXCEPT ![r] = NoReq]
    /\ UNCHANGED <<rev, live, missing, handoff, claimFresh, pending, order, orderLive, staffVars, others, flags>>

\* Shopify refused: releaseClaim with handoff no_access; when that updates no row, the fallback
\* sets handoff no_access wherever the quote is still open or at checkout, status as it is.
\* Staff are emailed either way. With ServerFails the release write itself can fail. Fixed: a
\* buyer's request for a specialist made meanwhile keeps its handoff (NOT_SPECIALIST in checkout.ts).
FailHandoff == IF Fixed /\ handoff = "specialist" THEN "specialist" ELSE "no_access"
FinishesFailed(r) ==
    /\ req[r].pc = "failed"
    /\ \E releaseWrites \in (IF ServerFails THEN BOOLEAN ELSE {TRUE}) :
         IF releaseWrites /\ status = "checkout" /\ claimBy = r /\ qDraft = 0
         THEN /\ status' = "open" /\ handoff' = FailHandoff /\ claimBy' = 0
              /\ req' = [Touch(r) EXCEPT ![r] = NoReq]
         ELSE IF Active
              THEN /\ handoff' = FailHandoff /\ UNCHANGED <<status, claimBy>>
                   /\ req' = [Touch(r) EXCEPT ![r] = NoReq]
              ELSE /\ UNCHANGED <<status, handoff, claimBy>>
                   /\ req' = [req EXCEPT ![r] = NoReq]
    /\ UNCHANGED <<rev, live, missing, qDraft, claimFresh, shop, staffVars, others, flags>>

\* ServerFails: the request stops part-way (a timeout). Its claim stays on the quote; a draft it
\* made stays in Shopify, but nobody was given its link.
RequestStops(r) ==
    /\ ServerFails /\ InFlight(r)
    /\ claimBy' = IF claimBy = r THEN Gone ELSE claimBy
    /\ req' = [req EXCEPT ![r] = NoReq]
    /\ UNCHANGED <<status, rev, live, missing, handoff, qDraft, claimFresh, shop, staffVars, others, flags>>

\* ---------------------------------------------------------------- time
OfferEnds ==
    /\ live /\ live' = FALSE
    /\ UNCHANGED <<status, rev, missing, handoff, qDraft, claimBy, claimFresh, shop, staffVars, others, req, flags>>
\* CLAIM_MS (two minutes) passes: another checkout may take the claim over.
ClaimGoesStale ==
    /\ "checkout" \in Actors /\ status = "checkout" /\ qDraft = 0 /\ claimBy # 0 /\ claimFresh
    /\ claimFresh' = FALSE
    /\ UNCHANGED <<status, rev, live, missing, handoff, qDraft, claimBy, shop, staffVars, others, req, flags>>

\* ---------------------------------------------------------------- buyer details and handoffs
\* updateBuyerInfo with the missing details filled in: missing cleared, the handoff decided again
\* (no_access kept, and when Fixed a specialist request too; terms as the contractor's are now).
\* Because the details changed, an open checkout is closed: before the fix, the columns cleared and
\* the draft deleted in the same step; when Fixed, closed in Shopify first, and nothing is saved if
\* it was paid (the quote is ordered) or Shopify couldn't close it.
\* m: whether the phone or ship-to address is still needed once the details are saved (a buyer
\* filling them in leaves none missing; staff changing them may take one out again).
DetailsWrittenAs(m) ==
    /\ missing' = m
    /\ handoff' = IF handoff = "no_access" \/ (Fixed /\ handoff = "specialist") THEN handoff ELSE Decide(terms, m)
    /\ req' = Touch(0)
DetailsWritten == DetailsWrittenAs(FALSE)
ChangesDetails(m) ==
    /\ Active
    /\ IF qDraft = 0
       THEN DetailsWrittenAs(m) /\ UNCHANGED <<qDraft, drafts, status, claimBy, order, orderLive>>
       ELSE IF ~Fixed
       THEN /\ DetailsWrittenAs(m) /\ qDraft' = 0 /\ drafts' \in Discards(qDraft)
            /\ status' = "open" /\ claimBy' = 0 /\ UNCHANGED <<order, orderLive>>
       ELSE \E o \in RetireOutcomes(qDraft) :
            /\ o.kind # "failed" /\ drafts' = o.ds
            /\ IF o.kind = "closed"
               THEN DetailsWrittenAs(m) /\ qDraft' = 0 /\ status' = "open" /\ claimBy' = 0 /\ UNCHANGED <<order, orderLive>>
               ELSE PaidNow /\ req' = Touch(0) /\ UNCHANGED <<missing, handoff>>
    /\ UNCHANGED <<rev, live, claimFresh, pending, staffVars, others>>
    /\ UNCHANGED <<paidClosed, paidOld, paidTwice, paidExpired, orderUnheard, paidDeleted>>
FillsIn == "details" \in Actors /\ missing /\ ChangesDetails(FALSE)
\* On the public link (/api/quotes/<token>/info): no audience check.
\* Fixed: the route refuses contractor quotes.
FillsInOnLink == (Fixed => audience = "public") /\ FillsIn /\ linkChanged' = (linkChanged \/ audience = "contractor")
\* In the portal (savePortalQuoteInfo, quotes.create).
ContractorFillsIn == audience = "contractor" /\ FillsIn /\ UNCHANGED linkChanged

\* "Talk to a specialist" on the public link (requestHandoff), staff emailed. Before the fix:
\* handoff incomplete when it had none, and no audience check. Fixed: handoff specialist, and the
\* route refuses contractor quotes.
AsksForSpecialist ==
    /\ "details" \in Actors /\ Active /\ (Fixed => audience = "public")
    /\ asked' = TRUE
    /\ IF Fixed
       THEN IF handoff # "specialist" THEN handoff' = "specialist" /\ req' = Touch(0) ELSE UNCHANGED <<handoff, req>>
       ELSE IF handoff = "none" THEN handoff' = "incomplete" /\ req' = Touch(0) ELSE UNCHANGED <<handoff, req>>
    /\ linkChanged' = (linkChanged \/ audience = "contractor")
    /\ UNCHANGED <<status, rev, live, missing, qDraft, claimBy, claimFresh, shop, staffVars, audience, terms, proposalRev, reoffered>>
    /\ UNCHANGED <<paidClosed, paidOld, paidTwice, paidExpired, orderUnheard, paidDeleted>>

\* Place order by a contractor on payment terms now: requestHandoff('terms_order') tells staff.
\* Fixed: an open card checkout closes first (closeCheckoutFirst); if it was paid, the quote is ordered.
ContractorOrdersOnTerms ==
    /\ "contractor" \in Actors /\ audience = "contractor" /\ terms /\ Active /\ live /\ ~missing
    /\ IF ~Fixed \/ qDraft = 0
       THEN /\ IF handoff = "none"
               THEN handoff' = (IF Fixed THEN "terms" ELSE "incomplete") /\ req' = Touch(0)
               ELSE UNCHANGED <<handoff, req>>
            /\ UNCHANGED <<status, qDraft, claimBy, drafts, order, orderLive>>
       ELSE \E o \in RetireOutcomes(qDraft) :
            /\ o.kind # "failed" /\ drafts' = o.ds /\ req' = Touch(0)
            /\ IF o.kind = "closed"
               THEN /\ qDraft' = 0 /\ status' = "open" /\ claimBy' = 0 /\ UNCHANGED <<order, orderLive>>
                    /\ handoff' = IF handoff = "none" THEN "terms" ELSE handoff
               ELSE PaidNow /\ UNCHANGED handoff
    /\ UNCHANGED <<rev, live, missing, claimFresh, pending, staffVars, others, flags>>

\* Place order by a contractor who pays by card now, on a quote whose stored handoff is terms (it
\* was priced while they were on terms): the portal shows the button, createCheckout's blocker
\* answers "Crazy Seal will invoice you for this order.", and nobody is told.
ContractorOrderRefused ==
    /\ ~Fixed /\ "contractor" \in Actors /\ audience = "contractor" /\ ~terms /\ Active /\ live /\ ~missing /\ handoff = "terms"
    /\ orderUnheard' = TRUE
    /\ UNCHANGED <<quote, shop, staffVars, others, req, paidClosed, paidOld, paidTwice, paidExpired, linkChanged, paidDeleted>>
\* Fixed: Place order prices the quote again first (repriceQuote: every handoff worked out afresh from
\* today's terms), and the contractor presses Place order again (ContractorChecksOut).
ContractorRedecides ==
    /\ Fixed /\ "contractor" \in Actors /\ audience = "contractor" /\ ~terms /\ Active /\ live /\ ~missing /\ handoff = "terms"
    /\ Reprices(overrideStored, FALSE, overrideStored)
    /\ UNCHANGED <<ov, reoffered, asked, linkChanged>>

\* Staff switch the contractor between card and payment terms (their contractor record).
TermsChange ==
    /\ "contractor" \in Actors /\ audience = "contractor" /\ terms' = ~terms
    /\ UNCHANGED <<quote, shop, staffVars, audience, proposalRev, reoffered, asked, req, flags>>

\* savePortalProposal prices the proposal from the quote's lines now and saves it (updated_at too).
SavesProposal ==
    /\ "contractor" \in Actors /\ audience = "contractor" /\ status # "deleted" /\ proposalRev' = rev /\ req' = Touch(0)
    /\ UNCHANGED <<quote, shop, staffVars, audience, terms, reoffered, asked, flags>>

\* The portal's Delete quote (deletePortalQuote, quotes.create): not for an ordered quote (or one a
\* contractor on terms asked Crazy Seal to invoice, deleteLock, left out as for edits). Its checkout
\* is closed in Shopify first (closeCheckoutFirst): if the draft was paid the quote is ordered and
\* stays; if Shopify couldn't close it nothing is deleted. Then one conditional delete: status open,
\* checkout, lost or cancelled, no draft, no order, and not a fresh claim (another request opening
\* checkout; a stale one may be deleted). The row is gone, so a checkout request in flight can't
\* save its draft (it deletes it, FinishesCreated) and the trigger finds no quote for an order.
Deletes ==
    /\ status' = "deleted" /\ qDraft' = 0 /\ claimBy' = 0 /\ req' = Touch(0)
    /\ UNCHANGED <<order, orderLive>>
GuardedDelete ==
    /\ status \in {"open", "checkout", "lost", "cancelled"} /\ order = "none"
    /\ IF qDraft = 0
       THEN /\ ~(status = "checkout" /\ claimBy # 0 /\ claimFresh)
            /\ Deletes /\ UNCHANGED drafts
       ELSE \E o \in RetireOutcomes(qDraft) :
            /\ o.kind # "failed" /\ drafts' = o.ds
            /\ IF o.kind = "closed" THEN Deletes ELSE PaidNow /\ req' = Touch(0)
    /\ UNCHANGED <<rev, live, missing, handoff, claimFresh, pending, staffVars, others, flags>>
ContractorDeletes == Fixed /\ "contractor" \in Actors /\ audience = "contractor" /\ GuardedDelete
\* Staff's Delete quote (deleteQuoteAsStaff, Admins and Developers; added 2026-12-13 for test
\* quotes): any quote, public or a contractor's, and the same guarded delete. Unlike the portal it
\* has no terms-order lock, which the model leaves out of ContractorDeletes anyway.
StaffDeletes == Fixed /\ "close" \in Actors /\ GuardedDelete

\* ---------------------------------------------------------------- staff
\* Mark lost or Cancel. Before the fix: status, the draft's columns cleared in the same update, then
\* the draft deleted. Fixed: the draft closed in Shopify first; if it was paid the quote is ordered
\* and stays so; if Shopify couldn't close it the quote closes anyway, still pointing at the draft
\* (Needs staff lists it; StaffClosesOld tries again).
Closes(kind) ==
    /\ "close" \in Actors /\ Active
    /\ IF ~Fixed
       THEN /\ status' = kind /\ qDraft' = 0 /\ drafts' \in Discards(qDraft) /\ claimBy' = 0
            /\ req' = Touch(0) /\ asked' = FALSE /\ UNCHANGED <<order, orderLive>>
       ELSE \E o \in RetireOutcomes(qDraft) :
            /\ drafts' = o.ds
            /\ IF o.kind = "paid"
               THEN PaidNow /\ req' = Touch(0) /\ UNCHANGED asked
               ELSE /\ status' = kind /\ claimBy' = 0 /\ req' = Touch(0) /\ asked' = FALSE
                    /\ qDraft' = (IF o.kind = "closed" THEN 0 ELSE qDraft)
                    /\ UNCHANGED <<order, orderLive>>
    /\ UNCHANGED <<rev, live, missing, handoff, claimFresh, pending, staffVars, audience, terms, proposalRev, reoffered, flags>>

\* linkQuoteOrder: offered whenever the quote has no order, whatever its status. Before the fix: sets
\* ordered and the order, and leaves the draft as it is. Fixed: the checkout is closed first; if its
\* draft was paid, the quote is ordered with that one and the link is refused; if Shopify couldn't
\* close it, the link is refused.
LinksOrder ==
    /\ "close" \in Actors /\ order = "none" /\ status # "deleted"
    /\ IF ~Fixed
       THEN /\ status' = "ordered" /\ order' = "manual" /\ orderLive' = TRUE /\ claimBy' = 0
            /\ UNCHANGED <<qDraft, drafts>>
       ELSE \E o \in RetireOutcomes(qDraft) :
            /\ o.kind # "failed" /\ drafts' = o.ds
            /\ IF o.kind = "closed"
               THEN status' = "ordered" /\ order' = "manual" /\ orderLive' = TRUE /\ claimBy' = 0 /\ qDraft' = 0
               ELSE PaidNow
    /\ req' = Touch(0)
    /\ UNCHANGED <<rev, live, missing, handoff, claimFresh, pending, staffVars, others, flags>>

\* Fixed: Close old checkout (closeOldCheckout) on a closed quote still pointing at a draft.
StaffClosesOld ==
    /\ Fixed /\ "close" \in Actors /\ qDraft # 0 /\ status \in {"lost", "cancelled"}
    /\ \E o \in RetireOutcomes(qDraft) :
         /\ o.kind # "failed" /\ drafts' = o.ds
         /\ IF o.kind = "closed" THEN qDraft' = 0 /\ UNCHANGED <<status, claimBy, order, orderLive>> ELSE PaidNow
    /\ req' = Touch(0)
    /\ UNCHANGED <<rev, live, missing, handoff, claimFresh, pending, staffVars, others, flags>>

\* Fixed: closeEndedCheckouts, after a page or link's response or from the daily cron: an active
\* quote whose offer ended has its draft closed (or, paid, is ordered).
SweepsEnded ==
    /\ Fixed /\ Active /\ ~live /\ qDraft # 0
    /\ \E o \in RetireOutcomes(qDraft) :
         /\ o.kind # "failed" /\ drafts' = o.ds
         /\ IF o.kind = "closed" THEN qDraft' = 0 /\ status' = "open" /\ claimBy' = 0 /\ UNCHANGED <<order, orderLive>> ELSE PaidNow
    /\ req' = Touch(0)
    /\ UNCHANGED <<rev, live, missing, handoff, claimFresh, pending, staffVars, others, flags>>

\* reopenQuote reads the quote (lost or cancelled), then writes status open: before the fix with no
\* condition; Fixed, only while it is still lost or cancelled with no order.
ReopenReads ==
    /\ "close" \in Actors /\ ~reopening /\ status \in {"lost", "cancelled"}
    /\ reopening' = TRUE
    /\ UNCHANGED <<quote, shop, overrideStored, pricedWith, ov, others, req, flags>>
ReopenWrites ==
    /\ reopening /\ reopening' = FALSE
    /\ IF ~Fixed \/ (status \in {"lost", "cancelled"} /\ order = "none")
       THEN status' = "open" /\ req' = Touch(0)
       ELSE UNCHANGED <<status, req>>
    /\ UNCHANGED <<rev, live, missing, handoff, qDraft, claimBy, claimFresh, shop, overrideStored, pricedWith, ov, others, flags>>

\* overrideQuotePrice. Before the fix: reads the quote, writes price_override with no condition (and
\* no updated_at), then repriceQuote with that override, which needs the revision and draft it read;
\* if that fails, price_override is written back to what it read, again with no condition. Fixed:
\* reads the quote, then repriceQuote saves the override in its own conditional update (the
\* revision it read), and nothing is written back.
OverrideWrites(s) ==
    /\ "override" \in Actors /\ ov[s].pc = "idle" /\ Active /\ rev < MaxRev
    /\ ov' = [ov EXCEPT ![s] = [pc |-> "written", rev |-> rev, draft |-> qDraft, prev |-> overrideStored]]
    /\ overrideStored' = (IF Fixed THEN overrideStored ELSE s)
    /\ UNCHANGED <<quote, shop, pricedWith, reopening, others, req, flags>>
OverrideReprices(s) ==
    /\ ov[s].pc = "written"
    /\ ov' = [ov EXCEPT ![s] = IdleOv]
    /\ IF rev = ov[s].rev /\ Active /\ (Fixed \/ qDraft = ov[s].draft)
       THEN Reprices(s, TRUE, IF Fixed THEN s ELSE overrideStored) /\ asked' = FALSE /\ UNCHANGED <<reoffered, linkChanged>>
       ELSE /\ overrideStored' = (IF Fixed THEN overrideStored ELSE ov[s].prev)
            /\ UNCHANGED <<quote, shop, pricedWith, reopening, others, req, flags>>

\* ---------------------------------------------------------------- Shopify
\* The buyer pays a draft's invoice: any live draft whose link they were given.
Pays(d) ==
    /\ "pay" \in Actors /\ Payable(d)
    /\ drafts' = [drafts EXCEPT ![d].st = "paid"]
    /\ pending' = pending \cup {d}
    /\ paidClosed' = (paidClosed \/ status \in {"lost", "cancelled"})
    /\ paidTwice' = (paidTwice \/ status = "ordered" \/ \E e \in Drafts : drafts[e].st = "paid")
    /\ paidOld' = (paidOld \/ (Active /\ d # qDraft))
    /\ paidExpired' = (paidExpired \/ (Active /\ d = qDraft /\ ~live))
    /\ paidDeleted' = (paidDeleted \/ status = "deleted")
    /\ UNCHANGED <<quote, order, orderLive, staffVars, others, req, orderUnheard, linkChanged>>

\* The order reaches shopify_orders and link_quote_order runs: a quote with no order is marked
\* ordered whatever its status; a quote that has one gets a duplicate_order line instead; a
\* deleted quote isn't there to mark.
OrderArrives(d) ==
    /\ d \in pending
    /\ pending' = pending \ {d}
    /\ IF order = "none" /\ status # "deleted"
       THEN /\ status' = "ordered" /\ order' = "draft" /\ orderLive' = TRUE /\ claimBy' = 0
            /\ req' = Touch(0)
       ELSE UNCHANGED <<status, order, orderLive, claimBy, req>>
    /\ UNCHANGED <<rev, live, missing, handoff, qDraft, claimFresh, drafts, staffVars, others, flags>>

\* The quote's order is cancelled or deleted in Shopify. Before the fix the copy recorded it and the
\* trigger skipped it. Fixed (038): the quote is cancelled and its order cleared (staff can reopen it
\* to sell again). The model has one order: cancelling it refunds the payments behind it, and an
\* order still on its way arrives cancelled (the trigger then only cancels), so pending empties.
OrderGone ==
    /\ "pay" \in Actors /\ order # "none" /\ orderLive
    /\ IF Fixed
       THEN /\ status' = "cancelled" /\ order' = "none" /\ orderLive' = FALSE /\ req' = Touch(0)
            /\ drafts' = [d \in Drafts |-> IF drafts[d].st = "paid" THEN [drafts[d] EXCEPT !.st = "refunded"] ELSE drafts[d]]
            /\ pending' = {}
            \* The paid draft's columns are cleared too: a reopened quote starts a new checkout.
            /\ qDraft' = 0
       ELSE /\ orderLive' = FALSE /\ UNCHANGED <<status, order, req, drafts, pending, qDraft>>
    /\ UNCHANGED <<rev, live, missing, handoff, claimBy, claimFresh, staffVars, others, flags>>

\* ---------------------------------------------------------------- staff edits (2026-12-08)
\* Edit before checkout (updateStaffQuote, src/lib/quotes/staff-edit.ts): staff change a quote that
\* isn't paid, from the staff builder. Only the code after the fixes has it.
\*   - The buyer's details (name, email, phone, company) through updateBuyerInfo: an open checkout
\*     is closed in Shopify first (paid: the quote is ordered; Shopify can't: nothing is saved),
\*     and what's missing is worked out again, so a phone taken out may be needed again (m). A
\*     specialist request stays with staff.
\*   - The roof, ship-to, notes or staff price through repriceQuote with the changes, by staff
\*     (live offer or not): a new revision priced with the staff price v it saves in the same
\*     update (none, the one stored, or staff s's), the draft closed first.
\* The code refuses a contractor's own portal quote (source 'portal'), which the model's one quote
\* doesn't tell apart, so it allows more than the code. Send and Resend afterwards are StaffChecksOut.
StaffEditsDetails ==
    /\ Fixed /\ "staffedit" \in Actors
    /\ \E m \in BOOLEAN : ChangesDetails(m)
    /\ UNCHANGED linkChanged
StaffEditsQuote ==
    /\ Fixed /\ "staffedit" \in Actors
    /\ \E m \in BOOLEAN, v \in {overrideStored, "none"} \cup Staff : RepricesWith(v, TRUE, v, m)
    /\ asked' = FALSE
    /\ UNCHANGED <<ov, reoffered, linkChanged>>

Next ==
    \/ \E r \in Reqs :
         \/ BuyerChecksOut(r) \/ ContractorChecksOut(r) \/ StaffChecksOut(r)
         \/ ShopifyMakesDraft(r) \/ ShopifyRefuses(r)
         \/ FinishesCreated(r) \/ FinishesFailed(r) \/ RequestStops(r)
    \/ OfferEnds \/ ClaimGoesStale
    \/ RefreshOnLink \/ ContractorRefreshes \/ ContractorEdits \/ StaffReprices \/ CronReoffers
    \/ StaffEditsDetails \/ StaffEditsQuote
    \/ FillsInOnLink \/ ContractorFillsIn \/ AsksForSpecialist
    \/ ContractorOrdersOnTerms \/ ContractorOrderRefused \/ ContractorRedecides \/ TermsChange \/ SavesProposal \/ ContractorDeletes
    \/ \E k \in {"lost", "cancelled"} : Closes(k)
    \/ LinksOrder \/ ReopenReads \/ ReopenWrites \/ StaffClosesOld \/ SweepsEnded \/ StaffDeletes
    \/ \E s \in Staff : OverrideWrites(s) \/ OverrideReprices(s)
    \/ \E d \in Drafts : Pays(d) \/ OrderArrives(d)
    \/ OrderGone

Spec == Init /\ [][Next]_vars

\* ---------------------------------------------------------------- rules
\* Paying. checkout.ts: "A draft is closed ... whenever the quote it was made from stops being
\* what the buyer would pay for: a new revision, cancelled or lost, or new buyer details";
\* admin-actions.ts close(): "so the invoice link can't be paid"; checkoutBlocker: "These prices
\* have expired. Refresh them first."; create.ts: "A quote's price is a live offer".
\* After a quote is marked lost or cancelled, its invoice can't be paid.
ClosedQuotesCantBePaid == ~paidClosed
\* While a quote is open or at checkout, only its current invoice can be paid (not one from an
\* older revision or older buyer details).
OldInvoicesCantBePaid == ~paidOld
\* A quote is paid for once: after one of its invoices is paid, or once it has its order, no other
\* invoice of it can be paid (link_quote_order logs a second order as "Check whether the buyer paid twice").
PaidOnce == ~paidTwice
\* A quote's price can only be paid while its offer is live.
EndedOffersCantBePaid == ~paidExpired
\* A quote has at most one invoice the buyer can pay (checkout.ts: "Two clicks at once can't make
\* two drafts", "One draft per revision").
OneInvoiceAtATime == Cardinality({d \in Drafts : Payable(d)}) <= 1
\* After a quote is deleted (a contractor's Delete quote, or staff's), none of its invoices can be
\* paid (deletePortalQuote, deleteQuoteAsStaff: "Its checkout is closed in Shopify first, so no
\* invoice for it can be paid once it's gone").
DeletedQuotesCantBePaid == ~paidDeleted

\* Staff. A quote handed to staff with no invoice out shows in Admin > Quotes > Needs staff
\* (status open, handoff set; data.ts). checkout.ts: "When Shopify fails, the quote goes to staff
\* (handoff no_access)". Checked when no checkout request is in flight.
\* What Admin > Quotes > Needs staff lists. Before the fix: status open with a handoff. Fixed
\* (data.ts NEEDS_STAFF): open or at checkout with a handoff and no invoice out, a specialist request,
\* or a draft that couldn't be closed. Fixed, the first clause is the rule's own condition, so the
\* rule holds by construction there: it records that the filter covers it. Whether PostgREST reads
\* the filter as written is checked by no model or replay here (the replay's fake parses it).
NeedsStaffList ==
    IF Fixed THEN (Active /\ handoff # "none" /\ ~InvoiceOut) \/ (Active /\ handoff = "specialist")
    ELSE status = "open" /\ handoff # "none"
HandedOffQuotesAreListed == (Quiet /\ Active /\ handoff # "none" /\ ~InvoiceOut) => NeedsStaffList
\* A staff price override isn't lost: once no override is in progress, the stored override is the
\* one the current price was made with (repriceQuote "Keeps any staff override").
OverrideKept == (\A s \in Staff : ov[s].pc = "idle") => overrideStored = pricedWith
\* A quote with an order stays ordered (reopenQuote: "Only a lost or cancelled quote can be reopened.").
OrderedStaysOrdered == order # "none" => status = "ordered"

\* Contractors. placePortalOrder: "a contractor on payment terms has Crazy Seal invoice them (staff
\* are told); everyone else gets the Shopify checkout". Place order is never answered with an
\* invoice promise nobody was told about.
PlaceOrderIsHeard == ~orderUnheard
\* The checkout route: "its link (resent or forwarded) must not be a way around" the portal's
\* permissions. Nothing through the public link changes a contractor's quote (the portal needs
\* quotes.create to refresh it, fill in its details or ask for staff, and orders.create to order).
LinkIsNoWayAroundThePortal == ~linkChanged
\* savePortalProposal: "so the saved total is the one the printable proposal shows". Since
\* 2026-12-05 the proposal saves the lines it priced (proposal.materials) and the printable proposal
\* prints from them (proposalMaterials), so it prints the revision it was saved on, whatever the
\* quote's revision is now. (Before, it printed from the quote's current lines: proposalRev = rev.)
PrintedFrom == proposalRev
SavedProposalMatchesPrint == proposalRev = 0 \/ PrintedFrom = proposalRev

\* Questions: rules the code doesn't promise (questions.cfg).
\* A quote marked ordered has an order that hasn't been cancelled or deleted.
OrderedMeansAnOrderStands == status = "ordered" => orderLive
\* Once the buyer asks for a specialist, the quote stays with staff until staff act on it.
SpecialistRequestsStayWithStaff == (asked /\ Active) => handoff # "none"

\* Model check, not a rule: a checkout request nothing has written over still holds its claim.
UntouchedClaimHolds ==
    \A r \in Reqs : (InFlight(r) /\ ~req[r].touched) => (status = "checkout" /\ claimBy = r /\ qDraft = 0 /\ rev = req[r].rev)
====
