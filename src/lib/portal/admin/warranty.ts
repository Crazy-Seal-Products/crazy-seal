import { cache } from 'react'
import { createAdminClient } from '@/lib/supabase/admin'
import { needsClassification } from '@/lib/warranty/classification'
import { MISSING_COLUMN, reviewIsOn } from '@/lib/warranty/review'
import { queueOf, REVIEW_QUEUES, type ReviewQueue } from '@/lib/warranty/review-shared'
import { fetchAllRows, memo } from './cache'
import { dayKey } from './format'
import { windowFor, type Period } from './ranges'
import { allCustomers, allOrders, inWindow } from './sales'

/**
 * Warranty registrations, claims and transfers (the same tables the site
 * admin's warranty page edits).
 *
 * Registrations are reviewed before the certificate goes out (migration 060,
 * src/lib/warranty/review.ts): each waits in the review queue as Needs review,
 * Needs more info or Resubmitted until a reviewer approves it (or marks it Not
 * approved). They're also
 * classified for marketing: an image type and a "reviews for marketing" value.
 */

export const CLAIM_STATUSES = [
  { key: 'submitted', label: 'Submitted' },
  { key: 'in_review', label: 'In review' },
  { key: 'resolved', label: 'Resolved' },
  { key: 'denied', label: 'Denied' },
] as const
export const TRANSFER_STATUSES = [
  { key: 'submitted', label: 'Submitted' },
  { key: 'processed', label: 'Processed' },
  { key: 'denied', label: 'Denied' },
] as const

/** Classifications that should end up with edited (retouched) photos. */
const EDIT_CLASSIFICATIONS = new Set(['Use For Marketing/Website', 'Good Photos & Review', 'Good Photos'])

export interface Registration {
  id: string
  created_at: string
  name: string
  email: string
  phone: string | null
  customer_details: string | null
  order_number: string | null
  install_type: string | null
  installer_name: string | null
  installer_phone: string | null
  installer_email: string | null
  photo_urls: string[] | null
  before_photo_urls: string[] | null
  after_photo_urls: string[] | null
  favorite_photo_urls: string[] | null
  edited_photo_urls: string[] | null
  rating: number | null
  experience_notes: string | null
  contractor_notes: string | null
  photo_display_consent: boolean | null
  status: string
  image_type: string | null
  reviews_for_marketing: string | null
  lucid_link: string | null
  gf_entry_id: number | null
  source: string | null
  filed_by_pro_user_id: string | null
  // The review's columns (migration 060); absent until it is applied.
  review_required?: boolean | null
  status_before_review?: string | null
  approved_at?: string | null
  info_requested_at?: string | null
  info_request?: unknown
  resubmitted_at?: string | null
  reviewed_at?: string | null
  reviewed_by_email?: string | null
  reviewed_by_name?: string | null
  not_approved_at?: string | null
  not_approved_reason?: unknown
}

const REG_COLS =
  'id, created_at, name, email, phone, customer_details, order_number, install_type, installer_name, installer_phone, installer_email, photo_urls, before_photo_urls, after_photo_urls, favorite_photo_urls, edited_photo_urls, rating, experience_notes, contractor_notes, photo_display_consent, status, image_type, reviews_for_marketing, lucid_link, gf_entry_id, source, filed_by_pro_user_id'
/** The review's columns (migration 060). Read only once it is applied. */
const REVIEW_COLS =
  'review_required, status_before_review, approved_at, info_requested_at, info_request, resubmitted_at, reviewed_at, reviewed_by_email, reviewed_by_name, not_approved_at, not_approved_reason'

/**
 * A select with the review's columns, or without them until migration 060 is applied (the rest of
 * the page works the same; the review says it's off).
 */
async function withReviewCols<T>(cols: string, run: (cols: string) => PromiseLike<{ data: T | null; error: { code?: string; message: string } | null }>): Promise<{ data: T | null; error: { code?: string; message: string } | null }> {
  const first = await run(`${cols}, ${REVIEW_COLS}`)
  if (!first.error || !MISSING_COLUMN.has(first.error.code ?? '')) return first
  return run(cols)
}

