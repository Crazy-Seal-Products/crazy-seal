---- MODULE LeadClaims ----
\* One lead on Admin > Leads: who owns it (leads.owner_staff_id), its stage on the board
\* (leads.status) and its history (lead_events), while Sales reps claim and release it, admins
\* give it to a rep, move it or take it off them (on the page or through Curtis Live), people move
\* its card between stages and press Undo, and a rep's staff quote claims it and moves it to Quoted.
\*
\* Code this model describes (bc78356d, live 2026-12-14):
\*   supabase/migrations/058_lead_owners.sql   lead_set_owner (claim, release, assign) and
\*                                     lead_set_status: each one transaction that locks the lead
\*                                     row (FOR UPDATE), checks, changes it and writes its
\*                                     lead_events line
\*   src/lib/portal/admin/lead-actions.ts       claimLead, releaseLead, assignLead (with `expect`, the
\*                                     owner the admin saw), setLeadStatus (no expected stage)
\*   src/lib/portal/admin/lead-owners.ts        who may do which: claimsLeads (Sales reps),
\*                                     assignsLeads (Admins, Developers)
\*   src/components/portal/admin/leads/LeadOwnerControl.tsx, LeadBoard.tsx, LeadStatusSelect.tsx
\*                                     what each person sees and presses: Claim, Release, the Owner
\*                                     menu, the board's moves and their Undo (setLeadStatus(from))
\*   src/lib/agent/live/admin-tools.ts          Curtis Live's update_lead: assign and unassign read
\*                                     the lead's owner when they run (275-279) and pass that as
\*                                     `expect`
\*   src/lib/leads/staff-quote-lead.ts          claimStaffQuoteLead: after a rep's staff quote is
\*                                     saved, claim (lead_set_owner), then Quoted (lead_set_status
\*                                     with p_rep null)
\*
\* Abstractions. Each request is cut at the awaits that matter: its read is the page (or Curtis's
\* find_leads) that showed the person the lead (Loads), its write is the database call, which is
\* one locked step. The server actions' own reads (who is signed in, their staff id) are about the
\* person, not the lead, so they're left out. sver counts stage changes (status_changed_at), so a
\* stale read can be told from a fresh one; the model stops following moves at MaxMoves. Referral
\* and "Called them" use the stage rule for reps (lead_set_referral, lead_mark_called) and change
\* neither owner nor stage, so they're left out. That a refused claim names the owner is in the
\* replay: lead_set_owner answers with the owner it read under the lock.
\*
\* Proposed = TRUE is a fix this model was used to check, not the code: lead_set_status takes the
\* stage version the person saw (as prospect_set_stage takes `p_expect` in 069), the board's and
\* menu's Undo pass the version their own move left (and no Undo is offered when nothing moved);
\* Curtis's assign passes the owner find_leads showed the person instead of the one it reads when
\* it runs; and the staff quote's move to Quoted passes the lead's first version and the rep.
EXTENDS Naturals, FiniteSets

CONSTANTS
    Reps,       \* Sales reps with an active staff login
    Admins,     \* Admins and Developers
    Curtis,     \* TRUE: the admins also assign and unassign through Curtis Live
    QuoteBy,    \* the rep whose staff quote made this lead (claimStaffQuoteLead runs once), or "none"
    Stages,     \* the stages a card can be moved to in this run (the lead starts in "new")
    Closing,    \* the stages a move to offers Undo for (Won, Lost, Spam)
    MaxMoves,   \* stage changes the model follows (sver stops there)
    Proposed    \* FALSE: the code at bc78356d. TRUE: the fix in the header

None == "none"
People == Reps \cup Admins
Owners == Reps \cup {None}
OwnerKinds == {"claim", "release", "assign", "reassign", "unassign"}
NoEv == [kind |-> "none", from |-> None, to |-> None]
NoUndo == [from |-> None, ver |-> 0]
CurIdle == [pc |-> "idle", to |-> None, seen |-> None, read |-> None]
NoBreaks == [claimOver |-> FALSE, assignUnseen |-> FALSE, repOverOther |-> FALSE, staleMove |-> FALSE, undoOthers |-> FALSE]

