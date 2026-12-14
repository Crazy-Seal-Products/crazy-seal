---- MODULE CurtisCards ----
\* Crazy Curtis's confirm cards, and what the contractor portal's Curtis sends to the Crazy Seal team.
\*
\* Curtis never does a write because the model asked: the write tool saves a card (agent_actions,
\* status 'proposed'), the chat shows it, and only a press of its button (or, in Curtis Live, a yes
\* the person says after the card was on screen) runs it. This model checks what can happen when
\* presses, cancels, expiry, spoken yeses and their resends, and the account's own state interleave.
\*
\* Flow = "portal": a contractor's cards in the portal (agent 'curtis-dealer', open_support_request).
\*   Pressing Send request runs POST /api/portal/curtis/actions/<id> (the account read fresh from
\*   getViewerState, the card in the account's own Curtis chat), then decideAction: the card's email
\*   must be the account's, then claimAction takes it from 'proposed' to 'running' in one conditional
\*   write, then the tool's execute: createTicket (the ticket, its first message and the email to
\*   the team), then linkAttachments (reads which photos are already on a ticket, inserts the rest),
\*   then finishAction marks the card 'done' or 'failed'. Staff in View as of the account press
\*   through the same route as the account (the same email); the New contractor demo's login (Demo)
\*   is only ever used through View as, and its execute refuses (DEMO_REFUSAL).
\* Flow = "live": Curtis Live's cards for a staff member (agent 'curtis-live', a quote to send or a
\*   ticket to file), pressed through POST /api/admin/curtis/actions/<id>, or by a spoken yes:
\*   confirm_send / confirm_ticket read the chat's waiting cards (waitingActions: exactly one,
\*   proposed and unexpired), check that card was on screen before the words began (voice.cardsSeen),
\*   then press it through decideAction. A hand-off's words can be sent again (HandOffs resend once),
\*   which is what the voice client does with kept words, and what a dropped response can cause.
\*
\* Two more parts, each on only when its constant is non-empty:
\* Readers / Replies: a request with a staff reply, opened by the account (Curtis's
\*   get_support_request, or the Crazy Curtis page's thread) or by staff in View as, while staff
\*   replies land (addTicketReply: the message, then the row: updated_at, last_reply_at, pro_unread).
\*   Opening it clears pro_unread only while updated_at and last_reply_at are still what it read.
\* Turns: messages sent at once by one person, against today's token limit (checkBeforeTurn peeks
\*   the count; the turn's tokens are added after it ran, chargeUsage).
\*
\* Fixed = FALSE is the code at bc78356d (production, 2026-12-14). Fixed = TRUE is this patch's fix:
\* linkAttachments inserts with ON CONFLICT DO NOTHING, so a photo another request already took
\* no longer drops the request's other photos.
\*
\* Abstractions: each request is cut at the awaits that matter: one step for its reads, then one
\* for each write. claimAction's expiry check and its conditional write are one step (they are a
\* few milliseconds apart). The route's checks of the account (email, the chat's owner, the agent)
\* are read at the press's first step; the account can't change email in between. Photos are the
\* card's input.attachments as Confirm merges them (saved with the card, plus the tray's). Tokens
\* are small whole numbers.
EXTENDS Naturals, FiniteSets

