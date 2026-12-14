---- MODULE WarrantyReview ----
\* The warranty review (supabase/migrations/060_warranty_review.sql, live 2026-12-14): one
\* registration, the staff reviewing it at the same time, the customer and installer adding what was
\* asked for on the signed add-photos link, the outbox that emails the certificate and the request for
\* more, and the customer's "email me my certificate".
\*
\* What the owner decided (2026-12-13 and 2026-12-14):
\*   - a reviewer approves (the certificate is emailed then), asks for more (the customer gets a
\*     signed link to add photos; what they add puts it back as Resubmitted), or marks it Doesn't
\*     qualify with a typed reason (a staff note; nobody is emailed);
\*   - the certificate is emailed only after approval, and never for one that doesn't qualify;
\*   - in the photo viewer, Approve needs a second press when it will email;
\*   - a registration filed before the review (review_required false, Old here) keeps its certificate,
\*     unless it's marked Doesn't qualify; approving it emails nobody, and nobody is asked for more.
\*
\* Statuses: "submitted" (To review), "flagged" (Needs more info), "resubmitted", "approved",
\* "not_approved" (Doesn't qualify).
\*
\* Fixed = FALSE is the code at bc78356d (production, 2026-12-14). Fixed = TRUE is this folder's patch:
\*   - an approval takes back every request-for-more email still waiting to go (not only one that
\*     already failed, and whatever status it was approved from) (warranty-actions.ts approveRegistration);
\*   - Doesn't qualify also takes back a certificate email still waiting to go (a resend that failed
\*     and waits for its next try), for a registration from before the review too (markNotApproved);
\*   - Curtis Live's approval shows its card ("Approve and email") instead of running at once
\*     (admin-tools.ts set_warranty_status: direct only when it isn't an approval).
\* That patch shipped at f11d2a1c (the deploy of 2026-12-14), so Fixed = TRUE is production now.
\*
\* Told = TRUE is the "approve anyway" patch (the owner's decision of 2026-12-14: "They can approve
\* anyway"): each decision (Approve, Ask for more, Doesn't qualify) carries the status the reviewer's
\* page, photo viewer or Curtis showed them (`seen`), and its step is from that status only. Changed
\* since, nothing happens: they're told who changed it, to what and why (`told`), and either cancel or
\* go ahead anyway, which is the same request again with the status they were told about as `seen`.
\* Told = FALSE is the code at f11d2a1c, where nothing tells the server what they saw.
\*
\* What still breaks, and why, is in .claude/skills/verify-warranty-review-model/SKILL.md: undoing an
\* approval while a resend or "email me my certificate" lands, or while its email is tried; a request
\* email being sent as the decision lands; the add-photos page writing the photo lists it read; and
\* (Told = FALSE) a decision landing on another reviewer's decision made after they looked.
\*
\* Code this model describes (bc78356d):
\*   src/lib/portal/admin/warranty-actions.ts   approveRegistration, requestMoreInfo, markNotApproved,
\*                                              reopenRegistration, undoApproval, resendCertificate,
\*                                              setRegistrationStatus (the photo viewer and Curtis Live)
\*   src/lib/warranty/review.ts                 reviewStep, certificateOpens, undoBlocker, latestApproval
\*   supabase/migrations/060_warranty_review.sql  warranty_review_step: locks the registration, checks
\*                                              its status is one of `from`, takes back `cancel` rows only
\*                                              while none has gone, applies the patch, queues the emails
\*                                              and writes the timeline line, all in one transaction
\*   src/app/api/warranty/more-info/route.ts    the customer's additions
\*   src/lib/outbox/index.ts, 039_outbox.sql     outbox_claim and deliverDue
\*   src/lib/warranty/certificate-request.ts    "email me my certificate"
\*   src/app/api/admin/warranty/notify/route.ts the Form archive's resend (sends at once, no outbox)
\*   src/lib/agent/live/admin-tools.ts          Curtis Live's set_warranty_status
\*
\* Abstractions. Each request is cut at the awaits that matter: one step for its reads (taken
\* together), then one step per write. Taking reads together only removes interleavings, so a break
\* the model finds can happen. A reviewer's reads also stand for the moment they looked at the page
\* (`seen`): the photo viewer and the registration page show the status they loaded (Told = FALSE:
\* nothing tells the server what that was; Told = TRUE: the decision sends it). The demo-company guard, the staff note (written just before the
\* status step and deleted if the step is refused) and the timeline are left out; the installer's copy
\* of an email behaves like the customer's and is one row with it. A reviewer's read that would be
\* refused (already approved, say) changes nothing, so it isn't a step. Each outbox row fails at most
\* once.
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS
    Fixed,      \* the take-back and Curtis card patch (FALSE: the code at bc78356d; TRUE since f11d2a1c)
    Told,       \* the "approve anyway" patch (FALSE: the code at f11d2a1c)
    Old,        \* the registration was filed before the review began (review_required = false)
    Staff,      \* who reviews it at the same time; "Curtis" is Curtis Live (set_warranty_status)
    Customers,  \* who sends something on the add-photos link: "C1" the customer, "C2" the installer
    Requester,  \* TRUE: the customer asks "email me my certificate" once (and, for an old one, the Form
                \* archive resends its confirmation once)
    Acts,       \* how many actions each reviewer starts
    GmailFails  \* TRUE: a send can fail (once per row: a timeout may still have reached the inbox), or
                \* the address is refused (it never arrives)

Reviewable == {"submitted", "flagged", "resubmitted", "not_approved"}   \* REVIEWABLE
InReview   == {"submitted", "flagged", "resubmitted"}                   \* IN_REVIEW
BeforeFrom == {"submitted", "flagged", "resubmitted", "not_approved"}   \* BEFORE_REVIEW_FROM
OldDenyFrom == {"submitted", "flagged", "resubmitted", "approved"}
Decided    == {"approved", "not_approved"}

\* review.ts certificateOpens (the review is on): approved, or filed before the review and not marked
\* Doesn't qualify. The certificate page, the portal, the resend and the certificate request all use it.
Opens(s) == s = "approved" \/ (Old /\ s # "not_approved")

\* Curtis Live's approval runs without a card (direct: true) in the code at bc78356d.
CurtisDirect == ~Fixed

OpsOf(s) == IF s = "Curtis" THEN {"approve", "deny", "back"} ELSE {"approve", "ask", "deny", "back", "resend"}

VARIABLES
    reg,    \* the registration: [st, reason, denyFrom, apNo, apFrom, resent, reqNo, answered, photos, landed]
    rows,   \* the outbox rows about it, in the order queued: [kind, by, ap, st, tried]
    ss,     \* ss[s]: reviewer s's request in flight: [pc, op, seen: the status they looked at, told: the
            \* status they were told it changed to, back, ap, ok]
    acts,   \* acts[s]: actions reviewer s has started
    cs,     \* cs[c]: the add-photos submission from c: [pc, seen: the photos its read found]
    lk,     \* the customer's certificate request: "ready", "queue" or "done"
    nt,     \* the Form archive's resend: "ready", "send" or "done"
    bad     \* what happened that a rule forbids (each stays TRUE once it happens)

vars == <<reg, rows, ss, acts, cs, lk, nt, bad>>

Idle == [pc |-> "idle", op |-> "none", back |-> "none", ap |-> 0, seen |-> "none", told |-> "none", ok |-> TRUE]

\* An outbox row as a step queues it. kind: "cert" (carries the certificate link: warranty.approved,
\* confirmation, certificate_link) or "info" (warranty.info_request). by: "approve", "resend", "link"
\* (the customer's request) or "request". ap: the approval it was queued under (to tell what came after).
\* tried: a try failed and it waits for the next (attempts > 0): that try may still have reached the
\* inbox (a timeout after Gmail took it). Only a pending row keeps it; the others drop it.
NewRow(kind, by) == [kind |-> kind, by |-> by, ap |-> IF kind = "cert" THEN reg.apNo ELSE 0, st |-> "pending", tried |-> FALSE]

Dismiss(r) == [r EXCEPT !.st = "dismissed", !.tried = FALSE]
Waiting(r) == r.st \in {"pending", "dead"}

Init ==
    /\ reg = [st |-> "submitted", reason |-> FALSE, denyFrom |-> "none", apNo |-> 0, apFrom |-> "none",
              resent |-> FALSE, reqNo |-> 0, answered |-> {}, photos |-> {}, landed |-> {}]
    /\ rows = <<>>
    /\ ss = [s \in Staff |-> Idle]
    /\ acts = [s \in Staff |-> 0]
    /\ cs = [c \in Customers |-> [pc |-> "ready", seen |-> {}]]
    /\ lk = "ready"
    /\ nt = "ready"
    /\ bad = [certClosed |-> FALSE, infoAfter |-> FALSE, leftInfo |-> FALSE, leftCert |-> FALSE,
              undoneReached |-> FALSE, unconfirmed |-> FALSE, dupAnswer |-> FALSE, lateAddition |-> FALSE,
              overridden |-> FALSE]

\* A decision (Approved, Doesn't qualify) that a reviewer's step lands on although they looked at the
\* registration before it was made.
Overrides(s) == reg.st \in Decided /\ reg.st # ss[s].seen

----
\* undoBlocker (review.ts), as the Undo approval button and setRegistrationStatus('submitted') read it:
\* the latest approval's own emails are all still there and none has gone or been tried (a pending
\* one that was tried may have reached the inbox), no resend since, and no other email with the
\* certificate link since the approval that is sent, being sent or waiting.
UndoAllowed ==
    /\ reg.apNo > 0
    /\ ~reg.resent
    /\ LET own == {i \in DOMAIN rows : rows[i].by = "approve" /\ rows[i].ap = reg.apNo} IN
       /\ own # {}
       /\ \A i \in own : rows[i].st \in {"dead", "dismissed"} \/ (rows[i].st = "pending" /\ ~rows[i].tried)
    /\ ~\E i \in DOMAIN rows : /\ rows[i].kind = "cert" /\ rows[i].by # "approve" /\ rows[i].ap = reg.apNo
                               /\ rows[i].st \in {"sent", "sending", "pending"}

\* A reviewer's reads (forReview: the registration and whether the review is on), and where the
\* request goes next. Idle: the action refuses on what it read, and nothing changes.
ReadFor(s, op) ==
    LET st == reg.st IN
    CASE op = "approve" ->
            \* approveRegistration: "already approved" is refused; under the review the photo viewer
            \* and the registration's page ask to confirm first; Curtis Live's direct write doesn't.
            IF st = "approved" THEN Idle
            ELSE IF Old THEN [Idle EXCEPT !.pc = "qapprove", !.seen = st]
            ELSE [Idle EXCEPT !.pc = "astep", !.seen = st, !.ok = ~(s = "Curtis" /\ CurtisDirect)]
      [] op = "ask" ->
            \* requestMoreInfo: only under the review, and not once approved.
            IF Old \/ st = "approved" THEN Idle ELSE [Idle EXCEPT !.pc = "rstep", !.seen = st]
      [] op = "deny" ->
            \* markNotApproved: not twice; under the review, an approval stands.
            IF st = "not_approved" \/ (~Old /\ st = "approved") THEN Idle ELSE [Idle EXCEPT !.pc = "dstep", !.seen = st]
      [] op = "back" ->
            \* setRegistrationStatus(id, 'submitted') (and the page's Put back / Undo approval):
            \* reopenRegistration goes back to where the last Doesn't qualify came from (its timeline
            \* line's `from`), undoApproval to where the approval came from.
            IF st = "not_approved"
            THEN [Idle EXCEPT !.pc = "reopen", !.back = IF Old \/ reg.denyFrom \notin InReview THEN "submitted" ELSE reg.denyFrom]
            ELSE IF st = "approved" /\ Old THEN [Idle EXCEPT !.pc = "qundo"]
            ELSE IF st = "approved" /\ UndoAllowed THEN [Idle EXCEPT !.pc = "undo", !.ap = reg.apNo, !.back = reg.apFrom]
            ELSE Idle
      [] op = "resend" ->
            \* resendCertificate: only once its certificate opens; the step is from the status it read.
            IF Opens(st) /\ st # "not_approved" THEN [Idle EXCEPT !.pc = "sstep", !.seen = st] ELSE Idle

Starts(s, op) ==
    /\ ss[s].pc = "idle"
    /\ acts[s] < Acts
    /\ op \in OpsOf(s)
    /\ LET r == ReadFor(s, op) IN
       /\ r.pc # "idle"
       /\ ss' = [ss EXCEPT ![s] = [r EXCEPT !.op = op]]
    /\ acts' = [acts EXCEPT ![s] = @ + 1]
    /\ UNCHANGED <<reg, rows, cs, lk, nt, bad>>

\* Told: the step lands only from the status the reviewer saw (warranty-actions.ts fromSeen, and the
\* read's check before it). Changed since, and the decision could still be made from where it is now
\* (decisionLands), they're told who changed it and to what; otherwise it's refused as before.
Unseen(s) == Told /\ reg.st # ss[s].seen
ToldOf(s) == [Idle EXCEPT !.pc = "told", !.op = ss[s].op, !.told = reg.st]

\* "Approve anyway" (or the like): the same request again (its reads, then its step), with the status
\* they were told about as the one they saw. A change made after they were told is told again.
GoesAnyway(s) ==
    /\ ss[s].pc = "told"
    /\ LET r == ReadFor(s, ss[s].op) IN
       ss' = [ss EXCEPT ![s] = IF r.pc = "idle" THEN Idle ELSE [r EXCEPT !.op = ss[s].op, !.seen = ss[s].told]]
    /\ UNCHANGED <<reg, rows, acts, cs, lk, nt, bad>>

\* Cancel: nothing happens; the page shows the status as it is now.
Cancels(s) ==
    /\ ss[s].pc = "told"
    /\ ss' = [ss EXCEPT ![s] = Idle]
    /\ UNCHANGED <<reg, rows, acts, cs, lk, nt, bad>>

\* A decision's request has finished: a request-for-more email, or (Doesn't qualify) a certificate
\* email, still waiting to go while the decision stands.
LeftInfo(st, rs) == st \in Decided /\ \E i \in DOMAIN rs : rs[i].kind = "info" /\ Waiting(rs[i])
LeftCert(st, rs) == st = "not_approved" /\ \E i \in DOMAIN rs : rs[i].kind = "cert" /\ Waiting(rs[i])

\* approveRegistration under the review: warranty_review_step from REVIEWABLE, the certificate email
\* queued with it. Code: then, only when it was approved from Needs more info, it takes back the
\* request-for-more emails that already failed (attempts > 0) and wait for a retry. Fixed: always,
\* every waiting one.
ApproveSteps(s) ==
    /\ ss[s].pc = "astep"
    /\ IF reg.st \in Reviewable /\ ~Unseen(s)
       THEN LET take == Fixed \/ reg.st = "flagged" IN
            /\ rows' = Append(rows, [NewRow("cert", "approve") EXCEPT !.ap = reg.apNo + 1])
            /\ reg' = [reg EXCEPT !.st = "approved", !.apNo = @ + 1, !.apFrom = reg.st, !.resent = FALSE]
            /\ ss' = [ss EXCEPT ![s] = IF take THEN [Idle EXCEPT !.pc = "atake"] ELSE Idle]
            /\ bad' = [bad EXCEPT !.unconfirmed = @ \/ ~ss[s].ok,
                                  !.leftInfo = @ \/ (~take /\ LeftInfo("approved", rows')),
                                  !.overridden = @ \/ Overrides(s)]
       ELSE /\ ss' = [ss EXCEPT ![s] = IF reg.st \in Reviewable THEN ToldOf(s) ELSE Idle]
            /\ UNCHANGED <<reg, rows, bad>>
    /\ UNCHANGED <<acts, cs, lk, nt>>

ApproveTakesBack(s) ==
    /\ ss[s].pc = "atake"
    /\ rows' = [i \in DOMAIN rows |-> IF rows[i].kind = "info" /\ Waiting(rows[i]) /\ (Fixed \/ rows[i].tried \/ rows[i].st = "dead")
                                      THEN Dismiss(rows[i]) ELSE rows[i]]
    /\ ss' = [ss EXCEPT ![s] = Idle]
    /\ bad' = [bad EXCEPT !.leftInfo = @ \/ LeftInfo(reg.st, rows')]
    /\ UNCHANGED <<reg, acts, cs, lk, nt>>

\* approveRegistration for one from before the review (quietStep): the status only, nobody emailed.
QuietApproves(s) ==
    /\ ss[s].pc = "qapprove"
    /\ IF reg.st \in BeforeFrom /\ ~Unseen(s)
       THEN /\ reg' = [reg EXCEPT !.st = "approved"]
            /\ bad' = [bad EXCEPT !.overridden = @ \/ Overrides(s)]
            /\ ss' = [ss EXCEPT ![s] = Idle]
       ELSE /\ ss' = [ss EXCEPT ![s] = IF reg.st \in BeforeFrom THEN ToldOf(s) ELSE Idle]
            /\ UNCHANGED <<reg, bad>>
    /\ UNCHANGED <<rows, acts, cs, lk, nt>>

\* requestMoreInfo: warranty_review_step from REVIEWABLE to Needs more info, the request email with it.
AskSteps(s) ==
    /\ ss[s].pc = "rstep"
    /\ IF reg.st \in Reviewable /\ ~Unseen(s)
       THEN /\ reg' = [reg EXCEPT !.st = "flagged", !.reqNo = @ + 1]
            /\ rows' = Append(rows, NewRow("info", "request"))
            /\ bad' = [bad EXCEPT !.overridden = @ \/ Overrides(s)]
            /\ ss' = [ss EXCEPT ![s] = Idle]
       ELSE /\ ss' = [ss EXCEPT ![s] = IF reg.st \in Reviewable THEN ToldOf(s) ELSE Idle]
            /\ UNCHANGED <<reg, rows, bad>>
    /\ UNCHANGED <<acts, cs, lk, nt>>

\* markNotApproved: the reason is saved as a staff note first (left out), then warranty_review_step
\* from IN_REVIEW (one from before the review: also from Approved), with not_approved_reason in the
\* patch; refused, the note is deleted. Code: then, under the review only, it takes back the
\* request-for-more emails still waiting. Fixed: certificate emails still waiting too, for every
\* registration.
DenySteps(s) ==
    /\ ss[s].pc = "dstep"
    /\ IF reg.st \in (IF Old THEN OldDenyFrom ELSE InReview) /\ ~Unseen(s)
       THEN LET take == ~Old \/ Fixed IN
            /\ reg' = [reg EXCEPT !.st = "not_approved", !.reason = TRUE, !.denyFrom = reg.st]
            /\ ss' = [ss EXCEPT ![s] = IF take THEN [Idle EXCEPT !.pc = "dtake"] ELSE Idle]
            /\ bad' = [bad EXCEPT !.leftInfo = @ \/ (~take /\ LeftInfo("not_approved", rows)),
                                  !.leftCert = @ \/ (~take /\ LeftCert("not_approved", rows)),
                                  !.overridden = @ \/ Overrides(s)]
       ELSE /\ ss' = [ss EXCEPT ![s] = IF reg.st \in (IF Old THEN OldDenyFrom ELSE InReview) THEN ToldOf(s) ELSE Idle]
            /\ UNCHANGED <<reg, bad>>
    /\ UNCHANGED <<rows, acts, cs, lk, nt>>

DenyTakesBack(s) ==
    /\ ss[s].pc = "dtake"
    /\ rows' = [i \in DOMAIN rows |-> IF Waiting(rows[i]) /\ (rows[i].kind = "info" \/ Fixed) THEN Dismiss(rows[i]) ELSE rows[i]]
    /\ ss' = [ss EXCEPT ![s] = Idle]
    /\ bad' = [bad EXCEPT !.leftInfo = @ \/ LeftInfo(reg.st, rows'), !.leftCert = @ \/ LeftCert(reg.st, rows')]
    /\ UNCHANGED <<reg, acts, cs, lk, nt>>

\* reopenRegistration: warranty_review_step from Doesn't qualify, back to the status its read chose.
Reopens(s) ==
    /\ ss[s].pc = "reopen"
    /\ reg' = IF reg.st = "not_approved" THEN [reg EXCEPT !.st = ss[s].back] ELSE reg
    /\ ss' = [ss EXCEPT ![s] = Idle]
    /\ UNCHANGED <<rows, acts, cs, lk, nt, bad>>

\* undoApproval for one from before the review (quietStep): back to To review, nothing to take back.
QuietUndoes(s) ==
    /\ ss[s].pc = "qundo"
    /\ reg' = IF reg.st = "approved" THEN [reg EXCEPT !.st = "submitted"] ELSE reg
    /\ ss' = [ss EXCEPT ![s] = Idle]
    /\ UNCHANGED <<rows, acts, cs, lk, nt, bad>>

\* undoApproval under the review: warranty_review_step from Approved, cancelling the approval's own
\* emails (the approval its read found) only while each is pending, dead or already taken back. The
\* step looks at their status only, not whether a pending one was tried (and may have reached).
Undoes(s) ==
    /\ ss[s].pc = "undo"
    /\ LET cancel == {i \in DOMAIN rows : rows[i].by = "approve" /\ rows[i].ap = ss[s].ap}
           lands == reg.st = "approved" /\ \A i \in cancel : rows[i].st \in {"pending", "dead", "dismissed"}
       IN IF lands
          THEN /\ rows' = [i \in DOMAIN rows |-> IF i \in cancel /\ Waiting(rows[i]) THEN Dismiss(rows[i]) ELSE rows[i]]
               /\ reg' = [reg EXCEPT !.st = ss[s].back]
               /\ bad' = [bad EXCEPT !.undoneReached = @ \/ \E i \in cancel : rows[i].st = "pending" /\ rows[i].tried]
          ELSE UNCHANGED <<rows, reg, bad>>
    /\ ss' = [ss EXCEPT ![s] = Idle]
    /\ UNCHANGED <<acts, cs, lk, nt>>

\* resendCertificate: warranty_review_step from the status it read, the certificate email with it
\* (and a certificate_resent line on the timeline, which undoBlocker sees).
Resends(s) ==
    /\ ss[s].pc = "sstep"
    /\ IF reg.st = ss[s].seen
       THEN /\ rows' = Append(rows, NewRow("cert", "resend"))
            /\ reg' = [reg EXCEPT !.resent = TRUE]
       ELSE UNCHANGED <<rows, reg>>
    /\ ss' = [ss EXCEPT ![s] = Idle]
    /\ UNCHANGED <<acts, cs, lk, nt, bad>>

----
\* The add-photos link (/api/warranty/more-info): its read (status, and the photos already there),
\* then warranty_review_step from Needs more info to Resubmitted, whose patch is the photos it read
\* plus the new ones. A refused step (409, "isn't waiting") leaves them free to try again.
CustomerReads(c) ==
    /\ cs[c].pc = "ready"
    /\ reg.st = "flagged"
    /\ cs' = [cs EXCEPT ![c] = [pc |-> "read", seen |-> reg.photos]]
    /\ UNCHANGED <<reg, rows, ss, acts, lk, nt, bad>>

CustomerSends(c) ==
    /\ cs[c].pc = "read"
    /\ IF reg.st = "flagged"
       THEN /\ reg' = [reg EXCEPT !.st = "resubmitted", !.photos = cs[c].seen \cup {c}, !.landed = @ \cup {c},
                                  !.answered = @ \cup {reg.reqNo}]
            /\ cs' = [cs EXCEPT ![c].pc = "done"]
            /\ bad' = [bad EXCEPT !.dupAnswer = @ \/ reg.reqNo \in reg.answered]
       ELSE /\ cs' = [cs EXCEPT ![c].pc = "ready"]
            /\ UNCHANGED <<reg, bad>>
    /\ UNCHANGED <<rows, ss, acts, lk, nt>>

