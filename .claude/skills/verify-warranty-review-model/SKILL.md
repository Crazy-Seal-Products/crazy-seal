---
name: verify-warranty-review-model
description: Recheck the TLA+ model of the warranty review (Approve, Ask for more info, Doesn't qualify with a reason, undoing an approval and putting a Doesn't qualify back, resending the certificate, the customer's add-photos link and Resubmitted, the certificate and request-for-more emails through the outbox, "email me my certificate", and Curtis Live's set_warranty_status) after a change to it. Use when a change touches src/lib/portal/admin/warranty-actions.ts (approveRegistration, requestMoreInfo, markNotApproved, reopenRegistration, undoApproval, resendCertificate, resendInfoRequest, setRegistrationStatus), src/lib/warranty/review.ts (reviewStep, certificateOpens, undoBlocker), review-shared.ts, certificate-view.ts, certificate-request.ts or notify.ts, src/app/api/warranty/more-info/route.ts, the registration routes that set review_required (src/app/api/warranty/register/route.ts, src/app/api/portal/warranty/register/route.ts), src/app/api/admin/warranty/notify/route.ts, the photo viewer (src/components/admin/WarrantyReviewLightbox.tsx, src/components/portal/admin/warranty-client.tsx) or the registration page's review (src/components/portal/admin/warranty-review.tsx), set_warranty_status in src/lib/agent/live/admin-tools.ts, how the outbox claims and sends (src/lib/outbox/index.ts, outbox_claim in supabase/migrations/039_outbox.sql), or warranty_review_step in supabase/migrations/060_warranty_review.sql.
---

# Verify the warranty review model

`docs/statecharts/warranty-review/WarrantyReview.tla` models one warranty registration and everyone who can act on it at the same moment: two staff members (Ann and Bob, or Ann and Curtis Live), the customer and the installer sending what was asked for on the add-photos link, the customer asking "email me my certificate", the Form archive's resend of an old registration, and the outbox that sends the certificate and the request for more. The registration either came in under the review (`review_required` true: To review first, the certificate emailed only on approval) or before it began (`review_required` false: its certificate went out when it came in). TLC checks every order of these. Each request is cut at the awaits that matter: its reads, then each write. A pass covers the model, not the whole app.

## Rules

