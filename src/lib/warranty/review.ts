import { createHash } from 'node:crypto'
import { createAdminClient } from '@/lib/supabase/admin'
import { toRow, type OutboxJob, type Queued } from '@/lib/outbox'
import type { WarrantyMailInput } from '@/lib/email/warranty'
import { infoItem, isReviewStatus, readInfoRequest, readNotApproved, type InfoRequest, type ReviewStatus, type StatusChange } from './review-shared'

/**
 * The warranty review on the server (migration 060; see review-shared.ts for the statuses).
 *
 * Until 060 is applied the review is off: registrations work as they always have (the certificate
 * is emailed when one comes in, and every certificate opens), and the admin says so. reviewIsOn()
 * asks the database, so the review switches itself on once the migration is in.
 */

const MISSING_FUNCTION = new Set(['PGRST202', '42883'])
/** A column or table from a migration that isn't applied yet. */
export const MISSING_COLUMN = new Set(['PGRST204', '42703', 'PGRST205', '42P01'])

let probe: { at: number; on: boolean } | null = null
let warnedOff = false

/**
 * Is the review on (060 applied)? Remembered for a minute while it's off and ten once it's on, per
 * server. When the database can't say (it's down, say), the answer is "on": a certificate waits
 * rather than goes out unreviewed.
 */
export async function reviewIsOn(): Promise<boolean> {
  const remember = process.env.NODE_ENV !== 'test'
  if (remember && probe && Date.now() - probe.at < (probe.on ? 600_000 : 60_000)) return probe.on
  const { data, error } = await createAdminClient().rpc('warranty_review_on')
  if (!error) {
    const on = data === true
    probe = { at: Date.now(), on }
    return on
  }
  if (MISSING_FUNCTION.has(error.code ?? '')) {
    if (!warnedOff) console.error('[warranty] review is off until supabase/migrations/060_warranty_review.sql is applied: certificates go out when a registration comes in, as before')
    warnedOff = true
    probe = { at: Date.now(), on: false }
    return false
  }
  console.error('[warranty] could not tell whether the review is on; treating it as on:', error.message)
  return true
}

/**
 * Does this registration's certificate open (or get linked, or emailed)? Yes before the review is
 * on (as it always did), once a reviewer approves it, and for a registration filed before the review
 * began (`reviewRequired` false: its certificate went out when it came in) unless a reviewer has
 * since marked it Doesn't qualify. Callers that didn't read review_required pass nothing and go by
 * the status.
 */
export function certificateOpens(status: string | null | undefined, reviewOn: boolean, reviewRequired?: boolean | null): boolean {
  return !reviewOn || status === 'approved' || (reviewRequired === false && status !== 'not_approved')
}

// ─── One review step (warranty_review_step in 060) ───

export interface ReviewEventInput {
  kind: string
  actor_type?: 'staff' | 'customer' | 'system'
  actor_email?: string | null
  actor_name?: string | null
  note?: string | null
  detail?: Record<string, unknown>
}

export type StepResult =
  | { ok: true; row: Record<string, unknown>; outboxIds: string[]; was: string | null }
  | { ok: false; reason: 'not_found' | 'status' | 'sent' | 'off' | 'error'; status?: string | null }

/**
 * Moves a registration from one of `from` and, in the same transaction, queues `jobs`, records
 * `event` and takes back the `cancel` outbox rows (only while none has been sent). Refused when the
 * registration isn't in one of `from` (someone else got there first).
 */
export async function reviewStep(args: {
  id: string
  from: ReviewStatus[]
  patch?: Record<string, unknown>
  jobs?: OutboxJob[]
  event?: ReviewEventInput
  cancel?: string[]
}): Promise<StepResult> {
  const { data, error } = await createAdminClient().rpc('warranty_review_step', {
    p_id: args.id,
    p_from: args.from,
    p_patch: args.patch ?? {},
    p_jobs: (args.jobs ?? []).map(toRow),
    p_event: args.event ?? null,
    p_cancel: args.cancel?.length ? args.cancel : null,
  })
  if (error) {
    if (MISSING_FUNCTION.has(error.code ?? '')) return { ok: false, reason: 'off' }
    console.error('[warranty] review step failed:', error.message)
    return { ok: false, reason: 'error' }
  }
  const answer = data as { ok: boolean; reason?: string; status?: string | null; row?: Record<string, unknown>; outbox_ids?: string[]; was?: string | null }
  if (!answer?.ok) return { ok: false, reason: (answer?.reason as 'not_found' | 'status' | 'sent') ?? 'error', status: answer?.status ?? null }
  return { ok: true, row: answer.row ?? {}, outboxIds: answer.outbox_ids ?? [], was: answer.was ?? null }
}

