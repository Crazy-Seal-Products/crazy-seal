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
import { IMAGE_TYPES, REVIEWS_FOR_MARKETING } from '@/lib/warranty/classification'
import { approvedJobs, infoRequestJobs } from '@/lib/warranty/notify'
import {
  addReviewEvent,
  certificateOpens,
  emailsOf,
  latestApproval,
  mailInputOf,
  outboxIdsOf,
  readInfoRequest,
  registrationEmails,
  requestAsks,
  reviewEvents,
  reviewIsOn,
  reviewStep,
  undoBlocker,
  type StepResult,
} from '@/lib/warranty/review'
import {
  IN_REVIEW,
  INFO_NOTE_MAX,
  isInfoItem,
  isNotApprovedReason,
  isReviewStatus,
  REVIEW_STATUS_LABEL,
  REVIEWABLE,
  STAFF_NOTE_MAX,
  type InfoItem,
} from '@/lib/warranty/review-shared'
import type { ActionResult } from '@/components/portal/admin/controls'
import { requirePortalAdmin, type PortalAdmin } from './auth'
import { clearAdminCache } from './cache'
import { CLAIM_STATUSES, getRegistration, photosOf, TRANSFER_STATUSES, type Registration } from './warranty'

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

/** Image type, marketing classification and Lucid link (the review lightbox and the review page). Never the status: that moves with Approve and Ask for more. */
export async function classifyRegistration(
  id: string,
  patch: { image_type: string | null; reviews_for_marketing: string | null; lucid_link: string | null },
): Promise<ActionResult> {
  if (patch.image_type && !(IMAGE_TYPES as readonly string[]).includes(patch.image_type)) return { ok: false, error: 'Unknown image type' }
  if (patch.reviews_for_marketing && !(REVIEWS_FOR_MARKETING as readonly string[]).includes(patch.reviews_for_marketing)) return { ok: false, error: 'Unknown classification' }
  const lucid = patch.lucid_link?.trim() || null
  if (lucid && !/^https?:\/\//i.test(lucid)) return { ok: false, error: 'Lucid link must start with http' }
  return updateRegistration(id, { image_type: patch.image_type, reviews_for_marketing: patch.reviews_for_marketing, lucid_link: lucid })
}

// ─── The warranty review (migration 060) ───

const OFF = 'Warranty review isn’t switched on yet: migration 060 has to be applied first.'
const MOVED = 'Someone else just changed this registration. The page has been refreshed: check it and try again.'

/** Who did it, for the timeline and the registration's "reviewed by". */
function actor(admin: PortalAdmin) {
  return { actor_type: 'staff' as const, actor_email: admin.email, actor_name: admin.name }
}

function stepError(r: Exclude<StepResult, { ok: true }>): ActionResult {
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

type ClassificationInput = { image_type?: string | null; reviews_for_marketing?: string | null; lucid_link?: string | null }

/** The classification picked on the review page, checked, for saving with an approval or a request. */
function classification(input: ClassificationInput | undefined): Record<string, string | null> | { error: string } {
  if (!input) return {}
  if (input.image_type && !(IMAGE_TYPES as readonly string[]).includes(input.image_type)) return { error: 'Unknown image type' }
  if (input.reviews_for_marketing && !(REVIEWS_FOR_MARKETING as readonly string[]).includes(input.reviews_for_marketing)) return { error: 'Unknown classification' }
  const lucid = 'lucid_link' in input ? input.lucid_link?.trim() || null : undefined
  if (lucid && !/^https?:\/\//i.test(lucid)) return { error: 'Lucid link must start with http' }
  return {
    ...('image_type' in input ? { image_type: input.image_type ?? null } : {}),
    ...('reviews_for_marketing' in input ? { reviews_for_marketing: input.reviews_for_marketing ?? null } : {}),
    ...(lucid !== undefined ? { lucid_link: lucid } : {}),
  }
}

/** A registration this action can move: under the review (filed since it began) and the review on. */
async function reviewable(id: string): Promise<{ reg: Registration } | { error: string }> {
  if (!(await reviewIsOn())) return { error: OFF }
  const found = await getRegistration(id)
  if (!found) return { error: 'Registration not found' }
  if (!found.reg.review_required) return { error: 'This registration came in before the review began. Its certificate was emailed then, so there’s nothing to approve.' }
  return { reg: found.reg }
}

/**
 * Approve: the customer gets the official "your warranty is approved" email with the certificate,
 * and the installer a copy (a contractor who filed it in the portal too: decided 2026-12-10). The
 * classification picked on the page is saved with it. Only from Needs review, Resubmitted, Needs
 * more info or Not approved, so two reviewers approving at once send one certificate.
 */
export async function approveRegistration(id: string, input?: ClassificationInput): Promise<ActionResult> {
  const admin = await requirePortalAdmin('warranties')
  const found = await reviewable(id)
  if ('error' in found) return { ok: false, error: found.error }
  const { reg } = found
  if (reg.status === 'approved') return { ok: false, error: 'This warranty is already approved.' }
  const extra = classification(input)
  if ('error' in extra) return { ok: false, error: String(extra.error) }

  const now = new Date().toISOString()
  const jobs = approvedJobs(id, { ...mailInputOf(reg), certificate_url: certificateUrl(id) }, randomUUID().slice(0, 8), { portal: reg.source === 'portal' })
  const step = await reviewStep({
    id,
    from: REVIEWABLE,
    patch: { status: 'approved', approved_at: now, reviewed_at: now, reviewed_by_email: admin.email, reviewed_by_name: admin.name, ...extra },
    jobs,
    event: { kind: 'approved', ...actor(admin), detail: { emails: emailsOf(jobs), ...(Object.keys(extra).length ? { classification: extra } : {}) } },
  })
  if (!step.ok) return stepError(step)
  deliver(step.outboxIds)
  return done(`Approved. The certificate is on its way to ${reg.email}${jobs.length > 1 ? ' and the installer' : ''}.`)
}

/**
 * Ask for more: what's missing (ticked) and an optional note go to the customer and the installer,
 * with a signed link to add photos and details from their phone. The registration waits in Needs
 * more info until they do. Asking again (while it waits) sends a new request.
 */
export async function requestMoreInfo(id: string, input: { items: string[]; note?: string | null } & ClassificationInput): Promise<ActionResult> {
  const admin = await requirePortalAdmin('warranties')
  const items = [...new Set((input.items ?? []).filter(isInfoItem))] as InfoItem[]
  const note = String(input.note ?? '').trim().slice(0, INFO_NOTE_MAX) || null
  if (!items.length && !note) return { ok: false, error: 'Tick what’s missing, or write a note.' }
  if (items.includes('other') && !note) return { ok: false, error: 'You ticked Other: add a note that says what else you need.' }
  const found = await reviewable(id)
  if ('error' in found) return { ok: false, error: found.error }
  const { reg } = found
  if (reg.status === 'approved') return { ok: false, error: 'This warranty is already approved, and its certificate has gone out.' }
  if (!isSendableCustomerEmail(reg.email)) return { ok: false, error: 'This registration has no email address we can send to. Call the customer instead.' }
  const extra = classification(input)
  if ('error' in extra) return { ok: false, error: String(extra.error) }

  const now = new Date().toISOString()
  const request = { items, note }
  const jobs = infoRequestJobs(id, mailInputOf(reg), { asks: requestAsks(request), note, link: moreInfoUrl(id) }, randomUUID().slice(0, 8))
  const step = await reviewStep({
    id,
    from: REVIEWABLE,
    patch: { status: 'flagged', info_requested_at: now, info_request: request, reviewed_at: now, reviewed_by_email: admin.email, reviewed_by_name: admin.name, ...extra },
    jobs,
    event: { kind: 'info_requested', ...actor(admin), note, detail: { items, emails: emailsOf(jobs) } },
  })
  if (!step.ok) return stepError(step)
  deliver(step.outboxIds)
  return done(`Sent to ${reg.email}${jobs.length > 1 ? ' and the installer' : ''}. It waits in Needs more info until they add it.`)
}

/**
 * Not approved: the team won't approve it (a repair, a duplicate, junk). It leaves the review queue
 * for the Not approved tab, and no email goes out: the sales rep tells the customer themselves
 * (decided 2026-12-10, until the owners say otherwise). The reason and note are for staff only. It
 * can still be approved, or asked for more, later.
 */
export async function markNotApproved(id: string, input: { reason: string; note?: string | null } & ClassificationInput): Promise<ActionResult> {
  const admin = await requirePortalAdmin('warranties')
  if (!isNotApprovedReason(input.reason)) return { ok: false, error: 'Pick why it isn’t approved.' }
  const note = String(input.note ?? '').trim().slice(0, STAFF_NOTE_MAX) || null
  if (input.reason === 'other' && !note) return { ok: false, error: 'You picked Other: add a note that says why.' }
  const found = await reviewable(id)
  if ('error' in found) return { ok: false, error: found.error }
  const { reg } = found
  if (reg.status === 'approved') return { ok: false, error: 'This warranty is already approved, and its certificate has gone out.' }
  if (reg.status === 'not_approved') return { ok: false, error: 'This registration is already marked Not approved.' }
  const extra = classification(input)
  if ('error' in extra) return { ok: false, error: String(extra.error) }

  const now = new Date().toISOString()
  const step = await reviewStep({
    id,
    from: IN_REVIEW,
    patch: {
      status: 'not_approved',
      not_approved_at: now,
      not_approved_reason: { reason: input.reason, note },
      reviewed_at: now,
      reviewed_by_email: admin.email,
      reviewed_by_name: admin.name,
      ...extra,
    },
    event: { kind: 'not_approved', ...actor(admin), note, detail: { reason: input.reason, ...(Object.keys(extra).length ? { classification: extra } : {}) } },
  })
  if (!step.ok) return stepError(step)
  // A request for more that hasn't gone yet (waiting for a retry, say) would ask them for photos the
  // add-photos page no longer takes: take it back. One being sent right now still goes.
  const now2 = new Date().toISOString()
  const { error: takeBack } = await createAdminClient()
    .from('outbox')
    .update({ status: 'dismissed', locked_until: null, updated_at: now2, result: { dismissed_by: 'warranty review: marked Not approved', dismissed_at: now2 } })
    .eq('subject_table', 'warranty_registrations')
    .eq('subject_id', id)
    .in('topic', ['warranty.info_request', 'warranty.info_request_installer'])
    .in('status', ['pending', 'dead'])
  if (takeBack) console.error('[warranty] could not take back a waiting request for more', id, takeBack.message)
  return done('Marked Not approved. No email went out: let the customer know.')
}

/**
 * Takes a Not approved back: the registration returns to where it was before (Needs review,
 * Needs more info or Resubmitted). Nothing is emailed.
 */
export async function reopenRegistration(id: string): Promise<ActionResult> {
  const admin = await requirePortalAdmin('warranties')
  const found = await reviewable(id)
  if ('error' in found) return { ok: false, error: found.error }
  if (found.reg.status !== 'not_approved') return { ok: false, error: 'This registration isn’t marked Not approved.' }
  const events = await reviewEvents(id)
  const from = [...(events ?? [])].reverse().find((e) => e.kind === 'not_approved')?.detail?.from
  const back = typeof from === 'string' && (IN_REVIEW as string[]).includes(from) ? (from as (typeof IN_REVIEW)[number]) : 'submitted'
  const step = await reviewStep({
    id,
    from: ['not_approved'],
    patch: { status: back },
    event: { kind: 'reopened', ...actor(admin), detail: { back_to: back } },
  })
  if (!step.ok) return stepError(step)
  return done(`Back in ${REVIEW_STATUS_LABEL[back]}.`)
}

/** Sends the last request for more again, unchanged (they lost the email, say). */
export async function resendInfoRequest(id: string): Promise<ActionResult> {
  const admin = await requirePortalAdmin('warranties')
  const found = await reviewable(id)
  if ('error' in found) return { ok: false, error: found.error }
  const { reg } = found
  const request = readInfoRequest(reg.info_request)
  if (reg.status !== 'flagged' || !request) return { ok: false, error: 'This registration isn’t waiting on the customer.' }
  const jobs = infoRequestJobs(id, mailInputOf(reg), { asks: requestAsks(request), note: request.note, link: moreInfoUrl(id) }, randomUUID().slice(0, 8))
  const step = await reviewStep({ id, from: ['flagged'], jobs, event: { kind: 'request_resent', ...actor(admin), detail: { emails: emailsOf(jobs) } } })
  if (!step.ok) return stepError(step)
  deliver(step.outboxIds)
  return done(`Sent the request to ${reg.email} again.`)
}

/**
 * Undo an approval: only while its certificate email hasn't gone (it failed, or is still waiting
 * for its next try). The waiting emails are taken back in the same step and the registration goes
 * back to where it was. Once the customer has the certificate it stands: taking it back would
 * leave them a link that no longer opens.
 */
export async function undoApproval(id: string): Promise<ActionResult> {
  const admin = await requirePortalAdmin('warranties')
  const found = await reviewable(id)
  if ('error' in found) return { ok: false, error: found.error }
  if (found.reg.status !== 'approved') return { ok: false, error: 'This warranty isn’t approved.' }
  const events = await reviewEvents(id)
  const approval = events ? latestApproval(events) : null
  const blocked = await undoBlocker(found.reg, events, await registrationEmails(id))
  if (blocked || !approval) return { ok: false, error: blocked ?? 'There’s no approval here that can be undone.' }
  const from = approval.detail?.from
  const back = isReviewStatus(from) && from !== 'approved' ? from : 'submitted'
  const step = await reviewStep({
    id,
    from: ['approved'],
    patch: { status: back, approved_at: null },
    cancel: outboxIdsOf(approval),
    event: { kind: 'approval_undone', ...actor(admin), detail: { back_to: back, cancelled: outboxIdsOf(approval) } },
  })
  if (!step.ok) return stepError(step)
  return done('Approval undone. The certificate email won’t go out.')
}

/**
 * Sends the certificate again, to the customer and (as when it was approved) the installer. A
 * registration from before the review gets the confirmation it got then. Before migration 060,
 * as before: straight away, not through the outbox.
 */
export async function resendCertificate(id: string): Promise<ActionResult> {
  const admin = await requirePortalAdmin('warranties')
  if (!(await reviewIsOn())) return resendWarrantyEmails(id)
  const found = await getRegistration(id)
  if (!found) return { ok: false, error: 'Registration not found' }
  const { reg } = found
  if (!certificateOpens(reg.status, true)) return { ok: false, error: 'This warranty isn’t approved yet. Approve it to send the certificate.' }
  if (!isSendableCustomerEmail(reg.email)) return { ok: false, error: 'No customer email to send to' }
  const mail = { ...mailInputOf(reg), certificate_url: certificateUrl(id) }
  const tag = randomUUID().slice(0, 8)
  let jobs: OutboxJob[]
  if (reg.review_required) {
    jobs = approvedJobs(id, mail, tag, { portal: reg.source === 'portal' })
  } else {
    const subject = { table: 'warranty_registrations' as const, id }
    const installer = installerConfirmationEmail(mail)
    jobs = [
      { kind: 'email', topic: 'warranty.confirmation', dedupeKey: `warranty_registrations:${id}:warranty.confirmation:${tag}`, subject, payload: customerConfirmationEmail(mail) },
      ...(installer ? [{ kind: 'email' as const, topic: 'warranty.installer_copy', dedupeKey: `warranty_registrations:${id}:warranty.installer_copy:${tag}`, subject, payload: installer }] : []),
    ]
  }
  const step = await reviewStep({ id, from: ['approved'], jobs, event: { kind: 'certificate_resent', ...actor(admin), detail: { emails: emailsOf(jobs) } } })
  if (!step.ok) return stepError(step)
  deliver(step.outboxIds)
  return done(`Sent to ${reg.email}${jobs.length > 1 ? ' and the installer' : ''}.`)
}

/** A note on the registration's timeline, for staff only. Never emailed or shown to the customer. */
export async function addInternalNote(id: string, note: string): Promise<ActionResult> {
  const admin = await requirePortalAdmin('warranties')
  const text = String(note ?? '').trim().slice(0, STAFF_NOTE_MAX)
  if (!text) return { ok: false, error: 'Write the note first.' }
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, error: 'Registration not found' }
  const saved = await addReviewEvent(id, { kind: 'note', ...actor(admin), note: text })
  if (!saved) return { ok: false, error: (await reviewIsOn()) ? 'Could not save the note. Try again.' : OFF }
  return done('Note added')
}

/** Photo order / before-after split / favorites, from the review lightbox. */
export async function updateRegistrationPhotos(
  id: string,
  patch: { before_photo_urls?: string[] | null; after_photo_urls?: string[] | null; favorite_photo_urls?: string[] | null },
): Promise<ActionResult> {
  const clean = (v: string[] | null | undefined) => (v == null ? v : v.filter((u) => typeof u === 'string' && /^https?:\/\//.test(u)))
  return updateRegistration(id, {
    ...('before_photo_urls' in patch ? { before_photo_urls: clean(patch.before_photo_urls) ?? null } : {}),
    ...('after_photo_urls' in patch ? { after_photo_urls: clean(patch.after_photo_urls) ?? null } : {}),
    ...('favorite_photo_urls' in patch ? { favorite_photo_urls: clean(patch.favorite_photo_urls) ?? null } : {}),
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

/** The designer's finished photos for a registration (uploaded from the detail page). */
export async function updateEditedPhotos(id: string, urls: string[]): Promise<ActionResult> {
  const clean = urls.filter((u) => typeof u === 'string' && /^https?:\/\//.test(u))
  return updateRegistration(id, { edited_photo_urls: clean.length ? clean : null })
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
