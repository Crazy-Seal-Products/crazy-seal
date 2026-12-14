---
name: verify-contractor-team-model
description: Recheck the TLA+ model of who owns and belongs to a contractor company in the contractor portal (contractor_members: owners, admins, invites, access turned off and on, the hidden automatic companies Pro accounts get, and View as of a contractor) after a change to it. Use when a change touches src/lib/contractor/viewer.ts (getViewerState), src/lib/contractor/provision.ts, src/lib/contractor/link.ts, src/lib/contractor/invite.ts, src/lib/contractor/invitation-actions.ts, src/lib/contractor/members.ts, src/lib/contractor/team-actions.ts, src/lib/portal/admin/contractor-portal-actions.ts, src/lib/portal/admin/portal-sync-actions.ts, contractorView in src/lib/pro/view-as.ts, activateContractorOwner's caller src/app/api/pro/auth/forgot/route.ts, or the contractor_members table (supabase/migrations/027_contractor_portal.sql).
---

# Verify the contractor team model

`docs/statecharts/contractor-team/ContractorTeam.tla` models one real contractor, M, and at most one automatic company (the hidden company a Pro account gets the first time it opens the portal). It has two starts. In the team start, M's team is two active owners, Oli and Ann, and Ivy owns her automatic company. In the unclaimed start, M is on Crazy Seal's list with Eve's email and no team, and Eve owns her automatic company. TLC checks every order of team changes by owners and staff, invites, accepts and declines, Eve's requests in two tabs, staff's "Bring Pro Hub accounts over" sync, projects being made in the automatic company, and View as of M. Each request is cut at the awaits that matter: its reads, then its write. A pass covers the model, not the whole app.

## Rules

| Rule | In plain words |
|---|---|
| `TeamKeepsAnActiveOwner` | Once a contractor has an active owner, it always keeps one (members.ts: "a team always keeps an active owner"). |
| `ClaimOnlyWhileOwnerless` | An account is made a contractor's owner by its email only while that contractor has no owner yet (link.ts). |
| `NothingLeftInAutoCompany` | Nothing made in an automatic company is left behind when its owner moves to a real contractor (provision.ts: "no projects, customers, quotes or roofs are ever stranded"). |
| `OnlyAcceptingJoins` | An invitation puts nobody on a team until they accept, except the contractor's own email (invitation-actions.ts, viewer.ts). |
| `OffStaysOff` | Someone whose access was turned off doesn't get back on the team until someone turns it on or invites them again. |
| `ViewAsOpensThePortal` | View as of a contractor opens that contractor's portal (view-as.ts, viewer.ts). |
| `OwnerMeansTheSame` | "Has an owner" means the same thing everywhere it is checked. |
| `AdminsNeverChangeOwners` | An admin's change never lands on an owner, even on someone made an owner while the admin's change was on its way (roles.ts `canManageMember`; members.ts filters each write on the role it read). Added 2026-12-08. |

## Coverage

