---
name: verify-pro-access-model
description: Recheck the TLA+ model of who can get into a Pro Hub account (sign-up, sign-in, reset and invite links, passwords, sessions) and, since the contractor portal, into the contractor whose record has the account's email, after a change to Pro Hub sign-in. Use when a change touches src/app/api/pro/auth/*, src/lib/pro/auth.ts, the Pro Hub sign-up, login (also served at /portal/sign-in/, src/app/portal/sign-in/page.tsx), forgot or reset pages, the portal Account page's password form, contractor invites and Forgot-password activation (src/lib/contractor/invite.ts), linking an account to a contractor by email (src/lib/contractor/link.ts, getViewerState in viewer.ts), the host emailed links are built on (requestOrigin, requestSiteOrigin), or how a pro's email is matched to Shopify customers and warranties (src/lib/shopify/commerce.ts, src/lib/pro/shopify.ts, src/lib/pro/context.ts).
---

# Verify the Pro Hub access model

`docs/statecharts/pro-access/ProAccess.tla` models one email address with two people: the pro who can read its inbox, and a stranger who only knows it. The address is also the email on one contractor record with no owner yet. TLC checks every order of sign-ups, link requests (sign-in, Forgot password, invites), link uses (including the same link opened twice at once), password changes on the Account page, portal page loads (which link the account to that contractor) and staff's account sync. A pass covers the model, not the whole app.

## Rules

| Rule | In plain words |
|---|---|
| `OnlyTheOwnerGetsIn` | Only the person who controls the email gets into its account. |
| `LinkWorksOnce` | A link signs someone in at most once. |
| `OwnerKeepsTheAccount` | No one but the owner ever sets the account's password. |
| `AResetLocksOthersOut` | Once the pro owns the password (set from a link), no one else is still signed in. |
| `OnlyTheOwnerGetsTheCompany` | The contractor whose record has this email goes only to the person who controls the email (`link.ts`: "The account proved it owns that email to sign in, so it is that contractor"). |

## Coverage

