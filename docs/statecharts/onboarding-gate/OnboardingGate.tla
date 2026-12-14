---- MODULE OnboardingGate ----
\* Contractor onboarding (/portal/get-started/, migration 065) and the welcome page before the
\* portal (/portal/welcome/, migration 070). Two parts, which the configs switch on separately:
\*
\*   The company's steps and Qualified. Members of one contractor's team work through the steps in
\*   order; finishing the last makes the company Qualified (qualifyIfDone). Staff mark it Qualified,
\*   or take it away, which also clears the steps so they start again.
\*
\*   One person's welcome video. Each person on a team plays at least a quarter of the welcome video once,
\*   before the rest of their portal opens, in one or two tabs; or says their phone can't play it
\*   ("couldn't play"), which lets them through. Staff can replace or remove the video meanwhile.
\*
\* Code this model describes (bc78356d, 2026-12-14):
\*   src/lib/onboarding/actions.ts    begin (portalAction, onboardingCounts, readOnboarding, stepOpen),
\*                                    finish (the step's upsert, ignoreDuplicates: the first time
\*                                    counts), qualifyIfDone (readOnboarding, then the update of
\*                                    qualified_at filtered on "qualified_at is null"),
\*                                    finishOnboarding; startIntroVideo, finishIntroVideo
\*   src/lib/onboarding/data.ts       readOnboarding: Qualified (contractor_onboarding) and the steps
\*                                    (contractor_onboarding_steps), two reads at the same time
\*   src/lib/onboarding/intro.ts      needsWelcome (the portal layout's redirect), noteIntroStarted
\*   src/lib/portal/admin/onboarding-actions.ts
\*                                    setContractorQualified: reads Qualified; taking it away deletes
\*                                    the steps, then writes Qualified empty; marking writes it
\*   src/app/portal/(app)/layout.tsx  sends someone who needsWelcome to /portal/welcome/
\*
\* Fixed = FALSE is the code at bc78356d. Fixed = TRUE is a proposed fix to qualifyIfDone, not in the
\* code (Get started is being restructured; replayed on the real code before it was set aside): it reads
\* Qualified (and the row's updated_at) first and the steps after that, instead of both at once,
\* and its write is filtered on updated_at as it read it. Staff take Qualified away by deleting the
\* steps first and then clearing Qualified, so steps read after "not Qualified" never date from
\* before a take-away; and a mark or take-away while the request looks changes updated_at, so the
\* write doesn't land on a row staff have changed since.
\*
\* Abstractions: the steps are 1, 2, 3, done in order (the welcome video, the customer page, the
\* practice kit, order and warranty; whether the video is a step is left out). A member's request is
\* cut at the awaits that matter: begin's read of the steps, the step's write, qualifyIfDone's two
\* reads (Qualified, the steps), then its write. Doing a step again (the practice kit, or Finish)
\* is a request whose step is already done: no write, straight to qualifyIfDone. Staff's take-away
\* is its read, the delete, then the write. View as, which never counts, is outside the model:
\* tests/onboarding/onboarding.test.mjs and the replay check it. The welcome video's
\* quarter-and-time checks are one step (they only make a save wait); a reload of the tab picks up a
\* replaced video.
EXTENDS Naturals, FiniteSets

CONSTANTS
    Fixed,          \* FALSE: bc78356d; TRUE: the proposed qualifyIfDone fix
    Members,        \* who works through the steps: e.g. {"Ann", "Bob"}
    StaffOps,       \* what staff do on the contractor's admin page: subset of {"mark", "takeaway"}
    StartQualified, \* the company starts Qualified, every step done
    Tabs,           \* the person's tabs on the welcome page: e.g. {"T1", "T2"}
    VideoChanges    \* how many times staff may add, replace or remove the welcome video

Steps == {1, 2, 3}
Before(s) == {e \in Steps : e < s}
\* steps.ts stepOpen: every step before it is done.
Open(s, done) == Before(s) \subseteq done

VARIABLES
    steps,      \* contractor_onboarding_steps: the company's done steps
    qual,       \* contractor_onboarding.qualified_by: "none", "onboarding" or "staff"
    mr,         \* mr[a]: member a's request
    st,         \* staff's request: [pc, op]
    wins,       \* onboarding's qualify writes that made the company Qualified since it last wasn't
    badQualify, \* an onboarding qualify write landed while a step wasn't done
    video,      \* accelerator_program.intro_video: "none", "V1" or "V2"
    vchanges,   \* how many times staff changed it
    view,       \* the person's contractor_intro_views row: "none", "started", "watched", "cnp"
    tb,         \* tb[t]: the person's tab t on the welcome page
    everWatched,\* the person's view has been "watched"
    moved       \* moved[a]: contractor_onboarding was written (its updated_at) since a's request read it

vars == <<steps, qual, mr, st, wins, badQualify, video, vchanges, view, tb, everWatched, moved>>
company == <<steps, qual, mr, st, wins, badQualify, moved>>
welcome == <<video, vchanges, view, tb, everWatched>>

MIdle == [pc |-> "idle", s |-> 0, first |-> FALSE, rh |-> FALSE, rs |-> FALSE, sawQ |-> "none", sawS |-> {}]
TIdle == [pc |-> "closed", url |-> "none", mode |-> "watch"]

Init ==
    /\ steps = IF StartQualified THEN Steps ELSE {}
    /\ qual = IF StartQualified THEN "onboarding" ELSE "none"
    /\ mr = [a \in Members |-> MIdle]
    /\ st = [pc |-> "idle", op |-> "none"]
    /\ wins = 0
    /\ badQualify = FALSE
    /\ video = "V1"
    /\ vchanges = 0
    /\ view = "none"
    /\ tb = [t \in Tabs |-> TIdle]
    /\ everWatched = FALSE
    /\ moved = [a \in Members |-> FALSE]

----
\* A member's request. begin(step): the steps before it are done (as read). first: not done yet.
Begins(a, s) ==
    /\ mr[a].pc = "idle"
    /\ Open(s, steps)
    /\ mr' = [mr EXCEPT ![a] = [MIdle EXCEPT !.pc = "write", !.s = s, !.first = (s \notin steps)]]
    /\ UNCHANGED <<steps, qual, st, wins, badQualify, moved>> /\ UNCHANGED welcome

\* finish: the step's upsert (ignoreDuplicates), only the first time; then qualifyIfDone.
WritesStep(a) ==
    /\ mr[a].pc = "write"
    /\ steps' = IF mr[a].first THEN steps \cup {mr[a].s} ELSE steps
    /\ mr' = [mr EXCEPT ![a].pc = "qread"]
    /\ UNCHANGED <<qual, st, wins, badQualify, moved>> /\ UNCHANGED welcome

\* qualifyIfDone's readOnboarding: Qualified and the steps. Today both reads go out at once, so
\* they land in either order; Fixed, Qualified is read first.
AfterRead(r) == IF r.rh /\ r.rs
                THEN [r EXCEPT !.pc = IF r.sawQ = "none" /\ r.sawS = Steps THEN "qwrite" ELSE "idle"]
                ELSE r

ReadsQualified(a) ==
    /\ mr[a].pc = "qread" /\ ~mr[a].rh
    /\ mr' = [mr EXCEPT ![a] = AfterRead([mr[a] EXCEPT !.rh = TRUE, !.sawQ = qual])]
    /\ moved' = [moved EXCEPT ![a] = FALSE]
    /\ UNCHANGED <<steps, qual, st, wins, badQualify>> /\ UNCHANGED welcome

ReadsSteps(a) ==
    /\ mr[a].pc = "qread" /\ ~mr[a].rs
    /\ Fixed => mr[a].rh
    /\ mr' = [mr EXCEPT ![a] = AfterRead([mr[a] EXCEPT !.rs = TRUE, !.sawS = steps])]
    /\ UNCHANGED <<steps, qual, st, wins, badQualify, moved>> /\ UNCHANGED welcome

\* The update of qualified_at, filtered on "qualified_at is null": only one lands while not Qualified.
\* Fixed: also filtered on updated_at as the request read it.
Qualifies(a) ==
    /\ mr[a].pc = "qwrite"
    /\ IF qual = "none" /\ (Fixed => ~moved[a])
       THEN /\ qual' = "onboarding"
            /\ wins' = wins + 1
            /\ badQualify' = (badQualify \/ steps # Steps)
            /\ moved' = [b \in Members |-> TRUE]
       ELSE UNCHANGED <<qual, wins, badQualify, moved>>
    /\ mr' = [mr EXCEPT ![a] = MIdle]
    /\ UNCHANGED <<steps, st>> /\ UNCHANGED welcome

----
\* Staff, on the contractor's admin page. setContractorQualified reads Qualified; "already" does nothing.
StaffReads(op) ==
    /\ st.pc = "idle"
    /\ op \in StaffOps
    /\ st' = CASE op = "mark" /\ qual = "none"     -> [pc |-> "row", op |-> op]
               [] op = "takeaway" /\ qual # "none" -> [pc |-> "delete", op |-> op]
               [] OTHER                            -> st
    /\ st' # st
    /\ UNCHANGED <<steps, qual, mr, wins, badQualify, moved>> /\ UNCHANGED welcome

\* Taking it away: the steps go first ("so a failure here leaves them Qualified").
StaffDeletesSteps ==
    /\ st.pc = "delete"
    /\ steps' = {}
    /\ st' = [st EXCEPT !.pc = "row"]
    /\ UNCHANGED <<qual, mr, wins, badQualify, moved>> /\ UNCHANGED welcome

StaffWritesRow ==
    /\ st.pc = "row"
    /\ qual' = IF st.op = "mark" THEN "staff" ELSE "none"
    /\ wins' = IF st.op = "takeaway" THEN 0 ELSE wins
    /\ st' = [pc |-> "idle", op |-> "none"]
    /\ moved' = [b \in Members |-> TRUE]
    /\ UNCHANGED <<steps, mr, badQualify>> /\ UNCHANGED welcome

----
\* The welcome video. Staff add, replace or remove it (saveIntroVideo), a bounded number of times.
StaffChangesVideo(v) ==
    /\ vchanges < VideoChanges
    /\ v # video
    /\ video' = v
    /\ vchanges' = vchanges + 1
    /\ UNCHANGED <<view, tb, everWatched>> /\ UNCHANGED company

\* needsWelcome: a video (with its length), and this person hasn't got through it.
Gated == video # "none" /\ view \in {"none", "started"}

\* A tab opens the welcome page (the layout sent them, or they went back to it): it plays the video
\* there is now. Without a video the page goes straight on.
OpensTab(t) ==
    /\ tb[t].pc = "closed"
    /\ video # "none"
    /\ view \in {"none", "started"}
    /\ tb' = [tb EXCEPT ![t] = [TIdle EXCEPT !.pc = "open", !.url = video]]
    /\ UNCHANGED <<video, vchanges, view, everWatched>> /\ UNCHANGED company

\* Reloading the page, as "The welcome video was just changed. Reload this page" asks.
Reloads(t) ==
    /\ tb[t].pc = "open"
    /\ tb[t].url # video
    /\ tb' = [tb EXCEPT ![t].url = video]
    /\ UNCHANGED <<video, vchanges, view, everWatched>> /\ UNCHANGED company

\* startIntroVideo: the start is noted once (upsert, ignoreDuplicates).
NotesStart(t) ==
    /\ tb[t].pc = "open"
    /\ view = "none"
    /\ view' = "started"
    /\ UNCHANGED <<video, vchanges, tb, everWatched>> /\ UNCHANGED company

\* finishIntroVideo's reads: the video and this person's view. "watch": a quarter of it played (and long
\* enough since the start); "cnp": the player can't play the file. Done when there's no video; refused
\* when the video was replaced; a watch with no start noted notes it and asks them to keep watching.
\* Saved when not done yet, or (a watch) when the save was "couldn't play".
FinishReads(t, mode) ==
    /\ tb[t].pc = "open"
    /\ LET save == IF mode = "watch" THEN view \in {"started", "cnp"} ELSE view \in {"none", "started"}
       IN CASE video = "none"                     -> tb' = [tb EXCEPT ![t] = TIdle] /\ UNCHANGED view
            [] tb[t].url # video                  -> FALSE   \* refused: they reload first
            [] mode = "watch" /\ view = "none"    -> view' = "started" /\ UNCHANGED tb
            [] save                               -> tb' = [tb EXCEPT ![t].pc = "saving", ![t].mode = mode] /\ UNCHANGED view
            [] OTHER                              -> tb' = [tb EXCEPT ![t] = TIdle] /\ UNCHANGED view
    /\ UNCHANGED <<video, vchanges, everWatched>> /\ UNCHANGED company

\* Its write: the upsert of outcome (and done_at), whatever the row says by then.
FinishWrites(t) ==
    /\ tb[t].pc = "saving"
    /\ view' = IF tb[t].mode = "watch" THEN "watched" ELSE "cnp"
    /\ everWatched' = (everWatched \/ tb[t].mode = "watch")
    /\ tb' = [tb EXCEPT ![t] = TIdle]
    /\ UNCHANGED <<video, vchanges>> /\ UNCHANGED company

\* A tab left closed: the person went on to the portal or left.
ClosesTab(t) ==
    /\ tb[t].pc = "open"
    /\ ~Gated
    /\ tb' = [tb EXCEPT ![t] = TIdle]
    /\ UNCHANGED <<video, vchanges, view, everWatched>> /\ UNCHANGED company

Next ==
    \/ \E a \in Members, s \in Steps : Begins(a, s)
    \/ \E a \in Members : WritesStep(a) \/ ReadsQualified(a) \/ ReadsSteps(a) \/ Qualifies(a)
    \/ \E op \in {"mark", "takeaway"} : StaffReads(op)
    \/ StaffDeletesSteps \/ StaffWritesRow
    \/ \E v \in {"none", "V1", "V2"} : StaffChangesVideo(v)
    \/ \E t \in Tabs : OpensTab(t) \/ Reloads(t) \/ NotesStart(t) \/ FinishWrites(t) \/ ClosesTab(t)
    \/ \E t \in Tabs, m \in {"watch", "cnp"} : FinishReads(t, m)
    \/ UNCHANGED vars

\* The person keeps at it: their tabs open, reload, note the start and save a watch.
Fairness ==
    \A t \in Tabs :
        /\ WF_vars(OpensTab(t)) /\ WF_vars(Reloads(t)) /\ WF_vars(NotesStart(t))
        /\ WF_vars(FinishReads(t, "watch")) /\ WF_vars(FinishWrites(t))

Spec == Init /\ [][Next]_vars
FairSpec == Spec /\ Fairness

----
\* Rules.

\* actions.ts: "Finishing the last one makes the company Qualified"; onboarding-actions.ts: taking
\* it away clears the steps, "Qualified comes back only when they finish it again". An onboarding
\* qualify never lands while a step isn't done (staff's own mark is the other way in).
QualifiedOnlyByStepsOrStaff == ~badQualify

\* actions.ts: "Only while not Qualified yet, so two last steps finishing at once qualify it once."
QualifiedOnce == wins <= 1

\* steps.ts: "Steps are done in order": a step is recorded only once the steps before it are.
StepsInOrder == \A s \in steps : Before(s) \subseteq steps

\* intro.ts: "Until a video is uploaded, nobody is sent to the welcome page."
NoWelcomeWithoutVideo == Gated => video # "none"

\* The welcome save "never goes from watched back to couldn't play" (tests/onboarding).
WatchedStaysWatched == everWatched => view = "watched"

\* Nobody is locked out for good: with the video added, replaced or removed any number of times
\* (up to VideoChanges), someone who keeps watching gets into their portal.
NobodyLockedOut == <>~Gated
====
