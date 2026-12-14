---- MODULE ContractorTeam ----
\* Who owns and belongs to a contractor company in the contractor portal (/portal): the
\* contractor_members rows (role, and status invited / active / disabled), the hidden automatic
\* companies Pro accounts get, invitations, and the team changes owners and Crazy Seal staff make.
\*
\* Fixed = FALSE is the code at 81aa14d (2026-12-05, before the day's fixes); Fixed = TRUE is the
\* code after them (050_contractor_team_guards.sql and 040's release, with link.ts, provision.ts,
\* members.ts, invite.ts and view-as.ts calling them). What the fixes changed:
\*   - every change to a team takes a lock on the contractor and the database checks, as the change
\*     lands, that M keeps an active owner (contractor_members_guard): WritesChange is refused then;
\*   - claiming M by its email is one locked step (claim_contractor_owner): no active owner, and not
\*     taken off M's team since (contractor_member_removals, evRemoved);
\*   - leaving the automatic company is one locked step (release_auto_company), and anything made
\*     in an automatic company nobody works in any more is refused (contractor_record_guard);
\*   - turning access back on makes someone active only if they had accepted (accepted_at: here
\*     joinedOk, which is exactly when that row was made active);
\*   - "has an owner" means an active owner everywhere: claims, Forgot password activation, View as.
\*
\* 2026-12-08 (wave2/11-simple-portal-team): the tier below owners and admins is one role, Team member
\* (contractor_members.role = 'member', 066_simple_portal_team.sql), whose owner picks switches for what
\* they see and do (contractor_members.access). The old fixed roles (sales manager, sales rep,
\* operations) are no longer given. In the model, invites in the team start are as Team member, and a
\* team change can now move someone (an owner too, while M keeps another active owner) to Team member
\* (op "tomember": changeMemberRole to 'member', which the database's last-owner guard checks like a
\* demotion). A Team member never manages the team (MayManage: owners and admins only). Their switches
\* change neither role nor status, so they're outside the model; their rules are tested in
\* tests/security/team-access.test.mjs and docs/statecharts/replay/crazy-seal/team-switches.test.mjs.
\* Also from that day: an owner or staff can make someone an owner (op "promote"; admins can't), and
\* every team write (role, access off and on, remove) is filtered on the role its check read, so a
\* change decided on someone's old role never lands after their role changed (Fixed: the write
\* checks mem[t].role = pend[a].role). Rule AdminsNeverChangeOwners: an admin's change never lands
\* on an owner, even one made an owner while the admin's change was on its way.
\*
\* 2026-12-14 (bc78356d, wave2/10's Getting started): getViewerState and syncProAccounts read the automatic
\* company's Getting started before releasing it and copy it to the real contractor after the link
\* (src/lib/onboarding/carry.ts). That touches only the onboarding tables, so it is outside the model;
\* inviteMember's release copies nothing (the skill says what that loses).
\*
\* Code this model describes (chore/nextjs-security-patch, 2026-12-05):
\*   src/lib/contractor/viewer.ts      getViewerState, on every portal page load and at the start of
\*                                     every portal write (portalAction). It links an account whose
\*                                     email is a contractor's own (linkAsOwner), gives anyone else an
\*                                     automatic company (provisionCompany), moves an automatic
\*                                     company's owner to their real contractor (releaseAutoCompany,
\*                                     then linkAsOwner), and activates an invited member whose email
\*                                     is the contractor's own
\*   src/lib/contractor/provision.ts   provisionCompany; releaseAutoCompany (reads, then deletes)
\*   src/lib/contractor/link.ts        matchContractor, linkAsOwner, syncProAccounts (staff's
\*                                     "Bring Pro Hub accounts over")
\*   src/lib/contractor/invite.ts      inviteMember, which releases an automatic company first
\*   src/lib/contractor/invitation-actions.ts   accept and decline
\*   src/lib/contractor/members.ts     changeMemberRole, setMemberAccess, removeMember, and their
\*                                     "only active owner" check (lastOwnerProblem)
\*   src/lib/contractor/team-actions.ts and src/lib/portal/admin/contractor-portal-actions.ts
\*                                     the portal's Team page (owners, admins) and the staff page
\*   src/lib/pro/view-as.ts            contractorView: the account View as of a contractor shows
\*
\* Start = "team": contractor M's team is two active owners, Oli (added first) and Ann. Ivy has a
\* Pro account and her own automatic company, empty so far; her email is no contractor's. Staff,
\* Oli and Ann change the team (whoever is in Actors); staff or an owner invite Ivy as a Team member;
\* Ivy makes a project in her company, loads the portal, accepts or declines.
\*
\* Start = "unclaimed": M is on Crazy Seal's list with Eve's email and nobody on its team. Eve signed
\* up before that, so she owns her automatic company (empty so far). Eve's requests in two tabs
\* (Movers "Tab1", "Tab2": a page load, or making a project, whose check is the same page-load code)
\* and staff's sync ("Sync") can each move her to M. Staff add a person to M as owner (Invitees:
\* Ivy, who has no account yet, and/or Eve), open View as on M, and change the team. Ivy sets her
\* password from the invite email.
\*
\* Abstractions: each request is cut at the awaits that matter: one step for the reads before a
\* write (taken together), then one step for the write. Taking reads together only removes
\* interleavings, so a break the model finds can happen, but a rule that holds holds for these cuts.
\* Records made in the automatic company are one flag. Oli and Ann don't load the portal after
\* they are taken off M (they would get automatic companies of their own), and Ivy gets none in
\* the unclaimed start. A request checks its member once, at its start.
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS
    Fixed,      \* the code after the fixes of 2026-12-05 (FALSE: as it was at 81aa14d)
    Start,      \* "team" or "unclaimed"
    Actors,     \* who changes M's team: "Staff" and/or members' names
    Invitees,   \* who staff or an owner may add to M
    Movers      \* unclaimed start: Eve's tabs ("Tab1", "Tab2") and staff's sync ("Sync")

