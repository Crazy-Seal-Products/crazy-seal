// The warranty review (migration 060): the words and lists the admin, the contractor portal, the
// customer's pages and the emails share. Plain module: server and client components both use it.
//
// A registration's status is where it is in the review:
//   submitted    new, waiting for a reviewer             admin: Needs review     portal: Pending review
//   flagged      the reviewer asked for more             admin: Needs more info  portal: Needs more info
//   resubmitted  the customer added what was asked for  admin: Resubmitted      portal: Pending review
//   approved     approved; the certificate opens        admin: Approved         portal: Approved
// Registrations filed before the review began were counted approved by 060 (their certificate was
// emailed when they came in).

export const REVIEW_STATUSES = ['submitted', 'flagged', 'resubmitted', 'approved'] as const
export type ReviewStatus = (typeof REVIEW_STATUSES)[number]

/** What staff call each status. */
export const REVIEW_STATUS_LABEL: Record<ReviewStatus, string> = {
  submitted: 'Needs review',
  flagged: 'Needs more info',
  resubmitted: 'Resubmitted',
  approved: 'Approved',
}

/** Statuses a reviewer can approve from, or ask for more from. */
export const REVIEWABLE: ReviewStatus[] = ['submitted', 'resubmitted', 'flagged']
/** Statuses that are waiting on Crazy Seal (the admin's count and sidebar badge). */
export const WAITING_ON_US: ReviewStatus[] = ['submitted', 'resubmitted']

export function isReviewStatus(value: unknown): value is ReviewStatus {
  return typeof value === 'string' && (REVIEW_STATUSES as readonly string[]).includes(value)
}

/** The admin's label for any stored status (an old value shows as it was written). */
export function reviewStatusLabel(status: string | null | undefined): string {
  if (!status) return REVIEW_STATUS_LABEL.submitted
  return isReviewStatus(status) ? REVIEW_STATUS_LABEL[status] : status.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase())
}

/**
 * The review queue's tabs, in the order a reviewer works them: what's waiting on us first, oldest
 * first. Each is one status, except All.
 */
export const REVIEW_QUEUES = [
  { key: 'review', label: 'Needs review', status: 'submitted' as ReviewStatus | null },
  { key: 'info', label: 'Needs more info', status: 'flagged' as ReviewStatus | null },
  { key: 'resubmitted', label: 'Resubmitted', status: 'resubmitted' as ReviewStatus | null },
  { key: 'approved', label: 'Approved', status: 'approved' as ReviewStatus | null },
  { key: 'all', label: 'All', status: null as ReviewStatus | null },
] as const
export type ReviewQueue = (typeof REVIEW_QUEUES)[number]['key']

/** The queue a status sits in. */
export function queueOf(status: string | null | undefined): Exclude<ReviewQueue, 'all'> {
  if (status === 'flagged') return 'info'
  if (status === 'resubmitted') return 'resubmitted'
  if (status === 'approved') return 'approved'
  return 'review'
}

/**
 * What a reviewer can ask for. `ask` is the line the customer reads in the email and on the
 * add-photos page; `photos` says which photo box the page opens for it.
 */
export const INFO_ITEMS = [
  { key: 'before_photos', label: 'Before photos', ask: 'Clear before photos that show the whole roof before the work started', photos: 'before' },
  { key: 'after_photos', label: 'After photos', ask: 'Clear after photos that show the whole finished roof', photos: 'after' },
  { key: 'close_ups', label: 'More angles or close-ups', ask: 'More angles and close-ups: the edges, the seams, the vents, and anything that was repaired', photos: 'more' },
  { key: 'order_number', label: 'Order number', ask: 'The order number for the Crazy Seal products that were used', photos: null },
  { key: 'install_details', label: 'Install details', ask: 'Installation details: who did the work, and what was done', photos: null },
  { key: 'other', label: 'Other', ask: 'Something else: see the note from our team', photos: null },
] as const
export type InfoItem = (typeof INFO_ITEMS)[number]['key']

/** What a reviewer starts with ticked: the meeting's most common ask, clear before and after photos. */
export const DEFAULT_INFO_ITEMS: InfoItem[] = ['before_photos', 'after_photos']

export interface InfoRequest {
  items: InfoItem[]
  note: string | null
}

export function isInfoItem(value: unknown): value is InfoItem {
  return typeof value === 'string' && INFO_ITEMS.some((i) => i.key === value)
}

/** A stored request, read defensively (it's JSON from the database). */
export function readInfoRequest(value: unknown): InfoRequest | null {
  if (!value || typeof value !== 'object') return null
  const v = value as { items?: unknown; note?: unknown }
  const items = Array.isArray(v.items) ? v.items.filter(isInfoItem) : []
  const note = typeof v.note === 'string' && v.note.trim() ? v.note.trim() : null
  return items.length || note ? { items, note } : null
}

export function infoItem(key: InfoItem) {
  return INFO_ITEMS.find((i) => i.key === key)!
}

/** The longest note a reviewer can send with a request. */
export const INFO_NOTE_MAX = 1000
/** The longest internal note. */
export const STAFF_NOTE_MAX = 2000
