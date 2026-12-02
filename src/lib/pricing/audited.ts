import { createAdminClient } from '@/lib/supabase/admin'
import type { PricingLogSubject } from './types'

/**
 * Saves a pricing change and its line in the change log (Admin → Pricing →
 * Change log) together (pricing_change, migration 048):
 *   - only the columns in `patch` are written,
 *   - only while the row still has the values in `expected` (what the editor
 *     read), so a save can't put back what someone else changed meanwhile,
 *   - and the log line is written in the same transaction, so a saved change
 *     always has one.
 * Returns 'saved', 'conflict' (the row changed since it was read; nothing was
 * written) or 'error'. Before 048 is applied: the same update and check, then
 * the log line, as two writes.
 */
export async function savePricingChange(change: {
  table: 'contractors' | 'pricing_settings'
  id: string | true
  patch: Record<string, unknown>
  expected?: Record<string, unknown>
  log: { actor_email: string; actor_name: string | null; subject: PricingLogSubject; subject_id: string | null; summary: string; changes: Record<string, [unknown, unknown]> | null }
}): Promise<'saved' | 'conflict' | 'error'> {
  const db = createAdminClient()
  const log = { ...change.log, summary: change.log.summary.slice(0, 500), changes: change.log.changes && Object.keys(change.log.changes).length ? change.log.changes : null }
  const call = (subject: PricingLogSubject) =>
    db.rpc('pricing_change', { p_table: change.table, p_id: String(change.id), p_patch: change.patch, p_expected: change.expected ?? {}, p_log: { ...log, subject } })

  let { data, error } = await call(log.subject)
  // Before 043 the log takes only its three original subjects: file it under 'tier' rather than lose it.
  if (error?.code === '23514' && log.subject === 'contractor') ({ data, error } = await call('tier'))
  if (!error) return data === true ? 'saved' : 'conflict'
  if (!['PGRST202', '42883'].includes(error.code ?? '')) {
    console.error('[pricing_change]', error.message)
    return 'error'
  }

  // Before 048: the same conditional update, then the log line.
  let query = db.from(change.table).update(change.patch).eq('id', change.id)
  for (const [key, value] of Object.entries(change.expected ?? {})) query = value === null ? query.is(key, null) : query.eq(key, value as string)
  const { data: rows, error: updateError } = await query.select('id')
  if (updateError) {
    console.error('[pricing_change] update', updateError.message)
    return 'error'
  }
  if (!rows?.length) return 'conflict'
  let { error: logError } = await db.from('pricing_log').insert(log)
  if (logError?.code === '23514') ({ error: logError } = await db.from('pricing_log').insert({ ...log, subject: 'tier' }))
  if (logError) console.error('[pricing_log] change saved but not logged', logError.message)
  return 'saved'
}