People == IF Start = "team" THEN {"Oli", "Ann", "Ivy"} ELSE {"Eve", "Ivy"}
AutoOwner == IF Start = "team" THEN "Ivy" ELSE "Eve"     \* the one automatic company's owner
OwnEmail == "Eve"                                         \* M's email on record is Eve's
InviteRole == IF Start = "team" THEN "member" ELSE "owner"   \* a Team member; staff usually add a contractor's owner
Ops == {"demote", "tomember", "promote", "disable", "enable", "remove"}

VARIABLES
    mem,         \* mem[p]: p's contractor_members row: [co: "M", "Auto" or "none", role, st]
    order,       \* M's rows in the order they were made (View as takes the earliest owner)
    signedIn,    \* signedIn[p]: p has signed in or set a password (last_login_at or password_hash)
    autoRecords, \* something (a project, customer, quote...) was made in the automatic company
    pend,        \* pend[a]: the team change actor a has checked and not written yet
    inv,         \* the invite being sent: [pc, who]
    mv,          \* mv[m]: Eve's request m (or staff's sync): [pc, goal, vco: the company its viewer has]
    mk,          \* team start: Ivy making a project: "idle", or "Auto" once her check read it
    joinedOk,    \* joinedOk[p]: p is on M's team by accepting, by M's own email, or from the start
    offFlag,     \* offFlag[p]: p's access was turned off, and nobody has turned it on or invited them since
    everActive,  \* M has had an active owner
    claimedOver, \* an account was linked as M's owner while M already had an owner
    viewShows,   \* what the last View as of M showed: "none", "portal" or "personal"
    evRemoved,   \* Fixed: Eve was taken off M's team (a contractor_member_removals row) and not invited back
    adminOverOwner \* an admin's team change landed on someone who was an owner by then

vars == <<mem, order, signedIn, autoRecords, pend, inv, mv, mk, joinedOk, offFlag, everActive, claimedOver, viewShows, evRemoved, adminOverOwner>>

