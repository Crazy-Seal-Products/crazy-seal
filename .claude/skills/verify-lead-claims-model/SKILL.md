---
name: verify-lead-claims-model
description: Recheck the TLA+ model of lead owners and the Leads board (a Sales rep's Claim and Release, an admin's Owner menu, assigning and unassigning through Curtis Live, moving a card between stages and its Undo, the staff quote claiming its lead, and the lead's history) after a change to it. Use when a change touches src/lib/portal/admin/lead-actions.ts, src/lib/portal/admin/lead-owners.ts, the lead components in src/components/portal/admin/leads/ (LeadOwnerControl.tsx, LeadBoard.tsx, LeadStatusSelect.tsx), update_lead in src/lib/agent/live/admin-tools.ts or find_leads in src/lib/agent/staff/tools.ts, src/lib/leads/staff-quote-lead.ts, insertStaffLead in src/lib/portal/admin/new-lead.ts, who may claim or assign (claimsLeads, assignsLeads, SALES_SECTIONS in src/lib/portal/admin/sections.ts), or the lead functions in supabase/migrations/058_lead_owners.sql (lead_set_owner, lead_set_status, lead_set_referral, lead_mark_called).
---

# Verify the lead claims model

`docs/statecharts/lead-claims/LeadClaims.tla` models one lead on Admin > Leads. Sales reps (Ann, Bob) claim and release it; an admin (Ada) gives it to a rep, moves it to another or takes it off them, on the page or through Curtis Live; people move its card between stages and press Undo; and Ann's staff quote, which made the lead, claims it and moves it to Quoted. TLC checks every order of these. Each request is cut at the awaits that matter: its read is the page (or Curtis's find_leads) that showed the person the lead, and its write is the database call, which locks the lead row and writes the history line in the same transaction. A pass covers the model, not the whole app.

## Rules

| Rule | In plain words |
|---|---|
| `OwnerIsARep` | A lead has at most one owner, and only an active Sales rep owns one. |
| `ClaimOnlyWhileUnclaimed` | A claim lands only on a lead nobody has, so a rep's claim never undoes an assignment (or another rep's claim) that landed first. When two reps press Claim at once, one gets it. |
| `AssignOnlyOverTheOwnerSeen` | An admin's assignment lands only while the lead's owner is still the one the admin saw, so a rep's claim made a moment earlier isn't overwritten unseen (058's `expect`). |
| `RepsWorkOnlyTheirOwnOrUnclaimed` | A rep's change (release, stage, referral, "Called them") never lands on a lead another rep owns. |
| `HistoryMatches` | Every change of owner or stage writes its history line, saying what it was and what it became, in the order the changes happened; no line is written for a change that didn't happen. |
| `NoStaleStageOverwrite` | A stage move (or Undo) never lands on a lead whose stage changed since the person's page showed it. |
| `UndoOnlyYourOwnMove` | Undo puts back only the person's own move, never someone else's. |

That a refused claim names who has the lead ("This lead went to Mike Ward just now") is checked in the replay, since it is the wording: lead_set_owner answers with the owner it read under the lock.

## Coverage

**Later on 2026-12-14: Curtis Live's half of `AssignOnlyOverTheOwnerSeen` is fixed in the code** (the user: "unless it's an admin, Curtis should definitely not reassign leads, and should let the person know"). `update_lead` takes `owner_seen` (who find_leads showed has the lead) and refuses, saying who has it now, when that's out of date; a Sales rep's assign, unassign or claim of another rep's lead is refused with whose it is; and taking a lead from the rep who has it is a card ("Take … from Ann Lee and give it to Bob?") pinned to the owner it read (`expect_owner`), so a claim landing before the press is refused by `assignLead`. The replay's Curtis test is now "holds"; `today-curtis.cfg` still describes the old code until the model gets the same switch. Stage moves stay last-write-wins and Undo can still revert someone else's move (needs a 058 change; the user hasn't asked for it).


Built and confirmed on `bc78356d` (production on 2026-12-14, "Deploy: the week's work in one go"). Migration 058 is applied there. Name a newer commit here only after you confirm the model still describes the code.

What breaks today, and why (the replay plays each one on the real code):

- `AssignOnlyOverTheOwnerSeen` breaks in 4 steps through Curtis Live (`today-curtis.cfg`): find_leads shows Ada the lead unclaimed; Ann claims it; Ada asks Curtis to assign it to Bob; update_lead reads the owner as it runs (admin-tools.ts 275-279) and passes that as `expect`, so it lands over Ann's claim and Ada is told only "Assigned to Bob Reyes". The Owner menu on the page holds (it passes the owner the page showed).
- `NoStaleStageOverwrite` breaks in 2 steps (`today-stages.cfg`): `lead_set_status` takes no expected stage, so a move made from a page that is behind lands over a newer one. Stage moves are "last write wins"; the history still records both moves in order. LeadBoard.tsx's comment ("if the server says no (somebody else got there first ...)") is true for owners, not for stages.
- `UndoOnlyYourOwnMove` breaks in 3 steps: Undo is `setLeadStatus(id, from)`, the same unguarded call, so it reverts a move someone made after yours; and a move to the stage the lead is already in answers ok ("Moved to Lost", 058 returns `unchanged`), offers Undo, and that Undo reverts the other person's move.
- `RepsWorkOnlyTheirOwnOrUnclaimed` breaks in 3 steps (`today-quote.cfg`): claimStaffQuoteLead claims, then moves the lead to Quoted with `p_rep` null. If another rep claimed the lead in the moment between the quote's lead being saved and its claim, the claim is refused (only logged) and the move to Quoted lands on the other rep's lead. The window is the quote's own save, so this is rare.

`Proposed = TRUE` is a fix this model was used to check, not the code: lead_set_status takes the stage version the person saw (as prospect_set_stage takes `p_expect` in 069; status_changed_at would do) and Undo passes the version its own move left (no Undo when nothing moved); Curtis's assign passes the owner find_leads showed; the staff quote's move passes the first version and the rep. Every rule holds with it in every `proposed*.cfg`. The stage part needs a new migration, so it is the owner's call.

Sales reps get nothing new here that they couldn't do before 058 (they could move any lead's stage; now only their own and unclaimed ones). Claim and Release are theirs by design; Assign is Admins' and Developers' only (assignsLeads), on the page and through Curtis.