export interface Claim {
  id: string
  created_at: string
  name: string
  email: string
  phone: string | null
  order_number: string | null
  failure_description: string | null
  photo_urls: string[] | null
  status: string
  resolution_notes: string | null
}

export interface Transfer {
  id: string
  created_at: string
  new_owner_name: string
  new_owner_email: string
  new_owner_phone: string | null
  original_owner_email: string | null
  order_number: string | null
  transfer_notes: string | null
  status: string
}

/** The marketing classification filters (the review queue is REVIEW_QUEUES). */
export const REVIEW_FILTERS = [
  { key: 'all', label: 'Any classification' },
  { key: 'needs_review', label: 'Not classified' },
  { key: 'classified', label: 'Classified' },
  { key: 'needs_edits', label: 'Needs edited photos' },
  { key: 'marketing', label: 'Marketing-ready' },
] as const
export type ReviewFilter = (typeof REVIEW_FILTERS)[number]['key']

export function photosOf(r: Pick<Registration, 'before_photo_urls' | 'after_photo_urls' | 'photo_urls'>): string[] {
  return [...(r.before_photo_urls ?? []), ...(r.after_photo_urls ?? []), ...(r.photo_urls ?? [])].filter((u, i, all) => u && all.indexOf(u) === i)
}

export function needsEditedPhotos(r: Registration): boolean {
  return !!r.reviews_for_marketing && EDIT_CLASSIFICATIONS.has(r.reviews_for_marketing) && !(r.edited_photo_urls?.length)
}

function matchesReview(r: Registration, f: ReviewFilter): boolean {
  if (f === 'needs_review') return needsClassification(r)
  if (f === 'classified') return !needsClassification(r)
  if (f === 'needs_edits') return needsEditedPhotos(r)
  if (f === 'marketing') return r.reviews_for_marketing === 'Use For Marketing/Website'
  return true
}

/** Columns the list filters and table need; long text is loaded only for the rows on screen. */
const LIST_COLS =
  'id, created_at, name, email, phone, customer_details, order_number, install_type, installer_name, installer_email, photo_urls, before_photo_urls, after_photo_urls, edited_photo_urls, rating, status, image_type, reviews_for_marketing, gf_entry_id, source'
const LIST_REVIEW_COLS = 'review_required, approved_at, info_requested_at, resubmitted_at, not_approved_at, not_approved_reason'

export function allRegistrations(): Promise<Registration[]> {
  return memo('warranty-registrations', 60_000, async () => {
    const supabase = createAdminClient()
    const page = (cols: string) => (from: number, to: number) =>
      supabase.from('warranty_registrations').select(cols).order('created_at', { ascending: false }).order('id').range(from, to).returns<Registration[]>()
    try {
      return await fetchAllRows<Registration>(page(`${LIST_COLS}, ${LIST_REVIEW_COLS}`))
    } catch (err) {
      // Before migration 060 the review's columns aren't there: the list without them.
      if (!/review_required|approved_at|info_requested_at|resubmitted_at|not_approved|column/i.test(String((err as Error)?.message))) throw err
      return fetchAllRows<Registration>(page(LIST_COLS))
    }
  })
}

async function withDetails(rows: Registration[]): Promise<Registration[]> {
  if (!rows.length) return rows
  const ids = rows.map((r) => r.id)
  const { data } = await withReviewCols<Registration[]>(REG_COLS, (cols) => createAdminClient().from('warranty_registrations').select(cols).in('id', ids).returns<Registration[]>())
  const full = new Map((data ?? []).map((r) => [r.id, r]))
  return rows.map((r) => full.get(r.id) ?? r)
}

const PAGE_SIZE = 50

/**
 * Where a registration is in the review. Before migration 060, and for a registration filed before
 * the review began, it counts as approved (its certificate went out when it came in).
 */
export function reviewQueueOf(r: Pick<Registration, 'status' | 'review_required'>, reviewOn: boolean): Exclude<ReviewQueue, 'all'> {
  return reviewOn && r.review_required !== false ? queueOf(r.status) : 'approved'
}