VARIABLES
    owner,     \* leads.owner_staff_id: a rep, or None
    status,    \* leads.status
    sver,      \* how many times the stage has changed (status_changed_at)
    lastMover, \* who made the last stage change
    view,      \* view[p]: the lead as p's page (or Curtis's find_leads) last showed it: [owner, status, sver]
    undo,      \* undo[p]: Undo on p's screen after their move: [from: the stage it puts back, ver: the version after the move]
    cur,       \* cur[a]: admin a's update_lead through Curtis: [pc, to, seen: the owner a was shown, read: the owner it passes]
    sq,        \* the staff quote's steps: "claim", "status", "done"
    histBad,   \* some change didn't write its lead_events line, or wrote one that doesn't match it
    broke      \* the other rules' flags: a step that breaks one sets it

vars == <<owner, status, sver, lastMover, view, undo, cur, sq, histBad, broke>>

Init ==
    /\ owner = None
    /\ status = "new"
    /\ sver = 0
    /\ lastMover = None
    /\ view = [p \in People |-> [owner |-> None, status |-> "new", sver |-> 0]]
    /\ undo = [p \in People |-> NoUndo]
    /\ cur = [a \in Admins |-> CurIdle]
    /\ sq = IF QuoteBy = None THEN "done" ELSE "claim"
    /\ histBad = FALSE
    /\ broke = NoBreaks

Now == [owner |-> owner, status |-> status, sver |-> sver]
\* changed() and revalidatePath: the page that made a change comes back showing the lead as it is now.
Refresh(p, o, s, v) == view' = [view EXCEPT ![p] = [owner |-> o, status |-> s, sver |-> v]]
OwnerKind(from, to) == IF to = None THEN "unassign" ELSE IF from = None THEN "assign" ELSE "reassign"

\* The lead_events line a step writes (e, or NoEv), in the same transaction as its change: it must
\* say what the owner or stage was and what it became, and there is none for a change that didn't
\* happen. o and s are the owner and stage the step leaves.
Line(e, o, s) ==
    histBad' = (histBad \/ ~(/\ o # owner => (e.kind \in OwnerKinds /\ e.from = owner /\ e.to = o)
                             /\ s # status => (e.kind = "status" /\ e.from = status /\ e.to = s)
                             /\ e # NoEv => (o # owner \/ s # status)))

----
\* A page load, the Leads page's half-minute refresh (LiveRefresh), or Curtis's find_leads.
Loads(p) ==
    /\ view[p] # Now
    /\ view' = [view EXCEPT ![p] = Now]
    /\ UNCHANGED <<owner, status, sver, lastMover, undo, cur, sq, histBad, broke>>

