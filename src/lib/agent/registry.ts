import type { ChatTool } from '@/lib/ai/providers'
import { policyCheck } from '@/lib/ai/decisions/tasks'
import { cancelAction, claimAction, finishAction, getAction, recordBlocked, saveProposal, toView, type ActionRow, type ProposalView } from './actions'
import type { AuditEntry } from './audit'
import type { AgentTool, AnyActor, Proposal, ToolContext, ToolFamily } from './types'
import type { WorkItem } from './live/work'
import { clearAdminCache } from '@/lib/portal/admin/cache'

/**
 * The tool registry: what the model is given, and what happens when it calls
 * (docs/agents/architecture.md, sections 1 and 2).
 *
 * - The model only gets tools whose allowed(actor) is true (and, when the
 *   decisions layer is sure, only the families the message needs).
 * - Every call checks allowed() and scope() again on the server, validates
 *   the input, has a time limit, and counts against the per-message cap.
 * - A read runs. A write or destructive tool never runs here: it builds its
 *   card, passes the policy check, and is saved as a proposal the person
 *   confirms (decideAction below, from the confirm route).
 * - Except a direct write (Curtis Live's back-office-only writes: saving a
 *   quote nobody was sent, logging a call): once the policy check finds the
 *   person asked for it, it runs at once and is recorded as a confirmed action.
 * - Every call is one audit entry.
 */

/** Longest tool answer given to the model. */
const MAX_RESULT_CHARS = 8000
/** The least time a direct write gets (a quote's save can take a while; cut off, it may still finish). */
const DIRECT_TIMEOUT_MS = 40_000

export class ToolTimeout extends Error {}
/** An error already written to the audit (a refusal): told to the model, not audited twice. */
class Refused extends Error {}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([p, new Promise<T>((_, reject) => (timer = setTimeout(() => reject(new ToolTimeout(`took longer than ${ms} ms`)), ms)))]).finally(() => clearTimeout(timer))
}

/** The tools this person may use, narrowed to `families` when given. */
export function visibleTools<A extends AnyActor>(tools: AgentTool<Record<string, unknown>, A>[], actor: A, families: ToolFamily[] | null): AgentTool<Record<string, unknown>, A>[] {
  return tools.filter((t) => t.allowed(actor) && (!families || families.includes(t.family)))
}

export interface TurnTools {
  chatTools: ChatTool[]
  /** Tool labels by name, for the chat's "Looking up orders…". */
  labels: Record<string, string>
}

