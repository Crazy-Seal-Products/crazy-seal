import { recentErrors, type RecentError } from '@/lib/ops/errors'
import { runHealthChecks, type HealthReport } from '@/lib/ops/health'
import { createAdminClient } from '@/lib/supabase/admin'

/**
 * What the admin's Deliveries page shows: the emails, Zoho pushes and Meta
 * events that didn't go (src/lib/outbox), site leads that aren't in Zoho,
 * the errors the site threw in the last day (src/lib/ops/errors), and the
 * health check (src/lib/ops/health). Each part loads on its own, so a table
 * whose migration isn't applied yet shows as "not available" rather than
 * breaking the page.
 */

export interface DeliveryRow {
  id: string
  kind: 'email' | 'zoho_lead' | 'meta_event'
  topic: string
  status: 'pending' | 'sending' | 'dead'
  attempts: number
  maxAttempts: number
  createdAt: string
  nextAttemptAt: string
  lastError: string | null
  /** Who it was for: an email's recipient, a lead's email. Never the message itself. */
  to: string | null
  subject: { table: string; id: string } | null
}

export interface MissingLead {
  id: string
  name: string
  email: string
  createdAt: string
  error: string | null
}

export const TOPIC_LABEL: Record<string, string> = {
  'lead.notification': 'New lead email to staff',
  'lead.auto_reply': 'Auto-reply to the customer',
  'lead.zoho': 'Lead to Zoho CRM',
  'lead.meta': 'Lead event to Meta',
  'lead.rep_alert': 'New-lead alert to a sales rep',
  'lead.assigned': 'Lead assigned email to a sales rep',
  'quote.buyer': 'Quote link to the buyer',
  'quote.staff': 'New quote email to staff',
  'quote.zoho': 'Quote lead to Zoho CRM',
  'warranty.notification': 'Warranty form email to staff',
  'warranty.confirmation': 'Warranty confirmation to the customer',
  'warranty.installer_copy': 'Warranty copy to the installer',
  'warranty.auto_reply': 'Warranty reply to the customer',
  'warranty.certificate_link': 'Certificate link to the customer',
}

/** Where in the admin the thing a delivery belongs to can be opened. */
export function subjectHref(subject: DeliveryRow['subject']): string | null {
  if (!subject) return null
  if (subject.table === 'leads') return `/portal/admin/leads/${subject.id}/`
  if (subject.table === 'warranty_registrations') return `/portal/admin/warranties/${subject.id}/`
  if (subject.table === 'quotes') return `/portal/admin/quotes/${subject.id}/`
  return null
}

interface OutboxRecord {
  id: string
  kind: DeliveryRow['kind']
  topic: string
  status: DeliveryRow['status']
  attempts: number
  max_attempts: number
  created_at: string
  next_attempt_at: string
  last_error: string | null
  subject_table: string | null
  subject_id: string | null
  to: string | string[] | null
  lead_email: string | null
}

async function deliveries(): Promise<{ failed: DeliveryRow[]; waiting: DeliveryRow[] } | null> {
  const { data, error } = await createAdminClient()
    .from('outbox')
    // The recipient only (payload->>to), not the email's body.
    .select('id, kind, topic, status, attempts, max_attempts, created_at, next_attempt_at, last_error, subject_table, subject_id, to:payload->to, lead_email:payload->lead->>Email')
    .in('status', ['dead', 'pending', 'sending'])
    .order('created_at', { ascending: false })
    .limit(200)
  if (error) return null
  const rows = ((data ?? []) as unknown as OutboxRecord[]).map(
    (r): DeliveryRow => ({
      id: r.id,
      kind: r.kind,
      topic: r.topic,
      status: r.status,
      attempts: r.attempts,
      maxAttempts: r.max_attempts,
      createdAt: r.created_at,
      nextAttemptAt: r.next_attempt_at,
      lastError: r.last_error,
      to: (Array.isArray(r.to) ? r.to.join(', ') : r.to) || r.lead_email || null,
      subject: r.subject_table && r.subject_id ? { table: r.subject_table, id: r.subject_id } : null,
    }),
  )
  return { failed: rows.filter((r) => r.status === 'dead'), waiting: rows.filter((r) => r.status !== 'dead') }
}

async function leadsMissingFromZoho(days: number): Promise<MissingLead[] | null> {
  const run = (columns: string) =>
    createAdminClient()
      .from('leads')
      .select(columns)
      .is('zoho_lead_id', null)
      .is('contractor_id', null)
      .gte('created_at', new Date(Date.now() - days * 86_400_000).toISOString())
      .order('created_at', { ascending: false })
      .limit(100)
  let { data, error } = await run('id, name, email, created_at, zoho_sync_error')
  // zoho_sync_error arrives with migration 039.
  if (error) ({ data, error } = await run('id, name, email, created_at'))
  if (error) return null
  return ((data ?? []) as unknown as { id: string; name: string; email: string; created_at: string; zoho_sync_error?: string | null }[]).map((r) => ({
    id: r.id,
    name: r.name,
    email: r.email,
    createdAt: r.created_at,
    error: r.zoho_sync_error ?? null,
  }))
}

export interface DeliveriesData {
  /** Null when the outbox table can't be read (migration 039 not applied). */
  outbox: { failed: DeliveryRow[]; waiting: DeliveryRow[] } | null
  missingLeads: MissingLead[] | null
  /** Null when the error table can't be read (migration 041 not applied). */
  errors: RecentError[] | null
  health: HealthReport
  zohoDays: number
}

export const ZOHO_LOOKBACK_DAYS = 14

export async function getDeliveries(): Promise<DeliveriesData> {
  const [outbox, missingLeads, errors, health] = await Promise.all([
    deliveries().catch(() => null),
    leadsMissingFromZoho(ZOHO_LOOKBACK_DAYS).catch(() => null),
    recentErrors(new Date(Date.now() - 86_400_000).toISOString(), 50).catch(() => null),
    runHealthChecks(),
  ])
  return { outbox, missingLeads, errors, health, zohoDays: ZOHO_LOOKBACK_DAYS }
}
