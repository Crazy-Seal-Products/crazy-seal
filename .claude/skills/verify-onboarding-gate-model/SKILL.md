---
name: verify-onboarding-gate-model
description: Recheck the TLA+ model of contractor onboarding (the getting-started steps that make a company a Qualified Crazy Seal contractor, staff marking Qualified or taking it away, and the welcome page where each person watches a quarter of the welcome video before their portal opens) after a change to it. Use when a change touches src/lib/onboarding/actions.ts (begin, finish, qualifyIfDone, finishOnboarding, startIntroVideo, finishIntroVideo), src/lib/onboarding/data.ts (readOnboarding, discountsUnlocked), src/lib/onboarding/intro.ts (needsWelcome, noteIntroStarted, onboardingCounts), src/lib/onboarding/steps.ts (the steps and their order), src/lib/portal/admin/onboarding-actions.ts (setContractorQualified, setDiscountsKept, saveIntroVideo), the redirect in src/app/portal/(app)/layout.tsx, src/app/portal/welcome/page.tsx and its client (src/components/contractor/onboarding/WelcomeIntro.tsx, TrackedVideo.tsx, IntroVideo.tsx), or the tables in supabase/migrations/065_contractor_onboarding.sql and 070_contractor_intro_views.sql.
---

# Verify the onboarding gate model

`docs/statecharts/onboarding-gate/OnboardingGate.tla` has two parts, which the configs switch on separately. In the company part, members of one contractor's team (Ann, Bob) work through the steps in order (1, 2, 3: the welcome video, the customer page, the practice kit, order and warranty), and the request that finishes the last one makes the company Qualified (`qualifyIfDone`); staff mark it Qualified or take it away, which deletes the steps so they start again. In the welcome part, one person has the welcome page open in one or two tabs, saves "watched" (a quarter played, INTRO_WATCH_SHARE) or "couldn't play", while staff add, replace or remove the video. Each request is cut at the awaits that matter: a member's `begin` read of the steps, the step's write, `qualifyIfDone`'s reads (Qualified, the steps), then its write; staff's take-away is its read, the delete of the steps, then the write of Qualified. A pass covers the model, not the whole app.

## Rules

| Rule | In plain words |
|---|---|
| `QualifiedOnlyByStepsOrStaff` | Getting started makes a company Qualified only when every step is done; staff's mark is the only other way. So once staff take Qualified away it comes back only when the steps are done again (or staff mark it). |
| `QualifiedOnce` | Two members finishing the last step at the same moment make the company Qualified once (one "You're Qualified!", one line in Activity). |
| `StepsInOrder` | A step is recorded only once the steps before it are. |
| `NoWelcomeWithoutVideo` | Until a welcome video is uploaded, nobody is sent to the welcome page. |
| `WatchedStaysWatched` | Once someone's save says they watched the video, it never goes back to "couldn't play". |
| `NobodyLockedOut` | Nobody is kept out of their portal for good: with the video added, replaced or removed (up to twice), someone who keeps watching gets in. A liveness property, checked under `FairSpec`. |

## Coverage

**Later on 2026-12-14, after this model was built: Get started was reworked** (the user: four steps, Build a quote, Place a practice order, Register a practice warranty, See your branding; the welcome video is no longer a step but its own page before Get started; new contractors with no real order are held at Get started until they finish, src/lib/onboarding/hold.ts; the practice warranty needs no photos). The `Fixed` read order in qualifyIfDone (Qualified read first, then the steps, written only if the row is unchanged) is now in the code, so `fixed*.cfg` describes it. The model's step list and the new hold have not been rechecked against the rework yet, and the replay `onboarding-gate.test.mjs` still drives the old code (with the rework it waits for a read that no longer happens and hangs), so it is out of `scripts/run-tests.mjs` until it is updated. Do both before naming a newer commit. The rework's own tests are in `tests/onboarding/onboarding.test.mjs`, including the qualify race.


Built and checked against `bc78356d` (the 2026-12-14 deploy) on 2026-12-14. Two rules broke there:

