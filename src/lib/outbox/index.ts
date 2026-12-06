import { randomUUID } from 'node:crypto'
import { createAdminClient } from '@/lib/supabase/admin'
import { sendEmail, UndeliverableEmailError, type EmailMessage } from '@/lib/email/gmail'
import { sendMetaCapiEvent, type MetaCapiEvent } from '@/lib/tracking/meta-capi'
import { addZohoLeadNote, createZohoLead, type ZohoLeadData } from '@/lib/zoho/client'

/**
 * The outbox: emails, Zoho CRM pushes and Meta conversion events that are
 * retried until they go (table and claim function in
 * supabase/migrations/039_outbox.sql).
 *
 * A form's route does three things in order:
 *   1. saves the lead or warranty,
 *   2. `await queue(jobs)`: one outbox row per thing to deliver, written
 *      before the response, so nothing depends on what happens next,
 *   3. `after(() => flush(queued))`: tries each once, right away.
 * Anything that fails, or was cut off because the server stopped, is tried
 * again by /api/cron/outbox/ with a growing wait (1 minute, 5, 15, an hour…
 * up to a day) and marked dead after max_attempts, where staff see it on the
 * admin's Integrations page and can send it again.
 *
 * A row is delivered only by the caller that claims it (outbox_claim marks it
 * 'sending' in one statement), so the request and the cron never both send
 * it. Delivery is at-least-once: a server that stops after Gmail accepted a
 * message but before the row was marked sent will send that message again
 * when the lock runs out. That is rare, and a second copy beats none.
 *
 * If the outbox table can't be written (the migration isn't applied yet, or
 * the database is down), flush() delivers the jobs directly, once, as the
 * app did before, and says so in the log. A lead is never lost to the queue.
 */

export interface OutboxSubject {
  table: 'leads' | 'warranty_registrations' | 'warranty_claims' | 'warranty_transfers' | 'quotes'
  id: string
}

interface JobBase {
  /** What it is for: 'lead.notification', 'warranty.confirmation'… Shown in the admin. */
  topic: string
  /** The same key is never queued twice (a double submit, a retried request). */
  dedupeKey?: string
  subject?: OutboxSubject
  maxAttempts?: number
}

export interface ZohoLeadJobPayload {
  /** The leads row to stamp with the Zoho id. */
  leadId: string
  lead: ZohoLeadData
  /** For a repeat enquiry: the note added to the lead Zoho already has. */
  noteTitle?: string
}

export type OutboxJob =
  | (JobBase & { kind: 'email'; payload: EmailMessage })
  | (JobBase & { kind: 'zoho_lead'; payload: ZohoLeadJobPayload })
  | (JobBase & { kind: 'meta_event'; payload: MetaCapiEvent })

export interface OutboxRow {
  id: string
  kind: OutboxJob['kind']
  topic: string
  dedupe_key: string | null
  payload: unknown
  subject_table: string | null
  subject_id: string | null
  status: 'pending' | 'sending' | 'sent' | 'dead' | 'dismissed'
  attempts: number
  max_attempts: number
  next_attempt_at: string
  locked_until: string | null
  last_error: string | null
  result: Record<string, unknown> | null
  created_at: string
  updated_at: string
  sent_at: string | null
  /** This claim of the row (039): the result is recorded only while it still matches. */
  claim_token?: string | null
}

/** A failure that trying again can't fix (a bad address, data Zoho refuses). The row goes straight to dead. */
export class PermanentDeliveryError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PermanentDeliveryError'
  }
}

/** Minutes to wait before attempt n+1, after attempt n failed. The last value repeats. */
const RETRY_MINUTES = [1, 5, 15, 60, 180, 360, 720, 1440]

export function retryDelayMs(attemptsSoFar: number): number {
  return RETRY_MINUTES[Math.min(Math.max(attemptsSoFar, 1), RETRY_MINUTES.length) - 1] * 60_000
}

// ─── Delivering one job ───

type Delivered = Record<string, unknown>

async function deliverEmail(message: EmailMessage, rowId?: string): Promise<Delivered> {
  try {
    const sent = await sendEmail(message, rowId ? { messageId: `<outbox-${rowId}@crazyseal.com>` } : {})
    return { messageId: (sent as { messageId?: string } | undefined)?.messageId ?? null }
  } catch (err) {
    if (err instanceof UndeliverableEmailError) throw new PermanentDeliveryError(err.message)
    throw err
  }
}

/**
 * Writes what happened in Zoho onto the lead. `zoho_sync_error` arrives with
 * migration 039: until it is applied the rest is still written (the Zoho id,
 * as before), instead of the whole update being refused over the one column.
 */