// ─── The timeline ───

export interface ReviewEvent {
  id: string
  registration_id: string
  kind: string
  actor_type: string
  actor_email: string | null
  actor_name: string | null
  note: string | null
  detail: Record<string, unknown> | null
  created_at: string
}

/** Adds a line to the timeline outside a review step (a note, or the emails a submission queued). False when it couldn't. */
export async function addReviewEvent(registrationId: string, event: ReviewEventInput): Promise<boolean> {
  const { error } = await createAdminClient()
    .from('warranty_review_events')
    .insert({
      registration_id: registrationId,
      kind: event.kind,
      actor_type: event.actor_type ?? 'staff',
      actor_email: event.actor_email ?? null,
      actor_name: event.actor_name ?? null,
      note: event.note ?? null,
      detail: event.detail ?? {},
    })
  if (error) {
    if (MISSING_COLUMN.has(error.code ?? '')) console.error('[warranty] no timeline yet (apply 060_warranty_review.sql)')
    else console.error('[warranty] timeline line not saved:', error.message)
    return false
  }
  return true
}

/** What a step's emails were, kept on its timeline line (the outbox forgets sent emails after 30 days). */
export function emailsOf(jobs: OutboxJob[]): { topic: string; to: string; subject: string }[] {
  return jobs.flatMap((j) => (j.kind === 'email' ? [{ topic: j.topic, to: [j.payload.to].flat().join(', '), subject: j.payload.subject }] : []))
}

/** The first line of a registration's timeline: it came in, from where, and the emails it queued. */
export async function logSubmitted(registrationId: string, source: 'website' | 'portal', jobs: OutboxJob[], queued: Queued, by?: { email?: string | null; name?: string | null }): Promise<void> {
  await addReviewEvent(registrationId, {
    kind: 'submitted',
    actor_type: 'customer',
    actor_email: by?.email ?? null,
    actor_name: by?.name ?? null,
    detail: { source, emails: emailsOf(jobs), outbox_ids: queued.queued ? queued.ids : [] },
  })
}

/** The registration's timeline lines, oldest first, or null when there's no timeline table yet. */
export async function reviewEvents(registrationId: string): Promise<ReviewEvent[] | null> {
  const { data, error } = await createAdminClient()
    .from('warranty_review_events')
    .select('id, registration_id, kind, actor_type, actor_email, actor_name, note, detail, created_at')
    .eq('registration_id', registrationId)
    .order('created_at', { ascending: true })
    .limit(500)
  if (error) {
    if (!MISSING_COLUMN.has(error.code ?? '')) console.error('[warranty] timeline not read:', error.message)
    return null
  }
  return (data ?? []) as ReviewEvent[]
}

// ─── Who changed it (a decision refused because it changed since it was shown) ───

/** The registration's columns a change is read from (the review's, when 060 is applied). */
export interface ChangeRow {
  id: string
  status: string | null
  review_required?: boolean | null
  reviewed_by_name?: string | null
  reviewed_by_email?: string | null
  reviewed_at?: string | null
  approved_at?: string | null
  info_requested_at?: string | null
  resubmitted_at?: string | null
  not_approved_at?: string | null
  not_approved_reason?: unknown
}

/** The registration as it is right now (not a cached read): after a step was refused, say. */
export async function readChangeRow(id: string): Promise<ChangeRow | null> {
  const { data, error } = await createAdminClient().from('warranty_registrations').select('*').eq('id', id).maybeSingle<ChangeRow>()
  return error ? null : data ?? null
}

/** The status a timeline line left the registration in, or null for a line that didn't change it. */
function statusAfter(e: ReviewEvent): ReviewStatus | null {
  if (e.kind === 'approved') return 'approved'
  if (e.kind === 'not_approved') return 'not_approved'
  if (e.kind === 'info_requested') return 'flagged'
  if (e.kind === 'resubmitted') return 'resubmitted'
  if (e.kind !== 'reopened' && e.kind !== 'approval_undone') return null
  const back = e.detail?.back_to
  return isReviewStatus(back) ? back : 'submitted'
}

/**
 * Who last changed the registration's status, when, and the reason or note with it: its latest
 * timeline line that changed the status, when that line left it as it is now; otherwise (before 060,
 * or a change the timeline doesn't have) what the registration itself says. `viewer` is who's asking
 * (it says "You" when it was them).
 */
