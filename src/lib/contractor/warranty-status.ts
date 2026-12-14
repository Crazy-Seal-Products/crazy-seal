// What a warranty registration's status is called in the contractor portal,
// the same on the Warranties page, a job's page and a roof's page. Staff see
// the admin's own words ("Flagged"); a contractor sees what it means for them.
// Plain module: server and client components both use it.

export type RegistrationStatus = 'submitted' | 'approved' | 'flagged'

export const REGISTRATION_STATUS_LABEL: Record<RegistrationStatus, string> = {
  submitted: 'Waiting for review',
  approved: 'Approved',
  // Staff flag a registration when something is wrong with it (for example, the job was a repair, not warranty work).
  flagged: 'Needs attention',
}

/** The label for any registration status, with the stored word as a fallback. */
export function registrationStatusLabel(status: string | null | undefined): string {
  if (!status) return '—'
  return REGISTRATION_STATUS_LABEL[status as RegistrationStatus] ?? status.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase())
}

/** One plain note on the three statuses, for a "?" beside them. */
export const REGISTRATION_STATUS_HELP = {
  what: 'Where this warranty sign-up stands with Crazy Seal.',
  points: [
    'Waiting for review: Crazy Seal hasn’t checked it yet.',
    'Approved: Crazy Seal checked it and accepted it.',
    'Needs attention: Crazy Seal found a problem with it. Ask Crazy Seal through Crazy Curtis, in the menu, to find out what.',
  ],
} as const
