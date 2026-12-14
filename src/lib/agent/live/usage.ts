import { createAdminClient } from '@/lib/supabase/admin'
import { isMissingTable } from '@/lib/portal/admin/permissions'
import { dayKey, dayStartIso } from '@/lib/portal/admin/format'
import { shiftDay, type Window } from '@/lib/portal/admin/ranges'
import { isLiveChat, LIVE_AGENT_ID } from './config'
import { voiceConfig, voiceCostUsd, voiceSecondsToday } from './voice-session'

/**
 * Curtis Live's use and cost, for the developers' page (Admin > AI review > Curtis Live usage).
 * Read from what's already saved: his chats (ai_conversations / ai_messages: each answer's
 * tokens, cost and timing), the audit (agent_audit: each tool call, quick decision, limit hit,
 * and each voice conversation's start and end with its seconds and cost) and his cards
 * (agent_actions). Costs are estimates: the AI's from the gateway's price list when each answer
 * was saved, the voice's from the seconds each conversation really ran at GPT-Live's $0.05 a
 * minute (it bills by the second). A conversation counts at least a minute against the voice
 * limits however short it was; that minute isn't a cost. Ends logged before 2026-12-13 carry only
 * the counted seconds, so their real length is taken from the time between their start and end.
 */

/** Answers that never reached the AI: a card's result noted in the chat, or a page of results fetched directly. */
const NOT_AI = new Set(['agent-action', 'agent-lookup'])
/** Audit rows that aren't tool calls. */
const NOT_TOOLS = new Set(['voice', 'limits'])
const WORKED = new Set(['ok', 'proposed', 'confirmed'])

export interface LiveConversationRow {
  id: string
  staff_email: string | null
  prompt_version: string | null
}
export interface LiveMessageRow {
  conversation_id: string
  role: 'user' | 'assistant'
  model: string | null
  ttft_ms: number | null
  total_ms: number | null
  input_tokens: number | null
  cached_tokens: number | null
  output_tokens: number | null
  cost_usd: number | string | null
  error: string | null
  created_at: string
}
export interface LiveAuditRow {
  tool: string
  outcome: string
  ms: number | null
  actor_email: string | null
  cost_usd: number | string | null
  detail: string | null
  created_at: string
}
export interface LiveActionRow {
  tool: string
  status: string
  actor_email: string | null
  created_at: string
}

export interface VoiceCall {
  id: string
  who: string
  startedAt: string | null
  endedAt: string | null
  /** How long it really ran (what's billed). */
  seconds: number
  /** What it counted against the voice limits: at least the first minute. */
  counted: number
  /** `seconds` worked out from the start and end times (an end logged before the real length was). */
  estimated: boolean
  /** How it ended (ended, idle, time_limit, connection_lost, left_page, start_failed, error, new_conversation), or null when the end was never reported. */
  reason: string | null
  costUsd: number
}

export interface PersonLiveUsage {
  email: string
  conversations: number
  messages: number
  voiceCalls: number
  voiceSeconds: number
  aiCostUsd: number
  voiceCostUsd: number
  lastAt: string
}

export interface DayLiveUsage {
  day: string
  people: number
  conversations: number
  messages: number
  voiceSeconds: number
  aiCostUsd: number
  voiceCostUsd: number
}

export interface LiveUsageSummary {
  days: number
  totals: {
    costUsd: number
    aiCostUsd: number
    decisionsCostUsd: number
    voiceCostUsd: number
    /** The period's cost spread over 30 days. */
    monthUsd: number
    conversations: number
    people: number
    messages: number
    answers: number
    failedAnswers: number
    timeouts: number
    directLookups: number
    inputTokens: number
    cachedTokens: number
    outputTokens: number
    medianAnswerMs: number | null
    p90AnswerMs: number | null
    medianFirstWordMs: number | null
    toolCalls: number
    toolsWorked: number
    voiceCalls: number
    voiceSeconds: number
    /** Seconds counted against the voice limits (each conversation's first minute in full). */
    voiceCountedSeconds: number
    cardsProposed: number
    cardsConfirmed: number
    quotesSent: number
    ticketsFiled: number
    limitHits: number
  }
  byDay: DayLiveUsage[]
  byPerson: PersonLiveUsage[]
  tools: { tool: string; calls: number; worked: number; failed: number; avgMs: number | null }[]
  cards: { tool: string; proposed: number; done: number; cancelled: number; expired: number; failed: number }[]
  models: { model: string; answers: number; tokens: number; costUsd: number; medianMs: number | null; failed: number }[]
  voice: { calls: VoiceCall[]; endings: { reason: string; count: number }[]; longestSeconds: number }
  limits: { limit: string; count: number }[]
}

