---
name: verify-view-as-model
description: Recheck the TLA+ model of View as (an admin opening a dealer's or a contractor's portal and working in it as them, including the base view for roster dealers and contractors with no account) after a change to it. Use when a change touches src/lib/pro/view-as.ts, src/app/api/admin/view-as/* (View as, Open portal, Back to admin), src/app/api/pro/auth/logout/route.ts, getViewerState in src/lib/contractor/viewer.ts or portalAction and accountAction in src/lib/contractor/guard.ts, the portal's View as banner (src/components/contractor/PortalFrame.tsx), loadProContext in src/lib/pro/context.ts, the Pro Hub write routes (src/app/api/pro/*), admin sign-in and its caches (src/lib/portal/admin/auth.ts, permissions.ts), which admin roles get View as (sections.ts), or the admin_view_as_log table.
---

# Verify the View as model

`docs/statecharts/view-as/ViewAs.tla` models one browser where admins A and B take turns signing in to the Crazy Seal Admin, and three targets: Mike, who has an account; Ruth, who is on the roster with no account until she signs up; and Kirk Roofing, a contractor that belongs to another sales rep and has no owner account until someone uses Forgot password with its email on record (or staff add its owner), which makes an owner account that stays invited until it signs in. A is a Sales rep, the role that gets View as by default. TLC checks every order of View as and Open portal presses, sign-ins and sign-outs, A losing View as (with servers that, before the fixes of 2026-12-05, kept A's old role for up to a minute: `PermissionCache`), Ruth signing up, Kirk Roofing's owner being invited and signing in, the cookie's hour running out, portal page loads, changes made from the portal tab (which go through as the dealer since 2026-12-05), and Exit ("Back to admin"). A pass covers the model, not the whole app.

## Rules

| Rule | In plain words |
|---|---|
| `OnlyTheStarterSees` | Only the admin who started a view, while signed in and allowed View as, sees the portal through it. |
| `OnlyTheStarterActs` | Only the admin who started a view, while signed in and allowed View as, changes anything through it. |
| `LookingChangesNothing` | Opening a view and loading its pages change nothing on the dealer's account; only what the admin does in it does. (Until 2026-12-05 this was `NothingChangesWhileViewing`, when every change in a view was refused.) |
| `NoBaseViewOnceTheyHaveAnAccount` | Once the dealer has an account, View as stops showing the no-account base view. |
| `ExitEndsTheView` | After "Exit admin view", the view can't be used again. |
| `LogShowsEveryView` | The log shows every view that has ended: each start has an exit or has expired, except the view in the browser now. |
| `OpenPortalShowsTheContractor` | Open portal on a contractor shows that contractor's portal: its owner's, or the base view while it has no owner account (`view-as.ts`). |
| `RepsSeeOnlyTheirOwnContractors` | Not checked, by design: any Sales rep may open any contractor's or dealer's portal through View as or Open portal, their own or another rep's (product decision, 2026-12-05). The rule stays in `ViewAs.tla` for reference; `today.cfg` leaves it out. |

## Coverage

Last confirmed against the uncommitted working tree on chore/nextjs-security-patch on 2026-12-05 (HEAD 81aa14d plus the working-tree changes, including the View as routes' new same-origin check, View as making changes (`ActsInView`), the staff row and permissions read fresh on every request (`PermissionCache = FALSE`), View as of a contractor taking an active owner (`ActiveOwnerView`), and the password route refusing View as). Name a newer commit here only after you confirm the model still describes the code.

`today.cfg` (`Fixed`, `Portal`, `ActsInView` and `ActiveOwnerView` TRUE, `PermissionCache` FALSE) is the code now. `before-fixes.cfg` is the same day's code before its fixes (`PermissionCache` TRUE, `ActiveOwnerView` FALSE). `before.cfg` (all FALSE) is the code before the 2026-11-10 fix, exactly as first modeled: it has no contractor portal and leaves out the one-minute caches (which the code had then too), so its results stay comparable.

The charts in `charts/` predate this update (the pele renderer wasn't available on 2026-12-05), and `view.mts` doesn't know `kirk`, `kirkOwner`, `staleAllowed`, `wrongPortal`, `repSawOthers` or `strayChange`. Update the view before the next render.

| Model action | Code |
|---|---|
| `StartsView(d, stale)` | `POST /api/admin/view-as` (the View as button: `pro_user_id` or `customer_id`; Open portal: `contractor_id`): same-origin check, `getPortalAdmin`, `adminCan('view_as')` (answered by whichever server the request lands on), then `startViewAs`, which logs the end of any view the cookie already names (`logEnd`), sets the signed cookie (`u`, `c` or `k`) and logs `start`. A roster customer opens their account if one exists, else the base view. The route doesn't check which rep a contractor or account belongs to |
| `PageLoads(stale)` | any `/portal` page: the layout and page call `getViewerState` (`src/lib/contractor/viewer.ts`), which uses `getProUser` → `getViewAs` (cookie valid, the admin it names signed in, `adminCan('view_as')`). For `u`/`c` it shows the account (or the base view; once a roster dealer has an account, the account), for `k` `contractorView` (`view-as.ts` ~158): the earliest active owner, or a base view with the owner role while there is none, so an owner who is only invited gives the base view (`ActiveOwnerView`; before the fixes it took the earliest owner who wasn't disabled, and an invited one showed their personal portal and pending invitation). `getViewerState` also skips the invitation gate in View as (`viewer.ts` ~148). All of `getViewerState`'s writes (linking, automatic company, invited → active) and the layout's `importWebsiteLeads` are skipped in View as; the dashboard's `loadProContext` skips its `pro_users` sync while `isViewingAs()`. `/api/pro/me`, which now only the sign-in and sign-up pages call (to see whether someone is signed in), still goes through `getViewAs` and `loadProContext` the same way |
| `TriesToChangeSomething(stale)` | portal server actions and `/api/portal/*` go through `portalAction` / `accountAction` (`guard.ts`), `invitation-actions.ts` through `getViewerState`, and the `/api/pro` write routes the portal posts to (password, support requests, chats and replies) through `getProUser`; each starts with `getViewAs`, so a change goes through as the dealer exactly when a page would show the view on that server (`ActsInView`). Before 2026-12-05 all of them refused View as. Not modeled: the password route refuses View as altogether (`password/route.ts` ~12), so staff can't set a password and later sign in as the dealer outside the view and its log, and the Account page hides the password card in a view; a base view (no account) has no account to file a chat under (that route says so); and `portalAction` refuses changes to the stand-in company shown for an account with no company (`PREVIEW_COMPANY_ID`); `accountAction` treats it as personal |
| `PressesExit` | the banner's "Back to admin" (`PortalFrame.tsx` ~479) posts `/api/admin/view-as/exit`, which always runs `endViewAs`: deletes the cookie and logs the exit for the admin the cookie names. The portal's Sign out (hidden while a view shows) posts `/api/pro/auth/logout`, which does the same whenever `hasViewAsCookie()`. A tab opened while the view was usable can press it later |
| `SignsOut`, `SignsIn` | `endAdminSession` deletes the env-login cookie and signs out of Supabase, so every server sees it at once; another admin's sign-in |
| `LosesViewAs`, `CacheCatchesUp` | a Developer unticks View as for A's role, changes A's role or turns A off (Users & roles). Since the fixes of 2026-12-05 every request reads the staff row (`auth.ts` ~186) and the permission matrix (`permissions.ts` ~37) fresh (React's per-request `cache` only), so no server keeps the old answer (`PermissionCache = FALSE`). With `PermissionCache = TRUE` (`before-fixes.cfg`), other servers kept both for up to a minute (`memo(…, 60_000)`), as the code did before |
| `RuthSignsUp` | Ruth makes an account in her own browser |
| `KirkOwnerInvited`, `KirkOwnerSignsIn` | `activateContractorOwner` (Forgot password with the contractor's email, `invite.ts` ~279) or staff adding its owner (`inviteMember`): an owner seat, `invited`; the owner's first portal page turns it `active` |
| `CookieExpires` | the cookie's `maxAge` and payload expiry (one hour) |
| `ActsInView = FALSE` | the code before 2026-12-05: every change from the portal tab refused in View as |
| `Fixed = FALSE` | the code before the 2026-11-10 fix: a sync while viewing, a `c` cookie always the base view, Exit ending the view only while it was valid, and no log entry for a replaced view |

Outside the model: the same-origin (CSRF) check on the View as routes (`src/lib/security/same-origin.ts`); a browser that also holds a Pro Hub session of its own (a paused view then falls back to that session); a `u` view of a team member shows that member's own role (`viewer.ts` ~172), not the owner's, although `roles.ts` ~15-16 says View as sees what the owner sees (it shows less, so no rule breaks; the comment is out of date); a `u` view of a member whose access is off shows the company's portal, which the member themselves can't see. The contractor-team model (`docs/statecharts/contractor-team`, built separately) also covers `contractorView` and `getViewerState`.

## Check a change

1. Read the diff. If it touches nothing above, say so and stop.
2. Update the model so each action matches the new code, with `today.cfg` describing the code as it is.
3. Run TLC on each config. Here: `~/.local/tlaplus/tlc -config today.cfg -metadir <scratch folder> -workers auto ViewAs.tla` for the state count (no `-continue`: TLC reports one rule per state, so a break can hide another), then each rule alone (a copy of the config with one `INVARIANT` line) with `-workers 1`, which gives each rule's shortest path. With the pstack `/statechart` skill, give it `view.mts` as the view; on Eric's Windows machine the command is `statechart` (or `statechart-wsl`).
4. Compare with the expected results. When pele is available, render with `node ~/.local/share/pele/render.mjs chart.mmd` and copy the chart, SVG and report into `charts/`.
5. Replay against the real code, from `docs/statecharts/replay/crazy-seal/`:
   - `node --import ./register-view-as.mjs --test view-as.test.mjs` (6 tests): the View as route, `/api/pro/me`, the logout route, `view-as.ts` and `loadProContext`, with a fake admin sign-in. Each former bug path asserts the fixed behavior, plus the rule that always held and a dealer's own sign-out with no view cookie.
   - `node --import ./register-portal.mjs --test view-as-portal.test.mjs` (7 tests): the View as and exit routes, Forgot password, the password route, `getViewerState`, `portalAction`, `accountAction` and the portal's quote reads, with the real admin sign-in (only the Supabase clients, Gmail and the cookies are fakes). The fixed rules are asserted on their old paths (the first test plays both `OnlyTheStarterSees` and `OnlyTheStarterActs`); a break found later is asserted as it breaks, marked `BREAKS`, and flipped once fixed. The last two check that a change goes through in a contractor view, as its owner, and that Back to admin ends it, and that the password route refuses View as.

Expected results after the fixes of 2026-12-05 (today.cfg: the staff row and permissions read fresh on every request, `PermissionCache = FALSE`; View as of a contractor takes an active owner, `ActiveOwnerView = TRUE`):

| Config | Rules that break |
|---|---|
| `today.cfg` | 504 states. None |
| `before-fixes.cfg` | 3,780 states. The day's code before those fixes: `OnlyTheStarterSees` and `OnlyTheStarterActs` (4 steps: A signs in, A loses View as, A presses View as and the request lands on a server with A's old role cached, a page loads), `OpenPortalShowsTheContractor` (4 steps: Open portal on Kirk Roofing, Forgot password with its email, a page loads: the invited owner's personal portal) |
| `before.cfg` | 576 states. `LookingChangesNothing` (3 steps; `NothingChangesWhileViewing` before 2026-12-05), `LogShowsEveryView` (3), `NoBaseViewOnceTheyHaveAnAccount` (4), `ExitEndsTheView` (5) |

Sales reps reaching other reps' contractors through View as is by design (decided 2026-12-05), so `today.cfg` doesn't check `RepsSeeOnlyTheirOwnContractors`; the two replay tests named "By design" show it. The replays (`view-as-portal.test.mjs`) assert both fixed rules on their old paths.

## Bug or modeling error?

A new break in `today.cfg` is a finding until you show otherwise: replay its shortest path against the real code. If it doesn't reproduce, fix the model, not the rule. Never weaken a rule to make it pass, and don't change product code unless you were asked to.