Last confirmed against `wave2/11-simple-portal-team` on 2026-12-08 (the Team member tier, 066_simple_portal_team.sql): the tier below owners and admins is one role, Team member (`member`), with switches their owner picks (`contractor_members.access`); the old fixed roles are no longer given. The model invites Ivy as a Team member (`InviteRole`) and has two new team changes: `tomember` (an owner or admin moved to Team member, refused like a demotion while they're the only active owner) and `promote` (someone made an owner, by an owner or staff only). Every team write is now filtered on the role its check read (`WritesChange`, `Fixed`), which `AdminsNeverChangeOwners` checks: without that filter it breaks in 8 steps (Oli is made an admin, Ivy is invited, Oli's change to Ivy is checked, Ann makes Ivy an owner, Oli's change lands on her). Switches change neither role nor status, so they're outside the model; their rules are tested in `tests/security/team-access.test.mjs` and `docs/statecharts/replay/crazy-seal/team-switches.test.mjs`. Rechecked on 2026-12-14 after View as's New contractor demo (`src/lib/contractor/demo.ts`): a staff member's demo company is made with its active owner and deleted whole on the next press, which is outside the model (it has no deletion of a company); invites to a demo company are refused before any read. That deletion is checked in `docs/statecharts/replay/crazy-seal/demo.test.mjs` and on a real Postgres in `scripts/test-migrations.mjs` (050's guard lets a company's own seats go with it). All five configs gave the counts below, no rule breaks; replays 21/21, 35/35 and demo 8/8. Rechecked on 2026-12-10 after See prices and after merging `main` (30ebd31: the admin date control, Quote mode, seams, Brand studio, home screen): neither changed a file the model covers, and all five configs give the counts below with no rule breaks; replays 21/21 (`contractor-team.test.mjs`) and 35/35 (`team-switches.test.mjs`, now with the See prices tests). Before that, confirmed on `chore/nextjs-security-patch` at `81aa14d` on 2026-12-05. Rechecked on 2026-12-14 against bc78356d (production `main`). The recheck above was on wave2/11 before the merge; since then wave2/10's Getting started joined two flows this model covers: `getViewerState` and `syncProAccounts` read the automatic company's Getting started (`snapshotOnboarding`) before `releaseAutoCompany` and copy it to the real contractor once `linkAsOwner` worked (`carryOnboarding`). Both are a read before the release and writes to the onboarding tables after the link, never to `contractor_members`, so the model's actions are unchanged (what they leave out is below the table). `today.cfg` 47,337,984 and `today-unclaimed.cfg` 8,298,400 states with every rule at once on all workers; `today-staff.cfg` 845,580, `today-unclaimed-tabs.cfg` 44,842 and `today-unclaimed-sync.cfg` 20,940 states, also each rule alone on one worker; no rule breaks. `before.cfg` and `before-unclaimed.cfg` break as below, in the same number of steps. Replays 21/21, 35/35 and demo 14/14. Name a newer commit here only after you confirm the model still describes the code.

| Config | Start | Who acts |
|---|---|---|
| `today.cfg` | team | Oli, Ann and staff change the team; Ivy is invited |
| `today-staff.cfg` | team | only Oli and staff change the team (an owner racing staff) |
| `today-unclaimed.cfg` | unclaimed | Eve's two tabs and the sync; staff add Ivy or Eve as owner, change the team, open View as |
| `today-unclaimed-tabs.cfg` | unclaimed | as above, with Eve's two tabs only and staff adding only Ivy |
| `today-unclaimed-sync.cfg` | unclaimed | as above, with one tab of Eve's and the sync, and staff adding only Ivy |

| Model action | Code |
|---|---|
| `ChecksChange(a, t, op)`, `WritesChange(a)` | `changeMemberRole` (`demote` to admin, `tomember` to Team member), `setMemberAccess`, `removeMember` in `src/lib/contractor/members.ts`, from the Team page (`team-actions.ts`: `portalAction('team.manage')`, `findMember`, `canManageMember`) or staff's Contractors page (`contractor-portal-actions.ts`: `findMember`). The check is `lastOwnerProblem` (a count of the other active owners). The write is filtered on `pro_user_id`, `contractor_id` and, since 2026-12-08, the role the check read (a change of role meanwhile makes it "changed meanwhile"); `promote` is `changeMemberRole` to owner (only owners and staff may give it: `assignableRoles`). Turning access back on writes `active` when the member had accepted (`accepted_at`), else `invited`. Not modeled: `cancelTeamInvite` (a `removeMember` filtered on status `invited`, so an accept that lands first wins; replayed in `team-switches.test.mjs`) and `setMemberSwitches` (filtered on role `member`) |
| `InviteStarts`, `InviteRChecks`, `InviteRDeletes`, `InviteInserts` | `inviteMember` in `src/lib/contractor/invite.ts` (Team page `inviteTeamMember`, staff `addContractorPerson`): reads the account and its seat, `releaseAutoCompany` when it is on an automatic company, then inserts the `invited` row (23505 if they have a row by then) |
| `MoverStarts(m, "load" / "create")` and the steps after it | `getViewerState` in `src/lib/contractor/viewer.ts`, run by every portal page load and by `portalAction` at the start of every portal write. With no seat: `matchContractor`, then `linkAsOwner` (`link0`) or `provisionCompany`. On an automatic company with a match: `releaseAutoCompany`, then `linkAsOwner`. If the release is refused or the link fails, the viewer keeps the automatic company it read (viewer.ts ~146-158). Invited with the contractor's own email: the update filtered on `invited` |
| `MoverStarts(Sync, "sync")` and after | `syncProAccounts` in `src/lib/contractor/link.ts`, from `syncProAccountsAction` |
| `MoverWrites`, `CreateStarts`, `CreateWrites` | `createProject` in `src/lib/contractor/project-actions.ts` (any portal write): inserts with the contractor id its check read |
| `ReleaseNext`, `DropAutoSeat` | `releaseAutoCompany` in `src/lib/contractor/provision.ts`: reads the seat, the company's `import_key`, its member count and `companyHasRecords`, then deletes the seat |
| `Accepts`, `Declines` | `acceptInvitation`, `declineInvitation` in `src/lib/contractor/invitation-actions.ts`, each filtered on status `invited` |
| `SetsPassword` | the invite email's set-password link (`/pro/reset`), which signs the invitee in |
| `IvyLoads` | `getViewerState` for an account with no seat and no match: `provisionCompany` reuses its automatic company by `import_key` |
| `StaffViewsAs` | `contractorView` in `src/lib/pro/view-as.ts` (`Fixed`: the earliest active owner; before the fixes, the earliest owner whose access wasn't off; else a base view), then `getViewerState`: an invited member's account gets the personal portal with the invitation |

The model leaves out: more people, contractors or automatic companies; Oli and Ann loading the portal after they are taken off (they would get automatic companies of their own); Ivy's own automatic company in the unclaimed start; `activateContractorOwner` (Forgot password), which the replay runs instead; deleting a Pro account; which tables hold the automatic company's records (one flag); and every portal write's own window between its check and its insert, other than `createProject` into the automatic company. `saveContractorAccount` (pricing tier, rep, payment terms) doesn't touch the team, so it is outside the model. So is Getting started on an automatic company (`contractor_onboarding`, `contractor_onboarding_steps`, deleted with the company when it is released): `getViewerState` and the sync read it before the release and copy it to the real contractor once the link worked (`src/lib/onboarding/carry.ts`), but `inviteMember` releases the company as soon as someone is invited, before they accept, and copies nothing, so their progress there is gone even if they decline or the invite is cancelled; a release whose link then fails (someone claimed the contractor in between) loses it too. Whether an invite should keep it is a product decision (reported 2026-12-14).

## Check a change

1. Read the diff. If it touches nothing above, say so and stop.
2. Update the model so each action matches the new code. If you fix a bug, add a `Fixed` constant and a `fixed*.cfg` rather than changing what the `today*.cfg` configs describe, until the fix ships.
3. Run TLC from `docs/statecharts/contractor-team/`. For each config, check one rule at a time with one worker, so each trace is a shortest one (several workers or `-continue` can give a longer trace, and `-continue` with several workers crashed TLC 1.7.4 on this model). For example:

   ```bash
   grep -v '^INVARIANT' today.cfg > one.cfg && echo 'INVARIANT TeamKeepsAnActiveOwner' >> one.cfg
   ~/.local/tlaplus/tlc -config one.cfg -metadir <scratch folder> -workers 1 ContractorTeam.tla
   ```

   Run each config once with no `INVARIANT` lines and `-workers auto` to see the whole state space. Then compare with the expected results. The pstack `/statechart` skill can draw charts too, but this model has no `view.mts` yet, and its state spaces are far over the chart budget.
4. Replay against the real code: from `docs/statecharts/replay/crazy-seal/`, run `node --import ./contractor-team.register.mjs --test contractor-team.test.mjs` and `node --import ./contractor-team.register.mjs --test team-switches.test.mjs` (both are also in `npm test` since 2026-12-08). `team-switches.test.mjs` (35 tests) plays the Team member tier: each person against every page guard and write, server actions and routes refused, invites with switches and accepting them, switch changes racing a role change, cancelling an invite racing an accept, access off and on, the last owner, View as of each role, automatic companies, the simple portal / View all choice, and before 066. It runs the real `getViewerState`, the Team page and staff actions, `inviteMember`, accept, `createProject`, the sync action, `activateContractorOwner` and View as against a fake database (with row counts), fake browsers that each keep their own cookies (`asBrowser`), a fake staff sign-in and a fake Gmail. A race is played by holding one request's query (`pauseAt`, `meetAt`) until another request has run, in the order of the model's trace. Each test named "breaks" asserts what the code does today, so it fails once that bug is fixed: turn it round to assert the rule. The tests named "holds" assert a rule. All 17 pass on 2026-12-05.

Expected results after the fixes of 2026-12-05 (`Fixed = TRUE`: 050_contractor_team_guards.sql and 040's release, with the code that calls them; the header of `ContractorTeam.tla` lists what changed), with the Team member tier of 2026-12-08 (`tomember`, `promote`, role-filtered writes and `AdminsNeverChangeOwners`; before them the counts were 391,072, 35,952, 2,471,860, 17,458 and 8,156). `today.cfg` now takes about six minutes with `-workers auto`:

| Config | Distinct states | Rules that break |
|---|---|---|
| `today.cfg` | 47,337,984 | none |
| `today-staff.cfg` | 845,580 | none |
| `today-unclaimed.cfg` | 8,298,400 | none |
| `today-unclaimed-tabs.cfg` | 44,842 | none |
| `today-unclaimed-sync.cfg` | 20,940 | none |

`OwnerMeansTheSame` holds by construction once fixed: every check uses one definition (an active owner, `hasActiveOwner` in link.ts), so the rule now records that there is one.

`before*.cfg` are the same configs with `Fixed = FALSE` (the code at 81aa14d) and reproduce the morning's shortest breaks: `TeamKeepsAnActiveOwner` (4 steps), `NothingLeftInAutoCompany` (6), `OnlyAcceptingJoins` (8) in `before.cfg`; `OwnerMeansTheSame` (2), `ViewAsOpensThePortal` (3), `ClaimOnlyWhileOwnerless` (6), `OffStaysOff` (10) in `before-unclaimed.cfg`.

The replay (`contractor-team.test.mjs`, 21 tests, inviting as Team member since 2026-12-08) plays each old break's path and asserts the rule, with the database guards run as their JavaScript copies (`db-guards.mjs`); `db-guards.sql-check.mjs` (17 cases) runs migrations 039-042 in PGlite against those copies.

## Bug or modeling error?

A new break is a finding until you show otherwise: replay its shortest path against the real code. If it doesn't reproduce, fix the model, not the rule. Never weaken a rule to make it pass, and don't change product code unless you were asked to.

One modeling error was already found and fixed this way. Eve's "make a project" first read her automatic company directly. But that request's check is `getViewerState`, which moves her itself when she matches M, so the trace didn't reproduce. The model now runs her requests through the page-load steps.