NoRow == [co |-> "none", role |-> "none", st |-> "none"]
Row(c, r, s) == [co |-> c, role |-> r, st |-> s]
\* role: the target's role the check read; arole: the actor's own role then ("staff" for staff).
Idle == [op |-> "none", t |-> "none", on |-> FALSE, role |-> "none", arole |-> "none"]
MvIdle == [pc |-> "idle", goal |-> "none", vco |-> "none"]

OwnersWith(S) == {p \in People : mem[p].co = "M" /\ mem[p].role = "owner" /\ mem[p].st \in S}
\* members.ts lastOwnerProblem (and import_contractor_leads, orders): an owner counts when active.
HasActiveOwner == OwnersWith({"active"}) # {}
\* link.ts matchContractor, invite.ts activateContractorOwner, view-as.ts contractorView: an owner
\* counts unless their access is off, so an invited owner counts.
HasOwnerNotOff == OwnersWith({"active", "invited"}) # {}
\* What the claim, Forgot password and View as checks call "has an owner": before the fix an owner
\* whose access isn't off; Fixed, an active owner (hasActiveOwner in link.ts), as everywhere.
HasOwnerForClaims == IF Fixed THEN HasActiveOwner ELSE HasOwnerNotOff

Drop(s, p) == SelectSeq(s, LAMBDA q : q # p)

Init ==
    /\ mem = IF Start = "team"
             THEN [p \in People |-> IF p = "Ivy" THEN Row("Auto", "owner", "active") ELSE Row("M", "owner", "active")]
             ELSE [p \in People |-> IF p = "Eve" THEN Row("Auto", "owner", "active") ELSE NoRow]
    /\ order = IF Start = "team" THEN <<"Oli", "Ann">> ELSE <<>>
    /\ signedIn = [p \in People |-> Start = "team" \/ p = "Eve"]
    /\ autoRecords = FALSE
    /\ pend = [a \in Actors |-> Idle]
    /\ inv = [pc |-> "idle", who |-> "none"]
    /\ mv = [m \in Movers |-> MvIdle]
    /\ mk = "idle"
    /\ joinedOk = [p \in People |-> Start = "team" /\ p # "Ivy"]
    /\ offFlag = [p \in People |-> FALSE]
    /\ everActive = (Start = "team")
    /\ claimedOver = FALSE
    /\ viewShows = "none"
    /\ evRemoved = FALSE
    /\ adminOverOwner = FALSE

----
\* Team changes: members.ts, called by team-actions.ts (an owner or admin on the Team page) and by
\* contractor-portal-actions.ts (staff). The check is portalAction('team.manage') and
\* canManageMember for a member (staff may change anyone), findMember, and lastOwnerProblem: refused
\* when the target is the only active owner. The write is filtered on (pro_user_id, contractor_id)
\* only, not on the role or status the check saw.

OnlyActiveOwner(t) == mem[t].role = "owner" /\ mem[t].st = "active" /\ OwnersWith({"active"}) \ {t} = {}

MayManage(a, t) ==
    \/ a = "Staff"
    \/ /\ a \in People
       /\ mem[a].co = "M" /\ mem[a].st = "active" /\ mem[a].role \in {"owner", "admin"}
       /\ a # t
       /\ ~(mem[a].role = "admin" /\ mem[t].role = "owner")

Allowed(t, op) ==
    CASE op = "demote"  -> mem[t].role = "owner" /\ ~OnlyActiveOwner(t)
      \* changeMemberRole(target, 'member'): from owner (lastOwnerProblem) or admin.
      [] op = "tomember" -> mem[t].role \in {"owner", "admin"} /\ ~OnlyActiveOwner(t)
      \* changeMemberRole(target, 'owner'): anyone who isn't an owner yet.
      [] op = "promote"  -> mem[t].role # "owner"
      [] op = "disable" -> mem[t].st # "disabled" /\ ~OnlyActiveOwner(t)
      [] op = "enable"  -> mem[t].st = "disabled"
      [] op = "remove"  -> ~OnlyActiveOwner(t)

ChecksChange(a, t, op) ==
    /\ pend[a] = Idle
    /\ mem[t].co = "M"
    /\ MayManage(a, t)
    /\ Allowed(t, op)
    \* assignableRoles: only an owner (or staff) gives the owner role.
    /\ (op = "promote" => IF a = "Staff" THEN TRUE ELSE mem[a].role = "owner")
    \* setMemberAccess decides "back on" from the target it read: active if they ever signed in.
    /\ pend' = [pend EXCEPT ![a] = [op |-> op, t |-> t, on |-> signedIn[t], role |-> mem[t].role, arole |-> IF a = "Staff" THEN "staff" ELSE mem[a].role]]
    /\ UNCHANGED <<evRemoved, mem, order, signedIn, autoRecords, inv, mv, mk, joinedOk, offFlag, claimedOver, viewShows>>

WritesChange(a) ==
    /\ pend[a] # Idle
    /\ LET t == pend[a].t
           op == pend[a].op
           \* Fixed: the database refuses a change that leaves M with no active owner, as it lands.
           \* Fixed: the write is filtered on the role the check read (2026-12-08).
           here == /\ mem[t].co = "M"
                   /\ ~(Fixed /\ op \in {"demote", "tomember", "disable", "remove"} /\ OnlyActiveOwner(t))
                   /\ (Fixed => mem[t].role = pend[a].role)
       IN /\ mem' = IF ~here THEN mem
                    ELSE CASE op = "demote"  -> [mem EXCEPT ![t].role = "admin"]
                           [] op = "tomember" -> [mem EXCEPT ![t].role = "member"]
                           [] op = "promote"  -> [mem EXCEPT ![t].role = "owner"]
                           [] op = "disable" -> [mem EXCEPT ![t].st = "disabled"]
                           \* Fixed: active only for someone who had accepted (accepted_at, as it is now).
                           [] op = "enable"  -> [mem EXCEPT ![t].st = IF (IF Fixed THEN joinedOk[t] ELSE pend[a].on) THEN "active" ELSE "invited"]
                           [] op = "remove"  -> [mem EXCEPT ![t] = NoRow]
          /\ order' = IF here /\ op = "remove" THEN Drop(order, t) ELSE order
          /\ joinedOk' = IF here /\ op = "remove" THEN [joinedOk EXCEPT ![t] = FALSE] ELSE joinedOk
          /\ offFlag' = IF here /\ op = "disable" THEN [offFlag EXCEPT ![t] = TRUE]
                        ELSE IF here /\ op = "enable" THEN [offFlag EXCEPT ![t] = FALSE]
                        ELSE offFlag
          /\ evRemoved' = (evRemoved \/ (Fixed /\ here /\ op = "remove" /\ t = OwnEmail))
    /\ pend' = [pend EXCEPT ![a] = Idle]
    /\ UNCHANGED <<signedIn, autoRecords, inv, mv, mk, claimedOver, viewShows>>

----
\* releaseAutoCompany(p) (provision.ts 126-136), its reads: no seat at all is "released"; a seat on
\* an automatic company with nobody else in it and nothing made there yet can go; anything else is
\* refused. Returns where the caller goes next.
ReleaseNext(p, after, refused) ==
    IF mem[p].co = "none" THEN after
    ELSE IF /\ mem[p].co = "Auto"
            /\ Cardinality({q \in People : mem[q].co = "Auto"}) <= 1
            /\ ~autoRecords
         THEN "rdelete"
         ELSE refused

\* Its write: delete the seat on the automatic company it read.
DropAutoSeat(p) == IF mem[p].co = "Auto" THEN [mem EXCEPT ![p] = NoRow] ELSE mem

\* Fixed: release_auto_company checks and removes the seat in one locked step (then deletes the
\* empty company): the rcheck step does both.
ReleasesNow(p) == Fixed /\ ReleaseNext(p, "x", "refused") = "rdelete"

----
\* inviteMember (invite.ts 153-233): staff ("Add person") or an owner or admin (Team page). It reads
\* the person's account and team: already on M is refused; on an automatic company it releases that
\* first (190); then it inserts the 'invited' row (200), which fails if they have a row by then.
InviteStarts(p) ==
    /\ inv.pc = "idle"
    /\ p \in Invitees
    /\ mem[p].co # "M"
    /\ inv' = [pc |-> IF mem[p].co = "Auto" THEN "rcheck" ELSE "insert", who |-> p]
    /\ UNCHANGED <<evRemoved, mem, order, signedIn, autoRecords, pend, mv, mk, joinedOk, offFlag, claimedOver, viewShows>>

InviteRChecks ==
    /\ inv.pc = "rcheck"
    /\ IF ReleasesNow(inv.who)
       THEN mem' = DropAutoSeat(inv.who) /\ inv' = [inv EXCEPT !.pc = "insert"]
       ELSE inv' = [inv EXCEPT !.pc = ReleaseNext(inv.who, "insert", "idle")] /\ UNCHANGED mem
    /\ UNCHANGED <<evRemoved, order, signedIn, autoRecords, pend, mv, mk, joinedOk, offFlag, claimedOver, viewShows>>

InviteRDeletes ==
    /\ inv.pc = "rdelete"
    /\ mem' = DropAutoSeat(inv.who)
    /\ inv' = [inv EXCEPT !.pc = "insert"]
    /\ UNCHANGED <<evRemoved, order, signedIn, autoRecords, pend, mv, mk, joinedOk, offFlag, claimedOver, viewShows>>

InviteInserts ==
    /\ inv.pc = "insert"
    /\ LET p == inv.who IN
       IF mem[p].co = "none"
       THEN /\ mem' = [mem EXCEPT ![p] = Row("M", InviteRole, "invited")]
            /\ order' = Append(order, p)
            /\ joinedOk' = [joinedOk EXCEPT ![p] = FALSE]
            /\ offFlag' = [offFlag EXCEPT ![p] = FALSE]
            \* Invited back: the removal note goes.
            /\ evRemoved' = (evRemoved /\ p # OwnEmail)
       ELSE UNCHANGED <<evRemoved, mem, order, joinedOk, offFlag>>
    /\ inv' = [pc |-> "idle", who |-> "none"]
    /\ UNCHANGED <<signedIn, autoRecords, pend, mv, mk, claimedOver, viewShows>>

----
\* Unclaimed start: Eve's requests and staff's sync. A tab's request is a page load ("load") or a
\* project being made ("create"): both start with getViewerState. Its first step reads Eve's row and
\* matchContractor: Eve's email is M's, so it is a match while M has no owner whose access is on
\* (link.ts 59-65). The sync (syncProAccounts) reads the same and has no provision or activate step.
\* vco is the company the request's viewer ends up with: the row it read first, until a step
\* replaces it.
\* Fixed: and Eve wasn't taken off M's team (matchContractor's wasRemoved).
Match == ~HasOwnerForClaims /\ ~(Fixed /\ evRemoved)

\* After the page-load steps: a load or the sync is done; a create writes into the company its
\* viewer has.
Finish(m, vco) == IF mv[m].goal = "create" THEN [pc |-> "write", goal |-> "create", vco |-> vco] ELSE MvIdle

MoverStarts(m, goal) ==
    /\ mv[m].pc = "idle"
    /\ goal \in (IF m = "Sync" THEN {"sync"} ELSE {"load", "create"})
    /\ goal = "create" => ~autoRecords
    /\ LET e == mem[OwnEmail]
           next == CASE e.co = "none" /\ Match                              -> "link0"     \* viewer 109-114, sync 141
                     [] e.co = "none" /\ ~Match /\ goal # "sync"           -> "provision" \* viewer 116
                     [] e.co = "Auto" /\ e.st = "active" /\ Match           -> "rcheck"    \* viewer 135-137, sync 133
                     [] e.co = "M" /\ e.st = "invited" /\ goal # "sync"     -> "activate"  \* viewer 147-156
                     [] e.co # "none" /\ e.st = "active" /\ goal = "create"
                        /\ ~(e.co = "Auto" /\ Match)                        -> "write"     \* the viewer is that company
                     [] OTHER                                               -> "idle"
       IN /\ next # "idle"
          /\ mv' = [mv EXCEPT ![m] = [pc |-> next, goal |-> goal, vco |-> e.co]]
    /\ UNCHANGED <<evRemoved, mem, order, signedIn, autoRecords, pend, inv, mk, joinedOk, offFlag, claimedOver, viewShows>>

\* releaseAutoCompany's reads. Refused: the viewer keeps the automatic company.
MoverRChecks(m) ==
    /\ mv[m].pc = "rcheck"
    /\ IF ReleasesNow(OwnEmail)
       THEN mem' = DropAutoSeat(OwnEmail) /\ mv' = [mv EXCEPT ![m].pc = "link"]
       ELSE /\ mv' = [mv EXCEPT ![m] = LET n == ReleaseNext(OwnEmail, "link", "refused") IN
                                       IF n = "refused" THEN Finish(m, mv[m].vco) ELSE [mv[m] EXCEPT !.pc = n]]
            /\ UNCHANGED mem
    /\ UNCHANGED <<evRemoved, order, signedIn, autoRecords, pend, inv, mk, joinedOk, offFlag, claimedOver, viewShows>>

MoverRDeletes(m) ==
    /\ mv[m].pc = "rdelete"
    /\ mem' = DropAutoSeat(OwnEmail)
    /\ mv' = [mv EXCEPT ![m].pc = "link"]
    /\ UNCHANGED <<evRemoved, order, signedIn, autoRecords, pend, inv, mk, joinedOk, offFlag, claimedOver, viewShows>>

\* linkAsOwner: insert Eve as M's active owner; fails (23505) if she has a row by then. Before the
\* fix it didn't look at M's owners again; Fixed, claim_contractor_owner checks again in the same
\* locked step: no active owner, and Eve not taken off M's team. After a release (viewer 137-144), a failed link leaves the viewer on
\* the automatic company it read; with no row at the start (viewer 110-114) it reads her row again.
MoverLinks(m) ==
    /\ mv[m].pc \in {"link", "link0"}
    /\ LET won == mem[OwnEmail].co = "none" /\ (Fixed => (~HasActiveOwner /\ ~evRemoved)) IN
       /\ IF won
          THEN /\ mem' = [mem EXCEPT ![OwnEmail] = Row("M", "owner", "active")]
               /\ order' = Append(order, OwnEmail)
               /\ joinedOk' = [joinedOk EXCEPT ![OwnEmail] = TRUE]
               /\ claimedOver' = (claimedOver \/ HasOwnerForClaims)
          ELSE UNCHANGED <<evRemoved, mem, order, joinedOk, claimedOver>>
       /\ mv' = [mv EXCEPT ![m] = Finish(m, IF won THEN "M"
                                            ELSE IF mv[m].pc = "link0" THEN mem[OwnEmail].co
                                            ELSE mv[m].vco)]
    /\ UNCHANGED <<evRemoved, signedIn, autoRecords, pend, inv, mk, offFlag, viewShows>>

