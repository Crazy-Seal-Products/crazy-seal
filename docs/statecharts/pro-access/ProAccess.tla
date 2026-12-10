---- MODULE ProAccess ----
\* Who can get into a Pro Hub account, and since the contractor portal, into the contractor whose
\* record has the account's email: the pro who owns the email, or a stranger who only knows it.
\*
\* Code this model describes (uncommitted working tree on chore/nextjs-security-patch, 2026-12-05):
\*   src/app/api/pro/auth/signup/route.ts      sign-up
\*   src/app/api/pro/auth/request/route.ts     "email me a sign-in link"
\*   src/app/api/pro/auth/forgot/route.ts      Forgot password, which can make a contractor's owner
\*                                             (activateContractorOwner, src/lib/contractor/invite.ts)
\*   src/lib/contractor/invite.ts              invites from a team or from staff: a reset link
\*   src/lib/pro/auth.ts                       createMagicLink, consumeMagicLink, setPasswordHash,
\*                                             createSession, endAllSessions, requestOrigin
\*   src/app/api/pro/auth/callback/route.ts    a link that signs the pro in (lands in /portal)
\*   src/app/api/pro/auth/reset/route.ts       a link that sets the password (Forgot, sign-up, invites)
\*   src/app/api/pro/auth/password/route.ts    the portal Account page's Set / Change password
\*   src/lib/contractor/viewer.ts, link.ts     every portal page: an account whose email is a
\*                                             contractor's email on record becomes its owner
\*
\* Fixed = FALSE is main at 96e6068: sign-up sets a password and signs in when the email has none,
\* using a link is a read and then an unconditional update, and a reset leaves other sessions alone.
\* Fixed = TRUE is the fix (branch fix/pro-access-signup, merged since): sign-up only emails a link,
\* the password is set when that link is used, using a link is one conditional update (used_at is
\* null) so it works once, and setting a password from a link ends every other session.
\*
\* Portal = TRUE adds what the code has now that the first model left out (contractor portal,
\* a1f3833, and the Account page's password form): Forgot password with a contractor's email makes
\* the account and an invited owner seat; invites email reset links; a portal page load makes an
\* account whose email is the contractor's (with no owner yet) its owner, or turns its invited seat
\* active; staff's "sync Pro accounts" links the same way; the Account page sets a password without
\* ending other sessions; and there are two links, so a later link can follow an earlier one.
\*
\* StrangerPicksHost = TRUE assumes a request can reach the app naming a host the stranger controls.
\* Every emailed Pro Hub link is built from the request's host (requestOrigin, requestSiteOrigin), so
\* then a stranger who asks for a link to the owner's email gets a link to their own host, and the
\* owner's click hands them the token. Whether production lets a request through with such a host is
\* a question about the hosting layer, which this model doesn't decide: fixed-any-host.cfg turns it on.
\*
\* Hardened = TRUE is the fixes of 2026-12-05 on top: in production an emailed link always points at
\* the live site (emailLinkOrigin, requestSiteOrigin), so StrangerPicksHost no longer reaches a link;
\* setting a password from a link or on the Account page cancels the account's other unused links
\* (revokeOpenLinks) and the Account page ends the account's other sessions (endOtherSessions); and
\* an account is linked to the contractor with its email only once it has opened a link sent there
\* (emailProven, link.ts) and only through a trusted session: one from a link, or from a password
\* set by someone who had proved the email (044 password_set_at, pwProven here). Opening a link
\* clears a password nobody proved and ends every session (secureLinkSignIn). An invited seat
\* from Forgot password turns active on a page load only in a trusted session too.
\*
\* TakenOver = TRUE starts from an account a stranger already took over (their password and one
\* of their sessions), as the old code may have left some, to check what the fixed code does then.
\*
\* Abstractions: one email address, which is also the email on one contractor record with no owner
\* yet. The owner can read its inbox; the stranger can't. A link is used in two steps (a request
\* arrives with it while it is unused, then marks it used).
\*
\* Sessions never run out here: one lasts until an action above ends it. In the code a session also
\* ends 30 days after it was last used, and a year after sign-in at the latest. Using it renews it
\* (renewSession in src/lib/pro/auth.ts, since wave2/13-home-screen, 2026-12-09), which only ever
\* moves a live session's end later. That runs after the credential-version check, and only on a
\* row that still exists and hasn't ended, so it can't bring back a session an action ended.
\* Running out only ends sessions sooner, so leaving it out keeps every rule at least as strict.
\* The portal's sign-in page is also at /portal/sign-in/ (the same page as /pro/login/, inside the
\* portal's home screen app); the model doesn't depend on a page's address.
EXTENDS Naturals

