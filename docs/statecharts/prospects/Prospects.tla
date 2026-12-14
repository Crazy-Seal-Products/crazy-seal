---- MODULE Prospects ----
\* Admin > Marketing > Prospects: the research queue and the board. People press Research next
\* (the best company nobody has checked yet, held for them for 20 minutes), open companies from
\* the lists, save research (where they looked, what they found, the verdict), move companies
\* between stages, and mark them do not contact, while holds run out and are renewed.
\*
\* Code this model describes (bc78356d, live 2026-12-14):
\*   supabase/migrations/069_prospects.sql   prospect_claim_next (Research next: one locked step,
\*                                     FOR UPDATE SKIP LOCKED), prospect_log_research (refused when a
\*                                     check was saved after the page opened: seen_checked_at),
\*                                     prospect_set_stage (only from the stage the person saw:
\*                                     p_expect), prospect_set_do_not_contact. Each is one
\*                                     transaction that writes its prospect_log line.
\*   src/lib/prospects/actions.ts      logResearch, moveProspect, setDoNotContact,
\*                                     claimNextProspect, keepHold (a plain update filtered on the
\*                                     holder and stage 'new'); each starts with
\*                                     requirePortalAdmin('prospects')
\*   src/lib/prospects/stages.ts       stageAfterResearch (prospect_research_stage's rule)
\*   src/app/portal/admin/prospects/[id]/page.tsx and
\*   src/components/portal/admin/prospects/ResearchForm.tsx, ResearchNext.tsx, StageMenu.tsx,
\*   ProspectBoard.tsx                 what the page reads (last_checked_at, stage, the hold), the
\*                                     form's Save, Save & next and Skip, keepHold every 5 minutes
\*                                     while the form is open and the hold is theirs, moves with
\*                                     their `expect`
\*
\* Abstractions. Each request is cut at the awaits that matter: Research next's database call is
\* one locked step, then the company's page is drawn (its read); a save, move or flag is one
\* database call made from what that page showed. Time is only "a hold ran out" (Expires): the
\* holder's tab was closed or the computer slept, so keepHold didn't renew it. checks[c] stands
\* for last_checked_at (it changes with every saved check); the model stops following saves that
\* land at MaxChecks. Skip passes
\* only the company on screen (the flow's list of passed-over ids is longer). Undo of a move is a
\* move expecting the stage it moved to, so it is the same step. The contacts, findings and the
\* fit guess don't change the order of events, so they're left out; the queue's order is Queue.
\* Sales reps don't have the Prospects section (SALES_SECTIONS), so requirePortalAdmin sends them
\* away before anything runs: Rep never takes a step here (the replay and
\* tests/prospects/prospects.test.mjs press every action as a rep).
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS
    Researchers,  \* Admins and Staff, who have Prospects
    Rep,          \* a Sales rep (no Prospects section), or "none"
    Size,         \* how many companies: 1 (X) or 2 (X, then Y, in Research next's order)
    MoveTo,       \* the stages the menu or the board moves companies to in this run
    MaxChecks     \* saved checks per company the model follows

None == "none"
\* The companies in Research next's order (fit_score DESC, id): X is the better guess.
Queue == IF Size = 1 THEN <<"X">> ELSE <<"X", "Y">>
Cos == {Queue[i] : i \in 1..Len(Queue)}
People == IF Rep = None THEN Researchers ELSE Researchers \cup {Rep}
Verdicts == {"good_fit", "need_info", "not_fit"}
ResearchStages == {"new", "researching", "good_fit", "not_fit"}
ContactStages == {"reached_out", "talking"}
NoHold == [who |-> None, live |-> FALSE]
NoForm == [co |-> None, seen |-> 0, stage |-> None, held |-> FALSE]
NoBreaks == [doubleHanded |-> FALSE, unseenCheck |-> FALSE, badResearchMove |-> FALSE, staleMove |-> FALSE,
             dncContact |-> FALSE, notAsShown |-> FALSE, checkedAgain |-> FALSE]
Min(S) == CHOOSE i \in S : \A j \in S : i <= j

\* prospect_research_stage (069) and stageAfterResearch (stages.ts): research moves a company only
\* while it is being checked; once someone reached out, only a move does.
ResearchStage(s, v) ==
    IF s \notin ResearchStages THEN s
    ELSE CASE v = "good_fit" -> "good_fit" [] v = "not_fit" -> "not_fit" [] OTHER -> "researching"

VARIABLES
    stage,    \* prospects.stage
    verdict,  \* prospects.verdict: the latest research's verdict, or None
    reason,   \* prospects.not_fit_reason: "given" or None
    checks,   \* how many checks were saved (last_checked_at changes with each)
    dnc,      \* prospects.do_not_contact
    hold,     \* claimed_by_email and claimed_until: [who, live: the 20 minutes haven't run out]
    logV,     \* the verdict on the company's latest research line in prospect_log, or None
    req,      \* req[p]: the company Research next just gave p, before its page is drawn, or None
    form,     \* form[p]: the company page p has open: [co, seen: checks then, stage then, held: the hold was theirs then]
    broke,    \* the rules' flags: a step that breaks one sets it
    wit       \* witnesses: [expiredTaken, lateSave], paths the owner was told can happen

vars == <<stage, verdict, reason, checks, dnc, hold, logV, req, form, broke, wit>>

Init ==
    /\ stage = [c \in Cos |-> "new"]
    /\ verdict = [c \in Cos |-> None]
    /\ reason = [c \in Cos |-> None]
    /\ checks = [c \in Cos |-> 0]
    /\ dnc = [c \in Cos |-> FALSE]
    /\ hold = [c \in Cos |-> NoHold]
    /\ logV = [c \in Cos |-> None]
    /\ req = [p \in People |-> None]
    /\ form = [p \in People |-> NoForm]
    /\ broke = NoBreaks
    /\ wit = [expiredTaken |-> FALSE, lateSave |-> FALSE]

\* The company's page as drawn for p (and as it comes back after p's own change: revalidatePath).
Page(p, c, st, ck, h) == [co |-> c, seen |-> ck, stage |-> st, held |-> h.who = p /\ h.live]

----
\* "Research next" (and Save & next, Skip): prospect_claim_next. Not checked, not do not contact,
\* not already a contractor, and nobody else's hold live (or it's p's own); the best first. The
\* row it takes is locked (FOR UPDATE SKIP LOCKED), so two people at once get different companies.
\* It lets go of p's other holds on companies still Not checked, and holds this one for p.
Eligible(c, p, sk) ==
    /\ stage[c] = "new" /\ ~dnc[c] /\ c \notin sk
    /\ (hold[c].who \in {None, p} \/ ~hold[c].live)

NextClaims(p, sk) ==
    /\ p \in Researchers
    /\ req[p] = None
    /\ sk \in IF form[p] = NoForm THEN {{}} ELSE {{}, {form[p].co}}
    /\ LET idx == {i \in 1..Len(Queue) : Eligible(Queue[i], p, sk)} IN
       /\ idx # {}
       /\ LET c == Queue[Min(idx)] IN
          /\ hold' = [d \in Cos |-> IF d = c THEN [who |-> p, live |-> TRUE]
                                   ELSE IF hold[d].who = p /\ stage[d] = "new" THEN NoHold
                                   ELSE hold[d]]
          /\ req' = [req EXCEPT ![p] = c]
          /\ broke' = [broke EXCEPT !.doubleHanded = @ \/ (hold[c].who \notin {None, p} /\ hold[c].live),
                                    !.checkedAgain = @ \/ checks[c] > 0]
          /\ wit' = [wit EXCEPT !.expiredTaken = @ \/ (hold[c].who \notin {None, p} /\ ~hold[c].live)]
    /\ UNCHANGED <<stage, verdict, reason, checks, dnc, logV, form>>

\* The flow address opens: the company's page is drawn (heldByMe: the hold is live and theirs).
NextOpens(p) ==
    /\ req[p] # None
    /\ form' = [form EXCEPT ![p] = Page(p, req[p], stage[req[p]], checks[req[p]], hold[req[p]])]
    /\ req' = [req EXCEPT ![p] = None]
    /\ UNCHANGED <<stage, verdict, reason, checks, dnc, hold, logV, broke, wit>>

\* Opening a company from a list, the board or search (no hold). The page says if someone else
\* holds it ("Check with them before you save").
Opens(p, c) ==
    /\ p \in Researchers
    /\ req[p] = None
    /\ form[p] # Page(p, c, stage[c], checks[c], hold[c])
    /\ form' = [form EXCEPT ![p] = Page(p, c, stage[c], checks[c], hold[c])]
    /\ UNCHANGED <<stage, verdict, reason, checks, dnc, hold, logV, req, broke, wit>>

\* Twenty minutes pass without keepHold (the tab was closed, or the computer slept).
Expires(c) ==
    /\ hold[c].who # None /\ hold[c].live
    /\ hold' = [hold EXCEPT ![c].live = FALSE]
    /\ UNCHANGED <<stage, verdict, reason, checks, dnc, logV, req, form, broke, wit>>

\* keepHold, every 5 minutes while the form is open and its page said the hold was theirs: a
\* plain update filtered on claimed_by_email = theirs and stage 'new' (it doesn't look at
\* claimed_until, so it also renews a hold that ran out if nobody took it since).
Keeps(p) ==
    /\ form[p].held
    /\ LET c == form[p].co IN
       /\ hold[c].who = p /\ stage[c] = "new" /\ ~hold[c].live
       /\ hold' = [hold EXCEPT ![c].live = TRUE]
    /\ UNCHANGED <<stage, verdict, reason, checks, dnc, logV, req, form, broke, wit>>

----
\* Save (or Save & next): logResearch -> prospect_log_research. Refused when a check was saved
\* after the page was drawn ("X saved a check on this ... after you opened it ... press Save again
\* to add yours"): the page comes back with that check, and the form keeps what was typed. It
\* doesn't look at the hold: it saves whoever holds the company, and lets go of the hold.
Saves(p, v) ==
    /\ form[p] # NoForm
    /\ v \in Verdicts
    /\ LET c == form[p].co IN
       \* The bound stops saves that would land; a refused one is always tried.
       /\ checks[c] < MaxChecks \/ checks[c] # form[p].seen
       /\ IF checks[c] # form[p].seen
          THEN /\ form' = [form EXCEPT ![p] = Page(p, c, stage[c], checks[c], hold[c])]
               /\ UNCHANGED <<stage, verdict, reason, checks, hold, logV, broke, wit>>
          ELSE LET to == ResearchStage(stage[c], v) IN
               /\ stage' = [stage EXCEPT ![c] = to]
               /\ verdict' = [verdict EXCEPT ![c] = v]
               /\ logV' = [logV EXCEPT ![c] = v]
               /\ checks' = [checks EXCEPT ![c] = @ + 1]
               /\ reason' = [reason EXCEPT ![c] = IF to = "not_fit" THEN (IF v = "not_fit" THEN "given" ELSE @)
                                                  ELSE IF to # stage[c] THEN None ELSE @]
               /\ hold' = [hold EXCEPT ![c] = NoHold]
               /\ form' = [form EXCEPT ![p] = Page(p, c, to, checks[c] + 1, NoHold)]
               /\ broke' = [broke EXCEPT !.unseenCheck = @ \/ checks[c] # form[p].seen,
                                         !.badResearchMove = @ \/ (to # stage[c] /\ stage[c] \notin ResearchStages),
                                         !.notAsShown = @ \/ to # ResearchStage(form[p].stage, v)]
               /\ wit' = [wit EXCEPT !.lateSave = @ \/ (hold[c].who \notin {None, p} /\ hold[c].live)]
    /\ UNCHANGED <<dnc, req>>

\* The stage menu or the board: moveProspect(id, to, reason, expect = the stage the page showed)
\* -> prospect_set_stage. Refused while do not contact for Reached out and Talking, and when it was
\* moved since ("Someone just moved it to ..."). Not a fit always comes with its reason (the menu
\* asks; the server refuses without one). It lets go of any hold.
Moves(p, to) ==
    /\ form[p] # NoForm
    /\ to \in MoveTo /\ to # form[p].stage
    /\ LET c == form[p].co
           lands == ~(dnc[c] /\ to \in ContactStages) /\ stage[c] = form[p].stage IN
       /\ stage' = [stage EXCEPT ![c] = IF lands THEN to ELSE @]
       /\ reason' = [reason EXCEPT ![c] = IF ~lands THEN @ ELSE IF to = "not_fit" THEN "given" ELSE None]
       /\ hold' = [hold EXCEPT ![c] = IF lands THEN NoHold ELSE @]
       /\ form' = [form EXCEPT ![p] = Page(p, c, stage'[c], checks[c], hold'[c])]
       /\ broke' = [broke EXCEPT !.staleMove = @ \/ (lands /\ stage[c] # form[p].stage),
                                 !.dncContact = @ \/ (lands /\ dnc[c] /\ to \in ContactStages)]
    /\ UNCHANGED <<verdict, checks, dnc, logV, req, wit>>

\* Do not contact on or off: prospect_set_do_not_contact, with its 'note' line; lets go of any hold.
SetsDnc(p) ==
    /\ form[p] # NoForm
    /\ LET c == form[p].co IN
       /\ dnc' = [dnc EXCEPT ![c] = ~@]
       /\ hold' = [hold EXCEPT ![c] = NoHold]
       /\ form' = [form EXCEPT ![p] = Page(p, c, stage[c], checks[c], NoHold)]
    /\ UNCHANGED <<stage, verdict, reason, checks, logV, req, broke, wit>>

Next ==
    \/ \E p \in Researchers : \E sk \in SUBSET Cos : NextClaims(p, sk)
    \/ \E p \in People : NextOpens(p) \/ Keeps(p) \/ SetsDnc(p)
    \/ \E p \in People, c \in Cos : Opens(p, c)
    \/ \E c \in Cos : Expires(c)
    \/ \E p \in People, v \in Verdicts : Saves(p, v)
    \/ \E p \in People, to \in MoveTo : Moves(p, to)

Spec == Init /\ [][Next]_vars

----
\* Rules, in the words of 069 and the pages where they have them.

\* "Research next ... nobody else has open": two people pressing at once never get the same
\* company while someone's hold on it is live.
NeverSameCompanyWhileHeld == ~broke.doubleHanded

\* 069: "One company held per person at a time."
OneLiveHoldEach == \A p \in People : Cardinality({c \in Cos : hold[c].who = p /\ hold[c].live}) <= 1

\* "Research next opens the best company nobody has checked yet": it never hands out a company
\* that has a saved check.
NextOnlyUnchecked == ~broke.checkedAgain

\* 069: "Someone saved a check after this person's page was drawn: say so rather than replace
\* their verdict unseen." No save lands over a check its author hadn't seen, whoever holds the
\* company.
SaveSeesTheLatestCheck == ~broke.unseenCheck

\* "Every check is logged": the company's verdict is always the verdict on its latest research
\* line (one transaction writes both).
EveryVerdictLogged == \A c \in Cos : verdict[c] = logV[c]

\* 069: "Saving research moves a company that is still being checked (new, researching, good_fit,
\* not_fit); once it is being contacted (reached_out, talking, won) only a stage move does."
ResearchMovesOnlyWhileChecking == ~broke.badResearchMove

\* StageMenu: "Someone else's move a moment earlier is never overwritten: you're told where it is now."
MovesOnlyFromTheStageSeen == ~broke.staleMove

\* 069: "They asked not to be contacted: it can't go to Reached out or Talking until that's turned off."
NoContactWhileDoNotContact == ~broke.dncContact

\* "Not a fit (with a reason)".
NotFitHasAReason == \A c \in Cos : stage[c] = "not_fit" => reason[c] = "given"

\* Sales reps are excluded: nothing of theirs is ever held, open or saved.
RepsExcluded == Rep # None => (form[Rep] = NoForm /\ req[Rep] = None /\ \A c \in Cos : hold[c].who # Rep)

\* ResearchForm: "Saving moves it to <stage>" / "Stays in <stage>": a save leaves the company in
\* the stage the form said it would.
SaveMovesAsShown == ~broke.notAsShown

\* Witnesses: meant to break. Their shortest traces show paths the owner was told about.
\* "An expired hold can be taken by someone else."
ExpiredHoldNeverTaken == ~wit.expiredTaken
\* The first holder's late save, after their hold ran out and someone else took the company.
NoSaveOverAnotherLiveHold == ~wit.lateSave
====
