---
name: verify-curtis-cards-model
description: Recheck the TLA+ model of Crazy Curtis's confirm cards (a write runs only when the person presses its card, or in Curtis Live says yes after it was on screen) and of what the contractor portal's Curtis sends to the Crazy Seal team (requests with photos, replies, read marks, View as and the New contractor demo, today's limits) after a change to them. Use when a change touches src/lib/agent/actions.ts (saveProposal, claimAction, cancelAction, cancelWaitingFor, waitingActions), decideAction or runDirect in src/lib/agent/registry.ts, the confirm routes src/app/api/admin/curtis/actions/[id]/route.ts and src/app/api/portal/curtis/actions/[id]/route.ts, src/lib/agent/dealer/tools.ts (open_support_request, reply_to_support_request, get_support_request, the company() and account() checks), src/lib/agent/dealer/agent.ts (contractorActor), confirm_send / confirm_ticket in src/lib/agent/live/tools.ts, the voice hand-offs (src/components/curtis/live/voice-client.ts, CurtisLive.tsx's cardsSeen), checkBeforeTurn or chargeUsage in src/lib/agent/limits.ts, linkAttachments or readAttachments in src/lib/support/attachments.ts, createTicket or addTicketReply in src/lib/support/tickets.ts, the request thread src/app/api/pro/support/tickets/[id]/route.ts, isDemoEmail in src/lib/contractor/demo.ts, or the agent_actions and support_attachments tables (supabase/migrations/059_agent_support.sql).
---

# Verify the Curtis cards model

`docs/statecharts/curtis-cards/CurtisCards.tla` models the cards in one Curtis chat and everyone who can press them. A write tool never runs because the model asked: it saves a card (`agent_actions`, status `proposed`), and only a press of the card's button runs it, through its agent's confirm route. In Curtis Live a spoken or typed yes can press a card too, but only one that was on screen before the words began. TLC checks every order of presses from two tabs (or a double press, or a retried request), Cancel, the 30 minutes running out, staff in View as, the New contractor demo, someone else pressing, spoken yeses and their resends, staff replies landing while a request is opened, and messages sent at once against today's limit. Each request is cut at the awaits that matter: its reads, then each write. A pass covers the model, not the whole app.

The model has four parts, each switched on by its constants: the cards (`Flow`, `Cards`, `Pressers`, `HandOffs`, `Photos`), the read marks (`Readers`, `Replies`) and today's tokens (`Turns`).

## Rules

| Rule | In plain words |
|---|---|
| `RunsAtMostOnce` | A card's action runs at most once, whatever presses it: two tabs, a double press, a retried request, a spoken yes (actions.ts: "a double tap or two tabs can't run it twice"). |
| `OnlyItsPersonRuns` | Only the person a card was proposed to can run it, and only on its own agent's route: a contractor's card on the portal's route, a staff card on the admin's. Another account, another staff member, or someone with the same email on the other route is refused. |
| `ExpiredNeverRuns` | A card whose 30 minutes are up never runs. |
| `CancelledNeverRuns` | A cancelled card (Cancel, or Curtis Live retiring a card for a quote that changed) never runs. |
| `OneTicketPerCard` | A request card makes at most one support ticket. |
| `DoneSentIt` | A request card marked done made its ticket. |
| `NoPhotoLost` | Every photo that goes with a request ends up on a request: a photo another request already has stays there, and the rest still go on this one (attachments.ts). Fixed in this patch. |
| `DemoSendsNothing` | A card in a New contractor demo sends the Crazy Seal team nothing (demo.ts: "Nothing leaves a demo"). |
| `ViewAsCardsStayWithStaff` | A card made by staff in View as runs only for staff in View as, and the account's own only for the account. Not a rule the code states: it breaks (see below). |
| `YesAfterTheCard` | A spoken yes presses only a card that was on screen before its words began. |
| `OneYesOneCard` | However many times a yes's words are sent (kept words, a dropped response), they press at most one card. |
| `UnreadUntilShown` | A request shows as read only once the account has been shown every staff reply that has landed on it. |
| `ViewAsNeverMarksRead` | Staff in View as opening a request (in Curtis or on the Crazy Curtis page) never mark its reply read. |
| `AtMostOneTurnOver` | Today's tokens go over the limit by at most one message. It breaks: see below. |
| `OverByTheTurnsLetIn` | Today's tokens go over the limit by at most the messages let in together. |

## Coverage

Built and confirmed against production `main` at `bc78356d` (the deploy of 2026-12-14, "the week's work in one go"), the day the contractor portal's Crazy Curtis and Curtis Live's cards went live. Name a newer commit here only after you confirm the model still describes the code.

