---- MODULE ViewAs ----
\* "View as": an admin opens a dealer's or a contractor's portal from the Crazy Seal Admin, and can work
\* in it as them (since 2026-12-05; before that it was read-only).
\*
\* Code this model describes (uncommitted working tree on chore/nextjs-security-patch, 2026-12-05):
\*   src/lib/pro/view-as.ts                  startViewAs, getViewAs, endViewAs, the signed cookie
\*                                           (u = an account, c = a roster customer, k = a contractor)
\*   src/app/api/admin/view-as/route.ts      View as (pro_user_id, customer_id) and Open portal (contractor_id)
\*   src/app/api/admin/view-as/exit/route.ts the portal banner's "Back to admin" (PortalFrame.tsx), and the
\*                                           same button on the welcome page (/portal/welcome/, WelcomeIntro.tsx)
\*   src/app/api/admin/view-as/demo/route.ts New contractor demo (2026-12-14): endViewAs, then startViewAs of a
\*                                           fresh demo login, so PressesExit then StartsView (no action of its own)
\*   src/app/api/pro/auth/logout/route.ts    the portal's Sign out, which is Exit while a view cookie is there
\*   src/lib/contractor/viewer.ts            getViewerState, which every portal page (/portal) loads
\*   src/lib/contractor/guard.ts             portalAction / accountAction, which let View as make changes
\*   src/lib/pro/context.ts                  loadProContext, which syncs pro_users from Shopify
\*   src/lib/portal/admin/auth.ts, permissions.ts  getPortalAdmin and adminCan, each cached for a minute
\*
\* Fixed = TRUE is the code since the 2026-11-10 fix (today.cfg). Fixed = FALSE is the code before
\* it (before.cfg). The fix:
\*   1. loadProContext skips its pro_users sync while isViewingAs().
\*   2. getViewAs (viewedUser), on a base view, looks for the dealer's account first and shows that.
\*   3. Exit (the logout route when hasViewAsCookie(), and since then also /api/admin/view-as/exit)
\*      runs endViewAs, which always deletes the view cookie and logs the exit for the admin the
\*      cookie names (logEnd).
\*   4. startViewAs logs an exit (logEnd) for the view it replaces.
\* Portal = TRUE adds what came with the contractor portal (a1f3833, 2026-11-24): Open portal on a
\* contractor (the k cookie), contractor owners who are invited before they sign in, and A as a Sales
\* rep (the role that gets View as by default, src/lib/portal/admin/sections.ts). PermissionCache = TRUE
\* adds the one-minute caches of a staff row (auth.ts, memo staff:<id>) and of the permission matrix
\* (permissions.ts, memo admin-permissions): a change made on one server reaches the others within a
\* minute (the code until the fixes below). Portal is TRUE and PermissionCache FALSE in today.cfg, both TRUE in
\* before-fixes.cfg, and both FALSE in before.cfg, which keeps the model of the old code
\* as it was (the caches were there then too, but before.cfg leaves them out so its results stay
\* comparable). ActsInView = TRUE is the code since 2026-12-05 (today.cfg): a change made from the
\* portal tab goes through as the dealer while the view counts (portalAction, accountAction and the
\* /api/pro write routes no longer refuse View as, except the password route: staff never set the
\* dealer's password, which isn't modeled). ActsInView = FALSE (before.cfg): every change was
\* refused. The fixes of the same day (today.cfg): PermissionCache = FALSE, since the staff row and
\* the permission matrix are read fresh on every request (auth.ts, permissions.ts: React's
\* per-request cache only), and ActiveOwnerView = TRUE: contractorView takes an active owner only
\* (an invited one hasn't taken the company) and getViewerState shows the contractor's portal in a
\* view whatever the member's own invitation says. before-fixes.cfg is the code before them.
\*
\* StaffView = TRUE adds a Developer's View as of a staff member (2026-12-10, wave1/1-sales-quote-flow):
\* B is a Developer and can look at the admin as A (getStaffView in auth.ts, a second cookie). While it
\* is on, getPortalAdmin answers as A, so getViewAs compares the contractor cookie with A, not B.
\* Changes are refused throughout (getPortalAdmin refuses server actions, src/proxy.ts API writes),
\* except Exit. Signing in or out ends it. StaffViewSeesNoPortal = TRUE is the fix: getViewAs counts
\* no contractor view while a staff view is on (view-as.ts, admin.viewedBy), so a view A left in the
\* browser doesn't show to B. today.cfg has both; staff-view-unguarded.cfg is the code without the fix.
\*
\* Abstractions: one browser, with no Pro Hub session of its own. Admins A and B take turns signing in
\* to the admin there; A opens the views and can lose View as, and B shows what another admin in the
\* same browser gets. Three targets: Mike has an account whose stored details lag the Shopify copy (so
\* a page load syncs them, once); Ruth is on the roster with no account until she signs up; Kirk
\* Roofing is a contractor that belongs to another sales rep, with no owner account until someone
\* uses Forgot password with its email on record (or staff add its owner), which makes an owner
\* account that stays invited until it signs in. "Exit pressed" is tracked only while the cookie it
\* failed to remove is still in the browser. The cookie's hour runs out in one step, and the browser
\* drops it then. The log can tell an expired view ended (it started an hour earlier), so expiry
\* closes its log entry. A server with a stale cache is one with A's role as it was before A lost
\* View as; any request can land on one until the minute is up.
EXTENDS Naturals

CONSTANTS Fixed, Portal, PermissionCache, ActsInView, ActiveOwnerView, StaffView, StaffViewSeesNoPortal

Admins == {"A", "B"}

VARIABLES
    signedIn,       \* who is signed in to the admin in this browser: "none", "A" or "B"
    aAllowed,       \* A's role still includes View as
    staleAllowed,   \* some server still has A's role from before A lost View as (under a minute ago)
    cookieBy,       \* the view cookie names this admin; "none" when there is no cookie
    target,         \* whose portal the cookie opens: "mike", "ruthBase", "ruthAccount" or "kirk"
    ruthAccount,    \* Ruth has signed up for an account
    kirkOwner,      \* Kirk Roofing's owner account: "none", "invited" or "active"
    changedInView,  \* a page load during a view synced Mike's account (after that it matches the copy)
    strayChange,    \* a change from the portal tab went through a view whose admin isn't signed in or allowed View as
    staleBase,      \* a page showed Ruth's no-account base view after she had an account
    leaked,         \* a page showed a portal to someone the view wasn't for
    wrongPortal,    \* Open portal on Kirk Roofing showed something other than Kirk Roofing's portal
    repSawOthers,   \* A, a Sales rep, saw the quotes of a contractor that belongs to another rep
    exited,         \* "Exit admin view" was pressed and the cookie is still there
    logOpen,        \* View as starts in admin_view_as_log with no exit and no expiry yet
    staffView       \* the staff View as cookie names A (StaffView): "none" or "A"

vars == <<signedIn, aAllowed, staleAllowed, cookieBy, target, ruthAccount, kirkOwner, changedInView,
          strayChange, staleBase, leaked, wrongPortal, repSawOthers, exited, logOpen, staffView>>

Allowed(a) == IF a = "A" THEN aAllowed ELSE TRUE
\* adminCan('view_as') as one server answers it: on a stale server, A still has View as.
AllowedOn(a, stale) == Allowed(a) \/ (stale /\ a = "A")

\* B, a Developer, is looking at the admin as A (getStaffView: the cookie names A and B is signed in).
LookingAsA == StaffView /\ signedIn = "B" /\ staffView = "A"
\* Who getPortalAdmin answers as: the signed-in admin, or A while B looks as A.
Acting == IF LookingAsA THEN "A" ELSE signedIn

\* getViewAs on a server: a valid cookie, the admin it names is who getPortalAdmin answers as, and
\* their role allows View as. With the fix, never while B looks as A.
UsableOn(stale) == cookieBy # "none" /\ Acting = cookieBy /\ AllowedOn(cookieBy, stale) /\ ~(StaffViewSeesNoPortal /\ LookingAsA)
Usable == UsableOn(FALSE)

\* The servers a request can land on: an up-to-date one, or (within the minute) a stale one.
Servers == {FALSE} \cup (IF staleAllowed THEN {TRUE} ELSE {})

Init ==
    /\ signedIn = "none"
    /\ aAllowed = TRUE
    /\ staleAllowed = FALSE
    /\ cookieBy = "none"
    /\ target = "mike"
    /\ ruthAccount = FALSE
    /\ kirkOwner = "none"
    /\ changedInView = FALSE
    /\ strayChange = FALSE
    /\ staleBase = FALSE
    /\ leaked = FALSE
    /\ wrongPortal = FALSE
    /\ repSawOthers = FALSE
    /\ exited = FALSE
    /\ logOpen = 0
    /\ staffView = "none"

\* A sign-in also ends a staff View as left in the browser (startAdminSession, verifyStaffCredentials).
SignsIn(a) ==
    /\ signedIn = "none"
    /\ signedIn' = a
    /\ staffView' = "none"
    /\ UNCHANGED <<aAllowed, staleAllowed, cookieBy, target, ruthAccount, kirkOwner, changedInView, strayChange, staleBase, leaked, wrongPortal, repSawOthers, exited, logOpen>>

\* endAdminSession ends the admin session only (both its cookies, so every server sees it at once)
\* and a staff View as; the contractor view cookie stays in the browser.
SignsOut ==
    /\ signedIn # "none"
    /\ signedIn' = "none"
    /\ staffView' = "none"
    /\ UNCHANGED <<aAllowed, staleAllowed, cookieBy, target, ruthAccount, kirkOwner, changedInView, strayChange, staleBase, leaked, wrongPortal, repSawOthers, exited, logOpen>>

\* B, a Developer, presses View as on A in View as staff or Users & roles (startStaffView), or "Back to my view" (endStaffView,
\* which also runs when the cookie's two hours run out).
StartsStaffView ==
    /\ StaffView
    /\ signedIn = "B"
    /\ staffView = "none"
    /\ staffView' = "A"
    /\ UNCHANGED <<signedIn, aAllowed, staleAllowed, cookieBy, target, ruthAccount, kirkOwner, changedInView, strayChange, staleBase, leaked, wrongPortal, repSawOthers, exited, logOpen>>

EndsStaffView ==
    /\ staffView # "none"
    /\ staffView' = "none"
    /\ UNCHANGED <<signedIn, aAllowed, staleAllowed, cookieBy, target, ruthAccount, kirkOwner, changedInView, strayChange, staleBase, leaked, wrongPortal, repSawOthers, exited, logOpen>>

\* A Developer unticks View as for A's role, changes A's role, or turns A's access off (Users & roles).
\* The server that saves it clears its own cache; with PermissionCache, others keep the old answer
\* for up to a minute.
LosesViewAs ==
    /\ aAllowed
    /\ aAllowed' = FALSE
    /\ staleAllowed' = PermissionCache
    /\ UNCHANGED <<signedIn, cookieBy, target, ruthAccount, kirkOwner, changedInView, strayChange, staleBase, leaked, wrongPortal, repSawOthers, exited, logOpen, staffView>>

\* The minute is up: every server reads A's role afresh.
CacheCatchesUp ==
    /\ staleAllowed
    /\ staleAllowed' = FALSE
    /\ UNCHANGED <<signedIn, aAllowed, cookieBy, target, ruthAccount, kirkOwner, changedInView, strayChange, staleBase, leaked, wrongPortal, repSawOthers, exited, logOpen, staffView>>

\* POST /api/admin/view-as: the route checks the admin and adminCan('view_as') (on whichever server
\* it lands), not which rep a contractor belongs to, then startViewAs sets the cookie (replacing any
\* earlier one) and logs a start. A roster customer opens their account if they have one, else the
\* base view; a contractor (Portal) opens its portal. Fixed: it logs an exit for the view it replaces.
StartsView(d, stale) ==
    /\ signedIn = "A"
    /\ AllowedOn("A", stale)
    /\ d = "kirk" => Portal
    /\ logOpen < 2
    /\ cookieBy' = signedIn
    /\ target' = CASE d = "mike" -> "mike"
                   [] d = "kirk" -> "kirk"
                   [] OTHER -> IF ruthAccount THEN "ruthAccount" ELSE "ruthBase"
    /\ logOpen' = IF Fixed /\ cookieBy # "none" THEN logOpen ELSE logOpen + 1
    /\ exited' = FALSE
    /\ UNCHANGED <<signedIn, aAllowed, staleAllowed, ruthAccount, kirkOwner, changedInView, strayChange, staleBase, leaked, wrongPortal, repSawOthers, staffView>>

\* Ruth signs up (her own browser).
RuthSignsUp ==
    /\ ~ruthAccount
    /\ ruthAccount' = TRUE
    /\ UNCHANGED <<signedIn, aAllowed, staleAllowed, cookieBy, target, kirkOwner, changedInView, strayChange, staleBase, leaked, wrongPortal, repSawOthers, exited, logOpen, staffView>>

\* Someone uses Forgot password with Kirk Roofing's email on record (activateContractorOwner in
\* src/lib/contractor/invite.ts), or staff add its owner: an owner account, 'invited' until it signs in.
KirkOwnerInvited ==
    /\ Portal
    /\ kirkOwner = "none"
    /\ kirkOwner' = "invited"
    /\ UNCHANGED <<signedIn, aAllowed, staleAllowed, cookieBy, target, ruthAccount, changedInView, strayChange, staleBase, leaked, wrongPortal, repSawOthers, exited, logOpen, staffView>>

\* The owner opens the emailed link and lands in the portal: getViewerState turns 'invited' into
\* 'active' for the contractor's own email (or the owner accepts the invitation).
KirkOwnerSignsIn ==
    /\ kirkOwner = "invited"
    /\ kirkOwner' = "active"
    /\ UNCHANGED <<signedIn, aAllowed, staleAllowed, cookieBy, target, ruthAccount, changedInView, strayChange, staleBase, leaked, wrongPortal, repSawOthers, exited, logOpen, staffView>>

\* The hour runs out and the browser drops the cookie.
CookieExpires ==
    /\ cookieBy # "none"
    /\ cookieBy' = "none"
    /\ logOpen' = 0
    /\ exited' = FALSE
    /\ UNCHANGED <<signedIn, aAllowed, staleAllowed, target, ruthAccount, kirkOwner, changedInView, strayChange, staleBase, leaked, wrongPortal, repSawOthers, staffView>>

\* A portal page loads (/portal: the layout and the page call getViewerState; the dashboard calls
\* loadProContext). With a view the server counts as usable it shows the target's portal; otherwise it
\* falls back to a Pro Hub session, which this browser lacks, and sends the visitor to sign in.
\* loadProContext writes pro_users when the stored Shopify id or name differ from the copy.
\* Fixed: no sync while viewing, and a base view whose dealer now has an account shows the account.
\* Kirk Roofing (k cookie): contractorView picks its earliest owner who isn't disabled (with
\* ActiveOwnerView, its earliest active owner, so an invited one gives the base view). With none, a
\* base view with the owner's role. With an active one, that account, whose role is owner. With an
\* invited one, getViewerState returns that account's personal portal and its pending invitation
\* (viewer.ts: an invited member only becomes active at their own sign-in, never in View as).
\* Kirk Roofing's portal shows the owner's role every quote (sales.view_all).
PageLoads(stale) ==
    /\ cookieBy # "none"
    /\ IF UsableOn(stale)
       THEN LET shows == IF target = "ruthBase" /\ (Fixed /\ ruthAccount) THEN "ruthAccount" ELSE target IN
            /\ staleBase' = (staleBase \/ (shows = "ruthBase" /\ ruthAccount))
            /\ changedInView' = (changedInView \/ (shows = "mike" /\ ~Fixed))
            /\ leaked' = (leaked \/ ~(signedIn = cookieBy /\ Allowed(cookieBy)))
            /\ wrongPortal' = (wrongPortal \/ (shows = "kirk" /\ kirkOwner = "invited" /\ ~ActiveOwnerView))
            /\ repSawOthers' = (repSawOthers \/ (shows = "kirk" /\ kirkOwner # "invited"))
       ELSE UNCHANGED <<staleBase, changedInView, leaked, wrongPortal, repSawOthers>>
    /\ UNCHANGED <<signedIn, aAllowed, staleAllowed, cookieBy, target, ruthAccount, kirkOwner, strayChange, exited, logOpen, staffView>>