async function stampLead(leadId: string, values: { zoho_lead_id?: string; zoho_synced_at?: string; zoho_sync_error: string | null }): Promise<string | null> {
  const db = createAdminClient()
  let { error } = await db.from('leads').update(values).eq('id', leadId)
  if (error && (error.code === 'PGRST204' || error.code === '42703')) {
    const rest: Record<string, unknown> = { ...values }
    delete rest.zoho_sync_error
    if (!Object.keys(rest).length) return null
    ;({ error } = await db.from('leads').update(rest).eq('id', leadId))
  }
  return error ? error.message : null
}

async function deliverZohoLead(payload: ZohoLeadJobPayload): Promise<Delivered> {
  const result = await createZohoLead(payload.lead)
  if (!result.ok) {
    await stampLead(payload.leadId, { zoho_sync_error: result.error.slice(0, 500) })
    if (!result.retryable) throw new PermanentDeliveryError(result.error)
    throw new Error(result.error)
  }

  // A repeat enquiry: Zoho keeps one lead per email. Link ours to it and add the new enquiry as a
  // note, rather than overwrite the lead's status and owner.
  let noteError: string | null = null
  if (result.duplicate) {
    const note = await addZohoLeadNote(
      result.id,
      payload.noteTitle || 'New enquiry from crazyseal.com',
      [
        payload.lead.Lead_Source ? `Source: ${payload.lead.Lead_Source}` : null,
        payload.lead.Phone ? `Phone: ${payload.lead.Phone}` : null,
        [payload.lead.Street, payload.lead.City, payload.lead.State, payload.lead.Zip_Code].filter(Boolean).join(', ') || null,
        payload.lead.Lead_Form_Comments || null,
        payload.lead.Photo_URLS ? `Photos:\n${payload.lead.Photo_URLS}` : null,
      ]
        .filter(Boolean)
        .join('\n'),
    )
    if (!note.ok) noteError = note.error ?? 'unknown error'
    // Zoho down or busy: keep the link, and try the note again with the job (creating the lead
    // again just finds the same lead). A refusal is recorded on the lead instead: it won't pass.
    if (!note.ok && note.retryable) {
      await stampLead(payload.leadId, {
        zoho_lead_id: result.id,
        zoho_synced_at: new Date().toISOString(),
        zoho_sync_error: `Linked to the lead Zoho already had; the note about this enquiry is waiting to be added: ${noteError}`.slice(0, 500),
      })
      throw new Error(`Zoho note not added yet: ${noteError}`)
    }
  }

  const stampError = await stampLead(payload.leadId, {
    zoho_lead_id: result.id,
    zoho_synced_at: new Date().toISOString(),
    zoho_sync_error: noteError ? `Linked to the lead Zoho already had, but the note about this enquiry was not added: ${noteError}`.slice(0, 500) : null,
  })
  // The lead is in Zoho; failing to stamp our row must not send it again.
  if (stampError) console.error('[outbox] could not stamp the Zoho id on lead', payload.leadId, stampError)
  return { zohoLeadId: result.id, duplicate: result.duplicate, ...(noteError ? { noteError } : {}) }
}

async function deliverMetaEvent(event: MetaCapiEvent): Promise<Delivered> {
  const result = await sendMetaCapiEvent(event)
  if (result.ok) return { status: result.status ?? null }
  if (result.skipped) return { skipped: 'Meta Conversions API is not configured' }
  // Meta refused the event itself (4xx): the same event will be refused again.
  if (result.status && result.status >= 400 && result.status < 500 && result.status !== 429) {
    throw new PermanentDeliveryError(`Meta refused the event (${result.status}): ${String(result.error ?? '').slice(0, 200)}`)
  }
  throw new Error(`Meta event failed: ${String(result.error ?? result.status ?? 'unknown').slice(0, 200)}`)
}

function deliverJob(kind: OutboxJob['kind'], payload: unknown, rowId?: string): Promise<Delivered> {
  if (kind === 'email') return deliverEmail(payload as EmailMessage, rowId)
  if (kind === 'zoho_lead') return deliverZohoLead(payload as ZohoLeadJobPayload)
  if (kind === 'meta_event') return deliverMetaEvent(payload as MetaCapiEvent)
  return Promise.reject(new PermanentDeliveryError(`Unknown outbox kind: ${String(kind)}`))
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 1000)

// ─── Queueing ───

export type Queued = { queued: true; ids: string[] } | { queued: false; jobs: OutboxJob[] }

/** An outbox row for a job (also what the SQL functions that queue with a change take). */
export function toRow(job: OutboxJob) {
  return {
    kind: job.kind,
    topic: job.topic,
    dedupe_key: job.dedupeKey ?? null,
    payload: job.payload,
    subject_table: job.subject?.table ?? null,
    subject_id: job.subject?.id ?? null,
    max_attempts: job.maxAttempts ?? 10,
  }
}