What breaks at `bc78356d`, and what this model's patch changed:

- `NoPhotoLost` (fixed). `linkAttachments` read which photos were on a ticket already, then inserted the rest in one insert. `support_attachments.s3_key` is unique, so when two requests that share a photo were sent at once, the second insert failed whole ("attachments not saved" in the log): a photo only the second request had was on no request, and its card still said "with 2 photos". Shortest path, 12 steps: K1 is proposed with P1, K2 with P1 and P2; both are pressed, both make their tickets and both read "nothing linked yet"; K1 inserts P1; K2's insert of P1 and P2 fails. The fix inserts with `ON CONFLICT (s3_key) DO NOTHING` (`upsert(..., { onConflict: 's3_key', ignoreDuplicates: true })`), and the card says how many photos went on its own request (`linkAttachments` returns their keys). `fixed.cfg` is the same as `today.cfg` with `Fixed = TRUE`.
- `ViewAsCardsStayWithStaff` (a nit, for the owner to decide). Both confirm routes check the card's email (and the portal's, the chat's account), not `view_as_admin`. Staff in View as act as the account (guard.ts), so staff can press the account's own waiting card and it goes as theirs ("Filed by Crazy Seal staff ..."), and the account could press a card staff left in a View as chat. Either needs the card's id, which only its own chat shows; but a request's thread (`GET /api/pro/support/tickets/<id>`) returns its `conversationId`, and `GET /api/portal/curtis/chat?conversationId=` opens any Curtis chat of the account, so a contractor who sends that request by hand can read staff's View as chat (what staff typed and Curtis answered) and press its waiting cards, which then go as the account's own. Shortest path, 3 steps: staff propose K1 in View as; the account's tab reads K1; it claims it.
- `AtMostOneTurnOver` (a risk, by design so far). `checkBeforeTurn` peeks today's tokens and cost, and `chargeUsage` adds a turn's only after it ran, so messages let in together each pass the peek. The message counts are exact (one atomic add each), so what can pile up is bounded by them: one person's 20 messages in 5 minutes (up to 40 across the window's edge, since windows are fixed), each with its own tokens and cost, and for "everyone" all the turns running at once. Shortest path, 4 steps: two turns check, both charge. The same read-then-write lets one chat pass its 40-turn limit by the messages sent together (`turnsSoFar` is read before the message is saved).

Also checked here, outside the model:

- Team members' Curtis (fixed in this patch). `company()` and `account()` in `dealer/tools.ts` checked `can(a.contractorRole, …)`, the role alone, so a Team member never got a lookup their switches open (Build and save quotes gave the Quotes page but no `my_quotes`). The safe direction, but not "the page's own capability". Now `can(a.viewer, …)`, as `guard.ts` does. `tests/security/team-access.test.mjs`'s scan for role-only checks missed it (its pattern looked for `.role`), and now also catches `contractorRole`. Without See prices the page functions send a job's value as 0, so `my_projects` and `my_dashboard` now leave values out then (before, a Team member's Home lookup said "worth $0.00").
- No switch gates a request (Support needs no capability, roles.ts `MEMBER_BASE`): a card made before a Team member's switches or access were turned off still goes, and says where they are now ("Personal portal").
- Not changed, for the owner: the plain request box and the thread's reply box (`/api/pro/support`, `/api/pro/support/tickets/<id>` POST) don't name staff in a View as, where Curtis's cards do.
- The hold at Get started (2026-12-14, after `f11d2a1c`, outside the model). `DEALER_TOOLS` wraps every tool in `refuseWhileHeld` (`dealer/tools.ts`): any write but `open_support_request` and `reply_to_support_request` (`OPEN_WHILE_HELD_TOOLS`) gets a `scope()` that returns `HELD_REFUSAL` ("Finish Get started first: it takes about 10 minutes…") while `onboardingHold(actor.viewer)` is true, read fresh, so it refuses both before the card is made (`chatToolsFor`) and when its button is pressed (`decideAction`, before `claimAction`). Lookups are never wrapped. Today those two are Curtis's only writes, so the model's request cards are unchanged; `tests/agent/curtis-portal.test.mjs` ("held at Get started…") checks the wrapper on a stand-in write. A new dealer write that should stay open while held must be added to `OPEN_WHILE_HELD_TOOLS` on purpose.
- The portal's fallback note says where the message goes once (2026-12-14): for contractors, `curtisStatus`, `checkBeforeTurn`, the chat route's no-account refusal (`NO_ACCOUNT`, `dealer/status.ts`) and `run.ts`'s not-configured error say only why; `CurtisChat.tsx` adds the one bold "Type what you need below and it goes straight to the Crazy Seal team." Staff wording is unchanged.

