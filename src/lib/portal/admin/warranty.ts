import { cache } from 'react'
import { createAdminClient } from '@/lib/supabase/admin'
import { REGISTRATION_STATUSES } from '@/lib/warranty/classification'
import { MISSING_COLUMN, reviewIsOn } from '@/lib/warranty/review'
import { WAITING_ON_US } from '@/lib/warranty/review-shared'
import { fetchAllRows, memo } from './cache'
import { dayKey } from './format'
import { windowFor, type Period } from './ranges'
import { allCustomers, allOrders, inWindow } from './sales'

/**
 * Warranty registrations, claims and transfers (the same tables the site
 * admin's warranty page edits). A registration is reviewed (migration 060,
 * src/lib/warranty/review.ts): To review until a reviewer approves it (the
 * certificate is emailed then), asks for more (Needs more info, then
 * Resubmitted once the customer adds it), or marks it Doesn't qualify
 * ("not_approved", with the reason in a staff note). Its job type is worked
 * out from the form (jobTypeOf).
 */

export { REGISTRATION_STATUSES }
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
  rating: number | null
  experience_notes: string | null
  contractor_notes: string | null
  photo_display_consent: boolean | null
  status: string
  /** The old Zoho CRM image type, when there is one; jobTypeOf reads it. */
  image_type: string | null
  gf_entry_id: number | null
  source: string | null
  filed_by_pro_user_id: string | null
  /** The contractor company it was filed for in the portal, if any. */
  contractor_id?: string | null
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
  'id, created_at, name, email, phone, customer_details, order_number, install_type, installer_name, installer_phone, installer_email, photo_urls, before_photo_urls, after_photo_urls, rating, experience_notes, contractor_notes, photo_display_consent, status, image_type, gf_entry_id, source, filed_by_pro_user_id, contractor_id'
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

/** The list's status filter: the ones to review first. */
export const STATUS_FILTERS = [...REGISTRATION_STATUSES, { key: 'all', label: 'All' }] as const
export type StatusFilter = (typeof STATUS_FILTERS)[number]['key']

/**
 * The status a registration is filed under. Before migration 060 is applied, a "flagged" is one
 * marked Doesn't qualify before 2026-12-14 (060 turns those into not_approved; nothing asks for
 * more until it's in).
 */
export function statusOf(r: Pick<Registration, 'status'>, reviewOn: boolean): string {
  if (!reviewOn && r.status === 'flagged') return 'not_approved'
  return r.status || 'submitted'
}

export function photosOf(r: Pick<Registration, 'before_photo_urls' | 'after_photo_urls' | 'photo_urls'>): string[] {
  return [...(r.before_photo_urls ?? []), ...(r.after_photo_urls ?? []), ...(r.photo_urls ?? [])].filter((u, i, all) => u && all.indexOf(u) === i)
}

const hasStatus = (r: Registration, f: StatusFilter, reviewOn: boolean) => f === 'all' || statusOf(r, reviewOn) === f

/** Columns the list filters and table need; long text is loaded only for the rows on screen. */
const LIST_COLS =
  'id, created_at, name, email, phone, customer_details, order_number, install_type, installer_name, installer_email, photo_urls, before_photo_urls, after_photo_urls, rating, status, image_type, gf_entry_id, source'
const LIST_REVIEW_COLS = 'review_required, approved_at, info_requested_at, resubmitted_at, not_approved_at'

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
 * One page of registrations. `period` picks the days they were sent (store
 * time; no period: every day): the list, its status counts and
 * `summary.received` follow it. The rest of the summary counts every
 * registration, and `toReviewElsewhere` counts the ones to review from
 * outside the dates. `elsewhere` counts the registrations that match the
 * same filters and search on other dates.
 */