export async function lastChange(reg: ChangeRow, viewer?: string | null): Promise<StatusChange> {
  const status: ReviewStatus = isReviewStatus(reg.status) ? reg.status : 'submitted'
  const events = await reviewEvents(reg.id)
  const last = [...(events ?? [])].reverse().find((e) => statusAfter(e) !== null)
  const me = viewer?.trim().toLowerCase() || null
  if (last && statusAfter(last) === status) {
    const why = status === 'not_approved' ? last.note ?? readNotApproved(reg.not_approved_reason)?.note ?? null : status === 'flagged' ? last.note : null
    return {
      status,
      by: last.actor_name || last.actor_email || null,
      you: !!me && last.actor_type !== 'customer' && last.actor_email?.toLowerCase() === me,
      customer: last.actor_type === 'customer',
      at: last.created_at,
      note: why,
    }
  }
  const at = { approved: reg.approved_at, not_approved: reg.not_approved_at, flagged: reg.info_requested_at, resubmitted: reg.resubmitted_at, submitted: null }[status] ?? null
  const staff = status === 'approved' || status === 'not_approved' || status === 'flagged'
  return {
    status,
    by: staff ? reg.reviewed_by_name || reg.reviewed_by_email || null : null,
    you: staff && !!me && reg.reviewed_by_email?.toLowerCase() === me,
    customer: status === 'resubmitted',
    at,
    note: status === 'not_approved' ? readNotApproved(reg.not_approved_reason)?.note ?? null : null,
  }
}

export interface SentEmail {
  id: string
  topic: string
  to: string
  subject: string
  status: string
  /** How many times delivery was tried (a try that timed out may still have reached the inbox). */
  attempts: number
  at: string
  sentAt: string | null
  error: string | null
}

/** The outbox's emails for a registration (sent ones are pruned after 30 days; the timeline lines keep their record). */
export async function registrationEmails(registrationId: string): Promise<SentEmail[]> {
  const { data, error } = await createAdminClient()
    .from('outbox')
    .select('id, topic, payload, status, attempts, created_at, sent_at, last_error')
    .eq('subject_table', 'warranty_registrations')
    .eq('subject_id', registrationId)
    .eq('kind', 'email')
    .order('created_at', { ascending: true })
    .limit(200)
  if (error) return []
  return ((data ?? []) as { id: string; topic: string; payload: { to?: string | string[]; subject?: string } | null; status: string; attempts: number | null; created_at: string; sent_at: string | null; last_error: string | null }[]).map((r) => ({
    id: r.id,
    topic: r.topic,
    to: [r.payload?.to ?? ''].flat().join(', '),
    subject: r.payload?.subject ?? '',
    status: r.status,
    attempts: r.attempts ?? 0,
    at: r.created_at,
    sentAt: r.sent_at,
    error: r.last_error,
  }))
}

/** What each email the warranty pages send is, for the timeline. */
export const EMAIL_TOPIC_LABEL: Record<string, string> = {
  'warranty.notification': 'Staff copy',
  'warranty.received': '“We received it” email',
  'warranty.approved': 'Certificate email',
  'warranty.approved_installer': 'Installer’s copy of the certificate',
  'warranty.info_request': 'Request for more',
  'warranty.info_request_installer': 'Installer’s copy of the request',
  'warranty.updated': 'Staff copy of the update',
  'warranty.confirmation': 'Confirmation with the certificate',
  'warranty.installer_copy': 'Installer’s copy of the certificate',
  'warranty.auto_reply': 'Confirmation',
  'warranty.certificate_link': 'Certificate link the customer asked for',
  'warranty.review_status': '“Being reviewed” reply to a certificate request',
}

/** The registration's latest approval, when nothing has happened to it since (an undo, a request, a resend). */
export function latestApproval(events: ReviewEvent[]): ReviewEvent | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]
    if (e.kind === 'approved') return e
    if (['approval_undone', 'info_requested', 'resubmitted', 'certificate_resent'].includes(e.kind)) return null
  }
  return null
}

/** Emails that carry the certificate link (to the customer or the installer). */
export const CERTIFICATE_TOPICS = new Set(['warranty.approved', 'warranty.approved_installer', 'warranty.confirmation', 'warranty.installer_copy', 'warranty.certificate_link'])

/**
 * Why an approval can't be undone, or null when it can. It can only while nobody has the
 * certificate: the approval's own emails are all still there and none has gone (one the outbox no
 * longer has was sent and deleted after 30 days), nothing has happened since (a resend, say), and no
 * other email with the certificate link has gone to the registration's addresses since it was
 * approved (a "email me my certificate" request, for one).
 */