| Config | Who acts |
|---|---|
| `today.cfg` | everything at once: Ann and Bob claim, release and move the card; Ada assigns on the page and through Curtis and moves the card; Ann's staff quote made the lead (stages New, Quoted, Lost; Undo after Lost; 2 stage moves) |
| `today-claims.cfg` | owners only: two reps claim and release, an admin assigns on the page |
| `today-curtis.cfg` | owners only, with the admin also assigning through Curtis Live |
| `today-stages.cfg` | stages: two reps and an admin move the card, with Undo after Lost, while the owner changes (3 stage moves) |
| `today-quote.cfg` | Ann's staff quote made the lead; Bob can claim and move it while her quote's steps run |
| `proposed*.cfg` | the same five with `Proposed = TRUE` |

| Model action | Code |
|---|---|
| `Loads(p)` | the Leads page, a lead's page or the board being drawn, its half-minute refresh (`LiveRefresh`, `leadsMark` in src/lib/portal/admin/leads.ts), or Curtis's `find_leads` (src/lib/agent/staff/tools.ts, which shows `owner`) |
| `Claims(r)` | `claimLead` in src/lib/portal/admin/lead-actions.ts -> `lead_set_owner(claim)`: the Claim button (`LeadOwnerControl.tsx`), the owner board's move from Unclaimed to the rep, Undo of a release, Curtis's `update_lead` claim, and `insertStaffLead` for a rep's own new lead (new-lead.ts) |
| `Releases(r)` | `releaseLead` -> `lead_set_owner(release)`: the Release button, the owner board's move to Unclaimed, Undo of a claim, Curtis's release |
| `Assigns(a, to)` | `assignLead(id, to, expect)` -> `lead_set_owner(assign)`: the Owner menu (`expect` = the owner the page showed), the owner board (`expect` = the column the card was in) and its Undo (`expect` = the owner it gave) |
| `CurtisAsks`, `CurtisReads`, `CurtisWrites` | Curtis Live's `update_lead` assign and unassign (src/lib/agent/live/admin-tools.ts): a direct write, so no card; `execute` reads `owner_staff_id` (275) and calls `assignLead(id, pick, owner)` |
| `Moves(p, to)` | `setLeadStatus` -> `lead_set_status` (no expected stage; `p_rep` for a Sales rep): the board's drag and "Move to..." (`LeadBoard.tsx`), the status menu (`LeadStatusSelect.tsx`), Applications, Curtis's `update_lead` status. A move to a closed stage offers Undo |
| `Undoes(p)`, `UndoGoes(p)` | the toast's Undo: `setLeadStatus(id, from)` (LeadBoard.tsx `calls`, LeadStatusSelect.tsx), and the toast going away |
| `QuoteClaims`, `QuoteMoves` | `claimStaffQuoteLead` in src/lib/leads/staff-quote-lead.ts, run by `createAdminQuote` (src/lib/quotes/admin-create.ts) after the quote and its new lead are saved |