\* A change from the portal tab (any portal server action or /api/portal route through portalAction or
\* accountAction; the /api/pro write routes the portal posts to). Each starts like a page load: with a
\* view the server counts as usable (getViewerState / getProUser → getViewAs), the change goes through
\* as the dealer (ActsInView). Otherwise there is no Pro Hub session to act as and nothing changes.
\* Before 2026-12-05 (ActsInView = FALSE) every change was refused in View as. While B looks at the
\* admin as A, every change is refused, the fix or not (getPortalAdmin refuses server actions,
\* src/proxy.ts the API writes).
TriesToChangeSomething(stale) ==
    /\ cookieBy # "none"
    /\ IF ActsInView /\ UsableOn(stale) /\ ~LookingAsA
       THEN strayChange' = (strayChange \/ ~(signedIn = cookieBy /\ Allowed(cookieBy)))
       ELSE UNCHANGED strayChange
    /\ UNCHANGED <<signedIn, aAllowed, staleAllowed, cookieBy, target, ruthAccount, kirkOwner, changedInView,
                   staleBase, leaked, wrongPortal, repSawOthers, exited, logOpen, staffView>>

\* "Exit admin view": the banner's "Back to admin" (POST /api/admin/view-as/exit, which always runs
\* endViewAs) or the logout route. It can be pressed from a tab opened while the view was usable.
\* Before the fix: the logout route ended only a usable view; otherwise it ended a Pro Hub session and
\* left the view cookie alone. Fixed: it always deletes the view cookie and logs the exit for the
\* admin the cookie names.
PressesExit ==
    /\ cookieBy # "none"
    /\ IF Usable \/ Fixed
       THEN /\ cookieBy' = "none"
            /\ logOpen' = IF logOpen > 0 THEN logOpen - 1 ELSE 0
            /\ exited' = FALSE
       ELSE /\ exited' = TRUE
            /\ UNCHANGED <<cookieBy, logOpen>>
    /\ UNCHANGED <<signedIn, aAllowed, staleAllowed, target, ruthAccount, kirkOwner, changedInView, strayChange, staleBase, leaked, wrongPortal, repSawOthers, staffView>>

