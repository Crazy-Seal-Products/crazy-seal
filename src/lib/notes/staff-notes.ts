import type { AdminSection } from '@/lib/portal/admin/sections'
import { createAdminClient } from '@/lib/supabase/admin'
import { isMissingTable } from '@/lib/portal/admin/permissions'
import type { LiveLogType, LiveRecordType } from '@/lib/agent/live/work'

/**
 * Staff notes (migration 068): the calls, notes and follow-ups staff log about
 * anything in the admin, mostly by telling Curtis Live. Server only. Notes are
 * for staff: never shown in the contractor portal or to customers.
 */

export interface StaffNote {
  id: string
  recordType: LiveRecordType
  recordId: string | null
  recordLabel: string
  kind: LiveLogType
  body: string
  followUpOn: string | null
  followUpDoneAt: string | null
  authorEmail: string
  authorName: string
  source: 'curtis_live' | 'admin'
  files: { kind: 'image' | 'pdf'; url: string; name: string }[]
  createdAt: string
}

type Row = {
  id: string
  record_type: LiveRecordType
  record_id: string | null
  record_label: string
  kind: LiveLogType
  body: string
  follow_up_on: string | null
  follow_up_done_at: string | null
  author_email: string
  author_name: string
  source: 'curtis_live' | 'admin'
  files: unknown
  created_at: string
}

const COLUMNS = 'id, record_type, record_id, record_label, kind, body, follow_up_on, follow_up_done_at, author_email, author_name, source, files, created_at'

function toNote(r: Row): StaffNote {
  return {
    id: r.id,
    recordType: r.record_type,
    recordId: r.record_id,
    recordLabel: r.record_label,
    kind: r.kind,
    body: r.body,
    followUpOn: r.follow_up_on,
    followUpDoneAt: r.follow_up_done_at,
    authorEmail: r.author_email,
    authorName: r.author_name,
    source: r.source,
    files: Array.isArray(r.files) ? (r.files as StaffNote['files']) : [],
    createdAt: r.created_at,
  }
}

export const NOTE_SECTIONS: Record<LiveRecordType, AdminSection | null> = {
  lead: 'leads',
  quote: 'quotes',
  customer: 'customers',
  contractor: 'contractors',
  order: 'orders',
  warranty: 'warranties',
  project: 'projects',
  other: null,
}

/** The admin page a note's record is on, or null (an "other" note, or a record with no page). */
export function recordHref(type: LiveRecordType, id: string | null, sections?: readonly AdminSection[]): string | null {
  const section = NOTE_SECTIONS[type]
  if (!id || (section && sections && !sections.includes(section))) return null
  const safe = encodeURIComponent(id)
  switch (type) {
    case 'lead':
      return `/portal/admin/leads/${safe}/`
    case 'quote':
      return `/portal/admin/quotes/${safe}/`
    case 'customer':
      return `/portal/admin/customers/${safe}/`
    case 'contractor':
      return `/portal/admin/dealers/contractors/${safe}/`
    case 'order':
      return `/portal/admin/orders/${safe}/`
    case 'warranty':
      return `/portal/admin/warranties/${safe}/`
    case 'project':
      return `/portal/admin/projects/${safe}/`
    default:
      return null
  }
}

export type NoteSave = { ok: true; note: StaffNote } | { ok: false; missing: boolean; error: string }

export async function logStaffNote(input: {
  recordType: LiveRecordType
  recordId: string | null
  recordLabel: string
  kind: LiveLogType
  body: string
  followUpOn: string | null
  author: { email: string; name: string }
  source: 'curtis_live' | 'admin'
  files?: StaffNote['files']
}): Promise<NoteSave> {
  const { data, error } = await createAdminClient()
    .from('staff_notes')
    .insert({
      record_type: input.recordType,
      record_id: input.recordId,
      record_label: input.recordLabel.slice(0, 200),
      kind: input.kind,
      body: input.body.slice(0, 4000),
      follow_up_on: input.followUpOn,
      author_email: input.author.email.toLowerCase(),
      author_name: input.author.name.slice(0, 120),
      source: input.source,
      files: (input.files ?? []).slice(0, 10),
    })
    .select(COLUMNS)
    .single<Row>()
  if (error) {
    if (isMissingTable(error)) return { ok: false, missing: true, error: 'Logging isn’t switched on yet (a database update is still to come).' }
    console.error('[staff notes] not saved', error.message)
    return { ok: false, missing: false, error: 'The note couldn’t be saved. Try again.' }
  }
  return { ok: true, note: toNote(data) }
}

/** Dashboard badge, independent of the number of notes shown in one list. */
export async function countOpenFollowUps(email: string): Promise<number> {
  const { count } = await createAdminClient().from('staff_notes')
    .select('id', { count: 'exact', head: true })
    .eq('author_email', email.toLowerCase())
    .not('follow_up_on', 'is', null)
    .is('follow_up_done_at', null)
  return count ?? 0
}

/** A person's open follow-ups: overdue and today first, then the coming days. Empty before 068. */
export async function openFollowUps(email: string, limit = 20, offset = 0): Promise<StaffNote[]> {
  const { data, error } = await createAdminClient()
    .from('staff_notes')
    .select(COLUMNS)
    .eq('author_email', email.toLowerCase())
    .not('follow_up_on', 'is', null)
    .is('follow_up_done_at', null)
    .order('follow_up_on', { ascending: true })
    .order('id')
    .range(offset, offset + limit - 1)
  if (error) {
    if (!isMissingTable(error)) console.error('[staff notes] follow-ups not read', error.message)
    return []
  }
  return ((data ?? []) as Row[]).map(toNote)
}

/** A person's own latest notes. */
export async function myRecentNotes(email: string, limit = 10): Promise<StaffNote[]> {
  const { data, error } = await createAdminClient().from('staff_notes').select(COLUMNS).eq('author_email', email.toLowerCase()).order('created_at', { ascending: false }).limit(limit)
  if (error) {
    if (!isMissingTable(error)) console.error('[staff notes] recent not read', error.message)
    return []
  }
  return ((data ?? []) as Row[]).map(toNote)
}

/** Everyone's notes about one record, newest first. */
export async function notesFor(type: LiveRecordType, id: string, limit = 50): Promise<StaffNote[]> {
  const { data, error } = await createAdminClient().from('staff_notes').select(COLUMNS).eq('record_type', type).eq('record_id', id).order('created_at', { ascending: false }).limit(limit)
  if (error) {
    if (!isMissingTable(error)) console.error('[staff notes] record notes not read', error.message)
    return []
  }
  return ((data ?? []) as Row[]).map(toNote)
}

/** Marks one of the person's own follow-ups done. False when it wasn't theirs, or was done already. */
export async function finishFollowUp(id: string, email: string): Promise<boolean> {
  const { data, error } = await createAdminClient()
    .from('staff_notes')
    .update({ follow_up_done_at: new Date().toISOString() })
    .eq('id', id)
    .eq('author_email', email.toLowerCase())
    .is('follow_up_done_at', null)
    .not('follow_up_on', 'is', null)
    .select('id')
  if (error) {
    console.error('[staff notes] follow-up not marked done', error.message)
    return false
  }
  return Boolean(data?.length)
}