## Configs

| Config | Flow | What runs |
|---|---|---|
| `today.cfg` | portal | Two request cards with photos, pressed from two tabs, with Cancel and expiry |
| `fixed.cfg` | portal | The same, with this patch's fix (`Fixed = TRUE`) |
| `today-routes.cfg` | portal | One card, proposed to the account or to staff in View as, pressed by the account (a tab and a retry), staff in View as, another account, and a staff member with the account's email on the admin's route |
| `today-demo.cfg` | portal | The New contractor demo: staff in View as of its login make and press two cards with a photo |
| `today-voice.cfg` | live | Two Curtis Live cards, a button, and two spoken yeses each sent twice; cards come on screen after they're made |
| `today-live-routes.cfg` | live | One Curtis Live card: its button and a retry, another staff member, a Pro Hub account with the same email on the portal's route, and a spoken yes sent twice |
| `today-unread.cfg` | (read marks) | Two staff replies landing while the account and staff in View as open the request, again and again |
| `today-limits.cfg` | (limits) | Three messages at once from someone one token under today's limit |

Expected results (TLC 1.7.4; each rule alone with one worker, for its shortest path):

| Config | Distinct states | Rules that break |
|---|---|---|
| `today.cfg` | 32,769 | `NoPhotoLost` (12 steps) |
| `fixed.cfg` | 32,769 | none |
| `today-routes.cfg` | 2,873 | `ViewAsCardsStayWithStaff` (3 steps) |
| `today-demo.cfg` | 5,525 | none |
| `today-voice.cfg` | 271,245 | none |
| `today-live-routes.cfg` | 5,601 | none |
| `today-unread.cfg` | 1,205 | none |
| `today-limits.cfg` | 45 | `AtMostOneTurnOver` (4 steps) |

Every rule that holds was also checked to break when the code's own guard is taken out of the model: the claim not filtered on `proposed` (`RunsAtMostOnce`, 5 steps), no expiry check (`ExpiredNeverRuns`, 4), no `cardsSeen` check (`OneYesOneCard`, 9: a yes sent again presses a card that came after it), the clear not filtered on `updated_at` and `last_reply_at` (`UnreadUntilShown`, 7), no View as check on the clear (`ViewAsNeverMarksRead`, 5), no demo check (`DemoSendsNothing`, 4).

| Model action | Code |
|---|---|
| `Proposes(k, who)` | a write tool's `propose`, then `saveProposal` in `src/lib/agent/actions.ts` (from `chatToolsFor` in `registry.ts`, after the policy check): the card saved `proposed` with its exact input, `view_as_admin` for staff in View as. `open_support_request` keeps only the tray's photos signed for this account (`readAttachments`) |
| `Shows(k)` | the card coming up in Curtis Live (`cardShownAt` in `src/components/curtis/live/CurtisLive.tsx`) |
| `Expires(k)` | `expires_at` passing (30 minutes, `proposalMinutes`) |
| `Cancels(k)` | `cancelAction` (Cancel on the card, through either confirm route) and `cancelWaitingFor` (Curtis Live retiring a quote's cards), both filtered on `proposed` |
| `PressStarts(p, k)` | `POST /api/portal/curtis/actions/<id>` (`contractorActor()` read fresh from `getViewerState`, the card's agent `curtis-dealer`, its chat the account's own) or `POST /api/admin/curtis/actions/<id>` (`staffActor()`, refuses `curtis-dealer`), then `decideAction`'s reads: the card's `actor_email` is the person's, the tool still `allowed`, its `scope` |
| `PressClaims(p)`, `YesClaims(h)` | `claimAction`: expired, it marks the card `expired` (filtered on `proposed`); otherwise one update filtered on `proposed` takes it to `running` |
| `PressCreates(p)` | the tool's `execute`: `open_support_request` refuses a demo login (`isDemoEmail`, `DEMO_REFUSAL`; `createTicket` refuses it again), then `createTicket` (the ticket, its message, the team's email) |
| `PressLinkReads(p)`, `PressLinkWrites(p)` | `linkAttachments` in `src/lib/support/attachments.ts`: the read of `support_attachments` by `s3_key`, then the insert of the rest (`Fixed`: `ON CONFLICT (s3_key) DO NOTHING`) |
| `PressFinishes(p)`, `YesFinishes(h)` | `finishAction`: `done` or `failed`, not filtered |
| `PressDies(p)` | the function stopped part-way (`maxDuration` 60 s): the card stays `running`, and `toView` shows it failed, "may or may not have been sent" |
| `Speaks(h)` | the words of a hand-off beginning: `cardsSeen` is the cards shown before them (`handOffRef` in `CurtisLive.tsx`, `wordsAt` in `voice-client.ts`) |
| `YesReads(h)` | `confirm_send` / `confirm_ticket`'s `propose` in `src/lib/agent/live/tools.ts`: `waitingActions` (proposed, unexpired, at most two read); none or several refused; the one waiting must be in `voice.cardsSeen` (and not made this turn, `proposedThisTurn`) |
| `Resends(h)` | the same words sent again: kept words (`HandOffFailed.keepWords` in `voice-client.ts`), or a dropped response after the server took them, with the same `cardsSeen` |
| `ReplyPosts(r)`, `ReplyMarks(r)` | `addTicketReply` for staff in `src/lib/support/tickets.ts`: the message, then `updateTicketRow` (`updated_at`, `last_reply_at`, `pro_unread`). A status change (`statusPatch`) also moves `updated_at` |
| `ReaderReadsTicket(r)`, `ReaderReadsMessages(r)`, `ReaderClears(r)` | `get_support_request` in `src/lib/agent/dealer/tools.ts` and `GET /api/pro/support/tickets/<id>`: the ticket, its messages, then the clear filtered on the `updated_at` and `last_reply_at` it read, skipped in a View as (`actor.viewAs`, `isViewingAs()`) |
| `TurnChecks(t)`, `TurnCharges(t)` | `checkBeforeTurn` in `src/lib/agent/limits.ts` (the message counts are atomic `rate_limit_hit` adds; tokens and cost are `rate_limit_peek` reads) and `chargeUsage` after the turn (`src/lib/agent/run.ts`) |

