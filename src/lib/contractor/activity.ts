import { createAdminClient } from '@/lib/supabase/admin'
import type { ActivityAction, ActivityRow } from './types'
import type { ContractorViewer } from './viewer'
import { can, ROLE_INFO, type Grant } from './roles'

/**
 * The contractor's activity log (contractor_activity): who did what in their
 * portal, in plain words ("Jordan moved Smith RV roof to Won"). Writing never
 * throws: a failed log line must not fail the change it describes.
 */

export interface ActivityInput {
  actorId: string | null
  actorName: string
  actorRole: string | null
  entity: string
  entityId: string | null
  action: ActivityAction
  summary: string
  changes?: Record<string, [unknown, unknown]> | null
}

export async function logContractorActivity(contractorId: string, input: ActivityInput): Promise<void> {
  try {
    const { error } = await createAdminClient()
      .from('contractor_activity')
      .insert({
        contractor_id: contractorId,
        actor_id: input.actorId,
        actor_name: input.actorName.slice(0, 120),
        actor_role: input.actorRole,
        entity: input.entity,
        entity_id: input.entityId,
        action: input.action,
        summary: input.summary.slice(0, 500),
        changes: input.changes && Object.keys(input.changes).length ? input.changes : null,
      })
    if (error) console.error('[contractor-activity] insert failed', error.message)
  } catch (err) {
    console.error('[contractor-activity] insert failed', err)
  }
}

/**
 * Logs an action the signed-in team member took. In View as it was Crazy Seal
 * staff, so the line says so ("Amber (Crazy Seal)"), as the Activity page
 * promises, and a summary that starts with the viewed person's name
 * ("Paul invited …") starts with the staff member's instead.
 */
export async function logActivity(
  viewer: ContractorViewer,
  entry: { entity: string; entityId?: string | null; action: ActivityAction; summary: string; changes?: ActivityInput['changes'] },
): Promise<void> {
  const staff = viewer.viewAs ? viewer.viewAs.adminName.split(' ')[0] || viewer.viewAs.adminName : null
  let summary = entry.summary
  if (staff) {
    const named = [viewer.name, viewer.firstName].find((name) => name && summary.startsWith(`${name} `))
    if (named) summary = `${staff}${summary.slice(named.length)}`
  }
  await logContractorActivity(viewer.contractor.id, {
    actorId: staff ? null : viewer.hasAccount ? viewer.proUserId : null,
    actorName: staff ? `${staff} (Crazy Seal)` : viewer.name,
    actorRole: staff ? 'crazy_seal' : viewer.role,
    entity: entry.entity,
    entityId: entry.entityId ?? null,
    action: entry.action,
    summary,
    changes: entry.changes ?? null,
  })
}

/** Field-by-field [before, after] for the fields that changed. */
export function diff<T extends Record<string, unknown>>(before: T, after: Partial<T>): Record<string, [unknown, unknown]> {
  const out: Record<string, [unknown, unknown]> = {}
  for (const [key, value] of Object.entries(after)) {
    const old = before[key]
    if (JSON.stringify(old ?? null) !== JSON.stringify(value ?? null)) out[key] = [old ?? null, value ?? null]
  }
  return out
}

/** Fields of a line's changes that are dollar amounts: a job's value, an estimate's amount, a problem's or plan's estimated cost. */
export const AMOUNT_FIELDS: ReadonlySet<string> = new Set(['value', 'amount', 'est_cost', 'total', 'price'])

/** A dollar amount written into a line's summary ("…: Q-1001, $1,200.00"). */
const AMOUNT_IN_TEXT = /\$\s?\d[\d,]*(?:\.\d+)?/g

/**
 * The lines as this person may read them: without See prices (a Team
 * member's switch), each line's dollar amounts are taken out on the server, so
 * they never reach the browser: amount fields from its changes, and any amount
 * written into its summary (quote lines say their total), shown as "$…". A
 * line that only changed an amount keeps its summary ("Updated “Smith roof”")
 * with no details.
 */
export function withoutAmounts(who: Grant, rows: ActivityRow[]): ActivityRow[] {
  if (can(who, 'prices.view')) return rows
  return rows.map((row) => {
    const summary = row.summary.replace(AMOUNT_IN_TEXT, '$…')
    if (!row.changes) return { ...row, summary }
    // Free text can carry an amount too ("budget approved at $18,000" in a plan's notes).
    const hide = (v: unknown) => (typeof v === 'string' ? v.replace(AMOUNT_IN_TEXT, '$…') : v)
    const kept = Object.entries(row.changes)
      .filter(([field]) => !AMOUNT_FIELDS.has(field))
      .map(([field, [before, after]]): [string, [unknown, unknown]] => [field, [hide(before), hide(after)]])
    return { ...row, summary, changes: kept.length ? Object.fromEntries(kept) : null }
  })
}

/** `actorId`: only what one person on the team did (the Team page's "What they did"). */
export async function listActivity(contractorId: string, opts: { limit?: number; entity?: string; entityId?: string; actorId?: string } = {}): Promise<ActivityRow[]> {
  let q = createAdminClient()
    .from('contractor_activity')
    .select('*')
    .eq('contractor_id', contractorId)
    .order('at', { ascending: false })
    .limit(Math.min(opts.limit ?? 100, 500))
  if (opts.entity) q = q.eq('entity', opts.entity)
  if (opts.entityId) q = q.eq('entity_id', opts.entityId)
  if (opts.actorId) q = q.eq('actor_id', opts.actorId)
  const { data, error } = await q
  if (error) throw new Error(`contractor_activity: ${error.message}`)
  return (data ?? []) as ActivityRow[]
}

/** "Owner", "Sales rep", "Crazy Seal", or the stored role as-is. */
export function actorRoleLabel(role: string | null): string {
  if (!role) return ''
  if (role === 'crazy_seal') return 'Crazy Seal'
  return ROLE_INFO[role as keyof typeof ROLE_INFO]?.label ?? role
}