CONSTANTS
    Flow,        \* "portal" (a contractor's request cards) or "live" (Curtis Live's cards)
    Cards,       \* the cards in the chat: {"K1"} or {"K1", "K2"}
    Proposers,   \* who a card is proposed to: "acct" (the account's own browser), "viewas" (staff in View as of it)
    Demo,        \* portal: the account is a New contractor demo's login (demo.crazyseal.invalid)
    Pressers,    \* presses of a card's button: "Tab1", "Tab2", "Retry" (the person's own browser),
                 \* "Staff1" (staff in View as of the account), "Other" (another account or staff member),
                 \* "Admin" (portal: a staff member whose staff email is the account's, on the admin route),
                 \* "Portal" (live: a Pro Hub account with the staff member's email, on the portal route)
    HandOffs,    \* live: spoken yeses ("H1", "H2"), each sent at most twice
    Photos,      \* portal: the photos that can go with a request ({"P1", "P2"} or {})
    Readers,     \* who opens the request with a reply: "Acct" (the account), "Staff" (staff in View as)
    Replies,     \* how many staff replies can land
    Turns,       \* messages sent at once ("T1", "T2", ...)
    TokenLimit,  \* today's token limit, in turns' worth of small units
    TurnTokens,  \* one turn's tokens
    Fixed        \* this patch's fix (FALSE: the code at bc78356d)

None == "none"

\* Who is behind a press, and through which route: the account's own browser ("acct"), staff in View
\* as ("viewas"; the demo is only ever opened that way), someone else ("other"), a staff member with
\* the account's email on the admin route ("admin"), an account with the staff member's email on the
\* portal route ("portal").
Who(p) == CASE p \in {"Tab1", "Tab2", "Retry"} -> IF Demo THEN "viewas" ELSE "acct"
            [] p = "Staff1" -> "viewas"
            [] p = "Other"  -> "other"
            [] p = "Admin"  -> "admin"
            [] p = "Portal" -> "portal"

\* The route's and decideAction's checks, as the press's first step reads them.
\* Portal cards: /api/admin/curtis/actions refuses agent 'curtis-dealer' (route.ts 43); the portal
\* route needs the chat to be this account's (34) and decideAction the card's email (registry.ts 205).
\* Live cards: decideAction's email check refuses another staff member; the portal route refuses any
\* card that isn't 'curtis-dealer' in a dealer Curtis chat.
Accepts(p) == Who(p) \in {"acct", "viewas"}

VARIABLES
    st,        \* st[k]: agent_actions.status: "none" (not proposed yet), "proposed", "running", "done", "failed", "cancelled", "expired"
    by,        \* by[k]: who it was proposed to ("acct", "viewas"); view_as_admin is set for "viewas"
    late,      \* late[k]: its expires_at has passed (30 minutes)
    ph,        \* ph[k]: the photos that go with it (portal)
    shown,     \* shown[k]: the card is on the person's screen (live)
    pr,        \* pr[p]: press p: [pc, k, ok]
    found,     \* found[p]: the photos press p found already on a ticket (linkAttachments' read)
    hs,        \* hs[h]: spoken yes h: [pc, seen (cards on screen before the words began), k, sends]
    runs,      \* runs[k]: how many presses or yeses took card k from 'proposed' to 'running'
    tickets,   \* tickets[k]: support tickets made for card k
    linked,    \* linked[k]: card k's press finished linking its photos
    att,       \* att[x]: the card whose ticket photo x is on (support_attachments.ticket_id), None if none
    crossRun,  \* a card proposed in View as ran for the account itself, or the other way round
    yesRuns,   \* yesRuns[h]: cards a spoken yes's words pressed, over all its sends
    earlyYes,  \* a spoken yes pressed a card that came on screen after its words began
    unread, ver, lastRep, posted, readUpTo, sr, num, rd, viewAsCleared,
               \* the request: pro_unread, updated_at (a version), last_reply_at (the version of the
               \* last reply), staff messages posted, how many of them the account was shown when its
               \* clear landed, each staff reply's step and number, each reader's step and what it read,
               \* and whether a View as clear landed
    used, tn   \* today's tokens counted for the person, and each turn's step

cardVars == <<st, by, late, ph, shown, pr, found, hs, runs, tickets, linked, att, crossRun, yesRuns, earlyYes>>
readVars == <<unread, ver, lastRep, posted, readUpTo, sr, num, rd, viewAsCleared>>
turnVars == <<used, tn>>
vars == <<cardVars, readVars, turnVars>>

Idle == [pc |-> "idle", k |-> None, ok |-> TRUE]
Quiet == [pc |-> "idle", seen |-> {}, k |-> None, sends |-> 0]
RdIdle == [pc |-> "idle", ver |-> 0, last |-> 0, unread |-> FALSE, upTo |-> 0]

Init ==
    /\ st = [k \in Cards |-> "none"]
    /\ by = [k \in Cards |-> None]
    /\ late = [k \in Cards |-> FALSE]
    /\ ph = [k \in Cards |-> {}]
    /\ shown = [k \in Cards |-> FALSE]
    /\ pr = [p \in Pressers |-> Idle]
    /\ found = [p \in Pressers |-> {}]
    /\ hs = [h \in HandOffs |-> Quiet]
    /\ runs = [k \in Cards |-> 0]
    /\ tickets = [k \in Cards |-> 0]
    /\ linked = [k \in Cards |-> FALSE]
    /\ att = [x \in Photos |-> None]
    /\ crossRun = FALSE
    /\ yesRuns = [h \in HandOffs |-> 0]
    /\ earlyYes = FALSE
    \* The request starts with no reply; the account has seen everything.
    /\ unread = FALSE /\ ver = 0 /\ lastRep = 0 /\ posted = 0 /\ readUpTo = 0
    /\ sr = [r \in 1..Replies |-> "idle"]
    /\ num = [r \in 1..Replies |-> 0]
    /\ rd = [r \in Readers |-> RdIdle]
    /\ viewAsCleared = FALSE
    \* The person is one turn's worth under today's limit... less one token.
    /\ used = TokenLimit - 1
    /\ tn = [t \in Turns |-> "idle"]

----
\* ─── Cards ───

\* A write tool's propose, then saveProposal: the card is saved 'proposed' with its exact input.
\* open_support_request keeps the tray's photos signed for this account (readAttachments).
Proposes(k, who) ==
    /\ st[k] = "none"
    /\ who \in Proposers
    /\ \E S \in SUBSET Photos : ph' = [ph EXCEPT ![k] = S]
    /\ st' = [st EXCEPT ![k] = "proposed"]
    /\ by' = [by EXCEPT ![k] = who]
    /\ UNCHANGED <<late, shown, pr, found, hs, runs, tickets, linked, att, crossRun, yesRuns, earlyYes, readVars, turnVars>>

\* The card comes up on the person's screen (CurtisLive.tsx notes when: cardShownAt).
Shows(k) ==
    /\ Flow = "live"
    /\ st[k] # "none" /\ ~shown[k]
    /\ shown' = [shown EXCEPT ![k] = TRUE]
    /\ UNCHANGED <<st, by, late, ph, pr, found, hs, runs, tickets, linked, att, crossRun, yesRuns, earlyYes, readVars, turnVars>>

\* Thirty minutes pass (expires_at).
Expires(k) ==
    /\ st[k] # "none" /\ ~late[k]
    /\ late' = [late EXCEPT ![k] = TRUE]
    /\ UNCHANGED <<st, by, ph, shown, pr, found, hs, runs, tickets, linked, att, crossRun, yesRuns, earlyYes, readVars, turnVars>>

\* Cancel on the card (cancelAction), or Curtis Live retiring a card for a quote that changed
\* (cancelWaitingFor): both filtered on status 'proposed'.
Cancels(k) ==
    /\ st[k] = "proposed"
    /\ st' = [st EXCEPT ![k] = "cancelled"]
    /\ UNCHANGED <<by, late, ph, shown, pr, found, hs, runs, tickets, linked, att, crossRun, yesRuns, earlyYes, readVars, turnVars>>

\* claimAction(row): expired, it marks the card 'expired' (filtered on 'proposed') and runs nothing;
\* otherwise one update filtered on 'proposed' takes it to 'running'. Returns whether it got it.
Claim(k) == ~late[k] /\ st[k] = "proposed"
ClaimSt(k) == IF late[k] THEN (IF st[k] = "proposed" THEN [st EXCEPT ![k] = "expired"] ELSE st)
              ELSE IF st[k] = "proposed" THEN [st EXCEPT ![k] = "running"] ELSE st

\* A press's first step: the route reads the card and the person (fresh), and decideAction checks
\* the card's email, that the tool is still theirs (open_support_request: the account has an
\* account; Live: the role's sections) and its scope. Someone else is refused here (404).
PressStarts(p, k) ==
    /\ pr[p].pc = "idle"
    /\ st[k] # "none"
    /\ pr' = [pr EXCEPT ![p] = [pc |-> IF Accepts(p) THEN "claim" ELSE "refused", k |-> k, ok |-> TRUE]]
    /\ UNCHANGED <<st, by, late, ph, shown, found, hs, runs, tickets, linked, att, crossRun, yesRuns, earlyYes, readVars, turnVars>>

PressClaims(p) ==
    /\ pr[p].pc = "claim"
    /\ LET k == pr[p].k IN
       /\ st' = ClaimSt(k)
       /\ runs' = [runs EXCEPT ![k] = IF Claim(k) THEN @ + 1 ELSE @]
       /\ crossRun' = (crossRun \/ (Claim(k) /\ by[k] # Who(p)))
       /\ pr' = [pr EXCEPT ![p].pc = IF Claim(k) THEN "create" ELSE "refused"]
    /\ UNCHANGED <<by, late, ph, shown, found, hs, tickets, linked, att, yesRuns, earlyYes, readVars, turnVars>>

\* The tool's execute. Portal: open_support_request refuses a demo login (DEMO_REFUSAL, and
\* createTicket refuses it again), else createTicket: the ticket, its message, the team's email.
\* Live: the quote sent or the ticket filed (not modeled further).
PressCreates(p) ==
    /\ pr[p].pc = "create"
    /\ LET k == pr[p].k IN
       IF Flow = "portal" /\ ~Demo
       THEN /\ tickets' = [tickets EXCEPT ![k] = @ + 1]
            /\ pr' = [pr EXCEPT ![p].pc = IF ph[k] = {} THEN "finish" ELSE "linkread"]
       ELSE /\ pr' = [pr EXCEPT ![p].pc = "finish", ![p].ok = (Flow = "live")]
            /\ UNCHANGED tickets
    /\ UNCHANGED <<st, by, late, ph, shown, found, hs, runs, linked, att, crossRun, yesRuns, earlyYes, readVars, turnVars>>

\* linkAttachments, its read: which of the photos already have a row (on a ticket).
PressLinkReads(p) ==
    /\ pr[p].pc = "linkread"
    /\ found' = [found EXCEPT ![p] = {x \in ph[pr[p].k] : att[x] # None}]
    /\ pr' = [pr EXCEPT ![p].pc = "linkwrite"]
    /\ UNCHANGED <<st, by, late, ph, shown, hs, runs, tickets, linked, att, crossRun, yesRuns, earlyYes, readVars, turnVars>>

\* Its write: one insert of every photo it didn't find. s3_key is unique (059), so at bc78356d a
\* photo another request linked meanwhile fails the whole insert (23505, logged "attachments not
\* saved") and none of them is linked. Fixed: ON CONFLICT (s3_key) DO NOTHING, so the others land.
PressLinkWrites(p) ==
    /\ pr[p].pc = "linkwrite"
    /\ LET k == pr[p].k
           fresh == ph[k] \ found[p]
           clash == {x \in fresh : att[x] # None}
       IN att' = [x \in Photos |-> IF x \in fresh /\ att[x] = None /\ (Fixed \/ clash = {}) THEN k ELSE att[x]]
    /\ linked' = [linked EXCEPT ![pr[p].k] = TRUE]
    /\ pr' = [pr EXCEPT ![p].pc = "finish"]
    /\ UNCHANGED <<st, by, late, ph, shown, found, hs, runs, tickets, crossRun, yesRuns, earlyYes, readVars, turnVars>>

\* finishAction: 'done' or 'failed', not filtered (only the press that claimed it gets here).
PressFinishes(p) ==
    /\ pr[p].pc = "finish"
    /\ st' = [st EXCEPT ![pr[p].k] = IF pr[p].ok THEN "done" ELSE "failed"]
    /\ pr' = [pr EXCEPT ![p].pc = "over"]
    /\ UNCHANGED <<by, late, ph, shown, found, hs, runs, tickets, linked, att, crossRun, yesRuns, earlyYes, readVars, turnVars>>

\* The function is stopped part-way (maxDuration 60 s, a crash): the card stays 'running', and the
\* chat later shows it as failed, "may or may not have been sent" (toView).
PressDies(p) ==
    /\ pr[p].pc \in {"create", "linkread", "linkwrite", "finish"}
    /\ pr' = [pr EXCEPT ![p].pc = "over"]
    /\ UNCHANGED <<st, by, late, ph, shown, found, hs, runs, tickets, linked, att, crossRun, yesRuns, earlyYes, readVars, turnVars>>

----
\* ─── Spoken yeses (Curtis Live by voice) ───

\* The person starts saying "yes": the cards on their screen now are the ones it can press
\* (CurtisLive.tsx: cardShownAt before the words' start, sent as voice.cardsSeen).
Speaks(h) ==
    /\ Flow = "live"
    /\ hs[h].pc = "idle"
    /\ hs' = [hs EXCEPT ![h] = [pc |-> "said", seen |-> {k \in Cards : shown[k]}, k |-> None, sends |-> 1]]
    /\ UNCHANGED <<st, by, late, ph, shown, pr, found, runs, tickets, linked, att, crossRun, yesRuns, earlyYes, readVars, turnVars>>

\* confirm_send / confirm_ticket's propose: waitingActions (proposed, unexpired, at most 2 read):
\* none, or several, is refused; the one waiting must be in cardsSeen. (The policy check and
\* the page check are taken as passed.)
Waiting == {k \in Cards : st[k] = "proposed" /\ ~late[k]}
YesReads(h) ==
    /\ hs[h].pc = "said"
    /\ LET ok == Cardinality(Waiting) = 1 /\ (CHOOSE w \in Waiting : TRUE) \in hs[h].seen
       IN hs' = [hs EXCEPT ![h].pc = IF ok THEN "claim" ELSE "answered",
                           ![h].k = IF ok THEN CHOOSE w \in Waiting : TRUE ELSE None]
    /\ UNCHANGED <<st, by, late, ph, shown, pr, found, runs, tickets, linked, att, crossRun, yesRuns, earlyYes, readVars, turnVars>>

\* runDirect saves and claims the yes's own action, then its execute runs decideAction on the card:
\* the same email check and claimAction as a press.
YesClaims(h) ==
    /\ hs[h].pc = "claim"
    /\ LET k == hs[h].k IN
       /\ st' = ClaimSt(k)
       /\ runs' = [runs EXCEPT ![k] = IF Claim(k) THEN @ + 1 ELSE @]
       /\ yesRuns' = [yesRuns EXCEPT ![h] = IF Claim(k) THEN @ + 1 ELSE @]
       /\ earlyYes' = (earlyYes \/ (Claim(k) /\ k \notin hs[h].seen))
       /\ hs' = [hs EXCEPT ![h].pc = IF Claim(k) THEN "finish" ELSE "answered"]
    /\ UNCHANGED <<by, late, ph, shown, pr, found, tickets, linked, att, crossRun, readVars, turnVars>>

YesFinishes(h) ==
    /\ hs[h].pc = "finish"
    /\ st' = [st EXCEPT ![hs[h].k] = "done"]
    /\ hs' = [hs EXCEPT ![h].pc = "answered"]
    /\ UNCHANGED <<by, late, ph, shown, pr, found, runs, tickets, linked, att, crossRun, yesRuns, earlyYes, readVars, turnVars>>

\* The same words go again: voice-client.ts keeps words whose hand-off didn't reach the server and
\* sends them with the next one, with the cards seen before they began. Over-approximated: any
\* answered hand-off may be sent once more, also one the server did take (a dropped response).
Resends(h) ==
    /\ hs[h].pc = "answered" /\ hs[h].sends < 2
    /\ hs' = [hs EXCEPT ![h].pc = "said", ![h].sends = 2]
    /\ UNCHANGED <<st, by, late, ph, shown, pr, found, runs, tickets, linked, att, crossRun, yesRuns, earlyYes, readVars, turnVars>>

----
\* ─── Replies and read marks ───

\* addTicketReply (staff, public): the message first ...
ReplyPosts(r) ==
    /\ sr[r] = "idle"
    /\ posted' = posted + 1
    /\ num' = [num EXCEPT ![r] = posted + 1]
    /\ sr' = [sr EXCEPT ![r] = "posted"]
    /\ UNCHANGED <<unread, ver, lastRep, readUpTo, rd, viewAsCleared, cardVars, turnVars>>

\* ... then the row: updated_at and last_reply_at now, pro_unread on (updateTicketRow).
ReplyMarks(r) ==
    /\ sr[r] = "posted"
    /\ ver' = ver + 1
    /\ lastRep' = ver + 1
    /\ unread' = TRUE
    /\ sr' = [sr EXCEPT ![r] = "marked"]
    /\ UNCHANGED <<posted, readUpTo, num, rd, viewAsCleared, cardVars, turnVars>>

\* Opening the request (get_support_request in Curtis, or GET /api/pro/support/tickets/<id> from
\* the page): the ticket row ...
ReaderReadsTicket(r) ==
    /\ rd[r].pc = "idle"
    /\ rd' = [rd EXCEPT ![r] = [pc |-> "msgs", ver |-> ver, last |-> lastRep, unread |-> unread, upTo |-> 0]]
    /\ UNCHANGED <<unread, ver, lastRep, posted, readUpTo, sr, num, viewAsCleared, cardVars, turnVars>>

\* ... the messages it shows ...
ReaderReadsMessages(r) ==
    /\ rd[r].pc = "msgs"
    /\ rd' = [rd EXCEPT ![r].pc = "clear", ![r].upTo = posted]
    /\ UNCHANGED <<unread, ver, lastRep, posted, readUpTo, sr, num, viewAsCleared, cardVars, turnVars>>

\* ... and, if it was unread and this isn't staff in View as (get_support_request, tickets/[id]), the
\* clear: filtered on the updated_at and last_reply_at it read, so a reply that landed since stays unread.
ReaderClears(r) ==
    /\ rd[r].pc = "clear"
    /\ LET lands == rd[r].unread /\ r = "Acct" /\ ver = rd[r].ver /\ lastRep = rd[r].last IN
       /\ unread' = IF lands THEN FALSE ELSE unread
       /\ readUpTo' = IF lands /\ rd[r].upTo > readUpTo THEN rd[r].upTo ELSE readUpTo
       /\ viewAsCleared' = (viewAsCleared \/ (lands /\ r = "Staff"))
    /\ rd' = [rd EXCEPT ![r] = RdIdle]
    /\ UNCHANGED <<ver, lastRep, posted, sr, num, cardVars, turnVars>>

----
\* ─── Today's tokens ───

\* checkBeforeTurn: the message counts are hit (one atomic add each), then today's tokens are
\* peeked: at or over the limit, refused.
TurnChecks(t) ==
    /\ tn[t] = "idle"
    /\ tn' = [tn EXCEPT ![t] = IF used >= TokenLimit THEN "refused" ELSE "running"]
    /\ UNCHANGED <<used, cardVars, readVars>>

\* The turn runs, then chargeUsage adds its tokens.
TurnCharges(t) ==
    /\ tn[t] = "running"
    /\ used' = used + TurnTokens
    /\ tn' = [tn EXCEPT ![t] = "done"]
    /\ UNCHANGED <<cardVars, readVars>>

----
Next ==
    \/ \E k \in Cards, who \in Proposers : Proposes(k, who)
    \/ \E k \in Cards : Shows(k) \/ Expires(k) \/ Cancels(k)
    \/ \E p \in Pressers, k \in Cards : PressStarts(p, k)
    \/ \E p \in Pressers : PressClaims(p) \/ PressCreates(p) \/ PressLinkReads(p) \/ PressLinkWrites(p) \/ PressFinishes(p) \/ PressDies(p)
    \/ \E h \in HandOffs : Speaks(h) \/ YesReads(h) \/ YesClaims(h) \/ YesFinishes(h) \/ Resends(h)
    \/ \E r \in 1..Replies : ReplyPosts(r) \/ ReplyMarks(r)
    \/ \E r \in Readers : ReaderReadsTicket(r) \/ ReaderReadsMessages(r) \/ ReaderClears(r)
    \/ \E t \in Turns : TurnChecks(t) \/ TurnCharges(t)

Spec == Init /\ [][Next]_vars

----
\* ─── Rules, in the code's own words where it has them ───

\* actions.ts 9-11: "A proposal is used once: Confirm claims it (proposed -> running) in one
\* conditional write, so a double tap or two tabs can't run it twice."
RunsAtMostOnce == \A k \in Cards : runs[k] <= 1

\* registry.ts 191-193, the two confirm routes: only the person it was proposed to, on the route of
\* its own agent. Nobody else's press, and no press on the other route, takes a card.
OnlyItsPersonRuns == \A p \in Pressers : ~Accepts(p) => pr[p].pc \in {"idle", "refused"}

\* registry.ts 191-193: "still waiting and unexpired"; a cancelled card is never waiting again.
ExpiredNeverRuns == \A k \in Cards : st[k] = "expired" => runs[k] = 0
CancelledNeverRuns == \A k \in Cards : st[k] = "cancelled" => runs[k] = 0

\* "creates exactly one support ticket": a card makes at most one, and a card marked done made one.
OneTicketPerCard == \A k \in Cards : tickets[k] <= 1
DoneSentIt == \A k \in Cards : (Flow = "portal" /\ st[k] = "done") => tickets[k] = 1

\* open_support_request's execute, linkAttachments: "Their photos go on the request ... a photo already on
\* another request stays there." Every photo of a request that finished linking is on a request.
NoPhotoLost == \A k \in Cards : linked[k] => \A x \in ph[k] : att[x] # None

\* demo.ts, open_support_request's execute: "Nothing leaves a demo": its cards send the team nothing.
DemoSendsNothing == Demo => \A k \in Cards : tickets[k] = 0

\* agent_actions.view_as_admin records staff behind a card (059). Not a rule the code states: a
\* card made by staff in View as runs only for staff in View as, and the account's own only for the
\* account. The confirm checks don't look at view_as_admin, so this breaks (see the skill).
ViewAsCardsStayWithStaff == ~crossRun

\* architecture.md 7c: "A spoken yes must come after the card"; "Words are never sent twice ... a
\* 'yes' said before a card existed can't come back later as a fresh yes."
YesAfterTheCard == ~earlyYes
OneYesOneCard == \A h \in HandOffs : yesRuns[h] <= 1

\* get_support_request: "Not in a View as (staff looking leave it unread), and only while nothing new
\* has come in since this read." A request shows as read only once the account was shown every
\* staff reply whose mark has landed; staff in View as never clear it.
UnreadUntilShown == ~unread => \A r \in 1..Replies : sr[r] = "marked" => num[r] <= readUpTo
ViewAsNeverMarksRead == ~viewAsCleared

\* limits.ts 237 ("You've used today's share of my time"): a turn that starts under the limit
\* can take today's count over it by that turn. Two at once each pass the peek.
AtMostOneTurnOver == used <= TokenLimit - 1 + TurnTokens
\* What does hold: over by at most the turns that were let in together.
OverByTheTurnsLetIn == used <= TokenLimit - 1 + Cardinality(Turns) * TurnTokens
====