\* provisionCompany: reuses her automatic company (import_key 'auto:<id>') and makes her its owner;
\* if she has a row by then, it returns that row.
MoverProvisions(m) ==
    /\ mv[m].pc = "provision"
    /\ mem' = IF mem[OwnEmail].co = "none" THEN [mem EXCEPT ![OwnEmail] = Row("Auto", "owner", "active")] ELSE mem
    /\ mv' = [mv EXCEPT ![m] = Finish(m, mem'[OwnEmail].co)]
    /\ UNCHANGED <<evRemoved, order, signedIn, autoRecords, pend, inv, mk, joinedOk, offFlag, claimedOver, viewShows>>

\* The contractor's own email, invited: the update is filtered on status 'invited'; the viewer is M.
MoverActivates(m) ==
    /\ mv[m].pc = "activate"
    /\ IF mem[OwnEmail].co = "M" /\ mem[OwnEmail].st = "invited"
       THEN /\ mem' = [mem EXCEPT ![OwnEmail].st = "active"]
            /\ joinedOk' = [joinedOk EXCEPT ![OwnEmail] = TRUE]
       ELSE UNCHANGED <<evRemoved, mem, joinedOk>>
    /\ mv' = [mv EXCEPT ![m] = Finish(m, "M")]
    /\ UNCHANGED <<evRemoved, order, signedIn, autoRecords, pend, inv, mk, offFlag, claimedOver, viewShows>>