| Rule | In plain words |
|---|---|
| `CertificateOnlyWhenItOpens` | An email with the certificate link only ever starts going out while that link opens: once approved, or for one from before the review that isn't marked Doesn't qualify. So the certificate is emailed only after approval, and never for one that doesn't qualify. |
| `NoCertificateLeftForDoesntQualify` | Marking it Doesn't qualify takes back a certificate email that is still waiting to go (a resend waiting for a retry, say). |
| `OneCertificatePerApproval` | Two staff approving at once, a double press or a retry never queue two certificates: at most one approval's certificate email that hasn't been taken back. |
| `UndoOnlyBeforeAnyoneHasIt` | An approval is undone only while nobody can have its certificate: never once a try of its email failed, since a timed-out try may still have reached the inbox (`undoBlocker`). |
| `DoesntQualifyHasReason` | Doesn't qualify always carries the reviewer's typed reason. |
| `AdditionsOnlyWhileWaiting` | What the customer sends on the add-photos link lands only while the registration is waiting on them (Needs more info), never after staff approved it or marked it Doesn't qualify. |
| `OneAnswerPerRequest` | Each request for more is answered (moved to Resubmitted) at most once. |
| `AddedPhotosStay` | Photos the customer or installer added stay on the registration. |
| `NoRequestLeftAfterDecision` | Approving it or marking it Doesn't qualify takes back every "we need a little more" email still waiting to go. |
| `NoRequestSentAfterDecision` | No "we need a little more" email starts going out after the registration is approved or marked Doesn't qualify. |
| `EmailingApprovalIsConfirmed` | An approval that emails the certificate was confirmed first: the photo viewer's second press, the registration page's confirm, Curtis Live's card. |
| `NoDecisionOverriddenUnseen` | A reviewer's Approve, Ask for more or Doesn't qualify never lands on a decision (Approved, Doesn't qualify) someone else made after they looked: they're told who changed it, to what and why, and may then go ahead anyway. |
| `OldRegistrationEmailsNobody` | A registration from before the review: approving it emails nobody, and nobody is asked for more. |

## Coverage

Written and checked against production `main` at `bc78356d` (the deploy of 2026-12-14, migration 060 applied) on 2026-12-14. `Fixed = FALSE` is that code; `Fixed = TRUE` is the patch that came with the model, which shipped at `f11d2a1c` (the second deploy of 2026-12-14):

- an approval takes back every request-for-more email still waiting to go (pending or dead), whatever it was approved from; at `bc78356d` only one that had already failed, and only when approved from Needs more info (`approveRegistration`);
- Doesn't qualify also takes back the registration's own certificate emails still waiting to go, for a registration from before the review too; at `bc78356d` it took back only requests for more, and only under the review (`markNotApproved`, `NOT_QUALIFIED_TAKES_BACK`);
- Curtis Live's approval shows its card ("Approve and email") instead of running at once: `set_warranty_status` is a direct write only for Doesn't qualify and back to To review (`admin-tools.ts`, and the prompt says so).

`Told = TRUE` is the "approve anyway" patch (the owner's decision of 2026-12-14: "They can approve anyway"), on top of `f11d2a1c`:

- each decision carries what the person was shown (`SeenCheck` in `review-shared.ts`): the photo viewer, the registration's page and Curtis Live's `set_warranty_status` (its `seen_status`) send the status they showed. `approveRegistration`, `requestMoreInfo`, `markNotApproved`, `reopenRegistration`, `undoApproval` and `setRegistrationStatus` refuse when it changed since (`changedSince`: who, to what, when, the reason or note, from the timeline's last status line, or the row before 060), and their step is from that status only (`fromSeen`), so a change landing after the read is told the same way (`refused`);
- the person may go ahead: the same call with the status they were told about as `seen` and `anyway` (kept on the timeline line), so a change after they were told is told again. Without `seen` (an older caller) a decision acts as it did at `f11d2a1c`;
- Curtis Live: `propose` refuses with who changed it before any card or direct write, and he asks; the card's press is checked again.

`today*.cfg` are the code at `bc78356d`, `fixed*.cfg` the code at `f11d2a1c` (production), `told*.cfg` the code with the "approve anyway" patch. Until it ships, keep it that way; name a newer commit here only after you confirm the model still describes the code.

| Config | Registration | Who acts |
|---|---|---|
| `today.cfg` / `fixed.cfg` | under the review | Ann and Bob, two actions each (approve, ask for more, Doesn't qualify, put back or undo, resend); "email me my certificate"; Gmail can fail |
| `today-photos.cfg` / `fixed-photos.cfg` | under the review | as above, with the customer (C1) and the installer (C2) both sending something on the add-photos link; no certificate request; Gmail doesn't fail |
| `today-old.cfg` / `fixed-old.cfg` | from before the review | Ann and Bob, two actions each; "email me my certificate" and the Form archive's resend; Gmail can fail |
| `today-curtis.cfg` / `fixed-curtis.cfg` | under the review | Ann on the registration's page, and someone asking Curtis Live (approve, Doesn't qualify, back to To review) |
| `told.cfg`, `told-photos.cfg`, `told-old.cfg`, `told-curtis.cfg` | as the `fixed` config of the same name | as the `fixed` config of the same name, with the "approve anyway" patch |

| Model action | Code |
|---|---|
| `Starts(s, op)` | the server action's reads: `forReview` (`getRegistration` and `reviewIsOn`) in `warranty-actions.ts`, and for an undo `reviewEvents`, `registrationEmails` and `undoBlocker` (`UndoAllowed`). It also stands for the moment the reviewer looked at the page (`seen`): the photo viewer's queue and the registration page show the status they loaded (`Told = FALSE`: nothing tells the server what that was; `Told = TRUE`: the decision sends it) |
| `Unseen(s)`, `ToldOf(s)` | `Told`: the step lands only from the status they saw (`fromSeen`); changed since, and the decision `decisionLands` from where it is now, they're told (`changedSince`, `refused`); otherwise refused as before |
| `GoesAnyway(s)`, `Cancels(s)` | "Approve anyway" (or "Send anyway", "Doesn't qualify anyway"): the same server action again with `{ seen: <the status they were told>, anyway: true }`; Cancel: nothing, and the page or viewer shows the status as it is now |
| `ApproveSteps`, `ApproveTakesBack` | `approveRegistration` under the review: `reviewStep` from `REVIEWABLE` (`warranty_review_step`, with the certificate email), then the outbox update that takes back waiting requests for more |
| `QuietApproves`, `QuietUndoes` | `approveRegistration` and `undoApproval` for one from before the review (`quietStep`: the status only) |
| `AskSteps` | `requestMoreInfo`: `reviewStep` from `REVIEWABLE` to Needs more info, with the request email |
| `DenySteps`, `DenyTakesBack` | `markNotApproved`: the staff note, `quietStep` from `IN_REVIEW` (one from before the review: also from Approved) with `not_approved_reason`, then the outbox update that takes back waiting emails |
| `Reopens` | `reopenRegistration`: `reviewStep` from Doesn't qualify back to the status the last Doesn't qualify came from |
| `Undoes` | `undoApproval` under the review: `reviewStep` from Approved with `cancel` (the approval's own emails), which `warranty_review_step` takes back only while each is pending, dead or dismissed |
| `Resends` | `resendCertificate`: `reviewStep` from the status it read, with the certificate email and a `certificate_resent` line |
| `CustomerReads`, `CustomerSends` | `POST /api/warranty/more-info`: reads the status and the photo lists, then `reviewStep` from Needs more info to Resubmitted with the photo lists it read plus the new ones |
| `LinkReads`, `LinkQueues` | `sendCertificateLinks` (`certificate-request.ts`): reads which certificates open, then queues the email outside the registration's lock |
| `NotifyReads`, `NotifySends` | `POST /api/admin/warranty/notify` (the Form archive's resend): checks `certificateOpens`, then sends at once, not through the outbox |
| `Claims(i)`, `Delivers(i)` | `deliverDue` in `src/lib/outbox/index.ts` with `outbox_claim` (039): a pending row becomes sending; then sent, or a failed try (pending again, `attempts` > 0), or a refused address (dead). TLC prints these as `Next` |

The model leaves out: Put back and Undo approval carrying what they saw (they move only from Doesn't qualify or Approved, which is what the person saw, so the check is the step's own); a status that changed and changed back since they looked (the check is by status, as the rule is); more than one registration, more staff, customers or actions (two each); Send the same request again (`resendInfoRequest`, a request from Needs more info); the staff note and the timeline (written with each step); the demo-company guard; the installer's copy of each email (it goes with the customer's); a send cut off by its lock running out (the outbox delivers at least once); the 30-day pruning of sent emails; staff relabelling photos in the photo viewer (`updateRegistrationPhotos`, a plain update of the photo lists); and claims and transfers. A request that would refuse on what it reads changes nothing, so it isn't a step.

## Check a change

1. Read the diff. If it touches nothing above, say so and stop.
2. Update the model so each action matches the new code. If you fix a bug, put it behind a constant (as `Fixed`) and add configs rather than changing what `today*.cfg` describe, until the fix ships.
3. Run TLC from `docs/statecharts/warranty-review/`. For each config, check one rule at a time with one worker, so each trace is a shortest one:

   ```bash
   grep -v '^INVARIANT' today.cfg > one.cfg && echo 'INVARIANT CertificateOnlyWhenItOpens' >> one.cfg
   ~/.local/tlaplus/tlc -config one.cfg -metadir <scratch folder> -workers 1 -deadlock WarrantyReview.tla
   ```

   `-deadlock` because a run ends when everyone has used their actions. Run each config once with no `INVARIANT` lines and `-workers auto` for the whole state space. Run two TLCs from the same folder one after the other, not at once: they share the standard modules' temporary copies, and a second one starting at the same moment can fail to parse. In a trace, `Next` is the outbox (`Claims` or `Delivers`).
4. Replay against the real code: from `docs/statecharts/replay/crazy-seal/`, run `node --import ./warranty-review.register.mjs --test warranty-review.test.mjs` (also in `npm test`). It runs the real server actions as two staff members, each with their own Admin sign-in (`asStaff`), the add-photos route, "email me my certificate" and the outbox, on the tests' fake database (`tests/helpers.mjs`, with 060's `warranty_review_step` and 039's `outbox_claim` as JavaScript copies) and fake Gmail. A race is played by holding one request's query (`pauseAt`, `meetAt`) until another has run, in the order of the model's trace. Tests named "holds" assert a rule, "fixed" a rule that broke at `bc78356d` and holds with the patch, and "breaks" what the code still does (turn it round once that's fixed). The four "holds NoDecisionOverriddenUnseen" tests are the "approve anyway" patch: the model's 4-step path refused with who changed it and then approved anyway, a decision landing between the read and the step, a change after being told, and one from before the review. `tests/warranty/review.test.mjs` checks each decision's told answer and "anyway", and `tests/agent/curtis-live-admin.test.mjs` that Curtis Live's approval keeps its card, and that `seen_status` makes him say who changed it and ask (no card, nothing done), with the press checked again.

Expected results (2026-12-14). Steps count the moves after the start; `-` means the rule holds. With the patch an approval always has its take-back step, so some paths are a step longer. The whole `today.cfg` takes about 20 seconds with several workers, and a rule that holds a few minutes with one.

| Rule | `today` | `fixed` | `told` | `today-photos` | `fixed-photos` | `told-photos` | `today-old` | `fixed-old` | `told-old` | `today-curtis` | `fixed-curtis` | `told-curtis` |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| distinct states | 1,366,461 | 1,251,005 | 1,062,505 | 262,782 | 301,067 | 308,022 | 709,082 | 857,326 | 830,236 | 8,289 | 7,937 | 6,716 |
| `CertificateOnlyWhenItOpens` | 7 | 7 | 7 | 7 | 8 | 8 | 4 | 4 | 4 | 7 | 8 | 8 |
| `NoCertificateLeftForDoesntQualify` | 9 | - | - | 9 | - | - | 4 | - | - | 9 | - | - |
| `UndoOnlyBeforeAnyoneHasIt` | 6 | 6 | 6 | - | - | - | - | - | - | - | - | - |
| `AddedPhotosStay` | - | - | - | 8 | 8 | 8 | - | - | - | - | - | - |
| `NoRequestLeftAfterDecision` | 5 | - | - | 5 | - | - | - | - | - | 5 | - | - |
| `NoRequestSentAfterDecision` | 5 | 5 | 5 | 5 | 5 | 5 | - | - | - | 5 | 5 | 5 |
| `EmailingApprovalIsConfirmed` | - | - | - | - | - | - | - | - | - | 2 | - | - |
| `NoDecisionOverriddenUnseen` | 4 | 4 | - | 4 | 4 | - | 4 | 4 | - | 4 | 4 | - |
| the other five | - | - | - | - | - | - | - | - | - | - | - | - |

The `told` columns were checked on 2026-12-14 against the "approve anyway" patch on top of `f11d2a1c` (each config's whole state space for the rules that hold, one worker for each shortest path); with the switch off the model is as it was (`today.cfg` and `fixed.cfg` find the same distinct states, and `today.cfg` the same 4-step `NoDecisionOverriddenUnseen`).

`AdditionsOnlyWhileWaiting`, `OneAnswerPerRequest` and `OneCertificatePerApproval` hold because `warranty_review_step` checks the status under its lock (from Needs more info, from `REVIEWABLE`), as the model's steps do; the replay checks that the real code goes through it.

What still breaks with the patches (`fixed`, and `told`), and why (each needs a decision before it's fixed):

- `CertificateOnlyWhenItOpens`, 7 steps: Ann approves and presses Undo; its checks pass; Bob resends the certificate (from Approved, so it lands); Ann's undo lands, taking back only the approval's own email; the outbox sends Bob's resend for a registration back in To review. "Email me my certificate" read between Undo's checks and the undo, and queued after it, does the same (the shortest path in `fixed.cfg`). `undoBlocker` reads before `warranty_review_step` locks, and the step cancels only the approval's own emails. In `today-old`, 4 steps: the Form archive's resend checks the certificate opens, Bob marks it Doesn't qualify, the resend goes out (it sends at once, not through the outbox). Closing these needs the step itself (SQL) to refuse an undo while any other certificate email is live, or the outbox to check the registration before sending a certificate.
- `UndoOnlyBeforeAnyoneHasIt`, 6 steps: Undo's checks see the certificate email waiting and never tried; the outbox tries it and the try times out (it may have arrived); the undo lands, because `warranty_review_step` checks only that each email is pending, not that it was never tried. Closing it needs the SQL to treat a pending email with `attempts` > 0 as gone.
- `NoRequestSentAfterDecision`, 5 steps: the outbox picks up Bob's request between Ann's approval and her take-back; and (replayed) a request being sent when Ann approves fails and is retried after the approval. Nothing checks the registration again before sending. Closing it needs the outbox to check a warranty email's registration before sending it, or the take-back inside `warranty_review_step`.
- `AddedPhotosStay`, 8 steps: the customer's and the installer's add-photos pages both read the registration; the installer's lands; Ann asks again; the customer's lands with the photo lists it read, dropping the installer's photos (only the timeline still names them). Closing it needs the step to add the photos to the lists as they are then (SQL).
- `NoDecisionOverriddenUnseen` (`fixed`, 4 steps; holds with `told`): Ann looks at it (To review); Bob marks it Doesn't qualify; Ann approves, and her approval lands from Doesn't qualify (`REVIEWABLE` includes it, for a reviewer changing their mind) and emails the certificate. At `f11d2a1c` the server can't tell a change of mind from a page that was loaded before Bob's decision. The owner decided (2026-12-14) they're told and can approve anyway: that's `Told = TRUE`. For one from before the review, Bob's Doesn't qualify lands the same way over Ann's approval.

## Bug or modeling error?

A new break is a finding until you show otherwise: replay its shortest path against the real code. If it doesn't reproduce, fix the model, not the rule. Never weaken a rule to make it pass, and don't change product code unless you were asked to.

One path needed care: the replay of "email me my certificate" racing an undo first failed to reproduce, because that request's own send also delivers other emails that are due, the approval's certificate among them (and then the undo is refused, the email having gone). The model's outbox sends rows in any order, which covers it; the replay holds that second delivery until the undo has landed.