\* "Email me my certificate" (sendCertificateLinks): reads which registrations open, then queues the
\* email with their links (outside the registration's lock).
LinkReads ==
    /\ Requester /\ lk = "ready" /\ Opens(reg.st)
    /\ lk' = "queue"
    /\ UNCHANGED <<reg, rows, ss, acts, cs, nt, bad>>

LinkQueues ==
    /\ lk = "queue"
    /\ rows' = Append(rows, NewRow("cert", "link"))
    /\ lk' = "done"
    /\ UNCHANGED <<reg, ss, acts, cs, nt, bad>>

\* The Form archive's resend of an old registration (/api/admin/warranty/notify): checks the
\* certificate opens, then sends straight away (no outbox).
NotifyReads ==
    /\ Requester /\ Old /\ nt = "ready" /\ Opens(reg.st)
    /\ nt' = "send"
    /\ UNCHANGED <<reg, rows, ss, acts, cs, lk, bad>>

NotifySends ==
    /\ nt = "send"
    /\ nt' = "done"
    /\ bad' = [bad EXCEPT !.certClosed = @ \/ ~Opens(reg.st)]
    /\ UNCHANGED <<reg, rows, ss, acts, cs, lk>>

----
\* The outbox (deliverDue): outbox_claim takes a pending row (sending) and the worker counts the try;
\* then Gmail takes it (sent), or it fails and waits for its next try (pending, tried: a timeout may
\* still have reached the inbox), or the address is refused (dead). Nothing checks the registration
\* again before sending.
Claims(i) ==
    /\ rows[i].st = "pending"
    /\ rows' = [rows EXCEPT ![i].st = "sending"]
    /\ bad' = [bad EXCEPT !.certClosed = @ \/ (rows[i].kind = "cert" /\ ~Opens(reg.st)),
                          !.infoAfter = @ \/ (rows[i].kind = "info" /\ reg.st \in Decided)]
    /\ UNCHANGED <<reg, ss, acts, cs, lk, nt>>