/** The model's tools for one message, each wrapped in the checks above. */
export function chatToolsFor<A extends AnyActor>(opts: {
  tools: AgentTool<Record<string, unknown>, A>[]
  actor: A
  ctx: ToolContext
  families: ToolFamily[] | null
  onProposal: (card: ProposalView) => void
  onAudit: (entry: AuditEntry) => void
}): TurnTools {
  const { actor, ctx } = opts
  // The plain form's name where this person is: "Just file a ticket" in the admin, "Send a ticket" in the contractor portal.
  const form = actor.kind === 'contractor' ? '“Send a ticket”' : '“Just file a ticket”'
  let calls = 0
  type Tool = AgentTool<Record<string, unknown>, A>
  const audit = (tool: Tool, outcome: AuditEntry['outcome'], extra: Partial<AuditEntry> = {}) =>
    opts.onAudit({ agent: ctx.agent, conversationId: ctx.conversationId, actor, tool: tool.name, risk: tool.risk, outcome, ...extra })

  /** A direct write, after its policy check: recorded, run once, finished and audited; its work item shown. */
  async function runDirect(tool: Tool, input: Record<string, unknown>, proposal: Proposal, started: number): Promise<string> {
    if (tool.risk === 'read' || !tool.execute) throw new Error('This can’t be done from chat.')
    // Marked direct from the start, so one cut off before it finished isn't shown as a card later.
    const saved = await saveProposal({ agent: ctx.agent, conversationId: ctx.conversationId, actor, tool: tool.name, risk: tool.risk, proposal: { ...proposal, direct: true }, minutes: ctx.limits.proposalMinutes })
    if (!saved.ok) {
      audit(tool, 'error', { input: proposal.input, detail: saved.missing ? 'agent_actions missing' : 'action not saved', ms: Date.now() - started })
      return saved.missing ? 'Actions from chat aren’t switched on yet (a database update is still to come). Tell the person to use the page’s own buttons for now.' : 'That couldn’t be done just now. Tell the person to try again.'
    }
    const claimed = await claimAction(saved.row)
    if (!claimed) {
      audit(tool, 'error', { input: proposal.input, actionId: saved.row.id, detail: 'not claimed', ms: Date.now() - started })
      return 'That couldn’t be done just now. Tell the person to try again.'
    }
    let result: Awaited<ReturnType<NonNullable<Tool['execute']>>>
    try {
      // Longer than a lookup's limit: a save that is cut off while it carries on would invite a second one.
      result = await withTimeout(tool.execute(actor, proposal.input, { agent: ctx.agent, conversationId: ctx.conversationId, live: ctx.live }), Math.max(ctx.limits.toolTimeoutMs, DIRECT_TIMEOUT_MS))
    } catch (err) {
      console.error(`[agent] ${tool.name} failed`, err)
      result = { ok: false, error: err instanceof ToolTimeout ? 'It took too long and may not have finished. Check before trying again.' : 'That didn’t work.' }
    }
    await finishAction(
      saved.row.id,
      result.ok
        ? { status: 'done', input: proposal.input, result: { message: result.message, ...(result.link ? { link: result.link } : {}), direct: true } }
        : { status: 'failed', input: proposal.input, error: result.error, result: { direct: true } },
    )
    audit(tool, result.ok ? 'confirmed' : 'failed', { input: proposal.input, actionId: saved.row.id, detail: result.ok ? `direct: ${result.message}` : result.error, ms: Date.now() - started })
    if (result.ok) clearAdminCache()
    if (result.ok && result.work) ctx.live?.emit(result.work)
    return result.ok ? `Done: ${result.message}${result.link ? ` (link: ${result.link.href})` : ''}` : `It didn’t work: ${result.error}`
  }

  const visible = visibleTools(opts.tools, actor, opts.families)
  const chatTools = visible.map(
    (tool): ChatTool => ({
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
      run: async (raw) => {
        const started = Date.now()
        calls++
        if (calls > ctx.limits.toolCallsPerTurn) {
          audit(tool, 'capped', { input: raw })
          return `Limit reached: no more lookups or actions for this message (${ctx.limits.toolCallsPerTurn}). Answer with what you have, and say what you couldn’t check.`
        }
        // Again on the server, whatever the model was given.
        if (!tool.allowed(actor)) {
          audit(tool, 'denied', { input: raw })
          throw new Error('This person’s role can’t use this.')
        }
        const input = tool.parse(raw ?? {})
        if (typeof input === 'string') {
          audit(tool, 'invalid', { input: raw, detail: input })
          throw new Error(input)
        }
        try {
          const scoped = tool.scope ? await withTimeout(tool.scope(actor, input), ctx.limits.toolTimeoutMs) : true
          if (scoped !== true) {
            audit(tool, 'denied', { input, detail: scoped })
            throw new Refused(scoped)
          }

          if (tool.risk === 'read') {
            const text = await withTimeout(tool.run!(actor, input, ctx), ctx.limits.toolTimeoutMs)
            audit(tool, 'ok', { input, ms: Date.now() - started })
            return text.length > MAX_RESULT_CHARS ? `${text.slice(0, MAX_RESULT_CHARS)}\n[cut off: more results than fit; ask for something narrower]` : text
          }

          const proposal = await withTimeout(tool.propose!(actor, input, ctx), ctx.limits.toolTimeoutMs)
          if (typeof proposal === 'string') {
            audit(tool, 'invalid', { input, detail: proposal, ms: Date.now() - started })
            return proposal
          }
          const policy = await policyCheck({ action: proposal.action, turns: ctx.turns, confirmation: tool.confirmsCard, audience: actor.kind === 'contractor' ? 'contractor' : 'staff' }, { timeoutMs: ctx.limits.decisionTimeoutMs, log: ctx.logDecision })
          // Confirmations already have a card. A second card would lose the original's editable fields.
          if (tool.confirmsCard && policy.probability === null) {
            audit(tool, 'blocked', { input: proposal.input, detail: 'confirmation check unavailable', ms: Date.now() - started })
            return `I couldn't verify that confirmation. Ask them to press ${proposal.confirmLabel} on the existing card.`
          }
          const underBar = tool.minPolicy != null && policy.probability !== null && policy.probability < tool.minPolicy
          if (!policy.allowed || underBar) {
            await recordBlocked({ agent: ctx.agent, conversationId: ctx.conversationId, actor, tool: tool.name, risk: tool.risk, proposal, why: `policy check ${policy.probability}` })
            audit(tool, 'blocked', { input: proposal.input, detail: `The person didn’t ask for this (policy check ${policy.probability})`, ms: Date.now() - started })
            return 'Not offered: the check before every action found the person didn’t ask for this themselves. Don’t offer it again unless they ask for it in their own words.'
          }
          // A direct write runs only when the check actually answered: if decisions are down it
          // becomes a card like any other write, so the person still says yes to it.
          const direct = typeof tool.direct === 'function' ? tool.direct(proposal.input) : Boolean(tool.direct)
          if (direct && policy.probability !== null) return await runDirect(tool, input, proposal, started)
          const saved = await saveProposal({ agent: ctx.agent, conversationId: ctx.conversationId, actor, tool: tool.name, risk: tool.risk, proposal, minutes: ctx.limits.proposalMinutes })
          if (!saved.ok) {
            audit(tool, 'error', { input: proposal.input, detail: saved.missing ? 'agent_actions missing' : 'proposal not saved', ms: Date.now() - started })
            return saved.missing
              ? `Actions from chat aren’t switched on yet (a database update is still to come). Tell the person to use ${form}, or the button on the page.`
              : `That couldn’t be prepared. Tell the person to try again, or use ${form}.`
          }
          opts.onProposal(toView(saved.row))
          audit(tool, 'proposed', { input: proposal.input, actionId: saved.row.id, detail: proposal.action, ms: Date.now() - started })
          return `A card is now showing the person this, with ${proposal.confirmLabel} and Cancel buttons: ${proposal.action}. It has NOT happened yet. Tell them briefly to check the card and press ${proposal.confirmLabel}${proposal.fields?.length ? ' (they can change the choices on it first)' : ''}. Never say it is done; you’ll be told when it is.`
        } catch (err) {
          if (err instanceof ToolTimeout) {
            audit(tool, 'timeout', { input, ms: Date.now() - started })
            throw new Error('That took too long. Try again, or ask for something narrower.')
          }
          if (err instanceof Refused) throw new Error(err.message)
          audit(tool, 'error', { input, detail: err instanceof Error ? err.message : String(err), ms: Date.now() - started })
          throw err
        }
      },
    }),
  )
  return { chatTools, labels: Object.fromEntries(visible.map((t) => [t.name, t.label ?? 'Looking that up…'])) }
}