The model leaves out: referral and "Called them" (the same rep rule as stages; the replay presses them), the "assigned to you" notice and its email, more than one lead, a rep being turned off or changing role while they own a lead (the owner stays; an admin reassigns), and a staff login being deleted (owner_staff_id is ON DELETE SET NULL with no history line; the admin turns logins off rather than deleting them).

## Check a change

1. Read the diff. If it touches nothing above, say so and stop.
2. Update the model so each action matches the new code. If you fix one of the breaks above, say so in the header and add or turn a switch (as `Proposed`) rather than changing what the `today*.cfg` configs describe, until the fix ships.
3. Run TLC from `docs/statecharts/lead-claims/`. Run each config once with no `INVARIANT` lines and `-workers auto` for its state count. Then check one rule at a time: with `-workers auto` to see whether it holds, and, for a rule that breaks, again with one worker, which gives its shortest trace (several workers can give a longer one). For example:

   ```bash
   grep -v '^INVARIANT' today.cfg > one.cfg && echo 'INVARIANT NoStaleStageOverwrite' >> one.cfg
   ~/.local/tlaplus/tlc -config one.cfg -metadir <scratch folder> -workers 1 LeadClaims.tla
   ```

   The pstack `/statechart` skill can draw charts too; this model has no `view.mts` yet.
4. Replay against the real code: from `docs/statecharts/replay/crazy-seal/`, run `node --import ./staff-admin.register.mjs --test lead-claims.test.mjs` (also in `npm test`). It runs the real server actions, Curtis's `find_leads` and `update_lead`, and `claimStaffQuoteLead` against a fake database with 058's functions as JavaScript copies (`lead-claims.fakes.mjs`), several people signed in at once (`asStaff`, `staff-admin.fakes.mjs`) with their roles' default sections (`DEFAULT_PERMISSIONS`). A race is played by holding one request's query (`pauseAt`, `meetAt`) until another has run. Tests named "holds" assert a rule; tests named "breaks" assert what the code does today on the model's trace, so each fails once that path is fixed: turn it round then. `scripts/test-migrations.mjs` runs 058's own SQL on Postgres (eight claims at once from two reps, assignments over a stale owner, the rep rule).

Expected results at bc78356d (`today*.cfg`, `Proposed = FALSE`). Steps are the trace's states less the first; `today.cfg` takes under two minutes for all its checks.

| Config | Distinct states | Rules that break (shortest, in steps) |
|---|---|---|
| `today.cfg` | 2,262,950 | `AssignOnlyOverTheOwnerSeen` (4), `RepsWorkOnlyTheirOwnOrUnclaimed` (3), `NoStaleStageOverwrite` (2), `UndoOnlyYourOwnMove` (3) |
| `today-claims.cfg` | 45 | none |
| `today-curtis.cfg` | 2,250 | `AssignOnlyOverTheOwnerSeen` (4) |
| `today-stages.cfg` | 107,545 | `NoStaleStageOverwrite` (2), `UndoOnlyYourOwnMove` (3) |
| `today-quote.cfg` | 1,588 | `RepsWorkOnlyTheirOwnOrUnclaimed` (3), `NoStaleStageOverwrite` (2), `UndoOnlyYourOwnMove` (3) |
| `proposed.cfg` | 284,791 | none |
| `proposed-claims.cfg` | 45 | none |
| `proposed-curtis.cfg` | 585 | none |
| `proposed-stages.cfg` | 27,245 | none |
| `proposed-quote.cfg` | 953 | none |

The replay (`lead-claims.test.mjs`, 10 tests) passes: 5 "holds" (a claim race, a claim after an assignment, the Owner menu from a stale page, a rep against another rep's lead on every button and through Curtis, the history) and 5 "breaks" (Curtis's assign, the staff quote, a stale stage move, and the two Undo paths).

## Bug or modeling error?

A new break is a finding until you show otherwise: replay its shortest path against the real code. If it doesn't reproduce, fix the model, not the rule. Never weaken a rule to make it pass, and don't change product code unless you were asked to.