export async function getRegistrations(opts: { status: StatusFilter; install: string; q?: string; page: number; period?: Period }) {
  const [every, reviewOn] = await Promise.all([allRegistrations(), reviewIsOn()])
  const today = dayKey(new Date())
  const oldest = every.reduce<string | null>((min, r) => (!min || r.created_at < min ? r.created_at : min), null)
  const firstDay = oldest ? dayKey(oldest) : null
  const window = windowFor(opts.period ?? { key: 'custom', to: today, sinceStart: true }, { today, firstDay })
  const inDates = (r: Registration) => !opts.period || inWindow(r.created_at, window)
  const rows = every.filter(inDates)
  const q = opts.q?.trim().toLowerCase().replace(/^#/, '')
  // Spacing and punctuation don't count, so "Aqua RV" finds "AquaRV" and "Aqua-RV".
  const squash = (v: string) => v.toLowerCase().replace(/[^a-z0-9@]/g, '')
  const qs = q ? squash(q) : ''
  const matches = (r: Registration) =>
    !q ||
    [r.name, r.email, r.phone, r.order_number?.replace(/^#/, ''), r.installer_name, r.installer_email, r.customer_details].some(
      (v) => !!v && (v.toLowerCase().includes(q) || (!!qs && squash(v).includes(qs))),
    )
  const searched = rows.filter(matches)
  const byInstall = (r: Registration) => opts.install === 'all' || (opts.install === 'contractor' ? r.install_type === 'contractor' : r.install_type !== 'contractor')
  const base = searched.filter(byInstall)
  const filtered = base.filter((r) => hasStatus(r, opts.status, reviewOn))
  const elsewhere = every.filter((r) => !inDates(r) && matches(r) && byInstall(r) && hasStatus(r, opts.status, reviewOn)).length
  const is = (r: Registration, ...statuses: string[]) => statuses.includes(statusOf(r, reviewOn))
  const rated = every.filter((r) => r.rating != null)

  return {
    reviewOn,
    rows: await withDetails(filtered.slice((opts.page - 1) * PAGE_SIZE, opts.page * PAGE_SIZE)),
    total: filtered.length,
    elsewhere,
    pages: Math.max(1, Math.ceil(filtered.length / PAGE_SIZE)),
    statusCounts: Object.fromEntries(STATUS_FILTERS.map((f) => [f.key, base.filter((r) => hasStatus(r, f.key, reviewOn)).length])) as Record<StatusFilter, number>,
    summary: {
      total: every.length,
      received: rows.length,
      // Waiting on us: To review and Resubmitted.
      toReview: every.filter((r) => is(r, ...WAITING_ON_US)).length,
      toReviewElsewhere: every.filter((r) => is(r, ...WAITING_ON_US) && !inDates(r)).length,
      // Waiting on the customer: we asked for more.
      needsInfo: every.filter((r) => is(r, 'flagged')).length,
      approved: every.filter((r) => is(r, 'approved')).length,
      notQualified: every.filter((r) => is(r, 'not_approved')).length,
      avgRating: rated.length ? rated.reduce((n, r) => n + (r.rating ?? 0), 0) / rated.length : null,
      contractorShare: every.length ? every.filter((r) => r.install_type === 'contractor').length / every.length : 0,
    },
    window,
    firstDay,
  }
}

export async function getClaims(): Promise<Claim[]> {
  const db = createAdminClient()
  return fetchAllRows<Claim>((from, to) => db
    .from('warranty_claims')
    .select('id, created_at, name, email, phone, order_number, failure_description, photo_urls, status, resolution_notes')
    .order('created_at', { ascending: false })
    .order('id')
    .range(from, to)
    .returns<Claim[]>(),
  )
}

export async function getTransfers(): Promise<Transfer[]> {
  const db = createAdminClient()
  return fetchAllRows<Transfer>((from, to) => db
    .from('warranty_transfers')
    .select('id, created_at, new_owner_name, new_owner_email, new_owner_phone, original_owner_email, order_number, transfer_notes, status')
    .order('created_at', { ascending: false })
    .order('id')
    .range(from, to)
    .returns<Transfer[]>(),
  )
}

/** Order (in the order history kept here) whose name matches a warranty's order number. */
export async function orderLinkFor(orderNumber: string | null): Promise<{ legacyId: string; name: string } | null> {
  const n = orderNumber?.trim().replace(/^#/, '')
  if (!n || !/^\d+$/.test(n)) return null
  const o = (await allOrders()).find((x) => x.name.replace(/^#/, '') === n)
  return o?.legacy_resource_id ? { legacyId: o.legacy_resource_id, name: o.name } : null
}

/**
 * The registration waiting on a reviewer (To review or Resubmitted, from every date) to open after
 * this one, oldest first: the one after it when it's waiting too, otherwise the oldest. Null when
 * nothing else waits. From the admin's minute-old copy, so one just decided elsewhere may still show.
 */
export async function nextToReview(id: string): Promise<string | null> {
  const [every, reviewOn] = await Promise.all([allRegistrations(), reviewIsOn()])
  const waiting = every
    .filter((r) => (WAITING_ON_US as string[]).includes(statusOf(r, reviewOn)))
    .sort((a, b) => (a.resubmitted_at ?? a.created_at).localeCompare(b.resubmitted_at ?? b.created_at) || a.id.localeCompare(b.id))
  const at = waiting.findIndex((r) => r.id === id)
  const next = (at >= 0 ? [...waiting.slice(at + 1), ...waiting.slice(0, at)] : waiting).find((r) => r.id !== id)
  return next?.id ?? null
}

/** Registrations waiting on a reviewer (To review and Resubmitted): the sidebar's number. */
export async function countWaitingReviews(): Promise<number> {
  const { count, error } = await createAdminClient().from('warranty_registrations').select('id', { count: 'exact', head: true }).in('status', WAITING_ON_US)
  if (error) return 0
  return count ?? 0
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