\* createProject's insert, into the company its viewer had (project-actions.ts 153-167).
\* Fixed: contractor_record_guard refuses a write into an automatic company nobody works in any more.
AutoTakesWrites == ~Fixed \/ \E q \in People : mem[q].co = "Auto" /\ mem[q].st # "disabled"
MoverWrites(m) ==
    /\ mv[m].pc = "write"
    /\ autoRecords' = (autoRecords \/ (mv[m].vco = "Auto" /\ AutoTakesWrites))
    /\ mv' = [mv EXCEPT ![m] = MvIdle]
    /\ UNCHANGED <<evRemoved, mem, order, signedIn, pend, inv, mk, joinedOk, offFlag, claimedOver, viewShows>>

----
\* Team start: Ivy makes a project (createProject, or any portal write). Her email is no
\* contractor's, so portalAction's getViewerState just reads her automatic company; the insert uses it.
CreateStarts ==
    /\ Start = "team"
    /\ mk = "idle"
    /\ ~autoRecords
    /\ mem[AutoOwner].co = "Auto" /\ mem[AutoOwner].st = "active"
    /\ mk' = "Auto"
    /\ UNCHANGED <<evRemoved, mem, order, signedIn, autoRecords, pend, inv, mv, joinedOk, offFlag, claimedOver, viewShows>>