The model leaves out: the policy check and the decisions layer (taken as passed: they only ever refuse more); a card's own work in Curtis Live (sending a quote is checked by `curtis-live-quotes.test.mjs`); typed yeses (only `proposedThisTurn` guards those); the few milliseconds between `claimAction`'s expiry check and its write (one step here); support tickets' own life after they're made; the per-instance fallback counters when the database's limiter is down (each server instance then counts alone); voice minutes (`voice-session.ts`: two reports at once can count one stretch twice, never less, as its comment says).

## Check a change

1. Read the diff. If it touches nothing above, say so and stop.
2. Update the model so each action matches the new code. If you fix a bug, add a constant (as `Fixed`) and a `fixed*.cfg` rather than changing what the `today*.cfg` configs describe, until the fix ships.
3. Run TLC from a scratch copy of `docs/statecharts/curtis-cards/` (TLC writes trace files next to the spec). For each config, check one rule at a time with one worker, so each trace is a shortest one:

   ```bash
   grep -v '^INVARIANT' today.cfg > one.cfg && echo 'INVARIANT NoPhotoLost' >> one.cfg
   ~/.local/tlaplus/tlc -config one.cfg -metadir <scratch folder> -workers 1 CurtisCards.tla
   ```

   Run each config once with no `INVARIANT` lines and `-workers auto` to see the whole state space (`today-voice.cfg` takes about a minute; one rule alone with one worker, a few). Configs end in states where nothing more happens, so each has `CHECK_DEADLOCK FALSE`. Compare with the expected results above.
4. Replay against the real code: from `docs/statecharts/replay/crazy-seal/`, run `node --import ./curtis-cards.register.mjs --test curtis-cards.test.mjs` (also in `npm test`). It runs the real confirm routes, `decideAction`, `getViewerState` and View as, the portal Curtis's tools, `createTicket`, `linkAttachments`, the request thread, `confirm_ticket`, `checkBeforeTurn` and `chargeUsage`, with the tests folder's fakes (`tests/fakes`: the database, the staff sign-in, Gmail's transport) and `tests/helpers.mjs`'s `fetch`, which refuses every network call, so no AI model is called. A race is played by holding queries (`meetAt`, `pauseAt`) in the order of the model's trace. 16 tests: the "holds" ones assert a rule; the three "breaks" ones assert what the code does today where a rule breaks (`ViewAsCardsStayWithStaff` twice: staff pressing the account's card, and the account opening staff's View as chat from a request's thread and pressing its card; `AtMostOneTurnOver`), so turn them round once that changes. At `bc78356d` four fail (the photo race, the photo count on a later request, and a Team member's lookups, with and without See prices); with this patch all 16 pass.

## Bug or modeling error?

A new break is a finding until you show otherwise: replay its shortest path against the real code. If it doesn't reproduce, fix the model, not the rule. Never weaken a rule to make it pass, and don't change product code unless you were asked to.
