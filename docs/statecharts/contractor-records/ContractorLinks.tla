---- MODULE ContractorLinks ----
\* Which Shopify customers are a contractor's (contractors.shopify_customer_ids), and what the
\* contractor portal then does with their orders. Part of the contractor-records model; the rows,
\* fields and page addresses are in ContractorRecords.tla.
\*
\* Code this model describes (uncommitted working tree on chore/nextjs-security-patch, 2026-12-05):
\*   src/lib/contractors/shopify-sync.ts         syncShopifyContractors: reads every contractor
\*                                               (with its unlinked_customer_ids) and customer,
\*                                               plans the links (planShopifySync), then for each
\*                                               contractor reads its current shopify_customer_ids
\*                                               and writes them back with the planned ones added
\*   src/lib/contractors/shopify-match.ts        the plan: an unlinked customer goes to the
\*                                               contractor with its email, else its 10-digit phone,
\*                                               else its company in a state the contractor covers,
\*                                               else (Shopify dealers) its name there; never to a
\*                                               contractor whose unlinked_customer_ids has it
\*   src/lib/portal/admin/contractor-actions.ts  linkContractorCustomer and unlinkContractorCustomer:
\*                                               each reads the contractor's two lists, then writes
\*                                               both back changed
\*   src/lib/contractor/orders.ts                contractorCustomerIds: the linked customers' orders
\*                                               are the contractor's: its portal's Orders page, its
\*                                               order count for the 26+/51+ discount
\*                                               (src/lib/pricing/order-count.ts), and the order
\*                                               numbers its warranty registrations may name
\*                                               (src/app/api/portal/warranty/register/route.ts)
\*
\* Abstractions: one contractor, C. Customer x has C's email and is already linked to C (an earlier
\* sync, or an admin). Customer z only shares C's phone (or its company and state): the sync would
\* link it by that weaker match. The sync runs at most MaxSyncs times, one run at a time; each of
\* the Admins (browser tabs) has at most one link or unlink between its read and its write.
EXTENDS Naturals, FiniteSets

\* Atomic = TRUE is the fix of 2026-12-05 (040_contractor_records_guards.sql): Link, Unlink and the
\* sync's links are each one update in the database, made against C's lists as they are then
\* (contractor_link_customer, contractor_unlink_customer, contractor_add_customers, which skips
\* customers on the unlinked list). Weak matches (z) were left as they are on purpose.
CONSTANTS Admins, MaxSyncs, Atomic

Customers == {"x", "z"}
\* Matched to C by phone, company or name only (shopify-match.ts tiers 2 to 4).
Weak == {"z"}

VARIABLES
    links,           \* C's shopify_customer_ids
    unlinked,        \* C's unlinked_customer_ids
    syncs,           \* sync runs started
    syncPc,          \* the sync run: "idle", "planned" (snapshot read, plan made) or "read" (C's links read)
    plan,            \* the customers the plan links to C
    syncRead,        \* C's links as the sync read them just before its write
    adminPc,         \* adminPc[a]: "idle", "link" or "unlink" (read, not yet written)
    adminCust,       \* adminCust[a]: the customer
    adminLinks,      \* adminLinks[a]: C's links as that admin read them
    adminUnlinked,   \* adminUnlinked[a]: C's unlinked list as that admin read it
    unlinkedByAdmin, \* customers an admin unlinked from C and no admin has linked again since
    weakLinked       \* customers on C through a weak match only (no admin has linked them)

vars == <<links, unlinked, syncs, syncPc, plan, syncRead, adminPc, adminCust, adminLinks, adminUnlinked, unlinkedByAdmin, weakLinked>>
adminVars == <<adminPc, adminCust, adminLinks, adminUnlinked>>

Init ==
    /\ links = {"x"}
    /\ unlinked = {}
    /\ syncs = 0
    /\ syncPc = "idle"
    /\ plan = {}
    /\ syncRead = {}
    /\ adminPc = [a \in Admins |-> "idle"]
    /\ adminCust = [a \in Admins |-> "x"]
    /\ adminLinks = [a \in Admins |-> {}]
    /\ adminUnlinked = [a \in Admins |-> {}]
    /\ unlinkedByAdmin = {}
    /\ weakLinked = {}

\* The sync reads every contractor and customer, and plans: each customer linked to no one, and not
\* on C's unlinked list, goes to C (x by email, z by the weaker match).
SyncPlans ==
    /\ syncPc = "idle"
    /\ syncs < MaxSyncs
    /\ syncs' = syncs + 1
    /\ plan' = {c \in Customers : c \notin links /\ c \notin unlinked}
    /\ syncPc' = "planned"
    /\ UNCHANGED <<links, unlinked, syncRead, unlinkedByAdmin, weakLinked>>
    /\ UNCHANGED adminVars

\* For C, if the plan adds anyone: read C's shopify_customer_ids now (shopify-sync.ts, the read
\* before the update). A run that adds no one to C is over.
SyncReads ==
    /\ syncPc = "planned"
    /\ ~Atomic
    /\ IF plan = {}
       THEN /\ syncPc' = "idle"
            /\ UNCHANGED syncRead
       ELSE /\ syncPc' = "read"
            /\ syncRead' = links
    /\ UNCHANGED <<links, unlinked, syncs, plan, unlinkedByAdmin, weakLinked>>
    /\ UNCHANGED adminVars