CreateWrites ==
    /\ mk = "Auto"
    /\ autoRecords' = (autoRecords \/ AutoTakesWrites)
    /\ mk' = "idle"
    /\ UNCHANGED <<evRemoved, mem, order, signedIn, pend, inv, mv, joinedOk, offFlag, claimedOver, viewShows>>

\* Ivy loads the portal with no row (team start): provisionCompany gives her automatic company back.
IvyLoads ==
    /\ Start = "team"
    /\ mem["Ivy"].co = "none"
    /\ mem' = [mem EXCEPT !["Ivy"] = Row("Auto", "owner", "active")]
    /\ UNCHANGED <<evRemoved, order, signedIn, autoRecords, pend, inv, mv, mk, joinedOk, offFlag, claimedOver, viewShows>>

\* acceptInvitation / declineInvitation: only for someone signed in whose portal shows the
\* invitation (not M's own email, which activates on load); both filter on status 'invited'.
Accepts(p) ==
    /\ p # OwnEmail /\ signedIn[p]
    /\ mem[p].co = "M" /\ mem[p].st = "invited"
    /\ mem' = [mem EXCEPT ![p].st = "active"]
    /\ joinedOk' = [joinedOk EXCEPT ![p] = TRUE]
    /\ UNCHANGED <<evRemoved, order, signedIn, autoRecords, pend, inv, mv, mk, offFlag, claimedOver, viewShows>>

Declines(p) ==
    /\ p # OwnEmail /\ signedIn[p]
    /\ mem[p].co = "M" /\ mem[p].st = "invited"
    /\ mem' = [mem EXCEPT ![p] = NoRow]
    /\ order' = Drop(order, p)
    /\ UNCHANGED <<evRemoved, signedIn, autoRecords, pend, inv, mv, mk, joinedOk, offFlag, claimedOver, viewShows>>

\* Ivy opens the invite email's link and sets a password (it signs her in).
SetsPassword(p) ==
    /\ ~signedIn[p]
    /\ mem[p].co = "M"
    /\ signedIn' = [signedIn EXCEPT ![p] = TRUE]
    /\ UNCHANGED <<evRemoved, mem, order, autoRecords, pend, inv, mv, mk, joinedOk, offFlag, claimedOver, viewShows>>

\* Staff open View as on M (view-as.ts contractorView: the earliest owner whose access isn't off,
\* else a base view), and the portal loads it (viewer.ts): an invited member's account gets the
\* personal portal with the invitation (147-165); otherwise the contractor's portal.
\* Fixed: contractorView takes an active owner only (an invited one hasn't taken the company), and
\* viewer.ts shows the contractor's portal in a view whatever the member's own invitation says.
OwnerNotOff(p) == mem[p].role = "owner" /\ (IF Fixed THEN mem[p].st = "active" ELSE mem[p].st # "disabled")
StaffViewsAs ==
    /\ LET owners == SelectSeq(order, OwnerNotOff)
           shows == IF owners = <<>> THEN "portal"
                    ELSE IF mem[Head(owners)].st = "invited" THEN "personal" ELSE "portal"
       IN viewShows' = shows
    /\ UNCHANGED <<evRemoved, mem, order, signedIn, autoRecords, pend, inv, mv, mk, joinedOk, offFlag, claimedOver>>

Steps ==
    \/ \E a \in Actors, t \in People, op \in Ops : ChecksChange(a, t, op)
    \/ \E a \in Actors : WritesChange(a)
    \/ \E p \in People : InviteStarts(p)
    \/ InviteRChecks \/ InviteRDeletes \/ InviteInserts
    \/ \E m \in Movers, g \in {"load", "create", "sync"} : MoverStarts(m, g)
    \/ \E m \in Movers : MoverRChecks(m) \/ MoverRDeletes(m) \/ MoverLinks(m) \/ MoverProvisions(m) \/ MoverActivates(m) \/ MoverWrites(m)
    \/ CreateStarts \/ CreateWrites \/ IvyLoads
    \/ \E p \in People : Accepts(p) \/ Declines(p) \/ SetsPassword(p)
    \/ StaffViewsAs

\* A write by an actor who was an admin when they checked, landing on someone who is an owner now.
AdminWritesOverOwner ==
    \E a \in Actors :
        /\ pend[a] # Idle /\ pend'[a] = Idle
        /\ pend[a].arole = "admin"
        /\ mem[pend[a].t].role = "owner"
        /\ mem' # mem

Next ==
    /\ Steps
    /\ everActive' = (everActive \/ HasActiveOwner')
    /\ adminOverOwner' = (adminOverOwner \/ AdminWritesOverOwner)

Spec == Init /\ [][Next]_vars

----
\* Rules, in the code's own words where it has them.

\* members.ts 11, contractor-portal-actions.ts 17-18: "a team always keeps an active owner".
TeamKeepsAnActiveOwner == everActive => HasActiveOwner

\* link.ts 8-11: an account is linked as a contractor's owner only when its email is the
\* contractor's own "and that contractor has no owner yet"; otherwise "their owner adds people".
ClaimOnlyWhileOwnerless == ~claimedOver

\* provision.ts 121-124: leaving the automatic company happens "only when nothing has been made
\* there yet ... so no projects, customers, quotes or roofs are ever stranded".
NothingLeftInAutoCompany == ~(autoRecords /\ mem[AutoOwner].co = "M")

\* invitation-actions.ts 12-13: "Being invited never puts someone on a team by itself"; viewer.ts
\* 158: "Anyone else accepts first". The exception is the contractor's own email (viewer.ts 150).
OnlyAcceptingJoins == \A p \in People : (mem[p].co = "M" /\ mem[p].st = "active") => joinedOk[p]

\* Someone whose access was turned off doesn't get back on the team until someone turns it on or
\* invites them again.
OffStaysOff == \A p \in People : offFlag[p] => (mem[p].co # "M" \/ mem[p].st = "disabled")

\* view-as.ts 25-27, viewer.ts 20-22: View as of a contractor opens that contractor's portal (its
\* owner's account, or a base view when nobody on the team has an account).
ViewAsOpensThePortal == viewShows # "personal"

\* "Has an owner" means the same thing wherever it's checked: what the claim, Forgot password and
\* View as checks call an owner is what members.ts keeps (an active owner). Fixed, there is one
\* definition (hasActiveOwner), so this holds by construction.
OwnerMeansTheSame == HasOwnerForClaims = HasActiveOwner

\* roles.ts canManageMember: "admins manage everyone except owners" — also when someone is made an
\* owner while an admin's change to them is on its way (members.ts filters each write on the role read).
AdminsNeverChangeOwners == ~adminOverOwner
====