const n = (v: number | string | null | undefined) => {
  const x = typeof v === 'string' ? Number(v) : (v ?? 0)
  return Number.isFinite(x) ? x : 0
}

function quantile(values: number[], q: number): number | null {
  if (!values.length) return null
  const s = [...values].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(q * s.length) - 1))]
}

/** "ended <id>: idle, 95 s" / "started <id>: up to 20 min, …" */
const VOICE_ENDED = /^ended (\S+): ([a-z_]+), (\d+) s/
/** "…, used 42 s": the seconds it really ran (ends logged from 2026-12-13). */
const VOICE_USED = /, used (\d+) s/
const VOICE_STARTED = /^started (\S+):/

/** The numbers, from rows already read (kept apart from the reads so it can be tested on its own). */
export function summarizeLiveUsage(input: {
  days: number
  conversations: LiveConversationRow[]
  messages: LiveMessageRow[]
  audit: LiveAuditRow[]
  actions: LiveActionRow[]
}): LiveUsageSummary {
  const live = input.conversations.filter((c) => isLiveChat(c))
  const owner = new Map(live.map((c) => [c.id, (c.staff_email ?? 'unknown').toLowerCase()]))
  const messages = input.messages.filter((m) => owner.has(m.conversation_id))

  const people = new Map<string, PersonLiveUsage & { convs: Set<string> }>()
  const person = (email: string, at: string) => {
    const key = email.toLowerCase()
    let p = people.get(key)
    if (!p) people.set(key, (p = { email: key, conversations: 0, messages: 0, voiceCalls: 0, voiceSeconds: 0, aiCostUsd: 0, voiceCostUsd: 0, lastAt: at, convs: new Set() }))
    if (at > p.lastAt) p.lastAt = at
    return p
  }
  const daysMap = new Map<string, DayLiveUsage & { who: Set<string>; convs: Set<string> }>()
  const day = (iso: string) => {
    const key = dayKey(iso)
    let d = daysMap.get(key)
    if (!d) daysMap.set(key, (d = { day: key, people: 0, conversations: 0, messages: 0, voiceSeconds: 0, aiCostUsd: 0, voiceCostUsd: 0, who: new Set(), convs: new Set() }))
    return d
  }

  const t: LiveUsageSummary['totals'] = {
    costUsd: 0, aiCostUsd: 0, decisionsCostUsd: 0, voiceCostUsd: 0, monthUsd: 0, conversations: 0, people: 0, messages: 0, answers: 0, failedAnswers: 0,
    timeouts: 0, directLookups: 0, inputTokens: 0, cachedTokens: 0, outputTokens: 0, medianAnswerMs: null, p90AnswerMs: null, medianFirstWordMs: null,
    toolCalls: 0, toolsWorked: 0, voiceCalls: 0, voiceSeconds: 0, voiceCountedSeconds: 0, cardsProposed: 0, cardsConfirmed: 0, quotesSent: 0, ticketsFiled: 0, limitHits: 0,
  }

  // His chats: messages, answers, tokens, cost and timing.
  const answerMs: number[] = []
  const firstWordMs: number[] = []
  const models = new Map<string, { answers: number; tokens: number; costUsd: number; ms: number[]; failed: number }>()
  const activeConvs = new Set<string>()
  for (const m of messages) {
    const who = owner.get(m.conversation_id)!
    const p = person(who, m.created_at)
    const d = day(m.created_at)
    activeConvs.add(m.conversation_id)
    p.convs.add(m.conversation_id)
    d.convs.add(m.conversation_id)
    d.who.add(who)
    if (m.role === 'user') {
      t.messages++
      p.messages++
      d.messages++
      continue
    }
    if (m.model === 'agent-lookup') t.directLookups++
    if (NOT_AI.has(m.model ?? '')) continue
    t.answers++
    const model = m.model ?? 'unknown'
    let md = models.get(model)
    if (!md) models.set(model, (md = { answers: 0, tokens: 0, costUsd: 0, ms: [], failed: 0 }))
    md.answers++
    if (m.error) {
      t.failedAnswers++
      md.failed++
      if (m.error === 'timeout') t.timeouts++
      continue
    }
    const cost = n(m.cost_usd)
    const tokens = n(m.input_tokens) + n(m.output_tokens)
    t.aiCostUsd += cost
    t.inputTokens += n(m.input_tokens)
    t.cachedTokens += n(m.cached_tokens)
    t.outputTokens += n(m.output_tokens)
    p.aiCostUsd += cost
    d.aiCostUsd += cost
    md.tokens += tokens
    md.costUsd += cost
    if (m.total_ms != null) {
      answerMs.push(m.total_ms)
      md.ms.push(m.total_ms)
    }
    if (m.ttft_ms != null) firstWordMs.push(m.ttft_ms)
  }

  // The audit: tool calls, quick decisions, limits and voice conversations.
  const tools = new Map<string, { calls: number; worked: number; failed: number; ms: number[] }>()
  const limits = new Map<string, number>()
  const calls = new Map<string, VoiceCall>()
  const call = (id: string, who: string) => {
    let c = calls.get(id)
    if (!c) calls.set(id, (c = { id, who, startedAt: null, endedAt: null, seconds: 0, counted: 0, estimated: false, reason: null, costUsd: 0 }))
    return c
  }
  for (const a of input.audit) {
    const who = (a.actor_email ?? 'unknown').toLowerCase()
    if (a.tool === 'voice') {
      const ended = a.detail?.match(VOICE_ENDED)
      const started = a.detail?.match(VOICE_STARTED)
      if (ended) {
        const c = call(ended[1], who)
        const used = a.detail?.match(VOICE_USED)
        c.endedAt = a.created_at
        c.reason = ended[2]
        c.counted = Math.max(c.counted, Number(ended[3]))
        // Without the real length (an older end), the counted seconds stand in until the start is matched below.
        c.seconds = used ? Number(used[1]) : c.counted
        c.estimated = !used
        c.costUsd = used ? n(a.cost_usd) : voiceCostUsd(c.seconds)
      } else if (started) {
        call(started[1], who).startedAt = a.created_at
      }
      continue
    }
    if (a.tool === 'limits') {
      limits.set(a.detail ?? 'unknown', (limits.get(a.detail ?? 'unknown') ?? 0) + 1)
      continue
    }
    if (a.tool.startsWith('decisions:')) {
      const cost = n(a.cost_usd)
      t.decisionsCostUsd += cost
      person(who, a.created_at).aiCostUsd += cost
      day(a.created_at).aiCostUsd += cost
      continue
    }
    if (NOT_TOOLS.has(a.tool)) continue
    let tool = tools.get(a.tool)
    if (!tool) tools.set(a.tool, (tool = { calls: 0, worked: 0, failed: 0, ms: [] }))
    tool.calls++
    if (WORKED.has(a.outcome)) tool.worked++
    else if (a.outcome !== 'cancelled' && a.outcome !== 'expired') tool.failed++
    if (a.ms != null) tool.ms.push(a.ms)
  }
  for (const c of calls.values()) {
    // An older end: it ran no longer than from its start to its end (its first minute was counted in full).
    if (c.estimated && c.startedAt && c.endedAt) {
      c.seconds = Math.min(c.counted, Math.max(0, Math.round((Date.parse(c.endedAt) - Date.parse(c.startedAt)) / 1000)))
      c.costUsd = voiceCostUsd(c.seconds)
    }
    const at = c.startedAt ?? c.endedAt!
    const p = person(c.who, at)
    const d = day(at)
    p.voiceCalls++
    p.voiceSeconds += c.seconds
    p.voiceCostUsd += c.costUsd
    d.voiceSeconds += c.seconds
    d.voiceCostUsd += c.costUsd
    d.who.add(c.who)
    t.voiceSeconds += c.seconds
    t.voiceCountedSeconds += c.counted
    t.voiceCostUsd += c.costUsd
  }
  t.voiceCalls = calls.size

  // His cards: what he offered, and what people said yes to.
  const cards = new Map<string, { proposed: number; done: number; cancelled: number; expired: number; failed: number }>()
  for (const a of input.actions) {
    let c = cards.get(a.tool)
    if (!c) cards.set(a.tool, (c = { proposed: 0, done: 0, cancelled: 0, expired: 0, failed: 0 }))
    c.proposed++
    if (a.status === 'done') c.done++
    else if (a.status === 'cancelled') c.cancelled++
    else if (a.status === 'expired' || a.status === 'proposed') c.expired++
    else if (a.status === 'failed' || a.status === 'blocked') c.failed++
  }

  t.conversations = activeConvs.size
  t.people = new Set([...people.values()].map((p) => p.email)).size
  t.medianAnswerMs = quantile(answerMs, 0.5)
  t.p90AnswerMs = quantile(answerMs, 0.9)
  t.medianFirstWordMs = quantile(firstWordMs, 0.5)
  t.toolCalls = [...tools.values()].reduce((s, x) => s + x.calls, 0)
  t.toolsWorked = [...tools.values()].reduce((s, x) => s + x.worked, 0)
  t.cardsProposed = [...cards.values()].reduce((s, x) => s + x.proposed, 0)
  t.cardsConfirmed = [...cards.values()].reduce((s, x) => s + x.done, 0)
  t.quotesSent = cards.get('send_quote')?.done ?? 0
  t.ticketsFiled = cards.get('file_ticket')?.done ?? 0
  t.limitHits = [...limits.values()].reduce((s, x) => s + x, 0)
  t.costUsd = t.aiCostUsd + t.decisionsCostUsd + t.voiceCostUsd
  t.monthUsd = input.days > 0 ? (t.costUsd / input.days) * 30 : 0

  const endings = new Map<string, number>()
  for (const c of calls.values()) endings.set(c.reason ?? 'not_reported', (endings.get(c.reason ?? 'not_reported') ?? 0) + 1)

  return {
    days: input.days,
    totals: t,
    byDay: [...daysMap.values()].map(({ who, convs, ...d }) => ({ ...d, people: who.size, conversations: convs.size })).sort((a, b) => b.day.localeCompare(a.day)),
    byPerson: [...people.values()]
      .map(({ convs, ...p }) => ({ ...p, conversations: convs.size }))
      .sort((a, b) => b.aiCostUsd + b.voiceCostUsd - (a.aiCostUsd + a.voiceCostUsd) || b.lastAt.localeCompare(a.lastAt)),
    tools: [...tools.entries()]
      .map(([tool, x]) => ({ tool, calls: x.calls, worked: x.worked, failed: x.failed, avgMs: x.ms.length ? Math.round(x.ms.reduce((s, v) => s + v, 0) / x.ms.length) : null }))
      .sort((a, b) => b.calls - a.calls),
    cards: [...cards.entries()].map(([tool, c]) => ({ tool, ...c })).sort((a, b) => b.proposed - a.proposed),
    models: [...models.entries()]
      .map(([model, x]) => ({ model, answers: x.answers, tokens: x.tokens, costUsd: x.costUsd, medianMs: quantile(x.ms, 0.5), failed: x.failed }))
      .sort((a, b) => b.answers - a.answers),
    voice: {
      calls: [...calls.values()].sort((a, b) => (b.startedAt ?? b.endedAt ?? '').localeCompare(a.startedAt ?? a.endedAt ?? '')),
      endings: [...endings.entries()].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count),
      longestSeconds: Math.max(0, ...[...calls.values()].map((c) => c.seconds)),
    },
    limits: [...limits.entries()].map(([limit, count]) => ({ limit, count })).sort((a, b) => b.count - a.count),
  }
}