\* PriorLink = TRUE (with TakenOver): the owner had opened a sign-in link before the stranger set the
\* password, so the email already counts as proven (the case the first-proof rule missed).
CONSTANTS Fixed, TakenOver, Portal, StrangerPicksHost, Hardened, PriorLink

People == {"Owner", "Stranger"}
Openers == {"Tab1", "Tab2"}
LinkIds == IF Portal THEN {1, 2} ELSE {1}

VARIABLES
    password,     \* whose password the account has: "none", "Owner" or "Stranger"
    account,      \* a pro_users row exists for the email
    link,         \* link[l]: "none", "unused" or "used"
    host,         \* host[l]: the host the emailed link points at, "site" or "stranger"
    leaked,       \* leaked[l]: the owner clicked link l and it went to the stranger's host
    openLink,     \* openLink[t]: the link request t arrived with while it was unused, 0 for none
    openWho,      \* openWho[t]: who sent request t
    sessions,     \* sessions[p]: how many sessions person p holds
    fromLink,     \* fromLink[l]: sign-ins link l has given
    seat,         \* the account's seat on the contractor with its email: "none", "invited" or "owner"
    pwProven      \* Hardened (044): the password was set by someone who had proved the email (password_set_at)

vars == <<password, account, link, host, leaked, openLink, openWho, sessions, fromLink, seat, pwProven>>

Init ==
    /\ password = IF TakenOver THEN "Stranger" ELSE "none"
    /\ account = TakenOver
    /\ link = [l \in LinkIds |-> IF TakenOver /\ PriorLink /\ l = 1 THEN "used" ELSE "none"]
    /\ host = [l \in LinkIds |-> "site"]
    /\ leaked = [l \in LinkIds |-> FALSE]
    /\ openLink = [t \in Openers |-> 0]
    /\ openWho = [t \in Openers |-> "Owner"]
    /\ sessions = [p \in People |-> IF TakenOver /\ p = "Stranger" THEN 1 ELSE 0]
    /\ fromLink = [l \in LinkIds |-> IF TakenOver /\ PriorLink /\ l = 1 THEN 1 ELSE 0]
    /\ seat = "none"
    /\ pwProven = FALSE

