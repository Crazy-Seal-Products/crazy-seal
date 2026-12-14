import { createAdminClient } from '@/lib/supabase/admin'
import { isMissingTable } from '@/lib/portal/admin/permissions'
import type { AnyActor, Risk } from './types'

/**
 * The agents' audit log (agent_audit, migration 059): one row per tool call
 * and per decision. Before 059 is applied the rows go to the server log.
 */

export type AuditOutcome =
  | 'ok'
  | 'denied'
  | 'invalid'
  | 'error'
  | 'timeout'
  | 'capped'
  | 'proposed'
  | 'confirmed'
  | 'cancelled'
  | 'blocked'
  | 'failed'
  | 'expired'

export interface AuditEntry {
  agent: string
  conversationId: string | null
  actor: AnyActor | { email: string | null; role: string | null; viewAs?: null }
  tool: string
  risk: Risk | 'decision' | null
  outcome: AuditOutcome
  input?: Record<string, unknown> | null
  detail?: string | null
  actionId?: string | null
  ms?: number | null
  provider?: string | null
  model?: string | null
  inputTokens?: number | null
  costUsd?: number | null
}

/** Input as stored: long strings cut, at most 20 keys, so a log row never holds a whole document. */
export function trimInput(input: Record<string, unknown> | null | undefined): Record<string, unknown> | null {
  if (!input) return null
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(input).slice(0, 20)) {
    if (typeof v === 'string') out[k] = v.length > 300 ? `${v.slice(0, 300)}…` : v
    else if (Array.isArray(v)) out[k] = `[${v.length} item${v.length === 1 ? '' : 's'}]`
    else if (v && typeof v === 'object') out[k] = '{…}'
    else out[k] = v
  }
  return out
}

function toRow(e: AuditEntry) {
  return {
    agent: e.agent,
    conversation_id: e.conversationId,
    actor_email: e.actor.email,
    actor_role: 'role' in e.actor ? e.actor.role : null,
    view_as_admin: e.actor.viewAs && 'adminEmail' in e.actor.viewAs ? e.actor.viewAs.adminEmail : null,
    tool: e.tool,
    risk: e.risk,
    outcome: e.outcome,
    input: trimInput(e.input),
    detail: e.detail?.slice(0, 500) ?? null,
    action_id: e.actionId ?? null,
    ms: e.ms == null ? null : Math.round(e.ms),
    provider: e.provider ?? null,
    model: e.model ?? null,
    input_tokens: e.inputTokens ?? null,
    cost_usd: e.costUsd ?? null,
  }
}

let warned = 0

/** Writes audit rows. Never throws: an audit problem doesn't stop the agent, it's logged. */
export async function writeAudit(entries: AuditEntry[]): Promise<void> {
  if (!entries.length) return
  const rows = entries.map(toRow)
  try {
    const { error } = await createAdminClient().from('agent_audit').insert(rows)
    if (!error) return
    if (Date.now() - warned > 60_000) {
      warned = Date.now()
      console.error(isMissingTable(error) ? '[agent] agent_audit missing (apply 059_agent_support.sql); auditing to the log' : `[agent] audit not saved: ${error.message}`)
    }
  } catch (err) {
    console.error('[agent] audit not saved', err)
  }
  for (const r of rows) console.log(`[agent/audit] ${JSON.stringify(r)}`)
}