/** The status a registration shows in the admin (one filed before the review shows as Approved). */
export function shownStatus(r: Pick<Registration, 'status' | 'review_required'>, reviewOn: boolean): string {
  return reviewQueueOf(r, reviewOn) === 'approved' ? 'approved' : r.status
}

/** When a registration joined the queue it's in: resubmitted, asked for more, approved, not approved, or registered. */
export function queuedAt(
  r: Pick<Registration, 'status' | 'review_required' | 'created_at' | 'resubmitted_at' | 'info_requested_at' | 'approved_at' | 'not_approved_at'>,
  reviewOn: boolean,
): string {
  const q = reviewQueueOf(r, reviewOn)
  if (q === 'resubmitted') return r.resubmitted_at ?? r.created_at
  if (q === 'info') return r.info_requested_at ?? r.created_at
  if (q === 'approved') return r.approved_at ?? r.created_at
  if (q === 'not_approved') return r.not_approved_at ?? r.created_at
  return r.created_at
}

/**
 * A queue's registrations in the order a reviewer works them: what's waiting on us, and what's
 * waiting on the customer, oldest first; approved, not approved (and everything) newest first.
 */
export function inQueueOrder(rows: Registration[], queue: ReviewQueue, reviewOn: boolean): Registration[] {
  const status = REVIEW_QUEUES.find((q) => q.key === queue)?.status ?? null
  const picked = status ? rows.filter((r) => reviewQueueOf(r, reviewOn) === queue) : rows
  const at = (r: Registration) => queuedAt(r, reviewOn)
  const oldestFirst = queue === 'review' || queue === 'info' || queue === 'resubmitted'
  return [...picked].sort((a, b) => (oldestFirst ? at(a).localeCompare(at(b)) : at(b).localeCompare(at(a))) || a.id.localeCompare(b.id))
}

/** The queues that wait on someone: they list every date, so the dates never hide a warranty still to review. */
export const WORK_QUEUES: readonly ReviewQueue[] = ['review', 'info', 'resubmitted']

/**
 * Which registrations the dates show. One still waiting (Needs review, Needs more info,
 * Resubmitted) shows on every date, in every tab, All included, so the dates never hide a warranty
 * still to review. The rest show by the date the list shows for them: approved or marked Not
 * approved that day (queuedAt; one filed before the review, the day it came in). Before migration
 * 060, by the day they came in, as every other admin list. `cameIn` is the day it came in, for the
 * "Came in" tile.
 */
export function warrantyDates(every: Pick<Registration, 'created_at'>[], period: Period | undefined, reviewOn: boolean) {
  const today = dayKey(new Date())
  const oldest = every.reduce<string | null>((min, r) => (!min || r.created_at < min ? r.created_at : min), null)
  const firstDay = oldest ? dayKey(oldest) : null
  const window = windowFor(period ?? { key: 'custom', to: today, sinceStart: true }, { today, firstDay })
  const inDates = (iso: string) => !period || inWindow(iso, window)
  type Row = Parameters<typeof queuedAt>[0]
  const waiting = (r: Row) => reviewOn && WORK_QUEUES.includes(reviewQueueOf(r, reviewOn))
  return {
    window,
    firstDay,
    shown: (r: Row) => waiting(r) || inDates(reviewOn ? queuedAt(r, reviewOn) : r.created_at),
    cameIn: (r: Pick<Registration, 'created_at'>) => inDates(r.created_at),
  }
}

/**
 * One page of a review queue. `period` picks the dates (no period: every day): a registration still
 * waiting shows whatever the dates (warrantyDates), the rest by the day they were approved or
 * marked Not approved. `elsewhere` counts the registrations in the queue that match the same filters
 * and search on other dates. `summary.received` counts the ones that came in on the dates; the rest
 * of the summary counts every registration, and `notClassifiedElsewhere` and `needsEditsElsewhere`
 * count those to-dos the dates leave out.
 */
