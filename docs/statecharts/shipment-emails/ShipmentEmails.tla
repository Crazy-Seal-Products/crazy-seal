---- MODULE ShipmentEmails ----
\* The "your order is on its way" email (src/lib/orders/shipment-email.ts, migration 062): one order,
\* its Shopify fulfillments (Thermo makes one per box), and everything that reads the order and
\* queues the email: each Shopify webhook delivery (orders/*, fulfillments/*, fulfillment_events/*,
\* and Shopify's retries and duplicates of them), and the admin refresh from Shopify. They all end in
\* queueShipmentEmails with the order as they read it.
\*
\* Code this model describes (bc78356d, 2026-12-14):
\*   src/app/api/shopify/webhooks/route.ts  emailAboutShipments: reads the order from Shopify, waits
\*                                          for the burst of boxes to settle, reads it again (or, if
\*                                          that read fails, keeps the first one), then queues
\*   src/lib/portal/admin/refresh.ts        the refresh: each order Shopify changed, as it read it
\*   src/lib/orders/shipment-email.ts       shipmentEmailPlan (which boxes could be in an email:
\*                                          live, with a tracking number, shipped since
\*                                          SHIPMENT_EMAILS_FROM and in the last three days);
\*                                          queueShipmentEmails: covered() reads which boxes were
\*                                          already in an email, leaves out those and any box whose
\*                                          tracking number the customer already has ("told"), then
\*                                          calls order_shipment_notice; on "taken" it looks again
\*                                          (three tries in all) with the same copy of the order
\*   supabase/migrations/062_order_shipment_notices.sql
\*                                          order_shipment_notice: under a per-order lock, refuses
\*                                          ("taken") when any of the boxes it is given is claimed;
\*                                          otherwise queues the email (outbox, its key the first
\*                                          box's id) and claims every box it was given, in one
\*                                          transaction
\*
\* Fixed = FALSE is the code at bc78356d. Fixed = TRUE adds this check's fix: the boxes claimed
\* with an email are the fresh boxes and every other fulfillment in the same copy of the order that
\* shares a tracking number with one of them and isn't claimed yet (a cancelled one too). Then two
\* readers whose copies of the order differ (one from before a box was voided and made again with
\* the same number, one from after) always ask to claim a box in common, so the lock and "taken"
\* keep it to one email.
\*
\* Abstractions: one order; each fulfillment has at most one tracking number. Time is left out: any
\* reader may read the order at any moment and go on (the settle wait and the three-day window only
\* make a reader stop sooner, which removes paths). So a break here can need timing the settle wait
\* makes rare; the skill says what it takes. covered()'s two reads (notices and outbox keys) are one
\* step: the database function checks the boxes again anyway. Before 062 (one email per box, kept to
\* one by the outbox's key) is left out: tests/orders/shipment-email.test.mjs covers it. The
\* outbox's own delivery (at least once: a server that stops after Gmail took a message but before
\* the row is marked sent sends it again) is outside the model.
EXTENDS Naturals, FiniteSets

CONSTANTS
    Fixed,      \* FALSE: the code at bc78356d; TRUE: with the twin-claim fix
    FromSet,    \* SHIPMENT_EMAILS_FROM is set to a date
    Old,        \* fulfillments shipped before SHIPMENT_EMAILS_FROM or more than three days ago
    Scenario,   \* what happens in Shopify (Events below): "remake", "split" or "tracking"
    Readers     \* webhook deliveries and refreshes, each reading the order once

\* What happens in Shopify, each at most once and in any order the rules below allow:
\* <<"ship", f, n>> (f is made with tracking number n, or "none": no tracking yet),
\* <<"track", f, n>> (f's tracking number becomes n), <<"void", f, "none">> (f is cancelled).
Events ==
    CASE Scenario = "remake" ->
           \* Box F1 ships with T; Thermo voids it and makes the same box again as F3, same number.
           \* Another box, F2, ships with U.
           {<<"ship", "F1", "T">>, <<"void", "F1", "none">>, <<"ship", "F3", "T">>, <<"ship", "F2", "U">>}
      [] Scenario = "split" ->
           \* Shopify splits one box into two fulfillments with one number (F1, F2: T); F3 ships with U.
           {<<"ship", "F1", "T">>, <<"ship", "F2", "T">>, <<"ship", "F3", "U">>}
      [] Scenario = "tracking" ->
           \* F1 ships with no tracking yet, then gets T, then its number is changed to U; F2 ships with V.
           {<<"ship", "F1", "none">>, <<"track", "F1", "T">>, <<"track", "F1", "U">>, <<"ship", "F2", "V">>}

Fuls == {e[2] : e \in Events}
Nums == {e[3] : e \in Events} \ {"none"}
Rank(f) == CASE f = "F1" -> 1 [] f = "F2" -> 2 [] f = "F3" -> 3 [] OTHER -> 4
\* The first box of a set: the outbox key of its email (shipmentEmailKey(boxes[0].id)).
First(S) == CHOOSE f \in S : \A g \in S : Rank(f) <= Rank(g)

VARIABLES
    fl,         \* fl[f]: fulfillment f in Shopify: [st: "none" (not made yet), "live", "void"; n: number or "none"]
    happened,   \* the Events that have happened
    rd,         \* rd[x]: reader x: [pc, snap (its copy of fl), tries, fresh, claim]
    claimed,    \* order_shipment_notices: the fulfillments claimed
    claimN,     \* claimN[f]: the tracking number f had in the copy that claimed it
    keys,       \* the outbox's dedupe keys of shipment emails (by first box)
    sentF,      \* sentF[f]: emails queued about fulfillment f
    sentN,      \* sentN[n]: emails queued that give tracking number n
    renumbered  \* tracking numbers a box got after it was claimed (the code means to send nothing for them)

vars == <<fl, happened, rd, claimed, claimN, keys, sentF, sentN, renumbered>>

NoFul == [st |-> "none", n |-> "none"]
Idle == [pc |-> "idle", snap |-> [f \in Fuls |-> NoFul], tries |-> 0, fresh |-> {}, claim |-> {}]

Init ==
    /\ fl = [f \in Fuls |-> NoFul]
    /\ happened = {}
    /\ rd = [x \in Readers |-> Idle]
    /\ claimed = {}
    /\ claimN = [f \in Fuls |-> "none"]
    /\ keys = {}
    /\ sentF = [f \in Fuls |-> 0]
    /\ sentN = [n \in Nums |-> 0]
    /\ renumbered = {}

----
\* Shopify. Each event at most once; a fulfillment is made once, and only a live one is voided or
\* gets a tracking number.
Shopify(e) ==
    /\ e \in Events \ happened
    /\ LET f == e[2]
           n == e[3]
       IN CASE e[1] = "ship"  -> /\ fl[f].st = "none"
                                 /\ fl' = [fl EXCEPT ![f] = [st |-> "live", n |-> n]]
                                 /\ UNCHANGED renumbered
            [] e[1] = "track" -> /\ fl[f].st = "live" /\ fl[f].n # n
                                 /\ fl' = [fl EXCEPT ![f].n = n]
                                 /\ renumbered' = IF f \in claimed THEN renumbered \cup {n} ELSE renumbered
            [] e[1] = "void"  -> /\ fl[f].st = "live"
                                 /\ fl' = [fl EXCEPT ![f].st = "void"]
                                 /\ UNCHANGED renumbered
    /\ happened' = happened \cup {e}
    /\ UNCHANGED <<rd, claimed, claimN, keys, sentF, sentN>>

----
\* shipmentEmailPlan: the boxes that could be in an email (null: nothing to do, nothing read).
Ready(snap) == IF ~FromSet THEN {}
               ELSE {f \in Fuls : snap[f].st = "live" /\ snap[f].n # "none" /\ f \notin Old}

\* A webhook delivery or a refresh reads the order (fetchAndUpsertOrder, or a page of the refresh).
Reads(x) ==
    /\ rd[x].pc = "idle"
    /\ rd' = [rd EXCEPT ![x] = [Idle EXCEPT !.pc = IF Ready(fl) = {} THEN "done" ELSE "covered", !.snap = fl]]
    /\ UNCHANGED <<fl, happened, claimed, claimN, keys, sentF, sentN, renumbered>>

\* covered(): the boxes already in an email (order_shipment_notices, and outbox keys). Then:
\* told = the tracking numbers of every fulfillment in this copy that is covered, cancelled ones
\* too; fresh = ready boxes not covered and whose number isn't told.
Covered(x) ==
    /\ rd[x].pc = "covered"
    /\ LET snap == rd[x].snap
           done == claimed \cup keys
           told == {snap[g].n : g \in {h \in Fuls : snap[h].st # "none" /\ h \in done}} \ {"none"}
           fresh == {f \in Ready(snap) : f \notin done /\ snap[f].n \notin told}
           nums == {snap[f].n : f \in fresh}
           \* Fixed: also claim this copy's other fulfillments with the same number, not covered yet.
           twins == {g \in Fuls : snap[g].st # "none" /\ snap[g].n \in nums /\ g \notin done}
       IN rd' = [rd EXCEPT ![x].pc = IF fresh = {} THEN "done" ELSE "rpc",
                           ![x].fresh = fresh,
                           ![x].claim = IF Fixed THEN fresh \cup twins ELSE fresh]
    /\ UNCHANGED <<fl, happened, claimed, claimN, keys, sentF, sentN, renumbered>>

\* order_shipment_notice, whole, under the order's lock.
Notice(x) ==
    /\ rd[x].pc = "rpc"
    /\ LET r == rd[x]
           key == First(r.fresh)
       IN IF r.claim \cap claimed # {}
          THEN \* "taken": look again with the same copy, three tries in all.
               /\ rd' = [rd EXCEPT ![x].pc = IF r.tries + 1 < 3 THEN "covered" ELSE "done",
                                   ![x].tries = r.tries + 1]
               /\ UNCHANGED <<claimed, claimN, keys, sentF, sentN>>
          ELSE /\ claimed' = claimed \cup r.claim
               /\ claimN' = [f \in Fuls |-> IF f \in r.claim THEN r.snap[f].n ELSE claimN[f]]
               /\ IF key \in keys
                  THEN \* "duplicate": an email with this key already went; the boxes are claimed.
                       UNCHANGED <<keys, sentF, sentN>>
                  ELSE /\ keys' = keys \cup {key}
                       /\ sentF' = [f \in Fuls |-> IF f \in r.fresh THEN sentF[f] + 1 ELSE sentF[f]]
                       /\ sentN' = [n \in Nums |-> IF \E f \in r.fresh : r.snap[f].n = n THEN sentN[n] + 1 ELSE sentN[n]]
               /\ rd' = [rd EXCEPT ![x].pc = "done"]
    /\ UNCHANGED <<fl, happened, renumbered>>

\* Nothing left to happen: the readers are done (or never read) and Shopify has nothing more to do.
Finished ==
    /\ \A x \in Readers : rd[x].pc \in {"idle", "done"}
    /\ ~\E e \in Events : ENABLED Shopify(e)
    /\ UNCHANGED vars

Next ==
    \/ \E e \in Events : Shopify(e)
    \/ \E x \in Readers : Reads(x) \/ Covered(x) \/ Notice(x)
    \/ Finished

Spec == Init /\ [][Next]_vars

----
\* Rules.

\* 062: "never two for the same box": a fulfillment is in at most one email.
OnePerShipment == \A f \in Fuls : sentF[f] <= 1

\* Boxes are counted by tracking number (shipments.ts boxesOf). shipment-email.ts: "a fulfillment
\* Shopify split off a box already emailed about adds nothing new", and "a box voided and made
\* again with the same number is already told": a tracking number is in at most one email.
OnePerTrackingNumber == \A n \in Nums : sentN[n] <= 1

\* Off until SHIPMENT_EMAILS_FROM is set; never about a box shipped before it or more than three
\* days ago, or one with no tracking number.
OnlyWhenSwitchedOn == \A f \in Fuls : sentF[f] > 0 => (FromSet /\ f \notin Old)

\* A box claimed with no email ("duplicate") would never be told: every claimed box's number is in
\* an email.
NoBoxClaimedUntold == \A f \in claimed : claimN[f] # "none" => sentN[claimN[f]] > 0

\* A new tracking number on a box already emailed about sends nothing ("once per box").
NewNumberSendsNothing == \A n \in renumbered : sentN[n] = 0
====
