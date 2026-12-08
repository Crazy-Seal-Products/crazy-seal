/**
 * Staff tickets: the three types and the two urgencies the meeting asked for
 * (2026-12-08, 00:50 to 00:55), in words for the least technical person.
 * Plain module, so the browser's forms and the server agree.
 */

export const STAFF_TICKET_TYPES = [
  {
    key: 'bug',
    label: 'Bug',
    short: 'Bug',
    hint: 'Something is broken: an error, a wrong number, a button that does nothing.',
  },
  {
    key: 'staff_support',
    label: 'Something isn’t working for me',
    short: 'Support issue',
    hint: 'You’re stuck, can’t find something, or need a hand with a task.',
  },
  {
    key: 'feature_request',
    label: 'Feature request',
    short: 'Feature request',
    hint: 'An idea for something new, or a change that would make your day easier.',
  },
] as const
export type StaffTicketType = (typeof STAFF_TICKET_TYPES)[number]['key']

export const URGENCIES = [
  { key: 'urgent', label: 'Urgent', hint: 'It stops your work, or customers are affected now.', priority: 'high' },
  { key: 'wishlist', label: 'Wishlist', hint: 'It can wait. Nice to have.', priority: 'low' },
] as const
export type Urgency = (typeof URGENCIES)[number]['key']

export function isStaffTicketType(value: unknown): value is StaffTicketType {
  return STAFF_TICKET_TYPES.some((t) => t.key === value)
}

export function isUrgency(value: unknown): value is Urgency {
  return URGENCIES.some((u) => u.key === value)
}

export function priorityFor(urgency: Urgency): 'high' | 'low' {
  return URGENCIES.find((u) => u.key === urgency)!.priority
}

/** Urgent or Wishlist from a ticket's priority; older tickets at Normal have neither. */
export function urgencyOf(priority: string): Urgency | null {
  return priority === 'high' ? 'urgent' : priority === 'low' ? 'wishlist' : null
}

/**
 * A staff ticket's type. Before migration 059, bugs and support issues were
 * filed as Feedback with "[Bug]" or "[Support issue]" at the front of the
 * subject; the old feedback button's notes are plain Feedback.
 */
export function staffTypeOf(t: { kind: string; subject: string }): StaffTicketType | 'general_feedback' | null {
  if (isStaffTicketType(t.kind)) return t.kind
  if (t.kind !== 'general_feedback') return null
  if (t.subject.startsWith('[Bug]')) return 'bug'
  if (t.subject.startsWith('[Support issue]')) return 'staff_support'
  return 'general_feedback'
}

export function staffTypeLabel(type: StaffTicketType | 'general_feedback' | null): string {
  if (type === 'general_feedback') return 'Feedback'
  return STAFF_TICKET_TYPES.find((t) => t.key === type)?.short ?? 'Other'
}

/** The subject without the "[Bug] " a ticket got before migration 059. */
export function cleanSubject(subject: string): string {
  return subject.replace(/^\[(Bug|Support issue)\]\s*/, '')
}

/** What each status means to the person who filed the ticket. */
export const STATUS_FOR_FILER: Record<string, { label: string; hint: string }> = {
  new: { label: 'New', hint: 'We have it. Nobody has picked it up yet.' },
  triaged: { label: 'Seen', hint: 'A developer has read it and sorted it.' },
  in_progress: { label: 'In progress', hint: 'Someone is working on it.' },
  waiting: { label: 'Waiting on you', hint: 'We asked you something. Add a comment to answer.' },
  resolved: { label: 'Resolved', hint: 'Done. If it’s still not right, add a comment and it reopens.' },
  wont_fix: { label: 'Won’t fix', hint: 'We decided not to change this. The comments say why.' },
}

/** The path a ticket takes, for the progress line on its page. */
export const STATUS_STEPS = ['new', 'in_progress', 'resolved'] as const

/** Attachment limits, shared by the recorder in the browser and the upload route. */
export const MAX_SCREENSHOT_BYTES = 15 * 1024 * 1024
export const MAX_VIDEO_BYTES = 250 * 1024 * 1024
export const MAX_VIDEO_SECONDS = 180
/** The most screenshots and videos one ticket takes. */
export const MAX_ATTACHMENTS = 6
