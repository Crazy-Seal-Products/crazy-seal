---
name: verify-prospects-model
description: Recheck the TLA+ model of Admin > Marketing > Prospects (Research next and its 20-minute holds, Skip, saving research with its verdict and log line, refusing a save after someone else's check, moving companies between stages on the menu and the board, Do not contact, and keeping Sales reps out) after a change to it. Use when a change touches src/lib/prospects/actions.ts (logResearch, moveProspect, setDoNotContact, claimNextProspect, keepHold), src/lib/prospects/stages.ts (stageAfterResearch, the stages), src/lib/prospects/flow.ts, getProspect in src/lib/prospects/data.ts, src/app/portal/admin/prospects/[id]/page.tsx (heldByMe, what the form is given), the components in src/components/portal/admin/prospects/ (ResearchForm.tsx, ResearchNext.tsx, StageMenu.tsx, ProspectBoard.tsx, DoNotContact.tsx), who has the Prospects section (SALES_SECTIONS and DEFAULT_PERMISSIONS in src/lib/portal/admin/sections.ts), or the functions in supabase/migrations/069_prospects.sql (prospect_claim_next, prospect_log_research, prospect_set_stage, prospect_set_do_not_contact).
---

# Verify the Prospects model

`docs/statecharts/prospects/Prospects.tla` models the research queue and board. Two people with Prospects (Ann, Ben) press Research next, Skip, open companies from the lists, save research, move companies between stages and turn Do not contact on and off, while holds run out (the holder's tab closed or the computer slept) and are renewed by keepHold. Rex, a Sales rep, tries everything. TLC checks every order of these over one or two companies (X is the better fit guess, so first in the queue). Each request is cut at the awaits that matter: Research next's database call is one locked step, then the company's page is drawn (its read); a save, move or flag is one database call made from what that page showed. A pass covers the model, not the whole app.

## Rules

| Rule | In plain words |
|---|---|
| `NeverSameCompanyWhileHeld` | Two people pressing Research next never get the same company while someone's hold on it is live. |
| `OneLiveHoldEach` | Each person holds at most one company at a time (Research next and Skip let go of the one before). |
| `NextOnlyUnchecked` | Research next only hands out companies nobody has checked yet. |
| `SaveSeesTheLatestCheck` | A save never lands over a check its author hadn't seen: if someone saved a check after the page opened, the save is refused and says who, whoever holds the company. |
| `EveryVerdictLogged` | Every verdict is in the research log: the company's verdict is always the one on its latest research line (both are written in one transaction). |
| `ResearchMovesOnlyWhileChecking` | Saving research moves a company only while it is being checked (Not checked, Researching, Good fit, Not a fit); once someone reached out, only a stage move does. |
| `MovesOnlyFromTheStageSeen` | A stage move lands only if the company is still in the stage the person saw; otherwise they're told where it is now. |
| `NoContactWhileDoNotContact` | A Do not contact company never moves to Reached out or Talking. |
| `NotFitHasAReason` | A company in Not a fit always has its reason. |
| `RepsExcluded` | A Sales rep never holds, opens or changes a prospect. |
| `SaveMovesAsShown` | A save leaves the company in the stage the form said ("Saving moves it to ..." / "Stays in ..."). |
| `ExpiredHoldNeverTaken` | Witness, meant to break: its trace shows the path the owner was told about, a hold that ran out taken by someone else. |
| `NoSaveOverAnotherLiveHold` | Witness, meant to break: its trace shows a save landing while someone else holds the company (from the list, where the page warns "Check with them before you save", or the first holder's late save after their hold ran out and someone else took it). |

## Coverage

Built and confirmed on `bc78356d` (production on 2026-12-14, "Deploy: the week's work in one go"). Migration 069 is applied there. Name a newer commit here only after you confirm the model still describes the code.

What breaks today, and what it means:

- `SaveMovesAsShown` breaks in 4 steps: Ann and Ben open X; Ben moves it to Reached out; Ann saves Not a fit from her page, which said "Saving moves it to Not a fit". The save lands (no check was saved since she opened it, which is all prospect_log_research looks at), research doesn't move a company being contacted, and she is told only "Saved.": X is in Reached out with a Not a fit verdict. Related, and not a rule break: a save from a page that is behind can move a company someone just moved by hand between the research stages (Ben moves it to Good fit, Ann's older page saves Not a fit, it goes to Not a fit). Both lines are in the log.
- `NextOnlyUnchecked` breaks in 4 steps: X is checked, someone moves it back to Not checked with the stage menu, and Research next hands it out again (it picks by stage, not by last_checked_at).
- The two witnesses break, as they should. The late save, played in full in the replay: Ann's hold on X runs out, Ben gets X from Research next, Ann's keepHold doesn't take it back, Ann's late save lands (saves don't look at holds) and lets go of Ben's hold; Ben's save is then refused ("Ann Lee saved a check on this ..., after you opened it. Look at the Research log tab, then press Save again to add yours.") with his answers still in the form; his page comes back with her check and Save again adds his after hers. Nothing is lost or overwritten unseen. If Ben saves first, Ann's late save is the one refused.

Everything else holds. keepHold renews a hold that ran out when nobody took it since (it is filtered on the holder and Not checked, not on the time), so a tab that wakes up keeps its company if it is still free. Sales reps don't have the Prospects section (SALES_SECTIONS), so every action and page sends them away before anything runs; a Developer could tick it for them on Users & roles.

| Config | What runs |
|---|---|
| `today.cfg` | Ann and Ben, X and Y: Research next, Skip, opening from the lists, one saved check per company (refused saves always tried), moves to Reached out and back to Not checked, Do not contact, holds running out and renewed; Rex tries everything |
| `today-board.cfg` | one company, two people: research and moves to every stage, with Do not contact (two saved checks) |
| `today-queue.cfg` | two companies, two people: the queue alone (Research next, Skip, holds, up to three saved checks per company), no moves |

| Model action | Code |
|---|---|
| `NextClaims(p, sk)` | `claimNextProspect` in src/lib/prospects/actions.ts -> `prospect_claim_next` (069): Research next (`ResearchNext.tsx`), and Save & next and Skip in `ResearchForm.tsx` (`nextAfter`; Skip adds the company on screen to `skip`) |
| `NextOpens(p)`, `Opens(p, c)` | the company's page (src/app/portal/admin/prospects/[id]/page.tsx): `getProspect` (src/lib/prospects/data.ts) gives the form `stage` and `lastCheckedAt`, and the page works out `heldByMe` and `heldByOther`; opened by the flow address after Research next, or from a list, the board or search |
| `Expires(c)` | 20 minutes without keepHold: `claimed_until` passes |
| `Keeps(p)` | `keepHold` (actions.ts), every 5 minutes while `ResearchForm` is open and its page said the hold was theirs: an update filtered on `claimed_by_email` and stage `new` |
| `Saves(p, v)` | `logResearch` -> `prospect_log_research` with `seen_checked_at` (`ResearchForm`'s Save and Save & next); a refusal revalidates the page, and the form keeps what was typed |
| `Moves(p, to)` | `moveProspect(id, to, reason, expect)` -> `prospect_set_stage`: `StageMenu.tsx` (`expect` = the stage shown) and its Undo (`expect` = the stage it moved to), and `ProspectBoard.tsx`'s moves |
| `SetsDnc(p)` | `setDoNotContact` -> `prospect_set_do_not_contact` (`DoNotContact.tsx`) |
| `RepsExcluded`, Rex | `requirePortalAdmin('prospects')` at the top of every action and of both pages; Sales reps' default sections (`SALES_SECTIONS`) leave Prospects out |

The model leaves out: the contacts, findings, fit guess and filters (they don't change the order of events), the flow's list of passed-over ids (Skip passes only the company on screen), Save & next as one request (it is a save, then a Research next), the import script (it never overwrites stage, research, Do not contact or research's corrections), and `prospect_summary` (counts only).

## Check a change

1. Read the diff. If it touches nothing above, say so and stop.
2. Update the model so each action matches the new code. If you fix one of the breaks above, add a switch for it and a config for the fixed code rather than changing what the `today*.cfg` configs describe, until the fix ships.
3. Run TLC from `docs/statecharts/prospects/`. Run each config once with no `INVARIANT` lines and `-workers auto` for its state count. Then check one rule at a time: with `-workers auto` to see whether it holds, and, for a rule that breaks, again with one worker, which gives its shortest trace. For example:

   ```bash
   grep -v '^INVARIANT' today.cfg > one.cfg && echo 'INVARIANT SaveSeesTheLatestCheck' >> one.cfg
   ~/.local/tlaplus/tlc -config one.cfg -metadir <scratch folder> -workers auto Prospects.tla
   ```

   TLC's config files don't take sequences, so the queue's size is the constant `Size` (1: X; 2: X then Y).
4. Replay against the real code: from `docs/statecharts/replay/crazy-seal/`, run `node --import ./staff-admin.register.mjs --test prospects.test.mjs` (also in `npm test`). It runs the real actions and `getProspect` against a fake database with 069's functions as JavaScript copies (`prospects.fakes.mjs`), several people signed in at once (`asStaff`, `staff-admin.fakes.mjs`) with their roles' default sections, and moves the clock 21 minutes with node:test's mock timers. Tests named "holds" assert a rule, "breaks" assert what the code does today on the model's trace (they fail once it changes), and "witness" play a path the owner was told can happen. `scripts/test-migrations.mjs` runs 069's own SQL on Postgres for the same paths (three Research next presses at once, a hold that ran out, the late save and Save again with the time as PostgREST sends it, two saves at once, a stale move, Do not contact).

Expected results at bc78356d (`today.cfg` takes about six minutes for all its checks with `-workers auto`):

| Config | Distinct states | Rules that break (shortest, in steps) |
|---|---|---|
| `today.cfg` | 3,523,513 | `NextOnlyUnchecked` (4), `SaveMovesAsShown` (4), and the witnesses `ExpiredHoldNeverTaken` (3), `NoSaveOverAnotherLiveHold` (3) |
| `today-board.cfg` | 215,551 | `NextOnlyUnchecked` (4), `SaveMovesAsShown` (4), and the witnesses `ExpiredHoldNeverTaken` (3), `NoSaveOverAnotherLiveHold` (3) |
| `today-queue.cfg` | 592,293 | the witnesses only: `ExpiredHoldNeverTaken` (3), `NoSaveOverAnotherLiveHold` (3) |

The replay (`prospects.test.mjs`, 9 tests) passes, and the 069 block of `scripts/test-migrations.mjs` (12 checks) passes on Postgres 19.

## Bug or modeling error?

A new break is a finding until you show otherwise: replay its shortest path against the real code. If it doesn't reproduce, fix the model, not the rule. Never weaken a rule to make it pass, and don't change product code unless you were asked to.

One modeling slip was caught while building it: the bound on saved checks first stopped refused saves too (a refusal needs a check to exist), so a config with one saved check per company would never have tried one. The bound now stops only saves that would land; keep it that way if you change the bounds.