/**
 * Writes one outbox row per job. Call it before answering the request. A job
 * whose dedupeKey is already queued is skipped. When the table can't be
 * written the jobs come back as they are, for flush() to deliver directly.
 */
export async function queue(jobs: OutboxJob[]): Promise<Queued> {
  if (!jobs.length) return { queued: true, ids: [] }
  try {
    const db = createAdminClient()
    const rows = jobs.map(toRow)
    const { data, error } = await db.from('outbox').upsert(rows, { onConflict: 'dedupe_key', ignoreDuplicates: true }).select('id')
    if (error) throw new Error(error.message)
    return { queued: true, ids: ((data ?? []) as { id: string }[]).map((r) => r.id) }
  } catch (err) {
    console.error(`[outbox] queue unavailable, delivering ${jobs.length} job(s) directly instead: ${errorText(err)}`)
    return { queued: false, jobs }
  }
}

export interface DeliveryRun {
  sent: number
  retrying: number
  dead: number
  /** Set when the rows could not even be claimed: the run did nothing, and that is a failure. */
  error?: string
}

/** A claimed row is not started with less than this left on its lock: it is left for the next run. */
const LEASE_MARGIN_MS = 60_000

/**
 * Claims rows that are due and delivers them. With `ids`, only those rows (a
 * request delivering what it just queued); without, the oldest due rows up to
 * `limit` (the cron). Never throws: a failure is recorded on its row.
 */
export async function deliverDue({ ids, limit = 25 }: { ids?: string[]; limit?: number } = {}): Promise<DeliveryRun> {
  const run: DeliveryRun = { sent: 0, retrying: 0, dead: 0 }
  if (ids && !ids.length) return run
  const db = createAdminClient()
  let rows: OutboxRow[]
  try {
    const { data, error } = await db.rpc('outbox_claim', { p_ids: ids ?? null, p_limit: limit, p_lock_seconds: 300 })
    // Before migration 039 there is no outbox, so nothing is waiting: an empty run, not a failure.
    if (error && ['PGRST202', 'PGRST205', '42883', '42P01'].includes(error.code ?? '')) return run
    if (error) throw new Error(error.message)
    rows = (data ?? []) as OutboxRow[]
  } catch (err) {
    console.error(`[outbox] could not claim rows: ${errorText(err)}`)
    return { ...run, error: errorText(err) }
  }

  // Only the claim this run holds may record a result (a run whose lock ran out was taken over).
  const mine = (row: OutboxRow) => {
    const q = db.from('outbox')
    return { update: (values: Record<string, unknown>) => (row.claim_token ? q.update(values).eq('id', row.id).eq('claim_token', row.claim_token) : q.update(values).eq('id', row.id)).select('id') }
  }

  for (const claimed of rows) {
    // Too little of its lock left to start safely: another run may take it over mid-send. Left for
    // the lock to run out and a later run to claim (not counted: it was never started).
    if (claimed.locked_until && Date.parse(claimed.locked_until) - Date.now() < LEASE_MARGIN_MS) continue
    // Starting it counts the attempt (claiming a batch doesn't), under this run's claim.
    const row = { ...claimed, attempts: claimed.attempts + 1 }
    const { data: begun, error: beginError } = await mine(claimed).update({ attempts: row.attempts, updated_at: new Date().toISOString() })
    if (beginError || !begun?.length) continue
    const now = new Date().toISOString()
    try {
      const result = await deliverJob(row.kind, row.payload, row.id)
      run.sent++
      const { data: marked, error } = await mine(row).update({ status: 'sent', sent_at: now, updated_at: now, locked_until: null, last_error: null, result })
      if (error) console.error(`[outbox] ${row.topic} ${row.id} was delivered but could not be marked sent: ${error.message}`)
      else if (!marked?.length) console.error(`[outbox] ${row.topic} ${row.id} was delivered after another run took it over`)
    } catch (err) {
      const dead = err instanceof PermanentDeliveryError || row.attempts >= row.max_attempts
      if (dead) run.dead++
      else run.retrying++
      console.error(`[outbox] ${row.topic} ${row.id} attempt ${row.attempts} failed${dead ? ' and will not be retried' : ''}: ${errorText(err)}`)
      const { error } = await mine(row).update({
        status: dead ? 'dead' : 'pending',
        next_attempt_at: new Date(Date.now() + retryDelayMs(row.attempts)).toISOString(),
        locked_until: null,
        last_error: errorText(err),
        updated_at: now,
      })
      if (error) console.error(`[outbox] could not record the failure on ${row.id}: ${error.message}`)
    }
  }
  return run
}

/**
 * After the response: delivers what queue() wrote, then a few older rows that
 * are due, so retries move along with ordinary traffic as well as the cron.
 * If the queue wasn't available, delivers the jobs directly, once each.
 */