Next ==
    \/ \E a \in Admins : SignsIn(a)
    \/ SignsOut
    \/ LosesViewAs
    \/ CacheCatchesUp
    \/ \E d \in {"mike", "ruth", "kirk"}, stale \in Servers : StartsView(d, stale)
    \/ RuthSignsUp
    \/ KirkOwnerInvited
    \/ KirkOwnerSignsIn
    \/ CookieExpires
    \/ \E stale \in Servers : PageLoads(stale)
    \/ \E stale \in Servers : TriesToChangeSomething(stale)
    \/ PressesExit
    \/ StartsStaffView
    \/ EndsStaffView

Spec == Init /\ [][Next]_vars

\* Rules
\* Only the admin who started a view, while signed in and allowed View as, sees the portal through it.
OnlyTheStarterSees == ~leaked
\* Opening a view and loading its pages change nothing on the dealer's account: only what the admin does in it does.
LookingChangesNothing == ~changedInView
\* Only the admin who started a view, while signed in and allowed View as, changes anything through it.
OnlyTheStarterActs == ~strayChange
\* Once the dealer has an account, View as stops showing the no-account base view.
NoBaseViewOnceTheyHaveAnAccount == ~staleBase
\* After "Exit admin view", the view can't be used again.
ExitEndsTheView == exited => ~Usable
\* The log shows every view that has ended: each start has an exit or has expired, except the view in the browser now.
LogShowsEveryView == logOpen <= (IF cookieBy # "none" THEN 1 ELSE 0)
\* Open portal on a contractor shows that contractor's portal: its owner's, or the base view while it has no owner account (view-as.ts).
OpenPortalShowsTheContractor == ~wrongPortal
\* A Sales rep sees only their own contractors' quotes and accounts, in View as as in the admin (reps/page.tsx, quotes pages).
RepsSeeOnlyTheirOwnContractors == ~repSawOthers
====