\* The host an emailed link can point at for a person's request: the stranger, their own one if
\* StrangerPicksHost (Hardened: always the site).
Hosts(p) == IF p = "Stranger" /\ StrangerPicksHost /\ ~Hardened THEN {"site", "stranger"} ELSE {"site"}
\* Someone opened a link sent to the email (emailProven).
Proven == \E l \in LinkIds : fromLink[l] > 0
\* Hardened (sessionTrusted): the owner's sessions come from links or from the owner's own password;
\* the stranger's from a password, trusted only if it was set by someone who proved the email.
Trusted(p) == p = "Owner" \/ (password = p /\ pwProven)
\* Hardened: a password set from a link or the Account page cancels every other unused link.
RevokeOthers(keep) == [l \in LinkIds |-> IF l # keep /\ link[l] = "unused" THEN "revoked" ELSE link[l]]

FreeLink == {l \in LinkIds : link[l] = "none"}
\* A new link goes into the inbox, pointing at host h.
Emails(h) ==
    LET l == CHOOSE l \in FreeLink : \A m \in FreeLink : l <= m IN
    /\ link' = [link EXCEPT ![l] = "unused"]
    /\ host' = [host EXCEPT ![l] = h]

\* signup/route.ts, only when the email has no password. Before the fix: set the password and sign
\* in at once. Fixed: only email a link to the address; whoever reads the inbox continues.
SignsUp(p, h) ==
    /\ password = "none"
    /\ h \in Hosts(p)
    /\ account' = TRUE
    /\ IF Fixed
       THEN /\ FreeLink # {}
            /\ Emails(h)
            /\ UNCHANGED <<password, sessions>>
       ELSE /\ h = "site"
            /\ password' = p
            /\ sessions' = [sessions EXCEPT ![p] = @ + 1]
            /\ UNCHANGED <<link, host>>
    /\ UNCHANGED <<leaked, openLink, openWho, fromLink, seat, pwProven>>

\* Someone asks for a link to be emailed to the address: a sign-in link (request/route.ts, which makes
\* the account if there is none), Forgot password (forgot/route.ts), or, with Portal, an invite (from
\* staff, or from any team's owner or admin: every account owns a company, provision.ts). The owner's
\* own requests name the site; a stranger's can name their host when StrangerPicksHost.
\* Portal: Forgot password when no account has the email and the contractor with it has no owner
\* makes the account and an invited owner seat first (activateContractorOwner), whoever asks.
RequestsLink(p, h, activates) ==
    /\ FreeLink # {}
    /\ h \in Hosts(p)
    \* A stranger's request for a site link is the owner's own (unless Hardened, when every link is a
    \* site link, whoever asks).
    /\ (p = "Stranger" /\ ~Hardened) => h = "stranger"
    /\ activates => (Portal /\ ~account /\ seat = "none")
    /\ Emails(h)
    /\ account' = TRUE
    /\ seat' = IF activates THEN "invited" ELSE seat
    /\ UNCHANGED <<password, leaked, openLink, openWho, sessions, fromLink, pwProven>>

\* The owner clicks a link in the inbox that points at the stranger's host: the stranger has its token.
OwnerClicksStrangersLink(l) ==
    /\ link[l] = "unused"
    /\ host[l] = "stranger"
    /\ ~leaked[l]
    /\ leaked' = [leaked EXCEPT ![l] = TRUE]
    /\ UNCHANGED <<password, account, link, host, openLink, openWho, sessions, fromLink, seat, pwProven>>

\* Who can send a request carrying link l: the owner (from the inbox) when it points at the site,
\* the stranger once it leaked.
CanUse(p, l) == (p = "Owner" /\ host[l] = "site") \/ (p = "Stranger" /\ leaked[l])

\* A request arrives with a link while it is unused. Two requests can carry one link at once (two
\* tabs, or a mail scanner opening it first).
OpensLink(t, l, p) ==
    /\ link[l] = "unused"
    /\ openLink[t] = 0
    /\ CanUse(p, l)
    /\ openLink' = [openLink EXCEPT ![t] = l]
    /\ openWho' = [openWho EXCEPT ![t] = p]
    /\ UNCHANGED <<password, account, link, host, leaked, sessions, fromLink, seat, pwProven>>

\* The request marks the link used and signs its sender in, either straight away (callback/route.ts)
\* or after setting a password (reset/route.ts); both now land in /portal. Before the fix the update
\* is by id only, so a request that read the link while unused always gets a session. Fixed: the
\* update is conditional on used_at still being null, so the request that loses does nothing, and
\* setting a password first ends every session the account has.
FinishesLink(t, setsPassword) ==
    LET l == openLink[t]
        who == openWho[t]
    IN
    /\ l # 0
    /\ openLink' = [openLink EXCEPT ![t] = 0]
    /\ IF Fixed /\ link[l] # "unused"
       THEN UNCHANGED <<link, sessions, fromLink, password, pwProven>>
       ELSE /\ link' = [(IF Hardened /\ setsPassword THEN RevokeOthers(l) ELSE link) EXCEPT ![l] = "used"]
            /\ fromLink' = [fromLink EXCEPT ![l] = @ + 1]
            \* Hardened: opening a link (secureLinkSignIn) clears a password nobody proved (044
            \* password_set_at empty) and every session; a password set from the link is proven.
            /\ LET unproven == Hardened /\ password # "none" /\ ~pwProven IN
               /\ password' = IF setsPassword THEN who ELSE IF unproven THEN "none" ELSE password
               /\ pwProven' = IF setsPassword THEN TRUE ELSE IF unproven THEN FALSE ELSE pwProven
               /\ sessions' = IF (Fixed /\ setsPassword) \/ unproven
                              THEN [p \in People |-> IF p = who THEN 1 ELSE 0]
                              ELSE [sessions EXCEPT ![who] = @ + 1]
    /\ UNCHANGED <<account, host, leaked, openWho, seat>>

\* A stranger who knows the password signs in with it (login/route.ts).
StrangerSignsIn ==
    /\ password = "Stranger"
    /\ sessions["Stranger"] < 2
    /\ sessions' = [sessions EXCEPT !["Stranger"] = @ + 1]
    /\ UNCHANGED <<password, account, link, host, leaked, openLink, openWho, fromLink, seat, pwProven>>

\* Portal: the Account page's Set / Change password (password/route.ts). Needs a session, and the
\* current password when there is one; it sets the new one. Before Hardened it ended no session;
\* Hardened, it ends every other person's sessions and cancels unused links.
SetsPasswordOnAccountPage(p) ==
    /\ Portal
    /\ sessions[p] > 0
    /\ password \in {"none", p}
    /\ password # p
    /\ password' = p
    \* Hardened: proven only in a trusted session (sessionTrusted).
    /\ pwProven' = (Hardened /\ Trusted(p))
    /\ IF Hardened
       THEN sessions' = [q \in People |-> IF q = p THEN sessions[q] ELSE 0] /\ link' = RevokeOthers(0)
       ELSE UNCHANGED <<sessions, link>>
    /\ UNCHANGED <<account, host, leaked, openLink, openWho, fromLink>>
    /\ UNCHANGED seat

\* Portal: someone signed in loads a portal page (getViewerState). With no seat, the account's email
\* is exactly the contractor's and it has no owner, so it becomes the owner (matchContractor,
\* linkAsOwner). An invited seat for the contractor's own email turns active.
PageLoads(p) ==
    /\ Portal
    /\ sessions[p] > 0
    /\ seat # "owner"
    \* Hardened: no seat yet is linked only once the account proved its email, and either way only
    \* through a trusted session (a link, or a password set from one).
    /\ (Hardened /\ seat = "none") => Proven
    /\ Hardened => Trusted(p)
    /\ seat' = "owner"
    /\ UNCHANGED <<password, account, link, host, leaked, openLink, openWho, sessions, fromLink, pwProven>>

\* Portal: staff run "sync Pro accounts" (syncProAccounts in link.ts), which links every account on
\* no team to the contractor with its email the same way, signed in or not.
StaffSyncsAccounts ==
    /\ Portal
    /\ account
    /\ seat = "none"
    /\ Hardened => (Proven /\ (password = "none" \/ pwProven))
    /\ seat' = "owner"
    /\ UNCHANGED <<password, account, link, host, leaked, openLink, openWho, sessions, fromLink, pwProven>>

Done ==
    /\ \A t \in Openers : openLink[t] = 0
    /\ UNCHANGED vars

Next ==
    \/ \E p \in People, h \in {"site", "stranger"} : SignsUp(p, h)
    \/ \E p \in People, h \in {"site", "stranger"}, a \in BOOLEAN : RequestsLink(p, h, a)
    \/ \E l \in LinkIds : OwnerClicksStrangersLink(l)
    \/ \E t \in Openers, l \in LinkIds, p \in People : OpensLink(t, l, p)
    \/ \E t \in Openers, s \in BOOLEAN : FinishesLink(t, s)
    \/ StrangerSignsIn
    \/ \E p \in People : SetsPasswordOnAccountPage(p)
    \/ \E p \in People : PageLoads(p)
    \/ StaffSyncsAccounts
    \/ Done

Spec == Init /\ [][Next]_vars

\* Rules
\* Only the person who controls the email gets into its account.
OnlyTheOwnerGetsIn == sessions["Stranger"] = 0
\* A link signs someone in at most once.
LinkWorksOnce == \A l \in LinkIds : fromLink[l] <= 1
\* The owner can always get in by email: no one else ever owns the password.
OwnerKeepsTheAccount == password \in {"none", "Owner"}
\* Once the pro owns the password (set from a link), no one else is still signed in.
AResetLocksOthersOut == password = "Owner" => sessions["Stranger"] = 0
\* The contractor whose record has this email goes only to the person who controls the email
\* (link.ts: "The account proved it owns that email to sign in, so it is that contractor").
OnlyTheOwnerGetsTheCompany == seat = "owner" => sessions["Stranger"] = 0
====