Last confirmed against the uncommitted working tree on chore/nextjs-security-patch on 2026-12-05 (HEAD 81aa14d plus the working-tree changes). Rechecked on wave2/13-home-screen on 2026-12-09 (sessions renew on use; the sign-in page also at /portal/sign-in/). The model is unchanged, because sessions never run out in it. TLC and the replays give the same results. `Fixed = FALSE` describes main at `96e6068`; `Fixed = TRUE` describes the fix (branch `fix/pro-access-signup`) as it is in the code now. Rechecked on 2026-12-14 against bc78356d (production `main`, the week's branches merged). The week changed three files the model covers, none in a way it describes: `invite.ts` names a Team member's switches in the invite email and refuses an invite to a New contractor demo before reading anything; `link.ts`'s staff sync copies an automatic company's Getting started to the real contractor after the same link as before; `context.ts` reads the warranty review's column. `sendEmail` now refuses any `.invalid` address, which demo logins use, so their links go nowhere. Who can get a link, a password, a session or a contractor is unchanged: `hardened-any-host.cfg` 210, `hardened-after-takeover.cfg` 150, `hardened-after-takeover-prior-link.cfg` 22 and `fixed.cfg` 271 states, no rule breaks; `fixed-any-host.cfg`, `fixed-after-takeover.cfg` and `before-fix.cfg` break as below, in the same number of steps; replays 8/8, 11/11 (also with `NODE_ENV=production`) and 12/12. Name a newer commit here only after you confirm the model still describes the code.

Constants: `Portal = TRUE` adds what the code has now that the first model left out: two links, Forgot password making a contractor's owner, invites, the portal's page loads and staff's account sync, and the Account page's password form. `StrangerPicksHost = TRUE` assumes a request can reach the app naming a host the stranger controls; it is an assumption about the hosting layer, not the code, so it has its own config. `TakenOver = TRUE` starts from an account the old sign-up gave a stranger.

| Config | Describes |
|---|---|
| `fixed.cfg` | the code now, if every request that reaches the app names Crazy Seal's own host |
| `fixed-after-takeover.cfg` | the code now, starting from an account taken over before the fix |
| `fixed-any-host.cfg` | the code now, if a stranger can make a request name their own host |
| `before-fix.cfg` | `96e6068`, exactly as first modeled (`Portal` and `StrangerPicksHost` FALSE; the old code also built links from the request's host, but this config leaves it out so its results stay comparable) |

The charts in `charts/` predate this update (the pele renderer wasn't available on 2026-12-05), and `view.mts` still names the first model's variables (`link` as one value, `opening`). Update the view before the next render.

| Model action | Code |
|---|---|
| `SignsUp(p, h)` | `src/app/api/pro/auth/signup/route.ts`: when the email has no `password_hash`, `createMagicLink` and `sendProSignupLink` to `<request host>/pro/reset/?welcome=1`; no password, no session. Before the fix: `setPasswordHash` and `createSession` at once, with no email check |
| `RequestsLink(p, h, activates)` | `createMagicLink` (`src/lib/pro/auth.ts`, one link a minute per address) from `request/route.ts` (sign-in link to `<request host>/api/pro/auth/callback/`, makes the account if missing), `forgot/route.ts` (reset link to `<request host>/pro/reset/`; first `activateContractorOwner`, `invite.ts` ~307: with no account for the email and an ownerless contractor with it, makes the account and an `invited` owner seat), and invites (`inviteMember` / `resendInvite`, `invite.ts` ~46-53 and ~99-112: a reset link to `requestSiteOrigin()`, the request's `X-Forwarded-Host` or `Host`; sent by staff, or by any team's owner or admin, and every account owns a company: `provision.ts`). Staff's Pro Hub invite (`pro-actions.ts` ~40-43, `/api/admin/pros/invite`) sends a sign-in link the same way |
| `OwnerClicksStrangersLink(l)` | the owner clicks an emailed link whose host is the stranger's: that host receives the token |
| `OpensLink`, `FinishesLink` | `consumeMagicLink`: one `update({ used_at })` filtered on `token_hash`, `used_at` null and `expires_at`, returning the row; only the request that gets the row back continues. Any unused, unexpired link works on either route. Before the fix: select where `used_at` is null, then update by id with no condition |
| `FinishesLink(t, FALSE)` | `callback/route.ts`: signs in, sets no password, redirects into `/portal` (or a safe `next=` portal page) |
| `FinishesLink(t, TRUE)` | `reset/route.ts`: `setPasswordHash`, then `endAllSessions`, then `createSession`; the page then opens `/portal`. Before the fix: no `endAllSessions`. Neither revokes the account's other unused links |
| `StrangerSignsIn` | `login/route.ts`, once a stranger owns the password |
| `SetsPasswordOnAccountPage(p)` | `password/route.ts` ~37 (the portal Account page): needs a session, and the current password when there is one; `setPasswordHash` only, no session ended |
| `PageLoads(p)` | `getViewerState` (`viewer.ts` ~111-124, ~161-171): an account on no team whose email is exactly one ownerless contractor's becomes its owner (`matchContractor`, `linkAsOwner`); an `invited` seat on the contractor with the account's own email turns `active` |
| `StaffSyncsAccounts` | `syncProAccounts` (`link.ts` ~162): the same link for every account on no team |
| `TakenOver` | not code: an account the old sign-up already gave to a stranger |

Outside the model, covered by the replays: customer lookups match emails exactly. `getLocalCustomerByEmail` (`src/lib/shopify/commerce.ts`) escapes `\`, `%` and `_` before its `ilike` and takes only a row whose lowercased email is equal; `findShopifyCustomerByEmail` (`src/lib/pro/shopify.ts`) also takes only an exact match. Sign-up rejects `%`; Forgot password rejects `%` and `*`. `loadJobsForPro` uses one `.eq()` per email column instead of pasting the email into `.or()`. Sign-up, the sign-in link and Forgot password first pass Turnstile and `screenProEmailForm` (honeypot, per-IP limit); a new account is recorded and maybe flagged (`recordSignup`). None of that gives anyone a link, password or session.

Also outside: whether production lets a request through naming a host other than Crazy Seal's (Vercel's routing and the `X-Forwarded-Host` it passes on). The staff password link already avoids the question: in production it always uses `siteOrigin()` (`password-setup-actions.ts` ~21, "Production links always point at the live site, never at a host taken from the request"); the Pro Hub and invite links don't.

## Check a change

1. Read the diff. If it touches nothing above, say so and stop.
2. Update the model so each action matches the new code. `fixed.cfg`, `fixed-after-takeover.cfg` and `fixed-any-host.cfg` describe the code as it is; `before-fix.cfg` keeps `96e6068` for comparison.
3. Run TLC on each config: `~/.local/tlaplus/tlc -config fixed.cfg -metadir <scratch folder> -workers auto ProAccess.tla` for the state count, then each rule alone (a copy of the config with one `INVARIANT` line) with `-workers 1` for its shortest path; `-continue` reports one rule per state, so it hides rules that break in the same state. With the pstack `/statechart` skill, give it `view.mts` as the view (`statechart ProAccess.tla --config fixed.cfg --view view.mts --out <folder>` on Eric's Windows machine).
4. Compare with the expected results. When pele is available, copy the new `chart.mmd` and `report.md` into `charts/` as `<config>.mmd` and `<config>.report.md`, and render the SVGs.
5. Replay against the real code, from `docs/statecharts/replay/crazy-seal/`:
   - `node --import ./register.mjs --test pro-access.test.mjs` (8 tests): the sign-up, login, forgot, reset and callback routes, `consumeMagicLink`, `loadProContext` and `loadJobsForPro`, with a fake database, Shopify and Gmail. All pass; against `96e6068` the 7 that cover a bug fail. (2026-12-05: the shared `fakes.mjs` gained `sendEmail`, which `invite.ts` imports, and the callback's landing page is now `/portal/`.)
   - `node --import ./register-portal.mjs --test pro-access-portal.test.mjs` (11 tests): adds `getViewerState`, the password route and the invite link. The new breaks are asserted as they break (marked `BREAKS`; flip them when fixed); one test shows Forgot password activation going only to the inbox, one that the Account page leaves other sessions signed in, one the one-link-a-minute limit.
   - `pro-signup-guard.test.mjs` (bot screening and flags, 12 tests).

Expected results after the fixes of 2026-12-05 (`Hardened = TRUE`: emailed links always point at the live site in production; a password set from a link or on the Account page cancels other unused links and the Account page ends other sessions; with migration 044, only a session from a link or from a password set by someone who had proved the email (`pwProven`) is linked to the contractor, and opening a link clears a password nobody proved and ends every session):

| Config | Rules that break |
|---|---|
| `hardened-any-host.cfg` | 210 states. None, though a request can name the stranger's host |
| `hardened-after-takeover.cfg` | 150 states. None (checks `LinkWorksOnce`, `AResetLocksOthersOut`, `OnlyTheOwnerGetsTheCompany`) |
| `hardened-after-takeover-prior-link.cfg` | 22 states. None: the same, when the owner had opened a sign-in link before the stranger set the password (`PriorLink`) |
| `fixed.cfg` | 271 states. None |
| `fixed-any-host.cfg` | The code before the hardening: `OnlyTheOwnerGetsIn`, `OwnerKeepsTheAccount` (4 steps), `OnlyTheOwnerGetsTheCompany` (5), `AResetLocksOthersOut` (7) |
| `fixed-after-takeover.cfg` | Before the hardening: `OnlyTheOwnerGetsTheCompany` (1 step) |
| `before-fix.cfg` (`96e6068`) | `OnlyTheOwnerGetsIn`, `OwnerKeepsTheAccount` (1 step), `AResetLocksOthersOut` (4), `LinkWorksOnce` (5) |

Clearing an unproven password has a cost: after migration 044 every existing password counts as unproven, so its owner must set it again (Account page) after the next emailed link they open, and until then a password sign-in isn't linked to a contractor by email or able to accept an invitation. The replays (`pro-access-portal.test.mjs`, run with `NODE_ENV=production` for the host paths) assert each rule on its old path.

## Bug or modeling error?

A new break is a finding until you show otherwise: replay its shortest path against the real code. If it doesn't reproduce, fix the model, not the rule. Never weaken a rule to make it pass, and don't change product code unless you were asked to.