export async function getRegistrations(opts: { queue: ReviewQueue; review: ReviewFilter; install: string; q?: string; page: number; period?: Period }) {
  const [every, reviewOn] = await Promise.all([allRegistrations(), reviewIsOn()])
  const dates = warrantyDates(every, opts.period, reviewOn)
  // Before migration 060 there's no review queue: everything, newest first, in the dates picked.
  const queue: ReviewQueue = reviewOn ? opts.queue : 'all'

  const q = opts.q?.trim().toLowerCase().replace(/^#/, '')
  // Spacing and punctuation don't count, so "Aqua RV" finds "AquaRV" and "Aqua-RV".
  const squash = (v: string) => v.toLowerCase().replace(/[^a-z0-9@]/g, '')
  const qs = q ? squash(q) : ''
  const matches = (r: Registration) =>
    !q ||
    [r.name, r.email, r.phone, r.order_number?.replace(/^#/, ''), r.installer_name, r.installer_email, r.customer_details].some(
      (v) => !!v && (v.toLowerCase().includes(q) || (!!qs && squash(v).includes(qs))),
    )
  const byInstall = (r: Registration) => opts.install === 'all' || (opts.install === 'contractor' ? r.install_type === 'contractor' : r.install_type !== 'contractor')
  const inQueue = (r: Registration, key: ReviewQueue) => key === 'all' || reviewQueueOf(r, reviewOn) === key
  // Every date, searched and filtered: each queue then takes its own dates.
  const base = every.filter((r) => matches(r) && byInstall(r))
  const classified = base.filter((r) => matchesReview(r, opts.review))
  const filtered = inQueueOrder(classified.filter(dates.shown), queue, reviewOn)
  const elsewhere = classified.filter((r) => inQueue(r, queue) && !dates.shown(r)).length
  const rated = every.filter((r) => r.rating != null)

  return {
    reviewOn,
    rows: await withDetails(filtered.slice((opts.page - 1) * PAGE_SIZE, opts.page * PAGE_SIZE)),
    total: filtered.length,
    elsewhere,
    /** This queue lists every date (it waits on someone), whatever dates are picked. */
    everyDate: reviewOn && WORK_QUEUES.includes(queue),
    pages: Math.max(1, Math.ceil(filtered.length / PAGE_SIZE)),
    /** The first registration in this queue, for "Start reviewing". */
    firstId: filtered[0]?.id ?? null,
    queueCounts: Object.fromEntries(REVIEW_QUEUES.map((x) => [x.key, classified.filter((r) => inQueue(r, x.key) && dates.shown(r)).length])) as Record<ReviewQueue, number>,
    reviewCounts: Object.fromEntries(REVIEW_FILTERS.map((f) => [f.key, base.filter((r) => inQueue(r, queue) && dates.shown(r) && matchesReview(r, f.key)).length])) as Record<ReviewFilter, number>,
    summary: {
      total: every.length,
      received: every.filter(dates.cameIn).length,
      waiting: every.filter((r) => ['review', 'resubmitted'].includes(reviewQueueOf(r, reviewOn))).length,
      needsInfo: every.filter((r) => reviewQueueOf(r, reviewOn) === 'info').length,
      notApproved: every.filter((r) => reviewQueueOf(r, reviewOn) === 'not_approved').length,
      notClassified: every.filter((r) => needsClassification(r)).length,
      notClassifiedElsewhere: every.filter((r) => needsClassification(r) && !dates.shown(r)).length,
      marketing: every.filter((r) => r.reviews_for_marketing === 'Use For Marketing/Website').length,
      needsEdits: every.filter(needsEditedPhotos).length,
      needsEditsElsewhere: every.filter((r) => needsEditedPhotos(r) && !dates.shown(r)).length,
      avgRating: rated.length ? rated.reduce((n, r) => n + (r.rating ?? 0), 0) / rated.length : null,
      contractorShare: every.length ? every.filter((r) => r.install_type === 'contractor').length / every.length : 0,
    },
    window: dates.window,
    firstDay: dates.firstDay,
  }
}

/**
 * Where a registration sits in a review queue, and the ones before and after it, for the review
 * page's arrows and "Next in queue". The list is the admin's minute-old copy; `current` (the
 * registration as just read) replaces its row there, so the one on screen is always placed where it
 * is now, even if the customer resubmitted a moment ago.
 */
export async function queuePosition(
  id: string,
  queue: ReviewQueue,
  current?: Pick<Registration, 'id' | 'status' | 'review_required' | 'created_at' | 'resubmitted_at' | 'info_requested_at' | 'approved_at' | 'not_approved_at'>,
  period?: Period,
): Promise<{ index: number; total: number; prevId: string | null; nextId: string | null }> {
  const [cached, reviewOn] = await Promise.all([allRegistrations(), reviewIsOn()])
  let rows = cached
  if (current) {
    const fresh = {
      status: current.status,
      review_required: current.review_required,
      created_at: current.created_at,
      resubmitted_at: current.resubmitted_at,
      info_requested_at: current.info_requested_at,
      approved_at: current.approved_at,
      not_approved_at: current.not_approved_at,
    }
    rows = cached.some((r) => r.id === current.id) ? cached.map((r) => (r.id === current.id ? { ...r, ...fresh } : r)) : [...cached, { ...(current as Registration), ...fresh }]
  }
  // The dates the list was opened with (Approved on Month to date, say): the same registrations as there.
  const dates = warrantyDates(rows, period, reviewOn)
  const list = inQueueOrder(rows.filter(dates.shown), queue, reviewOn)
  const at = list.findIndex((r) => r.id === id)
  if (at < 0) return { index: -1, total: list.length, prevId: null, nextId: list[0]?.id ?? null }
  return { index: at, total: list.length, prevId: list[at - 1]?.id ?? null, nextId: list[at + 1]?.id ?? null }
}

/** Registrations waiting on a reviewer (Needs review and Resubmitted): the sidebar's number. 0 before migration 060. */
export async function countWaitingReviews(): Promise<number> {
  const { count, error } = await createAdminClient()
    .from('warranty_registrations')
    .select('id', { count: 'exact', head: true })
    .eq('review_required', true)
    .in('status', ['submitted', 'resubmitted'])
  if (error) return 0
  return count ?? 0
}

export async function getClaims(): Promise<Claim[]> {
  const { data } = await createAdminClient()
    .from('warranty_claims')
    .select('id, created_at, name, email, phone, order_number, failure_description, photo_urls, status, resolution_notes')
    .order('created_at', { ascending: false })
    .limit(500)
  return (data ?? []) as Claim[]
}

export async function getTransfers(): Promise<Transfer[]> {
  const { data } = await createAdminClient()
    .from('warranty_transfers')
    .select('id, created_at, new_owner_name, new_owner_email, new_owner_phone, original_owner_email, order_number, transfer_notes, status')
    .order('created_at', { ascending: false })
    .limit(500)
  return (data ?? []) as Transfer[]
}

/** Order (in the order history kept here) whose name matches a warranty's order number. */
export async function orderLinkFor(orderNumber: string | null): Promise<{ legacyId: string; name: string } | null> {
  const n = orderNumber?.trim().replace(/^#/, '')
  if (!n || !/^\d+$/.test(n)) return null
  const o = (await allOrders()).find((x) => x.name.replace(/^#/, '') === n)
  return o?.legacy_resource_id ? { legacyId: o.legacy_resource_id, name: o.name } : null
}

export const getRegistration = cache(async (id: string) => {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null
  const { data } = await withReviewCols<Registration>(REG_COLS, (cols) => createAdminClient().from('warranty_registrations').select(cols).eq('id', id).maybeSingle<Registration>())
  if (!data) return null
  const email = data.email?.toLowerCase()
  const [order, customers] = await Promise.all([orderLinkFor(data.order_number), allCustomers()])
  const customer = email ? customers.find((c) => c.email?.toLowerCase() === email) ?? null : null
  return { reg: data, order, customer }
})