Delivers(i) ==
    /\ rows[i].st = "sending"
    /\ \/ rows' = [rows EXCEPT ![i].st = "sent", ![i].tried = FALSE]
       \/ /\ GmailFails /\ ~rows[i].tried
          /\ rows' = [rows EXCEPT ![i].st = "pending", ![i].tried = TRUE]
       \/ /\ GmailFails
          /\ rows' = [rows EXCEPT ![i].st = "dead", ![i].tried = FALSE]
    /\ UNCHANGED <<reg, ss, acts, cs, lk, nt, bad>>

----
Next ==
    \/ \E s \in Staff, op \in {"approve", "ask", "deny", "back", "resend"} : Starts(s, op)
    \/ \E s \in Staff : \/ ApproveSteps(s) \/ ApproveTakesBack(s) \/ QuietApproves(s) \/ AskSteps(s)
                        \/ DenySteps(s) \/ DenyTakesBack(s) \/ Reopens(s) \/ QuietUndoes(s) \/ Undoes(s) \/ Resends(s)
                        \/ GoesAnyway(s) \/ Cancels(s)
    \/ \E c \in Customers : CustomerReads(c) \/ CustomerSends(c)
    \/ LinkReads \/ LinkQueues \/ NotifyReads \/ NotifySends
    \/ \E i \in DOMAIN rows : Claims(i) \/ Delivers(i)