- `QualifiedOnlyByStepsOrStaff` (8 steps, `today-takeaway.cfg`): the company finished getting started; Ann does a step again (taps Done on her customer page, re-saves the practice kit, or Finish), which ends in `qualifyIfDone`. Its read of Qualified and its read of the steps went out at the same time, so the steps were read before staff's take-away deleted them and Qualified after the take-away cleared it: Ann's request made the company Qualified again, with no step done. In 16 steps (`today.cfg`) the same happens when staff mark Qualified and then take it away while a member's last step or Finish is on its way.
  Not fixed in the code: Get started was being restructured (2026-12-14), so app code here was left alone. The proposed fix is `Fixed = TRUE`: `qualifyIfDone` reads Qualified (and the row's `updated_at`) first and the steps after it, and its write is filtered on the row as it read it (`updated_at`, or `updated_by is null` when there was no row). All `fixed*.cfg` hold the rule with it, and both replays of this break, turned round, passed with it on the real code (with `tests/onboarding` still passing, 35/35) before it was set aside. Reading Qualified first alone closes the first path but not the second. Each needs staff to act within one member's request (milliseconds), so it is rare.
- `StepsInOrder` (8 steps, `today.cfg`; still breaks with the fix): a step being saved while staff take Qualified away is kept, with nothing before it. Bob's `begin` saw the steps before the practice order done; staff's take-away deleted every step; then Bob's write landed. When the company does the steps again it skips the practice order (and if the step kept was the last, Qualified comes back without redoing it). Not fixed: closing it needs the step's write and the order check in one database step (a function like 062's), so it is for the user to decide; it needs staff's take-away to land within one member's request.
- `WatchedStaysWatched` (7 steps, `today-welcome.cfg`; not fixed): Ann has the welcome page open on two devices; one saves "watched" and the other, which can't play the file, "couldn't play"; the second save read her row before the first landed, so it overwrites "watched". She is in her portal either way, and the company's video step is done; only the record of how she got through is wrong. A nit.

`QualifiedOnce`, `NoWelcomeWithoutVideo` and `NobodyLockedOut` hold in every config. Name a newer commit here only after you confirm the model still describes the code.

| Config | Part | Who acts |
|---|---|---|
| `today.cfg` | company | Ann and Bob do steps; staff mark and take away Qualified as often as they like |
| `today-takeaway.cfg` | company | the company starts Qualified with every step done; Ann does steps again; staff only take Qualified away |
| `today-members.cfg` | company | Ann and Bob do steps at the same time; staff do nothing |
| `today-welcome.cfg` | welcome | one person in two tabs; staff change the video up to twice |
| `today-lockout.cfg` | welcome | as above, checking `NobodyLockedOut` under `FairSpec` |
| `fixed.cfg`, `fixed-takeaway.cfg` | company | as `today.cfg` and `today-takeaway.cfg`, with the proposed `qualifyIfDone` fix |

| Model action | Code |
|---|---|
| `Begins(a, s)` | `begin(step)` in actions.ts: `portalAction(STEP_INFO[step].needs)`, `onboardingCounts` (View as never counts, except a demo), `readOnboarding`, `readOnboardingContent`, `stepOpen`. From `confirmOnboardingStep('page')`, `savePracticeKit`, `placePracticeOrder`, `registerPracticeWarranty`, and `finishIntroVideo`'s `begin('video')`; a step already done, and `finishOnboarding`, go straight to `qualifyIfDone` |
| `WritesStep(a)` | `finish()`: the step's upsert with `ignoreDuplicates` the first time (the practice kit's later saves update its data), then `logActivity` |
| `ReadsQualified(a)`, `ReadsSteps(a)` | `qualifyIfDone`'s reads. Today: `readOnboarding`, both at once. Proposed fix: `contractor_onboarding` (`qualified_at, updated_at`), then `readOnboarding` |
| `Qualifies(a)` | `qualifyIfDone`'s upsert of the row (`ignoreDuplicates`) and its update of `qualified_at`, filtered on `qualified_at is null` (proposed fix: and `updated_at` as read, or `updated_by is null` when there was no row) |
| `StaffReads(op)`, `StaffDeletesSteps`, `StaffWritesRow` | `setContractorQualified` in onboarding-actions.ts: `readOnboarding`; taking it away deletes the steps first, then upserts `qualified_at` null; marking upserts it set. Both write `updated_at` and `updated_by` |
| `StaffChangesVideo(v)` | `saveIntroVideo` (Admin > Contractors > Training) |
| `OpensTab(t)`, `Gated` | the portal layout's `needsWelcome` redirect (a video with its length, and this person's `contractor_intro_views` row not done) and `/portal/welcome/` |
| `Reloads(t)` | reloading after "The welcome video was just changed. Reload this page" |
| `NotesStart(t)` | `startIntroVideo` / `noteIntroStarted` (upsert, `ignoreDuplicates`) |
| `FinishReads(t, mode)`, `FinishWrites(t)` | `finishIntroVideo`: reads the video and the person's row (the quarter and the time since the start are one step), then the upsert of `outcome` and `done_at` |
| `ClosesTab(t)` | Continue to the portal |

