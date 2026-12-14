'use server'

import { randomUUID } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { after } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { sendEmail } from '@/lib/email/gmail'
import { customerConfirmationEmail, installerConfirmationEmail, sendWarrantyRegistrationConfirmations } from '@/lib/email/warranty'
import { flush, type OutboxJob } from '@/lib/outbox'
import { SUPPORT_PHONE } from '@/lib/pro/config'
import { certificateUrl, moreInfoUrl } from '@/lib/warranty/certificate'
import { isSendableCustomerEmail } from '@/lib/warranty/legacy'
import { logStaffNote } from '@/lib/notes/staff-notes'
import { DEMO_REFUSAL, demoCompanyRefusal, isDemoEmail } from '@/lib/contractor/demo'
import { approvedJobs, infoRequestJobs } from '@/lib/warranty/notify'
import {
  CERTIFICATE_TOPICS,
  certificateOpens,
  emailsOf,
  lastChange,
  latestApproval,
  mailInputOf,
  outboxIdsOf,
  readInfoRequest,
  registrationEmails,
  requestAsks,
  reviewEvents,
  reviewIsOn,
  readChangeRow,
  reviewStep,
  undoBlocker,
  type ChangeRow,
  type StepResult,
} from '@/lib/warranty/review'
import {
  changeSentence,
  decisionLands,
  IN_REVIEW,
  INFO_NOTE_MAX,
  isInfoItem,
  isReviewStatus,
  NOT_QUALIFY_MAX,
  REVIEW_STATUS_LABEL,
  REVIEWABLE,
  type InfoItem,
  type ReviewDecisionKind,
  type ReviewResult,
  type ReviewStatus,
  type SeenCheck,
} from '@/lib/warranty/review-shared'
import type { ActionResult } from '@/components/portal/admin/controls'
import { requirePortalAdmin, type PortalAdmin } from './auth'
import { clearAdminCache } from './cache'
import { CLAIM_STATUSES, getRegistration, photosOf, REGISTRATION_STATUSES, statusOf, TRANSFER_STATUSES, type Registration } from './warranty'

