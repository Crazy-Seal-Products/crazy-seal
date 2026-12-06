import { createAdminClient } from '@/lib/supabase/admin'

/**
 * Daily housekeeping (called by /api/cron/maintenance/): removes rows that
 * have served their purpose and only take up space or hold stale secrets.
 * Each step is independent; one failing is logged and the rest still run. A
 * step whose table or function isn't in the database yet (its migration
 * hasn't been applied) is reported as that, not as a failure.
 *
 * - Rate-limit windows older than two days (rate_limits_prune).
 * - Delivered outbox rows older than 30 days (outbox_prune). They hold a copy
 *   of the email that was sent.
 * - Error reports older than 30 days (error_events_prune).
 * - Pro Hub sessions past their expiry.
 * - Pro Hub sign-in and reset links, and staff set-password links, a week
 *   past their expiry (kept that long so "that link was already used" can
 *   still be told apart from "that link never existed" when debugging).
 *
 * Visitor tracking rows (visitors, sessions, page_views) are not touched:
 * how long to keep them is a business decision, since the marketing report
 * reads them.
 */
export async function runMaintenance(): Promise<Record<string, number | string>> {
  const db = createAdminClient()
  const report: Record<string, number | string> = {}
  const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString()
  const now = new Date().toISOString()

  // A step answers with how many rows it removed, or a "skipped: …" line when it had nothing to work on.
  const step = async (name: string, work: () => Promise<number | string>) => {
    try {
      report[name] = await work()
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      console.error(`[maintenance] ${name} failed: ${message}`)
      report[name] = `failed: ${message.slice(0, 200)}`
    }
  }
  // PGRST202 / 42883: no such function. PGRST205 / 42P01: no such table.
  const notThereYet = (error: { code?: string }) => ['PGRST202', '42883', 'PGRST205', '42P01'].includes(error.code ?? '')
  const rpc = async (fn: string, migration: string) => {
    const { data, error } = await db.rpc(fn)
    if (error && notThereYet(error)) return `skipped: migration ${migration} is not applied yet`
    if (error) throw new Error(error.message)
    return Number(data) || 0
  }
  const removeBefore = async (table: string, cutoff: string) => {
    const { data, error } = await db.from(table).delete().lt('expires_at', cutoff).select('id')
    if (error) throw new Error(error.message)
    return (data ?? []).length
  }

  await step('rate_limits', () => rpc('rate_limits_prune', '038'))
  await step('outbox_sent', () => rpc('outbox_prune', '039'))
  await step('error_events', () => rpc('error_events_prune', '041'))
  await step('pro_sessions', () => removeBefore('pro_sessions', now))
  await step('pro_magic_links', () => removeBefore('pro_magic_links', weekAgo))
  await step('staff_password_setups', () => removeBefore('staff_password_setups', weekAgo))
  return report
}