\* ... and write what it read plus the planned customers. It never writes unlinked_customer_ids.
SyncWrites ==
    /\ syncPc = IF Atomic THEN "planned" ELSE "read"
    \* Atomic: added to C's links as they are now, skipping C's unlinked list as it is now.
    /\ links' = IF Atomic THEN links \cup (plan \ unlinked) ELSE syncRead \cup plan
    /\ weakLinked' = (weakLinked \cup (plan \cap Weak)) \cap links'
    /\ syncPc' = "idle"
    /\ plan' = {}
    /\ syncRead' = {}
    /\ UNCHANGED <<unlinked, syncs, unlinkedByAdmin>>
    /\ UNCHANGED adminVars

\* An admin presses Unlink (a customer on C) or Link (a customer's email) on C's page: the action
\* reads C's two lists ...
AdminStarts(a, op, c) ==
    /\ adminPc[a] = "idle"
    /\ op = "unlink" => c \in links
    /\ op = "link" => c \notin links
    /\ adminPc' = [adminPc EXCEPT ![a] = op]
    /\ adminCust' = [adminCust EXCEPT ![a] = c]
    /\ adminLinks' = [adminLinks EXCEPT ![a] = links]
    /\ adminUnlinked' = [adminUnlinked EXCEPT ![a] = unlinked]
    /\ UNCHANGED <<links, unlinked, syncs, syncPc, plan, syncRead, unlinkedByAdmin, weakLinked>>

\* ... and writes both back: Unlink drops the customer from the links and adds it to the unlinked
\* list; Link does the opposite.
AdminFinishes(a) ==
    LET c == adminCust[a] IN
    /\ adminPc[a] # "idle"
    \* Atomic: against C's lists as they are now, not as the tab read them.
    /\ LET L == IF Atomic THEN links ELSE adminLinks[a]
           U == IF Atomic THEN unlinked ELSE adminUnlinked[a]
       IN IF adminPc[a] = "unlink"
       THEN /\ links' = L \ {c}
            /\ unlinked' = U \cup {c}
            /\ unlinkedByAdmin' = unlinkedByAdmin \cup {c}
       ELSE /\ links' = L \cup {c}
            /\ unlinked' = U \ {c}
            /\ unlinkedByAdmin' = unlinkedByAdmin \ {c}
    /\ weakLinked' = (weakLinked \ {c}) \cap links'
    /\ adminPc' = [adminPc EXCEPT ![a] = "idle"]
    /\ adminLinks' = [adminLinks EXCEPT ![a] = {}]
    /\ adminUnlinked' = [adminUnlinked EXCEPT ![a] = {}]
    /\ UNCHANGED <<syncs, syncPc, plan, syncRead, adminCust>>

Done ==
    /\ syncPc = "idle"
    /\ \A a \in Admins : adminPc[a] = "idle"
    /\ UNCHANGED vars

Next ==
    \/ SyncPlans
    \/ SyncReads
    \/ SyncWrites
    \/ \E a \in Admins, op \in {"link", "unlink"}, c \in Customers : AdminStarts(a, op, c)
    \/ \E a \in Admins : AdminFinishes(a)
    \/ Done

Spec == Init /\ [][Next]_vars

\* Rules
\* A contractor never gets back a customer an admin unlinked from them (shopify-match.ts).
UnlinkedStaysUnlinked == unlinkedByAdmin \cap links = {}
\* A contractor's portal shows, counts toward its discount, and takes warranty registrations on only
\* the orders of customers proved to be its own: its email, or a link an admin made. Weaker matches
\* are never enough to hand someone a company (link.ts) or a customer's orders (orders.ts).
OrdersShownAreTheirs == weakLinked \cap links = {}
====