\* claimLead -> lead_set_owner(claim): only while nobody has it. The second of two reps at once
\* waits on the row lock and is told who has it ("This lead went to Mike Ward just now"). The
\* button (and the owner board's Unclaimed column, and Undo of a release) shows only when the rep's
\* page says nobody has it.
Claims(r) ==
    /\ r \in Reps
    /\ view[r].owner = None
    /\ owner' = IF owner = None THEN r ELSE owner
    /\ Line(IF owner = None THEN [kind |-> "claim", from |-> None, to |-> r] ELSE NoEv, owner', status)
    /\ broke' = [broke EXCEPT !.claimOver = @ \/ (owner' # owner /\ owner # None)]
    /\ Refresh(r, owner', status, sver)
    /\ UNCHANGED <<status, sver, lastMover, undo, cur, sq>>

\* releaseLead -> lead_set_owner(release): only by its owner ("not_yours" otherwise).
Releases(r) ==
    /\ r \in Reps
    /\ view[r].owner = r
    /\ owner' = IF owner = r THEN None ELSE owner
    /\ Line(IF owner = r THEN [kind |-> "release", from |-> r, to |-> None] ELSE NoEv, owner', status)
    /\ broke' = [broke EXCEPT !.repOverOther = @ \/ (owner' # owner /\ owner \notin {None, r})]
    /\ Refresh(r, owner', status, sver)
    /\ UNCHANGED <<status, sver, lastMover, undo, cur, sq>>

\* The Owner menu and the owner board (assignLead): lead_set_owner(assign) with expect = the owner
\* the admin's page showed; "changed" otherwise (nothing happens, they're told who has it).
\* Undo of an admin's move is the same call the other way round, expecting the owner it gave.
AssignWrite(to, expect) ==
    /\ owner' = IF owner = expect /\ to # owner THEN to ELSE owner
    /\ Line(IF owner' # owner THEN [kind |-> OwnerKind(owner, to), from |-> owner, to |-> to] ELSE NoEv, owner', status)

Assigns(a, to) ==
    /\ a \in Admins
    /\ to \in Owners /\ to # view[a].owner
    /\ AssignWrite(to, view[a].owner)
    /\ broke' = [broke EXCEPT !.assignUnseen = @ \/ (owner' # owner /\ owner # view[a].owner)]
    /\ Refresh(a, owner', status, sver)
    /\ UNCHANGED <<status, sver, lastMover, undo, cur, sq>>

----
\* Curtis Live's update_lead (assign, unassign): a direct write, so no card. The person asks from
\* what find_leads showed them (view[a]); execute then reads owner_staff_id (admin-tools.ts 275)
\* and calls assignLead(id, to, expect = what it read). Proposed: it passes the owner the person
\* was shown.
CurtisAsks(a, to) ==
    /\ Curtis /\ a \in Admins
    /\ cur[a].pc = "idle"
    /\ to \in Owners /\ to # view[a].owner
    /\ cur' = [cur EXCEPT ![a] = [pc |-> "read", to |-> to, seen |-> view[a].owner, read |-> None]]
    /\ UNCHANGED <<owner, status, sver, lastMover, view, undo, sq, histBad, broke>>

CurtisReads(a) ==
    /\ cur[a].pc = "read"
    /\ cur' = [cur EXCEPT ![a].pc = "write", ![a].read = IF Proposed THEN cur[a].seen ELSE owner]
    /\ UNCHANGED <<owner, status, sver, lastMover, view, undo, sq, histBad, broke>>

CurtisWrites(a) ==
    /\ cur[a].pc = "write"
    /\ AssignWrite(cur[a].to, cur[a].read)
    /\ broke' = [broke EXCEPT !.assignUnseen = @ \/ (owner' # owner /\ owner # cur[a].seen)]
    \* Curtis answers with what happened ("Assigned to Mike." or who has it now).
    /\ Refresh(a, owner', status, sver)
    /\ cur' = [cur EXCEPT ![a] = CurIdle]
    /\ UNCHANGED <<status, sver, lastMover, undo, sq>>

----
\* lead_set_status. A Sales rep passes p_rep: refused ("not_yours") on a lead another rep owns.
\* Today it takes no expected stage, so a move made from a stale page lands over a newer one, and
\* a move to the stage it is already in answers ok ("unchanged"). Proposed: refused unless the
\* stage version is still `seenVer`.
StatusLands(p, seenVer, asRep) ==
    /\ ~(asRep /\ owner \notin {None, p})
    /\ ~(Proposed /\ sver # seenVer)

SetStatus(p, to, lands) ==
    LET moves == lands /\ status # to IN
    /\ status' = IF moves THEN to ELSE status
    /\ sver' = IF moves THEN sver + 1 ELSE sver
    /\ lastMover' = IF moves THEN p ELSE lastMover
    /\ Line(IF moves THEN [kind |-> "status", from |-> status, to |-> to] ELSE NoEv, owner, status')

\* A move on the board (drag or "Move to...") or the status menu. A rep is offered moves only on
\* leads their page shows as theirs or nobody's (mayWork). A move to a closing stage offers Undo,
\* which puts back the stage the card was in on that page.
Moves(p, to) ==
    /\ p \in People
    /\ to \in Stages /\ to # view[p].status
    /\ sver < MaxMoves
    /\ p \in Reps => view[p].owner \in {None, p}
    /\ LET lands == StatusLands(p, view[p].sver, p \in Reps) IN
       /\ SetStatus(p, to, lands)
       /\ broke' = [broke EXCEPT !.staleMove = @ \/ (status' # status /\ sver # view[p].sver),
                                 !.repOverOther = @ \/ (status' # status /\ p \in Reps /\ owner \notin {None, p})]
       /\ undo' = [undo EXCEPT ![p] = IF lands /\ to \in Closing /\ (Proposed => status # to)
                                      THEN [from |-> view[p].status, ver |-> sver']
                                      ELSE NoUndo]
    /\ Refresh(p, owner, status', sver')
    /\ UNCHANGED <<owner, cur, sq>>

\* Undo: setLeadStatus(id, from), the same call as a move (Proposed: expecting the version its own
\* move left).
Undoes(p) ==
    /\ undo[p] # NoUndo
    /\ sver < MaxMoves
    /\ SetStatus(p, undo[p].from, StatusLands(p, undo[p].ver, p \in Reps))
    /\ broke' = [broke EXCEPT !.staleMove = @ \/ (status' # status /\ sver # undo[p].ver),
                              !.undoOthers = @ \/ (status' # status /\ lastMover # p),
                              !.repOverOther = @ \/ (status' # status /\ p \in Reps /\ owner \notin {None, p})]
    /\ undo' = [undo EXCEPT ![p] = NoUndo]
    /\ Refresh(p, owner, status', sver')
    /\ UNCHANGED <<owner, cur, sq>>

\* The Undo toast goes after a few seconds (or the person moves on).
UndoGoes(p) ==
    /\ undo[p] # NoUndo
    /\ undo' = [undo EXCEPT ![p] = NoUndo]
    /\ UNCHANGED <<owner, status, sver, lastMover, view, cur, sq, histBad, broke>>

----
\* claimStaffQuoteLead (after createAdminQuote saved the quote and its new lead): lead_set_owner(claim)
\* for the rep (a refusal is only logged), then lead_set_status(quoted) with p_rep null, on a lead
\* the quote builder made as New a moment before (version 0). Proposed: that call passes version 0
\* and the rep (p_rep), like a rep's own move.
QuoteClaims ==
    /\ sq = "claim"
    /\ owner' = IF owner = None THEN QuoteBy ELSE owner
    /\ Line(IF owner = None THEN [kind |-> "claim", from |-> None, to |-> QuoteBy] ELSE NoEv, owner', status)
    /\ broke' = [broke EXCEPT !.claimOver = @ \/ (owner' # owner /\ owner # None)]
    /\ sq' = "status"
    /\ UNCHANGED <<status, sver, lastMover, view, undo, cur>>

QuoteMoves ==
    /\ sq = "status"
    /\ sver < MaxMoves
    /\ "quoted" \in Stages
    /\ SetStatus(QuoteBy, "quoted", StatusLands(QuoteBy, 0, Proposed))
    /\ broke' = [broke EXCEPT !.staleMove = @ \/ (status' # status /\ sver # 0),
                              !.repOverOther = @ \/ (status' # status /\ owner \notin {None, QuoteBy})]
    /\ sq' = "done"
    /\ UNCHANGED <<owner, view, undo, cur>>

----
Next ==
    \/ \E p \in People : Loads(p) \/ Undoes(p) \/ UndoGoes(p)
    \/ \E r \in Reps : Claims(r) \/ Releases(r)
    \/ \E a \in Admins, to \in Owners : Assigns(a, to) \/ CurtisAsks(a, to)
    \/ \E a \in Admins : CurtisReads(a) \/ CurtisWrites(a)
    \/ \E p \in People, to \in Stages : Moves(p, to)
    \/ QuoteClaims \/ QuoteMoves

Spec == Init /\ [][Next]_vars

----
\* Rules, in the words of 058 and lead-actions.ts where they have them.

\* "A lead has at most one owner" (the column holds one id), and only an active Sales rep owns one
\* (lead_rep).
OwnerIsARep == owner \in Owners

\* 058: "'claim' only while the lead has no owner": a claim never lands on someone's lead, so it
\* can't undo an assignment (or another rep's claim) that landed first.
ClaimOnlyWhileUnclaimed == ~broke.claimOver

\* 058: "'assign' (admins) ... only while the owner is still the one the admin saw (`expect`), so
\* a claim made a moment earlier isn't overwritten unseen."
AssignOnlyOverTheOwnerSeen == ~broke.assignUnseen

\* lead-actions.ts: "a Sales rep only on their own leads and unclaimed ones"; release "only by the
\* owner".
RepsWorkOnlyTheirOwnOrUnclaimed == ~broke.repOverOther

\* "Every lead keeps a history of who claimed it, moved it or gave it to whom": each change has
\* its line, from what it was to what it became, written with the change.
HistoryMatches == ~histBad

\* LeadBoard.tsx: "if the server says no (somebody else got there first, or it isn't yours), it
\* goes back and says why." A stage move (or Undo) never lands on a lead whose stage changed since
\* the person's page showed it.
NoStaleStageOverwrite == ~broke.staleMove

\* Undo puts back only the person's own move: it never reverts someone else's.
UndoOnlyYourOwnMove == ~broke.undoOthers
====