The model leaves out: whether the video is a step (`requiredSteps(hasVideo)`); the practice kit and order's data (re-saving the kit while the order is being placed can leave the order with the old kit's total: a nit, practice only); `carryOnboarding` (an automatic company's steps and Qualified carried to the real contractor; tests/onboarding covers it, and the contractor-team model covers the move); and View as, which never counts.

Outside the model, covered by the replay and tests:

| What | Where |
|---|---|
| Staff in View as of a real contractor can press every onboarding button (the video, Done, the practice order and warranty, Finish) and nothing is saved: no step, Qualified or video view; never sent to the welcome page | replay `onboarding-gate.test.mjs`, `tests/onboarding/onboarding.test.mjs` |
| Practice never makes a quote, order, warranty, outbox job, email or Shopify call | `tests/onboarding/onboarding.test.mjs` (`nothingReal`) |
| A New contractor demo goes through it all as a contractor would | `tests/onboarding/onboarding.test.mjs` |
| A discount ticked in Pricing's "Needs Qualified" is left out until the company is Qualified or keeps its discounts, and nothing changes while nothing is ticked. Every pricing path goes through `gateDiscounts` (quotes, the quote builder, the practice kit, product prices, the staff builder and Curtis's live quotes) | `tests/onboarding/onboarding.test.mjs` |
| No video, the table not there (before 070), a read that fails: nobody is sent to the welcome page | `tests/onboarding/onboarding.test.mjs` |

## Check a change

1. Read the diff. If it touches nothing above, say so and stop.
2. Update the model so each action matches the new code. The step order and "every step before the rest of the portal" planned on 2026-12-14 change `Steps`, `Before` and the gate: model them before trusting a pass. If you fix a bug, add a constant and `fixed*.cfg` configs rather than changing what the `today*.cfg` configs describe, until the fix ships.
3. Run TLC from `docs/statecharts/onboarding-gate/`. Run each config once with no `INVARIANT` or `PROPERTY` lines and `-workers auto` for the whole state space, then each rule alone with one worker, so each trace is a shortest one:

   ```bash
   grep -v '^INVARIANT' today.cfg > one.cfg && echo 'INVARIANT QualifiedOnlyByStepsOrStaff' >> one.cfg
   ~/.local/tlaplus/tlc -config one.cfg -metadir <scratch folder> -workers 1 OnboardingGate.tla
   ```

   `today-lockout.cfg` checks a `PROPERTY` (liveness) under `FairSpec`; run it as it is.
4. Replay against the real code: from `docs/statecharts/replay/crazy-seal/`, run `node --import ./contractor-team.register.mjs --test onboarding-gate.test.mjs` (also in `npm test`). It runs the real onboarding actions, the welcome page's saves and redirect check, staff's Qualified actions and View as, against a fake database, fake browsers that each keep their own cookies (`asBrowser`) and a fake staff sign-in (contractor-team.fakes.mjs). A race is played by holding one request's query until another request has run, in the order of the model's trace. Then run `node scripts/run-tests.mjs tests/onboarding`.

Expected results (2026-12-14):

| Config | Distinct states | Rules that break |
|---|---|---|
| `today.cfg` | 1,893,361 | `QualifiedOnlyByStepsOrStaff` (16 steps), `StepsInOrder` (8) |
| `today-takeaway.cfg` | 793 | `QualifiedOnlyByStepsOrStaff` (8 steps), `StepsInOrder` (16) |
| `today-members.cfg` | 3,902 | none |
| `today-welcome.cfg` | 582 | `WatchedStaysWatched` (7 steps) |
| `today-lockout.cfg` | 582 | none (`NobodyLockedOut` holds) |
| `fixed.cfg` | 447,350 | `StepsInOrder` (8 steps) |
| `fixed-takeaway.cfg` | 264 | none |

The replay (`onboarding-gate.test.mjs`, 7 tests): four "breaks" tests assert what the code does today, so turn them round once fixed: the two paths on which Qualified comes back after a take-away (a step done again; a mark and take-away during Finish), `StepsInOrder` and `WatchedStaysWatched`. Two members finishing at once, the video replaced or removed mid-watch, and View as assert rules that hold.

## Bug or modeling error?

A new break is a finding until you show otherwise: replay its shortest path against the real code. If it doesn't reproduce, fix the model, not the rule. Never weaken a rule to make it pass. Say how likely a break is: each one here needs staff to act inside one member's request (milliseconds), or two devices saving at the same moment.
