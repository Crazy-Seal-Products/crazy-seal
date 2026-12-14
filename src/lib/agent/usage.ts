import { createAdminClient } from '@/lib/supabase/admin'
import { isMissingTable } from '@/lib/portal/admin/permissions'
import { isCurtisChat } from './staff/prompt'
import { isDealerCurtisChat } from './dealer/prompt'

/**
 * Crazy Curtis's usage for the developers' usage page: today per person (UTC
 * day, the same day the daily caps count), the last 7 days, what the tools
 * and decisions did, which limits were hit, and the latest cards. Read from
 * the saved chats (ai_conversations / ai_messages) and the audit (agent_audit);
 * the limiter's own counts hold no names, only hashes.
 */

export interface PersonUsage {
  email: string
  messages: number
  tokens: number
  costUsd: number
  decisionsCostUsd: number
}

export interface DayUsage {
  day: string
  messages: number
  tokens: number
  costUsd: number
  people: number
}

export interface ToolUsage {
  tool: string
  outcomes: Record<string, number>
  avgMs: number | null
}

const startOfUtcDay = (d = new Date()) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())).toISOString()

/**
 * `audience` 'contractor' reads the contractor portal's Crazy Curtis instead ('curtis-dealer'):
 * his chats are kept under the Pro Hub account, so each person is shown by that account's email.
 */
export async function curtisUsage(audience: 'staff' | 'contractor' = 'staff') {
  const db = createAdminClient()
  const week = new Date(Date.now() - 7 * 86_400_000).toISOString()
  const today = startOfUtcDay()
  const agent = audience === 'contractor' ? 'curtis-dealer' : 'curtis-staff'

  let owner: Map<string, string>
  if (audience === 'contractor') {
    const { data: convs } = await db.from('ai_conversations').select('id, pro_user_id, prompt_version').eq('assistant', 'dealer').gte('last_message_at', week).limit(5000)
    const curtis = (convs ?? []).filter((c) => isDealerCurtisChat(c))
    const accountIds = [...new Set(curtis.map((c) => c.pro_user_id as string | null).filter((id): id is string => Boolean(id)))]
    const { data: accounts } = accountIds.length ? await db.from('pro_users').select('id, email').in('id', accountIds) : { data: [] }
    const emails = new Map(((accounts ?? []) as { id: string; email: string }[]).map((a) => [a.id, a.email.toLowerCase()]))
    owner = new Map(curtis.map((c) => [c.id as string, emails.get(c.pro_user_id as string) ?? 'unknown']))
  } else {
    const { data: convs } = await db.from('ai_conversations').select('id, staff_email, prompt_version').eq('assistant', 'staff').gte('last_message_at', week).limit(5000)
    const curtis = (convs ?? []).filter((c) => isCurtisChat(c))
    owner = new Map(curtis.map((c) => [c.id as string, (c.staff_email as string | null) ?? 'unknown']))
  }
  const ids = [...owner.keys()]
  const messages = ids.length
    ? ((await db.from('ai_messages').select('conversation_id, role, input_tokens, output_tokens, cost_usd, model, created_at').in('conversation_id', ids).gte('created_at', week).limit(50_000)).data ?? [])
    : []

  const audit = await db.from('agent_audit').select('tool, outcome, ms, actor_email, cost_usd, detail, created_at').eq('agent', agent).gte('created_at', week).limit(50_000)
  const auditRows = (audit.data ?? []) as { tool: string; outcome: string; ms: number | null; actor_email: string | null; cost_usd: number | null; detail: string | null; created_at: string }[]

  // Today, per person.
  const people = new Map<string, PersonUsage>()
  const person = (email: string) => {
    let p = people.get(email)
    if (!p) people.set(email, (p = { email, messages: 0, tokens: 0, costUsd: 0, decisionsCostUsd: 0 }))
    return p
  }
  for (const m of messages) {
    if (m.created_at < today || m.model === 'agent-action') continue
    const p = person(owner.get(m.conversation_id as string) ?? 'unknown')
    if (m.role === 'user') p.messages++
    else {
      p.tokens += Number(m.input_tokens ?? 0) + Number(m.output_tokens ?? 0)
      p.costUsd += Number(m.cost_usd ?? 0)
    }
  }
  for (const a of auditRows) {
    if (a.created_at < today || !a.tool.startsWith('decisions:') || !a.actor_email) continue
    person(a.actor_email).decisionsCostUsd += Number(a.cost_usd ?? 0)
  }

  // The last 7 days.
  const days = new Map<string, DayUsage & { who: Set<string> }>()
  for (const m of messages) {
    if (m.model === 'agent-action') continue
    const day = (m.created_at as string).slice(0, 10)
    let d = days.get(day)
    if (!d) days.set(day, (d = { day, messages: 0, tokens: 0, costUsd: 0, people: 0, who: new Set() }))
    d.who.add(owner.get(m.conversation_id as string) ?? 'unknown')
    if (m.role === 'user') d.messages++
    else {
      d.tokens += Number(m.input_tokens ?? 0) + Number(m.output_tokens ?? 0)
      d.costUsd += Number(m.cost_usd ?? 0)
    }
  }

  // Tools and decisions.
  const tools = new Map<string, { outcomes: Record<string, number>; ms: number[] }>()
  const limitHits = new Map<string, number>()
  for (const a of auditRows) {
    if (a.tool === 'limits') {
      limitHits.set(a.detail ?? 'unknown', (limitHits.get(a.detail ?? 'unknown') ?? 0) + 1)
      continue
    }
    let t = tools.get(a.tool)
    if (!t) tools.set(a.tool, (t = { outcomes: {}, ms: [] }))
    t.outcomes[a.outcome] = (t.outcomes[a.outcome] ?? 0) + 1
    if (a.ms != null) t.ms.push(a.ms)
  }

  const { data: actions } = await db.from('agent_actions').select('id, actor_email, tool, status, summary, created_at').eq('agent', agent).order('created_at', { ascending: false }).limit(20)

  return {
    today: [...people.values()].sort((a, b) => b.costUsd + b.decisionsCostUsd - (a.costUsd + a.decisionsCostUsd)),
    days: [...days.values()].map(({ who, ...d }) => ({ ...d, people: who.size })).sort((a, b) => b.day.localeCompare(a.day)),
    tools: [...tools.entries()]
      .map(([tool, t]): ToolUsage => ({ tool, outcomes: t.outcomes, avgMs: t.ms.length ? Math.round(t.ms.reduce((s, n) => s + n, 0) / t.ms.length) : null }))
      .sort((a, b) => Object.values(b.outcomes).reduce((s, n) => s + n, 0) - Object.values(a.outcomes).reduce((s, n) => s + n, 0)),
    limitHits: [...limitHits.entries()].map(([limit, count]) => ({ limit, count })).sort((a, b) => b.count - a.count),
    actions: ((actions ?? []) as { id: string; actor_email: string; tool: string; status: string; summary: { title?: string } | null; created_at: string }[]).map((a) => ({
      id: a.id,
      who: a.actor_email,
      tool: a.tool,
      status: a.status,
      title: a.summary?.title ?? a.tool,
      at: a.created_at,
    })),
    auditMissing: isMissingTable(audit.error),
  }
}