export async function undoBlocker(reg: { id: string; email: string; installer_email?: string | null }, events: ReviewEvent[] | null, emails: SentEmail[]): Promise<string | null> {
  const NONE = 'There’s no approval here that can be undone.'
  const GONE = 'The certificate has already gone out, so this approval can’t be undone.'
  let at = -1
  for (let i = (events?.length ?? 0) - 1; i >= 0 && at < 0; i--) if (events![i].kind === 'approved') at = i
  if (at < 0) return NONE
  const approval = events![at]
  const later = events!.slice(at + 1)
  if (later.some((e) => ['approval_undone', 'info_requested', 'resubmitted'].includes(e.kind))) return NONE
  if (later.some((e) => e.kind === 'certificate_resent')) return GONE
  const ids = outboxIdsOf(approval)
  if (!ids.length) return GONE
  const own = ids.map((id) => emails.find((e) => e.id === id))
  if (own.some((e) => !e || !['pending', 'dead', 'dismissed'].includes(e.status))) return GONE
  // A try that failed may still have reached the inbox (a timeout after Gmail took it), unless the
  // address itself was refused: only a waiting email that was never tried, or one that gave up, is safe.
  if (own.some((e) => e!.status === 'pending' && e!.attempts > 0)) return GONE
  const approvedAt = Date.parse(approval.created_at)
  const since = (e: SentEmail) => Date.parse(e.at) >= approvedAt && !ids.includes(e.id)
  // Sent, being sent, or waiting to go: any of them puts the link in someone's inbox.
  const live = (status: string) => status === 'sent' || status === 'sending' || status === 'pending'
  if (emails.some((e) => since(e) && CERTIFICATE_TOPICS.has(e.topic) && live(e.status))) return GONE
  // A certificate request lists every approved certificate for the address, but is filed under one
  // of them: find the address's own requests by the tag their keys carry (certificate-request.ts).
  const addresses = [...new Set([reg.email, reg.installer_email].filter((v): v is string => !!v).map((v) => v.trim().toLowerCase()))]
  const db = createAdminClient()
  for (const address of addresses) {
    const { data } = await db
      .from('outbox')
      .select('id')
      .ilike('dedupe_key', `${certificateLinkTag(address)}%`)
      .eq('topic', 'warranty.certificate_link')
      .gte('created_at', approval.created_at)
      .in('status', ['sent', 'sending', 'pending'])
      .limit(1)
    if (data?.length) return GONE
  }
  return null
}

/** The start of every certificate-request email's key for one address (one per address, so it can be found again). */
export function certificateLinkTag(address: string): string {
  return `cert-link:${createHash('sha256').update(address.trim().toLowerCase()).digest('hex').slice(0, 32)}:`
}

export function outboxIdsOf(event: ReviewEvent | null): string[] {
  const ids = event?.detail?.outbox_ids
  return Array.isArray(ids) ? ids.filter((v): v is string => typeof v === 'string') : []
}

// ─── Building the emails from a stored registration ───

export interface MailRow {
  id: string
  name: string
  email: string
  phone: string | null
  order_number: string | null
  customer_details: string | null
  install_type: string | null
  installer_name: string | null
  installer_phone: string | null
  installer_email: string | null
  rating: number | null
  experience_notes: string | null
  contractor_notes: string | null
  photo_urls: string[] | null
  before_photo_urls: string[] | null
  after_photo_urls: string[] | null
}

export function photosOfRow(r: Pick<MailRow, 'before_photo_urls' | 'after_photo_urls' | 'photo_urls'>): string[] {
  return [...(r.before_photo_urls ?? []), ...(r.after_photo_urls ?? []), ...(r.photo_urls ?? [])].filter((u, i, all) => u && all.indexOf(u) === i)
}

export function mailInputOf(r: MailRow): WarrantyMailInput {
  return {
    name: r.name,
    email: r.email,
    phone: r.phone,
    order_number: r.order_number,
    customer_details: r.customer_details,
    install_type: r.install_type,
    installer_name: r.installer_name,
    installer_phone: r.installer_phone,
    installer_email: r.installer_email,
    rating: r.rating,
    experience_notes: r.experience_notes,
    contractor_notes: r.contractor_notes,
    photo_urls: photosOfRow(r),
  }
}

/** The lines a request shows the customer: one per thing asked for. */
export function requestAsks(request: InfoRequest): string[] {
  return request.items.map((k) => infoItem(k).ask)
}

export { readInfoRequest }
