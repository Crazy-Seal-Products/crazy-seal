// What a warranty registration's status is called in the contractor portal,
// the same on the Warranties page, a job's page and a roof's page. Staff see
// the admin's own words (To review, Resubmitted…); a contractor sees what it
// means for them. The statuses are the warranty review's (migration 060,
// src/lib/warranty/review-shared.ts).
// Plain module: server and client components both use it.

export type RegistrationStatus = 'submitted' | 'resubmitted' | 'approved' | 'flagged' | 'not_approved'

export const REGISTRATION_STATUS_LABEL: Record<RegistrationStatus, string> = {
  submitted: 'Pending review',
  // The contractor or owner sent what was asked for: it's back with the reviewer.
  resubmitted: 'Pending review',
  approved: 'Approved',
  // The reviewer asked for more photos or details.
  flagged: 'Needs more info',
  // It doesn't qualify (a repair, a duplicate…). Crazy Seal's sales rep talks it through; the reason is staff only.
  not_approved: 'Doesn’t qualify',
}

/** The label for any registration status, with the stored word as a fallback. */
export function registrationStatusLabel(status: string | null | undefined): string {
  if (!status) return '—'
  return REGISTRATION_STATUS_LABEL[status as RegistrationStatus] ?? status.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase())
}

/** One plain note on the statuses, for a "?" beside them. */
export const REGISTRATION_STATUS_HELP = {
  what: 'Where this warranty stands with Crazy Seal’s warranty team.',
  points: [
    'Pending review: the team is reviewing it. Your customer gets their certificate by email once it’s approved.',
    'Needs more info: the team needs more photos or details. Tap “Add photos” to send them. Your customer got the same request by email.',
    'Approved: your customer has their certificate. Tap View to open it.',
    'Doesn’t qualify: the team found it doesn’t qualify for the 50 year warranty. Ask Crazy Seal through Crazy Curtis, in the menu, to find out more.',
  ],
} as const