Spec == Init /\ [][Next]_vars

\* A short view of each state for traces: add "ALIAS Trace" to a config.
RowText(r) == r.kind \o "/" \o r.by \o ":" \o r.st \o (IF r.tried THEN "+tried" ELSE "")
Trace == [status |-> reg.st, outbox |-> [i \in DOMAIN rows |-> RowText(rows[i])], staff |-> [s \in Staff |-> ss[s].pc],
          customers |-> [c \in Customers |-> cs[c].pc], photos |-> reg.photos, request |-> lk, archive |-> nt]

----
\* Rules, in plain words (the recheck skill has the same table).

\* The certificate is emailed only after approval, and never for one that doesn't qualify: an email
\* with the certificate link is only ever started while that link opens.
CertificateOnlyWhenItOpens == ~bad.certClosed

\* Doesn't qualify takes back a certificate email still waiting to go (a resend waiting for a retry).
NoCertificateLeftForDoesntQualify == ~bad.leftCert

\* Two staff approving at once, a double press or a retry never queue two certificates: at most one
\* approval's certificate email that hasn't been taken back.
OneCertificatePerApproval == Cardinality({i \in DOMAIN rows : rows[i].by = "approve" /\ rows[i].st # "dismissed"}) <= 1

\* An approval is undone only while nobody has its certificate (undoApproval: "Once the customer has
\* the certificate it stands"): never once a try of its email failed, which may still have reached
\* the inbox (undoBlocker).
UndoOnlyBeforeAnyoneHasIt == ~bad.undoneReached

\* Doesn't qualify always carries the reviewer's reason.
DoesntQualifyHasReason == reg.st = "not_approved" => reg.reason

\* What the customer adds lands only while the registration is waiting on them (Needs more info), so
\* never after staff approved it or marked it Doesn't qualify.
AdditionsOnlyWhileWaiting == ~bad.lateAddition

\* Each request for more is answered (moved to Resubmitted) at most once.
OneAnswerPerRequest == ~bad.dupAnswer

\* The photos a customer added stay on the registration.
AddedPhotosStay == reg.landed \subseteq reg.photos

\* An approval or Doesn't qualify takes back the request-for-more emails still waiting to go.
NoRequestLeftAfterDecision == ~bad.leftInfo

\* No "we need a little more" email starts going out after the registration is approved or marked
\* Doesn't qualify.
NoRequestSentAfterDecision == ~bad.infoAfter

\* An approval that emails the certificate was confirmed first (the photo viewer's second press, the
\* registration page's confirm, Curtis Live's card).
EmailingApprovalIsConfirmed == ~bad.unconfirmed

\* A reviewer's Approve, Ask for more or Doesn't qualify never lands on a decision (Approved, Doesn't
\* qualify) that someone else made after they looked at the registration (or were told about it):
\* they're told who changed it, and may then go ahead anyway (Told).
NoDecisionOverriddenUnseen == ~bad.overridden

\* A registration from before the review: approving it emails nobody, and nobody is asked for more.
OldRegistrationEmailsNobody == Old => ~\E i \in DOMAIN rows : rows[i].by \in {"approve", "request"}
====