export async function flush(queued: Queued): Promise<void> {
  if (!queued.queued) {
    const results = await Promise.allSettled(queued.jobs.map((job) => deliverJob(job.kind, job.payload)))
    results.forEach((r, i) => {
      if (r.status === 'rejected') console.error(`[outbox] direct delivery of ${queued.jobs[i].topic} failed and is not queued for retry: ${errorText(r.reason)}`)
    })
    return
  }
  await deliverDue({ ids: queued.ids })
  await deliverDue({ limit: 5 })
}

// ─── A submission and its deliveries, together ───

export type SubmissionTable = 'leads' | 'warranty_registrations' | 'warranty_claims' | 'warranty_transfers'

/**
 * Saves a form's row and queues its deliveries in one transaction
 * (insert_with_outbox, migration 039), so a submission that was saved always
 * has its emails and CRM push queued, even if the server stops right after.
 * The row's id is chosen here, so `jobsFor(id)` can name it. Before the
 * function exists: the row, then the jobs, as two writes (as before). Returns
 * the saved row and what was queued, or the database's error (nothing saved).
 */
export async function saveWithJobs<T extends Record<string, unknown> = Record<string, unknown>>(
  table: SubmissionTable,
  row: Record<string, unknown>,
  jobsFor: (id: string) => OutboxJob[],
): Promise<{ saved: T & { id: string }; queued: Queued; error?: undefined } | { error: { code?: string; message: string }; saved?: undefined; queued?: undefined }> {
  const db = createAdminClient()
  const id = typeof row.id === 'string' ? row.id : randomUUID()
  const full = { ...row, id }
  const jobs = jobsFor(id)
  const { data, error } = await db.rpc('insert_with_outbox', { p_table: table, p_row: full, p_jobs: jobs.map(toRow) })
  if (!error) {
    const answer = data as { row: T & { id: string }; outbox_ids: string[] }
    return { saved: answer.row, queued: { queued: true, ids: answer.outbox_ids ?? [] } }
  }
  if (!['PGRST202', '42883'].includes(error.code ?? '')) return { error }
  // Before migration 039: the row, then the jobs.
  const inserted = await db.from(table).insert(full).select().single()
  if (inserted.error || !inserted.data) return { error: inserted.error ?? { message: 'not saved' } }
  return { saved: inserted.data as T & { id: string }, queued: await queue(jobs) }
}

// ─── For the admin and the health check ───

export interface OutboxHealth {
  /** False when the table can't be read (the migration isn't applied, or the database is down). */
  available: boolean
  pending: number
  dead: number
  /** Age in minutes of the oldest row still waiting, or null. */
  oldestPendingMinutes: number | null
  error?: string
}

export async function outboxHealth(): Promise<OutboxHealth> {
  try {
    const db = createAdminClient()
    const [pending, dead, oldest] = await Promise.all([
      db.from('outbox').select('id', { count: 'exact', head: true }).in('status', ['pending', 'sending']),
      db.from('outbox').select('id', { count: 'exact', head: true }).eq('status', 'dead'),
      db.from('outbox').select('created_at').in('status', ['pending', 'sending']).order('created_at', { ascending: true }).limit(1),
    ])
    const failure = pending.error || dead.error || oldest.error
    if (failure) throw new Error(failure.message)
    const first = (oldest.data as { created_at: string }[] | null)?.[0]?.created_at
    return {
      available: true,
      pending: pending.count ?? 0,
      dead: dead.count ?? 0,
      oldestPendingMinutes: first ? Math.max(0, Math.round((Date.now() - new Date(first).getTime()) / 60_000)) : null,
    }
  } catch (err) {
    return { available: false, pending: 0, dead: 0, oldestPendingMinutes: null, error: errorText(err) }
  }
}

/** Marks dead rows as needing no further try (Dismiss in the admin), with who decided. Returns how many. */
export async function dismiss(ids: string[], by: string): Promise<number> {
  if (!ids.length) return 0
  const now = new Date().toISOString()
  const { data, error } = await createAdminClient()
    .from('outbox')
    .update({ status: 'dismissed', locked_until: null, updated_at: now, result: { dismissed_by: by, dismissed_at: now } })
    .in('id', ids)
    .eq('status', 'dead')
    .select('id')
  if (error) throw new Error(`outbox: ${error.message}`)
  return (data ?? []).length
}

/** Puts dead or waiting rows back at the front of the queue with a fresh set of attempts (Send again in the admin). */
export async function requeue(ids: string[]): Promise<number> {
  if (!ids.length) return 0
  const now = new Date().toISOString()
  const { data, error } = await createAdminClient()
    .from('outbox')
    .update({ status: 'pending', attempts: 0, next_attempt_at: now, locked_until: null, updated_at: now })
    .in('id', ids)
    .in('status', ['dead', 'pending'])
    .select('id')
  if (error) throw new Error(`outbox: ${error.message}`)
  return (data ?? []).length
}