const EMAIL_RE = /^[^\s@",()]+@[^\s@",()]+\.[^\s@",()]+$/

function done(message?: string): ActionResult {
  clearAdminCache()
  revalidatePath('/portal/admin/warranties', 'layout')
  return message ? { ok: true, message } : { ok: true }
}

async function updateRegistration(id: string, patch: Partial<Registration>): Promise<ActionResult> {
  await requirePortalAdmin('warranties')
  const { error } = await createAdminClient().from('warranty_registrations').update(patch).eq('id', id)
  return error ? { ok: false, error: 'Could not save' } : done()
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// ─── The warranty review (migration 060; the owner's decisions of 2026-12-13 and 2026-12-14) ───
//
// A reviewer approves a registration (the certificate is emailed then), asks for more (the customer
// and installer add it on a signed page), or marks it Doesn't qualify with a typed reason (saved as a
// staff note first; no email). A registration filed before the review began (review_required false)
// already had its certificate emailed: approving it, or marking it Doesn't qualify, changes only its
// status, and nobody is asked for more. Before 060 is applied every registration is like that.

const OFF = 'Warranty review isn’t switched on yet: migration 060 has to be applied first.'
const MOVED = 'Someone else just changed this registration. The page has been refreshed: check it and try again.'
const BEFORE_REVIEW = 'This registration came in before the review began. Its certificate was emailed then, so there’s nothing to ask for here: call or email the customer instead.'

/** Who did it, for the timeline and the registration's "reviewed by". */
function actor(admin: PortalAdmin) {
  return { actor_type: 'staff' as const, actor_email: admin.email, actor_name: admin.name }
}

type StepFailure = Exclude<StepResult, { ok: true }>

function stepError(r: StepFailure): ActionResult {
  if (r.reason === 'off') return { ok: false, error: OFF }
  if (r.reason === 'status') {
    clearAdminCache()
    revalidatePath('/portal/admin/warranties', 'layout')
    return { ok: false, error: MOVED }
  }
  if (r.reason === 'not_found') return { ok: false, error: 'Registration not found' }
  if (r.reason === 'sent') return { ok: false, error: 'The certificate email has already gone to the customer, so this approval can’t be undone.' }
  return { ok: false, error: 'Could not save. Try again.' }
}

/** Delivers what a step queued after the response, as the forms do (src/lib/outbox). */
function deliver(ids: string[]) {
  if (ids.length) after(() => flush({ queued: true, ids }))
}

// ─── Changed since you opened it (the owner's decision of 2026-12-14: "they can approve anyway") ───
//
// Each decision takes what the person was shown (SeenCheck in review-shared.ts): the photo viewer,
// the registration's page and Curtis Live send the status they showed. When someone else changed it
// since, nothing happens: the answer says who changed it, to what, when, and the reason or note, and
// the person may go ahead anyway (the same call again, with the status they were told about as
// `seen`, and `anyway`). The step itself is from that status only, so a change that lands after the
// read is caught the same way. Without `seen` (an older caller), a decision acts as it always did.

/** The status the person was shown, when they sent one. */
function seenOf(check: SeenCheck | null | undefined): ReviewStatus | null {
  return check && isReviewStatus(check.seen) ? check.seen : null
}

/** Changed since they were shown it? (As the admin shows a status: before 060 a "flagged" shows as Doesn't qualify.) */
function movedSince(status: string | null | undefined, seen: ReviewStatus | null, reviewOn: boolean): boolean {
  return !!seen && statusOf({ status: status ?? '' }, reviewOn) !== seen
}

/** A step's statuses to move from, narrowed to the one it was read in (when the person sent what they saw). */
function fromSeen(from: ReviewStatus[], seen: ReviewStatus | null, read: string): ReviewStatus[] {
  return seen ? from.filter((s) => s === read) : from
}

/** On the timeline line: they went ahead after being told someone else had changed it. */
function anywayOf(check: SeenCheck | null | undefined, seen: ReviewStatus | null): { anyway?: true } {
  return seen && check?.anyway === true ? { anyway: true } : {}
}

/** Refused: it changed since the person was shown it. Who, to what, when, why, and whether they can still go ahead. */
async function changedSince(reg: ChangeRow, admin: PortalAdmin, decision: ReviewDecisionKind, reviewOn: boolean): Promise<ReviewResult> {
  clearAdminCache()
  revalidatePath('/portal/admin/warranties', 'layout')
  const change = await lastChange(reg, admin.email)
  const underReview = reviewOn && reg.review_required === true
  return {
    ok: false,
    error: changeSentence(change),
    changed: { ...change, label: REVIEW_STATUS_LABEL[change.status], canGoAhead: decisionLands(decision, change.status, underReview) },
  }
}

/** A refused step: with what the person saw, a change since is told as one; otherwise as before. */
async function refused(r: StepFailure, admin: PortalAdmin, decision: ReviewDecisionKind, seen: ReviewStatus | null, id: string, reviewOn: boolean): Promise<ReviewResult> {
  if (seen && r.reason === 'status') {
    const now = await readChangeRow(id)
    if (now && movedSince(now.status, seen, reviewOn)) return changedSince(now, admin, decision, reviewOn)
  }
  return stepError(r)
}

/**
 * The registration to review, and whether it's under the review (filed since it began, with the
 * review on): only those are emailed their certificate on approval, or asked for more.
 */
async function forReview(id: string): Promise<{ reg: Registration; reviewOn: boolean; underReview: boolean } | { error: string }> {
  if (typeof id !== 'string' || !UUID_RE.test(id)) return { error: 'Registration not found' }
  const [found, reviewOn] = await Promise.all([getRegistration(id), reviewIsOn()])
  if (!found) return { error: 'Registration not found' }
  return { reg: found.reg, reviewOn, underReview: reviewOn && found.reg.review_required === true }
}

/**
 * A registration a View as demo company filed (src/lib/contractor/demo.ts: the portal refuses to
 * file one, so this is only a guard) emails nobody: no certificate, no request for more.
 */
async function demoBlock(reg: Registration): Promise<string | null> {
  return (await demoCompanyRefusal(reg.contractor_id)) ?? (isDemoEmail(reg.email) ? DEMO_REFUSAL : null)
}

/**
 * The emails Doesn't qualify takes back while they wait to go: a request for more, and the
 * registration's own certificate emails (CERTIFICATE_TOPICS but the "email me my certificate" one,
 * which is filed under one of the address's registrations, whichever came first).
 */
const NOT_QUALIFIED_TAKES_BACK = ['warranty.info_request', 'warranty.info_request_installer', ...[...CERTIFICATE_TOPICS].filter((t) => t !== 'warranty.certificate_link')]

/** Statuses a registration from before the review can be approved, or marked Doesn't qualify, from. */
const BEFORE_REVIEW_FROM: ReviewStatus[] = ['submitted', 'flagged', 'resubmitted', 'not_approved']

/**
 * A plain status change for a registration from before the review (or any, before 060): nobody is
 * emailed. With the review on it's still one step (locked, from the status it was in), on the timeline.
 */
async function quietStep(reg: Registration, reviewOn: boolean, from: ReviewStatus[], patch: Record<string, unknown>, event: Parameters<typeof reviewStep>[0]['event']): Promise<StepFailure | null> {
  if (reviewOn) {
    const step = await reviewStep({ id: reg.id, from, patch, event })
    return step.ok ? null : step
  }
  const { data, error } = await createAdminClient()
    .from('warranty_registrations')
    .update({ status: patch.status })
    .eq('id', reg.id)
    .in('status', from)
    .select('id')
  if (error) return { ok: false, reason: 'error' }
  if (!data?.length) return { ok: false, reason: 'status' }
  return null
}

/**
 * Approve. Under the review: the customer gets the official "your warranty is approved" email with
 * the certificate, and the installer a copy (a contractor who filed it in the portal too: decided
 * 2026-12-10). Only from To review, Resubmitted, Needs more info or Doesn't qualify, so two reviewers
 * approving at once send one certificate. From before the review: only the status changes (its
 * certificate went out when it came in). `check`: what the person was shown (see changedSince).
 */
export async function approveRegistration(id: string, check?: SeenCheck | null): Promise<ReviewResult> {
  const admin = await requirePortalAdmin('warranties')
  const found = await forReview(id)
  if ('error' in found) return { ok: false, error: found.error }
  const { reg, reviewOn, underReview } = found
  const seen = seenOf(check)
  if (movedSince(reg.status, seen, reviewOn)) return changedSince(reg, admin, 'approve', reviewOn)
  if (reg.status === 'approved') return { ok: false, error: 'This warranty is already approved.' }
  const now = new Date().toISOString()
  const anyway = anywayOf(check, seen)

  if (!underReview) {
    const failed = await quietStep(reg, reviewOn, fromSeen(BEFORE_REVIEW_FROM, seen, reg.status), { status: 'approved', approved_at: now, reviewed_at: now, reviewed_by_email: admin.email, reviewed_by_name: admin.name }, {
      kind: 'approved',
      ...actor(admin),
      detail: { before_review: true, emails: [], ...anyway },
    })
    return failed ? refused(failed, admin, 'approve', seen, id, reviewOn) : done('Approved. Its certificate was emailed when it came in, so nothing was sent.')
  }

  const demo = await demoBlock(reg)
  if (demo) return { ok: false, error: demo }
  const jobs = approvedJobs(id, { ...mailInputOf(reg), certificate_url: certificateUrl(id) }, randomUUID().slice(0, 8), { portal: reg.source === 'portal' })
  const step = await reviewStep({
    id,
    from: fromSeen(REVIEWABLE, seen, reg.status),
    patch: { status: 'approved', approved_at: now, reviewed_at: now, reviewed_by_email: admin.email, reviewed_by_name: admin.name },
    jobs,
    event: { kind: 'approved', ...actor(admin), detail: { emails: emailsOf(jobs), ...anyway } },
  })
  if (!step.ok) return refused(step, admin, 'approve', seen, id, reviewOn)
  // A request for more that hasn't gone yet would follow "approved" with "we need a little more", so
  // take it back: one that failed and waits to be tried again, and one just queued whose own send
  // hasn't run (a request made a moment ago, or whose server stopped before sending: the approval's
  // own send would deliver it right after the certificate). Whatever it was approved from: the
  // installer may have answered a request whose email to the customer is still waiting for a retry.
  // One being sent right now still goes.
  const { error: takeBack } = await createAdminClient()
    .from('outbox')
    .update({ status: 'dismissed', locked_until: null, updated_at: now, result: { dismissed_by: 'warranty review: approved', dismissed_at: now } })
    .eq('subject_table', 'warranty_registrations')
    .eq('subject_id', id)
    .in('topic', ['warranty.info_request', 'warranty.info_request_installer'])
    .in('status', ['pending', 'dead'])
  if (takeBack) console.error('[warranty] could not take back a waiting request for more', id, takeBack.message)
  deliver(step.outboxIds)
  return done(`Approved. The certificate is on its way to ${reg.email}${jobs.length > 1 ? ' and the installer' : ''}.`)
}

/**
 * Ask for more: what's missing (ticked) and an optional note go to the customer and the installer,
 * with a signed link to add photos and details from their phone. The registration waits in Needs
 * more info until they do. Asking again (while it waits) sends a new request. Only for a
 * registration under the review: one from before it already has its certificate.
 */
export async function requestMoreInfo(id: string, input: { items: string[]; note?: string | null }, check?: SeenCheck | null): Promise<ReviewResult> {
  const admin = await requirePortalAdmin('warranties')
  const items = [...new Set((input?.items ?? []).filter(isInfoItem))] as InfoItem[]
  const note = String(input?.note ?? '').trim().slice(0, INFO_NOTE_MAX) || null
  if (!items.length && !note) return { ok: false, error: 'Tick what’s missing, or write a note.' }
  if (items.includes('other') && !note) return { ok: false, error: 'You ticked Other: add a note that says what else you need.' }
  const found = await forReview(id)
  if ('error' in found) return { ok: false, error: found.error }
  const { reg, reviewOn, underReview } = found
  if (!reviewOn) return { ok: false, error: OFF }
  if (!underReview) return { ok: false, error: BEFORE_REVIEW }
  const seen = seenOf(check)
  if (movedSince(reg.status, seen, reviewOn)) return changedSince(reg, admin, 'ask', reviewOn)
  if (reg.status === 'approved') return { ok: false, error: 'This warranty is already approved, and its certificate has gone out.' }
  if (!isSendableCustomerEmail(reg.email)) return { ok: false, error: 'This registration has no email address we can send to. Call the customer instead.' }
  const demo = await demoBlock(reg)
  if (demo) return { ok: false, error: demo }

  const now = new Date().toISOString()
  const request = { items, note }
  const jobs = infoRequestJobs(id, mailInputOf(reg), { asks: requestAsks(request), note, link: moreInfoUrl(id) }, randomUUID().slice(0, 8))
  const step = await reviewStep({
    id,
    from: fromSeen(REVIEWABLE, seen, reg.status),
    patch: { status: 'flagged', info_requested_at: now, info_request: request, reviewed_at: now, reviewed_by_email: admin.email, reviewed_by_name: admin.name },
    jobs,
    event: { kind: 'info_requested', ...actor(admin), note, detail: { items, emails: emailsOf(jobs), ...anywayOf(check, seen) } },
  })
  if (!step.ok) return refused(step, admin, 'ask', seen, id, reviewOn)
  deliver(step.outboxIds)
  return done(`Sent to ${reg.email}${jobs.length > 1 ? ' and the installer' : ''}. It waits in Needs more info until they add it.`)
}

/**
 * Doesn't qualify: the team won't approve it (a repair, a duplicate, junk). The reviewer says why,
 * whatever the way in (the registration's page, the photo viewer, Curtis Live): the reason is saved
 * first, as a staff note on the registration, and the status changes only once the note is saved
 * (the note is taken back if the status can't be). The reason also goes in not_approved_reason.
 * Staff notes never show to the customer or a contractor, and nothing is emailed: the sales rep
 * tells the customer. It can still be approved, or asked for more, later.
 */
export async function markNotApproved(id: string, reason: string, via: 'admin' | 'curtis_live' = 'admin', check?: SeenCheck | null): Promise<ReviewResult> {
  const admin = await requirePortalAdmin('warranties')
  const why = typeof reason === 'string' ? reason.trim() : ''
  if (!why) return { ok: false, error: 'Say why it doesn’t qualify.' }
  if (why.length > NOT_QUALIFY_MAX) return { ok: false, error: 'Keep the reason under 1,000 characters.' }
  const found = await forReview(id)
  if ('error' in found) return { ok: false, error: found.error }
  const { reg, reviewOn, underReview } = found
  const seen = seenOf(check)
  if (movedSince(reg.status, seen, reviewOn)) return changedSince(reg, admin, 'deny', reviewOn)
  if (reg.status === 'not_approved') return { ok: false, error: 'This registration is already marked Doesn’t qualify.' }
  // Under the review, once approved the customer has their certificate: that stands.
  if (underReview && reg.status === 'approved') return { ok: false, error: 'This warranty is already approved, and its certificate has gone out.' }

  const db = createAdminClient()
  const note = await logStaffNote({
    recordType: 'warranty',
    recordId: id,
    recordLabel: reg.name || reg.email || 'Warranty registration',
    kind: 'note',
    body: `Doesn’t qualify: ${why}`,
    followUpOn: null,
    author: { email: admin.email, name: admin.name },
    source: via === 'curtis_live' ? 'curtis_live' : 'admin',
  })
  if (!note.ok) return { ok: false, error: note.error }

  const now = new Date().toISOString()
  const failed = await quietStep(
    reg,
    reviewOn,
    fromSeen(underReview ? IN_REVIEW : ['submitted', 'flagged', 'resubmitted', 'approved'], seen, reg.status),
    { status: 'not_approved', not_approved_at: now, not_approved_reason: { note: why }, reviewed_at: now, reviewed_by_email: admin.email, reviewed_by_name: admin.name },
    { kind: 'not_approved', ...actor(admin), note: why, detail: { via, staff_note_id: note.note.id, ...anywayOf(check, seen) } },
  )
  if (failed) {
    await db.from('staff_notes').delete().eq('id', note.note.id)
    return refused(failed, admin, 'deny', seen, id, reviewOn)
  }
  // An email that hasn't gone yet (waiting for a retry, say) is taken back: a request for more would
  // ask them for photos the add-photos page no longer takes, and the certificate (a resend, or one
  // from before the review) must never go out for one that doesn't qualify, whose link no longer
  // opens. One being sent right now still goes. (An "email me my certificate" email is filed under
  // one of the address's registrations, whichever came first, so it isn't found here.)
  const { error: takeBack } = await db
    .from('outbox')
    .update({ status: 'dismissed', locked_until: null, updated_at: now, result: { dismissed_by: 'warranty review: marked Doesn’t qualify', dismissed_at: now } })
    .eq('subject_table', 'warranty_registrations')
    .eq('subject_id', id)
    .in('topic', NOT_QUALIFIED_TAKES_BACK)
    .in('status', ['pending', 'dead'])
  if (takeBack) console.error('[warranty] could not take back a waiting email', id, takeBack.message)
  return done('Marked Doesn’t qualify. Your reason is saved as a staff note. No email went out: let the customer know.')
}

/**
 * Takes a Doesn't qualify back: the registration returns to where it was before (To review, Needs
 * more info or Resubmitted; one from before the review, To review). Nothing is emailed. The staff
 * note with the reason stays, as the record of what was decided.
 */
export async function reopenRegistration(id: string, check?: SeenCheck | null): Promise<ReviewResult> {
  const admin = await requirePortalAdmin('warranties')
  const found = await forReview(id)
  if ('error' in found) return { ok: false, error: found.error }
  const { reg, reviewOn, underReview } = found
  const seen = seenOf(check)
  if (movedSince(reg.status, seen, reviewOn)) return changedSince(reg, admin, 'reopen', reviewOn)
  if (reg.status !== 'not_approved') return { ok: false, error: 'This registration isn’t marked Doesn’t qualify.' }
  let back: (typeof IN_REVIEW)[number] = 'submitted'
  if (underReview) {
    const events = await reviewEvents(id)
    const from = [...(events ?? [])].reverse().find((e) => e.kind === 'not_approved')?.detail?.from
    if (typeof from === 'string' && (IN_REVIEW as string[]).includes(from)) back = from as (typeof IN_REVIEW)[number]
  }
  const failed = await quietStep(reg, reviewOn, ['not_approved'], { status: back }, { kind: 'reopened', ...actor(admin), detail: { back_to: back, ...anywayOf(check, seen) } })
  return failed ? refused(failed, admin, 'reopen', seen, id, reviewOn) : done(`Back in ${REVIEW_STATUS_LABEL[back]}.`)
}

/** Sends the last request for more again, unchanged (they lost the email, say). */
export async function resendInfoRequest(id: string): Promise<ActionResult> {
  const admin = await requirePortalAdmin('warranties')
  const found = await forReview(id)
  if ('error' in found) return { ok: false, error: found.error }
  const { reg, underReview } = found
  if (!underReview) return { ok: false, error: found.reviewOn ? BEFORE_REVIEW : OFF }
  const request = readInfoRequest(reg.info_request)
  if (reg.status !== 'flagged' || !request) return { ok: false, error: 'This registration isn’t waiting on the customer.' }
  const demo = await demoBlock(reg)
  if (demo) return { ok: false, error: demo }
  const jobs = infoRequestJobs(id, mailInputOf(reg), { asks: requestAsks(request), note: request.note, link: moreInfoUrl(id) }, randomUUID().slice(0, 8))
  const step = await reviewStep({ id, from: ['flagged'], jobs, event: { kind: 'request_resent', ...actor(admin), detail: { emails: emailsOf(jobs) } } })
  if (!step.ok) return stepError(step)
  deliver(step.outboxIds)
  return done(`Sent the request to ${reg.email} again.`)
}

/**
 * Undo an approval. Under the review: only while its certificate email hasn't gone (it failed, or is
 * still waiting for its next try). The waiting emails are taken back in the same step and the
 * registration goes back to where it was. Once the customer has the certificate it stands: taking it
 * back would leave them a link that no longer opens. From before the review: back to To review
 * (nothing was emailed when it was approved, and its certificate keeps opening).
 */
export async function undoApproval(id: string, check?: SeenCheck | null): Promise<ReviewResult> {
  const admin = await requirePortalAdmin('warranties')
  const found = await forReview(id)
  if ('error' in found) return { ok: false, error: found.error }
  const { reg, reviewOn, underReview } = found
  const seen = seenOf(check)
  if (movedSince(reg.status, seen, reviewOn)) return changedSince(reg, admin, 'undo', reviewOn)
  if (reg.status !== 'approved') return { ok: false, error: 'This warranty isn’t approved.' }
  const anyway = anywayOf(check, seen)
  if (!underReview) {
    const failed = await quietStep(reg, reviewOn, ['approved'], { status: 'submitted', approved_at: null }, { kind: 'approval_undone', ...actor(admin), detail: { back_to: 'submitted', before_review: true, ...anyway } })
    return failed ? refused(failed, admin, 'undo', seen, id, reviewOn) : done('Back in To review. Nobody was emailed.')
  }
  const events = await reviewEvents(id)
  const approval = events ? latestApproval(events) : null
  const blocked = await undoBlocker(reg, events, await registrationEmails(id))
  if (blocked || !approval) return { ok: false, error: blocked ?? 'There’s no approval here that can be undone.' }
  const from = approval.detail?.from
  const back = isReviewStatus(from) && from !== 'approved' ? from : 'submitted'
  const step = await reviewStep({
    id,
    from: ['approved'],
    patch: { status: back, approved_at: null },
    cancel: outboxIdsOf(approval),
    event: { kind: 'approval_undone', ...actor(admin), detail: { back_to: back, cancelled: outboxIdsOf(approval), ...anyway } },
  })
  if (!step.ok) return refused(step, admin, 'undo', seen, id, reviewOn)
  // Approving from Needs more info took back a request email still waiting to be tried again, so
  // they may never have had it: say how to send it.
  if (back === 'flagged') return done('Approval undone. The certificate email won’t go out. It’s back in Needs more info: if they never got the request, use Send the same request again.')
  return done('Approval undone. The certificate email won’t go out.')
}

/**
 * The review's one way in for the photo viewer and Curtis Live: Approve ("approved"), Doesn't
 * qualify ("not_approved", which needs the reason), or back to To review ("submitted": takes back a
 * Doesn't qualify, or an approval while that can be undone). Asking for more is requestMoreInfo,
 * with what's missing ticked: the registration's page, and Curtis Live's request_warranty_info.
 * `check`: the status the viewer or Curtis showed (see changedSince).
 */
export async function setRegistrationStatus(id: string, status: string, reason?: string | null, via: 'admin' | 'curtis_live' = 'admin', check?: SeenCheck | null): Promise<ReviewResult> {
  if (!['approved', 'not_approved', 'submitted'].includes(status) || !REGISTRATION_STATUSES.some((s) => s.key === status)) return { ok: false, error: 'Unknown status' }
  if (typeof id !== 'string' || !UUID_RE.test(id)) return { ok: false, error: 'Registration not found' }
  if (status === 'approved') return approveRegistration(id, check)
  if (status === 'not_approved') return markNotApproved(id, typeof reason === 'string' ? reason : '', via, check)
  const admin = await requirePortalAdmin('warranties')
  const found = await getRegistration(id)
  if (!found) return { ok: false, error: 'Registration not found' }
  const seen = seenOf(check)
  const reviewOn = await reviewIsOn()
  if (movedSince(found.reg.status, seen, reviewOn)) return changedSince(found.reg, admin, 'back', reviewOn)
  if (found.reg.status === 'not_approved') return reopenRegistration(id, check)
  if (found.reg.status === 'approved') return undoApproval(id, check)
  return { ok: false, error: `It’s in ${REVIEW_STATUS_LABEL[isReviewStatus(found.reg.status) ? found.reg.status : 'submitted']}, so there’s nothing to put back.` }
}

/**
 * Sends the certificate again, to the customer and (as when it was approved) the installer, once its
 * certificate opens (certificateOpens): approved, or filed before the review and not marked Doesn't
 * qualify. A
 * registration from before the review gets the confirmation it got then. Before migration 060, as
 * before: straight away, not through the outbox.
 */
export async function resendCertificate(id: string): Promise<ActionResult> {
  const admin = await requirePortalAdmin('warranties')
  const found = await forReview(id)
  if ('error' in found) return { ok: false, error: found.error }
  const { reg, reviewOn, underReview } = found
  if (!certificateOpens(reg.status, reviewOn, reg.review_required)) return { ok: false, error: 'This warranty isn’t approved yet. Approve it to send the certificate.' }
  if (reg.status === 'not_approved') return { ok: false, error: 'This registration is marked Doesn’t qualify, so its certificate isn’t sent again.' }
  const demo = await demoBlock(reg)
  if (demo) return { ok: false, error: demo }
  if (!reviewOn) return resendWarrantyEmails(id)
  if (!isSendableCustomerEmail(reg.email)) return { ok: false, error: 'No customer email to send to' }
  const mail = { ...mailInputOf(reg), certificate_url: certificateUrl(id) }
  const tag = randomUUID().slice(0, 8)
  let jobs: OutboxJob[]
  if (underReview) {
    jobs = approvedJobs(id, mail, tag, { portal: reg.source === 'portal' })
  } else {
    const subject = { table: 'warranty_registrations' as const, id }
    const installer = installerConfirmationEmail(mail)
    jobs = [
      { kind: 'email', topic: 'warranty.confirmation', dedupeKey: `warranty_registrations:${id}:warranty.confirmation:${tag}`, subject, payload: customerConfirmationEmail(mail) },
      ...(installer ? [{ kind: 'email' as const, topic: 'warranty.installer_copy', dedupeKey: `warranty_registrations:${id}:warranty.installer_copy:${tag}`, subject, payload: installer }] : []),
    ]
  }
  const step = await reviewStep({ id, from: [reg.status as ReviewStatus], jobs, event: { kind: 'certificate_resent', ...actor(admin), detail: { emails: emailsOf(jobs) } } })
  if (!step.ok) return stepError(step)
  deliver(step.outboxIds)
  return done(`Sent to ${reg.email}${jobs.length > 1 ? ' and the installer' : ''}.`)
}

/** Which photos are Before and which After, from the photo viewer (for photos the form didn't label). */
export async function updateRegistrationPhotos(
  id: string,
  patch: { before_photo_urls?: string[] | null; after_photo_urls?: string[] | null },
): Promise<ActionResult> {
  const clean = (v: string[] | null | undefined) => (v == null ? v : v.filter((u) => typeof u === 'string' && /^https?:\/\//.test(u)))
  return updateRegistration(id, {
    ...('before_photo_urls' in patch ? { before_photo_urls: clean(patch.before_photo_urls) ?? null } : {}),
    ...('after_photo_urls' in patch ? { after_photo_urls: clean(patch.after_photo_urls) ?? null } : {}),
  })
}

export async function saveInstaller(id: string, _prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const text = (k: string) => String(form.get(k) ?? '').trim() || null
  const installType = text('install_type')
  if (installType && installType !== 'diy' && installType !== 'contractor') return { ok: false, error: 'Unknown install type' }
  const email = text('installer_email')?.toLowerCase() ?? null
  if (email && !EMAIL_RE.test(email)) return { ok: false, error: 'Installer email looks wrong' }
  const r = await updateRegistration(id, {
    install_type: installType,
    installer_name: text('installer_name'),
    installer_phone: text('installer_phone'),
    installer_email: email,
  })
  return r.ok ? { ok: true, message: 'Saved' } : r
}

// ─── Contact / order corrections (the old site admin's "Edit" form) ───

function detailsReader(form: FormData) {
  return (k: string) => String(form.get(k) ?? '').trim() || null
}

/** Name and a valid email are required, as in the old site admin. */
function nameAndEmail(name: string | null, email: string | null): string | null {
  if (!name) return 'Name is required'
  if (!email || !EMAIL_RE.test(email)) return 'A valid email is required'
  return null
}

export async function saveRegistrationDetails(id: string, _prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const text = detailsReader(form)
  const email = text('email')?.toLowerCase() ?? null
  const invalid = nameAndEmail(text('name'), email)
  if (invalid) return { ok: false, error: invalid }
  const r = await updateRegistration(id, {
    name: text('name')!,
    email: email!,
    phone: text('phone'),
    order_number: text('order_number'),
    customer_details: text('customer_details'),
    experience_notes: text('experience_notes'),
    contractor_notes: text('contractor_notes'),
  })
  return r.ok ? { ok: true, message: 'Saved' } : r
}

export async function saveClaimDetails(id: string, _prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  await requirePortalAdmin('warranties')
  const text = detailsReader(form)
  const email = text('email')?.toLowerCase() ?? null
  const invalid = nameAndEmail(text('name'), email)
  if (invalid) return { ok: false, error: invalid }
  const { error } = await createAdminClient()
    .from('warranty_claims')
    .update({ name: text('name'), email, phone: text('phone'), order_number: text('order_number'), failure_description: text('failure_description') })
    .eq('id', id)
  if (error) return { ok: false, error: 'Could not save' }
  done()
  return { ok: true, message: 'Saved' }
}

export async function saveTransferDetails(id: string, _prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  await requirePortalAdmin('warranties')
  const text = detailsReader(form)
  const email = text('new_owner_email')?.toLowerCase() ?? null
  const invalid = nameAndEmail(text('new_owner_name'), email)
  if (invalid) return { ok: false, error: invalid }
  const original = text('original_owner_email')?.toLowerCase() ?? null
  if (original && !EMAIL_RE.test(original)) return { ok: false, error: 'Original owner email looks wrong' }
  const { error } = await createAdminClient()
    .from('warranty_transfers')
    .update({
      new_owner_name: text('new_owner_name'),
      new_owner_email: email,
      new_owner_phone: text('new_owner_phone'),
      original_owner_email: original,
      order_number: text('order_number'),
    })
    .eq('id', id)
  if (error) return { ok: false, error: 'Could not save' }
  done()
  return { ok: true, message: 'Saved' }
}

/**
 * Before migration 060 (no review): the confirmation with the certificate, sent straight away, as
 * the admin always did. Not a server action of its own: only resendCertificate calls it, and only
 * while the review is off, so it can never email an unapproved certificate.
 */
async function resendWarrantyEmails(id: string): Promise<ActionResult> {
  await requirePortalAdmin('warranties')
  const { data } = await createAdminClient().from('warranty_registrations').select('*').eq('id', id).maybeSingle<Registration>()
  if (!data) return { ok: false, error: 'Registration not found' }
  if (!isSendableCustomerEmail(data.email)) return { ok: false, error: 'No customer email to send to' }
  try {
    const sent = await sendWarrantyRegistrationConfirmations({
      name: data.name,
      email: data.email,
      phone: data.phone,
      order_number: data.order_number,
      customer_details: data.customer_details,
      install_type: data.install_type,
      installer_name: data.installer_name,
      installer_phone: data.installer_phone,
      installer_email: data.installer_email,
      rating: data.rating,
      experience_notes: data.experience_notes,
      contractor_notes: data.contractor_notes,
      photo_urls: photosOf(data),
      certificate_url: certificateUrl(data.id),
    })
    return { ok: true, message: sent?.installer ? 'Sent to the customer and installer' : 'Sent to the customer' }
  } catch (err) {
    console.error('[portal/admin] resend warranty emails', err)
    return { ok: false, error: 'Email failed to send' }
  }
}

/** What the person who filed a claim is told when staff move it on. Submitted is the status it starts in, so it isn't sent. */
const CLAIM_EMAIL: Record<string, { subject: string; line: string }> = {
  in_review: { subject: 'We’re reviewing your warranty claim', line: 'Crazy Seal is reviewing your warranty claim. We’ll be in touch with what happens next.' },
  resolved: { subject: 'Your warranty claim is resolved', line: 'Your warranty claim has been resolved.' },
  denied: { subject: 'An update on your warranty claim', line: 'We’ve finished reviewing your warranty claim and weren’t able to approve it.' },
}

const esc = (t: string) => t.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/**
 * Saves a claim's status and notes. When the status moves to one the person
 * who filed it hasn't been emailed about (warranty_claims.notified_status,
 * which migration 032 keeps for this; 054 sets it for every claim that
 * existed before, so old claims aren't emailed), they get a short email. The
 * resolution notes are staff's own and are never sent. The column is claimed
 * before sending, so a second save or two staff at once don't send it twice,
 * and put back if the send fails.
 */
export async function saveClaim(id: string, _prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  await requirePortalAdmin('warranties')
  const status = String(form.get('status') ?? '')
  if (!CLAIM_STATUSES.some((s) => s.key === status)) return { ok: false, error: 'Unknown status' }
  const notes = String(form.get('resolution_notes') ?? '').trim() || null
  const db = createAdminClient()
  const { error } = await db.from('warranty_claims').update({ status, resolution_notes: notes, updated_at: new Date().toISOString() }).eq('id', id)
  if (error) return { ok: false, error: 'Could not save' }

  let emailed = false
  const mail = CLAIM_EMAIL[status]
  if (mail) {
    const { data: was } = await db.from('warranty_claims').select('notified_status').eq('id', id).maybeSingle<{ notified_status: string | null }>()
    const before = was?.notified_status ?? null
    let claim = db.from('warranty_claims').update({ notified_status: status }).eq('id', id).eq('status', status)
    claim = before === null ? claim.is('notified_status', null) : claim.eq('notified_status', before)
    const { data: claimed } = before === status ? { data: null } : await claim.select('name, email, order_number').maybeSingle<{ name: string | null; email: string | null; order_number: string | null }>()
    if (claimed?.email && isSendableCustomerEmail(claimed.email)) {
      const first = claimed.name?.trim().split(/\s+/)[0]
      try {
        await sendEmail({
          to: claimed.email,
          subject: `${mail.subject}${claimed.order_number ? ` (order ${claimed.order_number})` : ''}`,
          html: `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#1a1a1a;max-width:600px"><p style="margin:0 0 12px">Hi${first ? ` ${esc(first)}` : ''},</p><p style="margin:0 0 12px">${esc(mail.line)}</p><p style="margin:0 0 12px">Questions? Reply to this email or call ${SUPPORT_PHONE}.</p><p style="margin-top:24px;color:#666;font-size:13px">Crazy Seal · ${SUPPORT_PHONE} · info@crazyseal.com</p></div>`,
          replyTo: 'info@crazyseal.com',
        })
        emailed = true
      } catch (err) {
        console.error('[portal/admin] claim status email', err)
        // Not sent: put the column back so the next save tries again.
        await db.from('warranty_claims').update({ notified_status: before }).eq('id', id).eq('notified_status', status)
      }
    }
  }
  done()
  return { ok: true, message: emailed ? 'Saved and emailed the customer' : 'Saved' }
}

export async function saveTransfer(id: string, _prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  await requirePortalAdmin('warranties')
  const status = String(form.get('status') ?? '')
  if (!TRANSFER_STATUSES.some((s) => s.key === status)) return { ok: false, error: 'Unknown status' }
  const notes = String(form.get('transfer_notes') ?? '').trim() || null
  const { error } = await createAdminClient().from('warranty_transfers').update({ status, transfer_notes: notes }).eq('id', id)
  if (error) return { ok: false, error: 'Could not save' }
  done()
  return { ok: true, message: 'Saved' }
}
