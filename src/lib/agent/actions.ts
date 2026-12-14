import { createAdminClient } from '@/lib/supabase/admin'
import { isMissingTable } from '@/lib/portal/admin/permissions'
import type { AnyActor, Proposal, ProposalField, Risk } from './types'

/**
 * What an agent asked a person to confirm (agent_actions, migration 059).
 * A write tool never runs from the model: it saves a proposal here with the
 * exact arguments, the chat shows its card, and only the person's Confirm
 * (POST /api/admin/curtis/actions/<id>) runs it. A proposal is used once:
 * Confirm claims it (proposed → running) in one conditional write, so a
 * double tap or two tabs can't run it twice.
 */

export type ActionStatus = 'proposed' | 'running' | 'done' | 'cancelled' | 'failed' | 'expired' | 'blocked'

export interface ActionRow {
  id: string
  agent: string
  conversation_id: string | null
  actor_email: string
  actor_role: string | null
  view_as_admin: string | null
  tool: string
  risk: Exclude<Risk, 'read'>
  input: Record<string, unknown>
  summary: Omit<Proposal, 'input'>
  status: ActionStatus
  /** direct: it ran without a card (Curtis Live's back-office writes), so a reopened chat doesn't show it as one. */
  result: { message?: string; link?: { href: string; label: string }; direct?: boolean } | null
  error: string | null
  created_at: string
  expires_at: string
  decided_at: string | null
}

/** A card as the chat shows it. */
export interface ProposalView {
  id: string
  tool: string
  risk: Exclude<Risk, 'read'>
  title: string
  lines: { label: string; value: string }[]
  confirmLabel: string
  fields: ProposalField[]
  note: string | null
  status: ActionStatus
  message: string | null
  link: { href: string; label: string } | null
  expiresAt: string
  createdAt: string
  /** It ran without a card (a direct write): a reopened chat leaves it out. */
  direct: boolean
}

/** Confirm's route stops after 60 seconds; a card still "running" well after that was cut off. */
const STUCK_MS = 5 * 60_000
const CUT_OFF = 'This was cut off before it finished, so it may or may not have happened. Check (a ticket would be under Support › My tickets) before asking Curtis again.'
/** The same for a contractor's card (agent 'curtis-dealer'): Curtis can list their requests. */
const CUT_OFF_PORTAL = 'This was cut off before it finished, so it may or may not have been sent. Ask Curtis to show your requests before sending it again.'

export function toView(row: ActionRow): ProposalView {
  const expired = row.status === 'proposed' && Date.parse(row.expires_at) < Date.now()
  // Shown as failed, not changed in the table: whether it ran can't be known from here.
  const stuck = row.status === 'running' && Date.now() - Date.parse(row.decided_at ?? row.created_at) > STUCK_MS
  return {
    id: row.id,
    tool: row.tool,
    risk: row.risk,
    title: row.summary.title,
    lines: row.summary.lines ?? [],
    confirmLabel: row.summary.confirmLabel,
    // Once it ran, a field shows what was actually used (the person may have changed it on the card).
    fields: (row.summary.fields ?? []).map((f) => (row.status !== 'proposed' && typeof row.input?.[f.name] === 'string' ? { ...f, value: row.input[f.name] as string } : f)),
    note: row.summary.note ?? null,
    status: expired ? 'expired' : stuck ? 'failed' : row.status,
    message: stuck ? (row.agent === 'curtis-dealer' ? CUT_OFF_PORTAL : CUT_OFF) : (row.result?.message ?? row.error ?? null),
    link: row.result?.link ?? null,
    direct: row.result?.direct === true || (row.summary as { direct?: boolean }).direct === true,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
  }
}

export type SaveResult = { ok: true; row: ActionRow } | { ok: false; missing: boolean }

export async function saveProposal(input: {
  agent: string
  conversationId: string | null
  actor: AnyActor
  tool: string
  risk: Exclude<Risk, 'read'>
  proposal: Proposal
  minutes: number
}): Promise<SaveResult> {
  const { input: args, ...summary } = input.proposal
  const { data, error } = await createAdminClient()
    .from('agent_actions')
    .insert({
      agent: input.agent,
      conversation_id: input.conversationId,
      actor_email: input.actor.email.toLowerCase(),
      actor_role: input.actor.role,
      view_as_admin: input.actor.viewAs?.adminEmail ?? null,
      tool: input.tool,
      risk: input.risk,
      input: args,
      summary,
      status: 'proposed',
      expires_at: new Date(Date.now() + input.minutes * 60_000).toISOString(),
    })
    .select()
    .single()
  if (error) {
    console.error(isMissingTable(error) ? '[agent] agent_actions missing (apply 059_agent_support.sql); writes from chat are off' : `[agent] proposal not saved: ${error.message}`)
    return { ok: false, missing: isMissingTable(error) }
  }
  return { ok: true, row: data as ActionRow }
}

export async function getAction(id: string): Promise<ActionRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null
  const { data, error } = await createAdminClient().from('agent_actions').select('*').eq('id', id).maybeSingle()
  if (error && !isMissingTable(error)) console.error('[agent] action not read', error.message)
  return (data as ActionRow | null) ?? null
}

/**
 * Takes a proposal for running: only while it is still proposed and
 * unexpired, in one conditional write. Null when someone (or another tab)
 * already confirmed or cancelled it, or it expired.
 */
export async function claimAction(row: ActionRow): Promise<ActionRow | null> {
  const db = createAdminClient()
  if (Date.parse(row.expires_at) < Date.now()) {
    await db.from('agent_actions').update({ status: 'expired', decided_at: new Date().toISOString() }).eq('id', row.id).eq('status', 'proposed')
    return null
  }
  const { data } = await db
    .from('agent_actions')
    .update({ status: 'running', decided_at: new Date().toISOString() })
    .eq('id', row.id)
    .eq('status', 'proposed')
    .select()
  return ((data ?? [])[0] as ActionRow | undefined) ?? null
}

