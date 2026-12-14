/**
 * Warranty registration values that aren't server-only, so the photo viewer
 * (a client component) and the server share them.
 *
 * IMAGE_TYPES and REVIEWS_FOR_MARKETING are the old Zoho CRM picklists
 * (Contacts' Image_Type and Reviews_for_Marketing), still stored on each
 * registration and still read by the Zoho sync. Staff no longer sort
 * registrations for marketing (the user's call, 2026-12-13): a registration
 * is approved, asked for more, or doesn't qualify (2026-12-14), and its job
 * type is worked out (jobTypeOf).
 */

/**
 * A registration's review status (migration 060; src/lib/warranty/review-shared.ts says what each
 * means), with what staff call it, in the order a reviewer works them. "flagged" is the stored word
 * for Needs more info (the reviewer asked the customer for more); Doesn't qualify is "not_approved",
 * with its reason in a staff note.
 */
export const REGISTRATION_STATUSES = [
  { key: 'submitted', label: 'To review' },
  { key: 'flagged', label: 'Needs more info' },
  { key: 'resubmitted', label: 'Resubmitted' },
  { key: 'approved', label: 'Approved' },
  { key: 'not_approved', label: 'Doesn’t qualify' },
] as const

export const IMAGE_TYPES = [
  'RV',
  'Commercial',
  'Residential',
  'Manufacturing',
  'Non-RV',
] as const

export const REVIEWS_FOR_MARKETING = [
  'Use For Marketing/Website',
  'Good Photos & Review',
  'Good Photos',
  'Good Review',
  'Reviewed',
  'Repairs/Non Warranty',
] as const

export type ImageType = (typeof IMAGE_TYPES)[number]
export type ReviewsForMarketing = (typeof REVIEWS_FOR_MARKETING)[number]

export function normalizeZohoPicklist(value: string | null | undefined): string | null {
  if (!value) return null
  const trimmed = value.trim()
  if (!trimmed || trimmed === '-None-') return null
  return trimmed
}

/**
 * The kind of job a registration is for, from what we already know, so
 * nobody has to pick it: the image type on the record when there is one (set
 * in the old Zoho CRM, or by staff before 2026-12-13), otherwise the form's
 * project type. "RV Roof" is RV; "Other" is Commercial when they gave a
 * business name and Non-RV when they didn't. Null when nothing says (most
 * WordPress imports with no Zoho type).
 */
export function jobTypeOf(r: { image_type?: string | null; customer_details?: string | null }): string | null {
  const saved = normalizeZohoPicklist(r.image_type)
  if (saved) return saved
  const lines = (r.customer_details ?? '').split('\n').map((l) => l.trim()).filter(Boolean)
  const project = lines.find((l) => /^project type:/i.test(l))?.replace(/^project type:\s*/i, '').toLowerCase()
  if (!project) return null
  if (project.startsWith('rv')) return 'RV'
  const business = lines.some((l) => !/^(project type|square footage):/i.test(l))
  return business ? 'Commercial' : 'Non-RV'
}