/** Ids in pieces, so a long list never makes a request too long. */
function chunks<T>(list: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

/** Curtis Live's use on the days picked on the page's date bar (store-time days, both included). */
export async function liveUsage(w: Pick<Window, 'from' | 'to' | 'days'>) {
  const db = createAdminClient()
  const days = w.days
  const since = dayStartIso(w.from)
  const until = dayStartIso(shiftDay(w.to, 1))

  const { data: convs } = await db.from('ai_conversations').select('id, staff_email, prompt_version').eq('assistant', 'staff').gte('last_message_at', since).limit(5000)
  const conversations = ((convs ?? []) as LiveConversationRow[]).filter((c) => isLiveChat(c))
  const messages: LiveMessageRow[] = []
  for (const ids of chunks(conversations.map((c) => c.id), 150)) {
    const { data } = await db
      .from('ai_messages')
      .select('conversation_id, role, model, ttft_ms, total_ms, input_tokens, cached_tokens, output_tokens, cost_usd, error, created_at')
      .in('conversation_id', ids)
      .gte('created_at', since)
      .lt('created_at', until)
      .limit(50_000)
    messages.push(...((data ?? []) as LiveMessageRow[]))
  }
  const [audit, actions, today] = await Promise.all([
    db.from('agent_audit').select('tool, outcome, ms, actor_email, cost_usd, detail, created_at').eq('agent', LIVE_AGENT_ID).gte('created_at', since).lt('created_at', until).limit(50_000),
    db.from('agent_actions').select('tool, status, actor_email, created_at').eq('agent', LIVE_AGENT_ID).gte('created_at', since).lt('created_at', until).limit(10_000),
    voiceSecondsToday('all'),
  ])

  const summary = summarizeLiveUsage({ days, conversations, messages, audit: (audit.data ?? []) as LiveAuditRow[], actions: (actions.data ?? []) as LiveActionRow[] })
  const cfg = voiceConfig()
  return {
    ...summary,
    voiceSettings: { on: cfg.on, model: cfg.model, voice: cfg.voice, sessionMinutes: cfg.sessionSeconds / 60, personMinutesPerDay: cfg.personSecondsPerDay / 60, siteMinutesPerDay: cfg.siteSecondsPerDay / 60 },
    /** Voice seconds counted against the site's daily limit right now (the same count the limit uses). */
    siteVoiceSecondsToday: today.site,
    auditMissing: isMissingTable(audit.error),
  }
}