// ─── Confirm and Cancel ───

export type DecideAction =
  | { ok: true; card: ProposalView; message: string; row: ActionRow; work?: WorkItem }
  | { ok: false; status: 400 | 403 | 404 | 409; error: string; card?: ProposalView }

/**
 * The person pressed Confirm or Cancel on a card. Checked again with their
 * current role: it must be their own proposal, still waiting and unexpired,
 * the tool still theirs to use, and the (possibly edited) input valid.
 */
export async function decideAction<A extends AnyActor>(opts: {
  tools: AgentTool<Record<string, unknown>, A>[]
  actor: A
  actionId: string
  decision: 'confirm' | 'cancel'
  edits?: Record<string, unknown>
  onAudit: (entry: AuditEntry) => void
}): Promise<DecideAction> {
  const { actor } = opts
  const row = await getAction(opts.actionId)
  if (!row || row.actor_email !== actor.email.toLowerCase()) return { ok: false, status: 404, error: 'That action wasn’t found.' }
  const tool = opts.tools.find((t) => t.name === row.tool)
  const audit = (outcome: AuditEntry['outcome'], extra: Partial<AuditEntry> = {}) =>
    opts.onAudit({ agent: row.agent, conversationId: row.conversation_id, actor, tool: row.tool, risk: row.risk, outcome, actionId: row.id, ...extra })

  if (opts.decision === 'cancel') {
    if (!(await cancelAction(row.id))) return { ok: false, status: 409, error: 'That was already done or cancelled.', card: toView((await getAction(row.id)) ?? row) }
    audit('cancelled')
    const fresh = (await getAction(row.id)) ?? { ...row, status: 'cancelled' as const }
    return { ok: true, card: toView(fresh), message: 'Cancelled.', row: fresh }
  }

  if (!tool?.execute) return { ok: false, status: 400, error: 'That action can’t be run any more.' }
  if (!tool.allowed(actor)) {
    audit('denied', { detail: 'role no longer allows it' })
    return { ok: false, status: 403, error: 'Your role can’t do that any more.' }
  }
  const editable = new Set(tool.editable ?? [])
  const changes = Object.fromEntries(Object.entries(opts.edits ?? {}).filter(([k]) => editable.has(k)))
  const input = tool.parse(tool.mergeEdits ? tool.mergeEdits(row.input, changes) : { ...row.input, ...changes })
  if (typeof input === 'string') return { ok: false, status: 400, error: input }
  if (tool.scope) {
    const scoped = await tool.scope(actor, input)
    if (scoped !== true) {
      audit('denied', { detail: scoped })
      return { ok: false, status: 403, error: scoped }
    }
  }
  const claimed = await claimAction(row)
  if (!claimed) {
    const now = (await getAction(row.id)) ?? row
    audit('expired', { detail: `was ${now.status}` })
    return { ok: false, status: 409, error: now.status === 'expired' || now.status === 'proposed' ? 'This card expired. Ask Curtis again.' : 'That was already done or cancelled.', card: toView(now) }
  }
  const started = Date.now()
  let result: Awaited<ReturnType<NonNullable<AgentTool<Record<string, unknown>, A>['execute']>>>
  try {
    result = await tool.execute(actor, input, { agent: row.agent, conversationId: row.conversation_id })
  } catch (err) {
    console.error(`[agent] ${row.tool} failed`, err)
    result = { ok: false, error: actor.kind === 'contractor' ? 'That didn’t work. Ask Curtis to try again, or use “Send a ticket”.' : 'That didn’t work. Ask Curtis to try again, or file a ticket.' }
  }
  const done = result.ok
    ? { status: 'done' as const, input, result: { message: result.message, ...(result.link ? { link: result.link } : {}) } }
    : { status: 'failed' as const, input, error: result.error }
  await finishAction(row.id, done)
  audit(result.ok ? 'confirmed' : 'failed', { input, detail: result.ok ? result.message : result.error, ms: Date.now() - started })
  const fresh: ActionRow = { ...claimed, status: done.status, input, result: result.ok ? done.result ?? null : null, error: result.ok ? null : result.error }
  return result.ok ? { ok: true, card: toView(fresh), message: result.message, row: fresh, ...(result.work ? { work: result.work } : {}) } : { ok: false, status: 400, error: result.error, card: toView(fresh) }
}