export async function finishAction(id: string, outcome: { status: 'done' | 'failed'; input?: Record<string, unknown>; result?: ActionRow['result']; error?: string | null }): Promise<void> {
  const { error } = await createAdminClient()
    .from('agent_actions')
    .update({ status: outcome.status, result: outcome.result ?? null, error: outcome.error ?? null, ...(outcome.input ? { input: outcome.input } : {}) })
    .eq('id', id)
  if (error) console.error('[agent] action result not saved', error.message)
}

/** Cancels a proposal that's still waiting. False when it wasn't waiting any more. */
export async function cancelAction(id: string): Promise<boolean> {
  const { data } = await createAdminClient()
    .from('agent_actions')
    .update({ status: 'cancelled', decided_at: new Date().toISOString() })
    .eq('id', id)
    .eq('status', 'proposed')
    .select('id')
  return Boolean(data?.length)
}

/** A blocked proposal is kept for the audit, never shown as a card. */
export async function recordBlocked(input: { agent: string; conversationId: string | null; actor: AnyActor; tool: string; risk: Exclude<Risk, 'read'>; proposal: Proposal; why: string }): Promise<void> {
  const { input: args, ...summary } = input.proposal
  const { error } = await createAdminClient()
    .from('agent_actions')
    .insert({
      agent: input.agent,
      conversation_id: input.conversationId,
      actor_email: input.actor.email.toLowerCase(),
      actor_role: input.actor.role,
      view_as_admin: input.actor.viewAs?.adminEmail ?? null,
      tool: input.tool,
      risk: input.risk,
      input: args,
      summary,
      status: 'blocked',
      error: input.why,
      expires_at: new Date().toISOString(),
      decided_at: new Date().toISOString(),
    })
  if (error && !isMissingTable(error)) console.error('[agent] blocked proposal not recorded', error.message)
}

/** The cards in a chat, oldest first (for reopening the chat). */
export async function conversationActions(conversationId: string): Promise<ProposalView[]> {
  const { data, error } = await createAdminClient()
    .from('agent_actions')
    .select('*')
    .eq('conversation_id', conversationId)
    .neq('status', 'blocked')
    .order('created_at', { ascending: true })
    .limit(100)
  if (error && !isMissingTable(error)) console.error('[agent] actions not read', error.message)
  return ((data ?? []) as ActionRow[]).map(toView)
}

/** A spoken yes needs one unambiguous target. Check across all card types, including button-only ones. */
export async function waitingActions(conversationId: string, email: string): Promise<ActionRow[]> {
  const { data, error } = await createAdminClient()
    .from('agent_actions')
    .select('*')
    .eq('conversation_id', conversationId)
    .eq('actor_email', email.toLowerCase())
    .eq('status', 'proposed')
    .gt('expires_at', new Date().toISOString())
    .limit(2)
  if (error && !isMissingTable(error)) console.error('[agent] waiting action not read', error.message)
  return (data ?? []) as ActionRow[]
}

/**
 * Cancels a chat's waiting cards from `tools` whose input names `quoteId` (Curtis Live: a quote's
 * save or send card is replaced when the quote changes, is saved or sent, or a new card is made for
 * it, so an old one can't be confirmed). Returns the cancelled cards, to show them as cancelled.
 */
export async function cancelWaitingFor(conversationId: string, email: string, tools: string[], quoteId: string): Promise<{ ok: boolean; cancelled: ProposalView[] }> {
  const db = createAdminClient()
  const { data, error } = await db.from('agent_actions').select('*').eq('conversation_id', conversationId).eq('actor_email', email.toLowerCase()).in('tool', tools).eq('status', 'proposed')
  if (error) {
    // Before 059 there are no cards to retire; any other failure means one might still be waiting.
    if (isMissingTable(error)) return { ok: true, cancelled: [] }
    console.error('[agent] waiting actions not read', error.message)
    return { ok: false, cancelled: [] }
  }
  const mine = ((data ?? []) as ActionRow[]).filter((r) => r.input?.quote_id === quoteId)
  const out: ProposalView[] = []
  let ok = true
  for (const row of mine) {
    const { data: done, error: updateError } = await db.from('agent_actions').update({ status: 'cancelled', decided_at: new Date().toISOString() }).eq('id', row.id).eq('status', 'proposed').select()
    if (updateError) {
      console.error('[agent] waiting action not cancelled', updateError.message)
      ok = false
      continue
    }
    const fresh = ((done ?? []) as ActionRow[])[0]
    if (fresh) out.push(toView(fresh))
  }
  return { ok, cancelled: out }
}

/**
 * The quote a chat already saved (or saved and sent) for one board quote, from a finished save or
 * send: its id, from the action's link. Null when none did. (Curtis Live: a board that missed the
 * news, a dropped response, can't save the same quote twice.)
 */
export async function savedFor(conversationId: string, email: string, tools: string[], quoteId: string): Promise<string | null> {
  const { data, error } = await createAdminClient().from('agent_actions').select('*').eq('conversation_id', conversationId).eq('actor_email', email.toLowerCase()).in('tool', tools).eq('status', 'done')
  if (error) return null
  const row = ((data ?? []) as ActionRow[]).filter((r) => r.input?.quote_id === quoteId).sort((a, b) => b.created_at.localeCompare(a.created_at))[0]
  const href = row?.result?.link?.href ?? ''
  return /\/portal\/admin\/quotes\/([0-9a-f-]{36})\//i.exec(href)?.[1] ?? null
}
