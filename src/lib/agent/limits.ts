import { createAdminClient } from '@/lib/supabase/admin'
import { memo, forget } from '@/lib/portal/admin/cache'
import { isMissingTable } from '@/lib/portal/admin/permissions'
import { hit, peek } from '@/lib/security/rate-limit'
import { assistantSettings, isConfigured } from '@/lib/ai/config'

/**
 * Every cut-off for the agents, in one place (docs/agents/architecture.md, section 4).
 *
 * Counted with the shared rate limiter (038_rate_limits.sql), so the counts
 * hold across Vercel instances. Daily windows are UTC days. Cost is counted
 * in millionths of a dollar so it fits the limiter's whole-number counts.
 *
 * Each default can be changed without a code change:
 *   - an environment variable, CURTIS_<NAME> (e.g. CURTIS_USER_COST_PER_DAY_USD=3), then redeploy;
 *   - or from the usage page (agent_settings.limits, migration 059), at once.
 * The page's value wins over the variable.
 *
 * The kill switch: CURTIS=off in the environment, or the switch on the usage
 * page. Either sends everyone to the plain ticket form.
 */

export interface AgentLimits {
  userMessagesPer5Min: number
  userMessagesPerDay: number
  globalMessagesPerHour: number
  turnsPerChat: number
  userTokensPerDay: number
  userCostPerDayUsd: number
  globalTokensPerDay: number
  globalCostPerDayUsd: number
  toolCallsPerTurn: number
  turnTimeoutMs: number
  toolTimeoutMs: number
  decisionTimeoutMs: number
  proposalMinutes: number
}

export const DEFAULT_LIMITS: AgentLimits = {
  userMessagesPer5Min: 20,
  userMessagesPerDay: 200,
  globalMessagesPerHour: 600,
  turnsPerChat: 40,
  userTokensPerDay: 400_000,
  userCostPerDayUsd: 2,
  globalTokensPerDay: 5_000_000,
  globalCostPerDayUsd: 25,
  toolCallsPerTurn: 6,
  turnTimeoutMs: 60_000,
  toolTimeoutMs: 15_000,
  decisionTimeoutMs: 5_000,
  proposalMinutes: 30,
}

/**
 * The most a limit may be set to. A turn can take a decision (routing, before the turn's timer
 * starts), the turn's own time, and a lookup that was already running when that ran out (it isn't
 * interrupted): together they stay under the chat route's 120-second maxDuration, past which the
 * platform stops the function and the turn is neither saved nor charged. 10 + 75 + 20 = 105.
 */
export const LIMIT_MAX: Partial<Record<keyof AgentLimits, number>> = {
  toolCallsPerTurn: 20,
  turnTimeoutMs: 75_000,
  toolTimeoutMs: 20_000,
  decisionTimeoutMs: 10_000,
  proposalMinutes: 24 * 60,
}

/** What each limit means, for the usage page. */
export const LIMIT_LABELS: Record<keyof AgentLimits, string> = {
  userMessagesPer5Min: 'Messages per person, 5 minutes',
  userMessagesPerDay: 'Messages per person, per day',
  globalMessagesPerHour: 'Messages from everyone, per hour',
  turnsPerChat: 'Messages in one chat',
  userTokensPerDay: 'Tokens per person, per day',
  userCostPerDayUsd: 'Cost per person, per day (USD)',
  globalTokensPerDay: 'Tokens for everyone, per day',
  globalCostPerDayUsd: 'Cost for everyone, per day (USD)',
  toolCallsPerTurn: 'Lookups and actions per message',
  turnTimeoutMs: 'Time per message (ms)',
  toolTimeoutMs: 'Time per lookup (ms)',
  decisionTimeoutMs: 'Time per decision (ms)',
  proposalMinutes: 'Minutes to confirm an action',
}

const envName = (key: string) => `CURTIS_${key.replace(/[A-Z]/g, (c) => `_${c}`).toUpperCase()}`

/** The limits, with environment overrides and then the usage page's overrides applied. Bad values are ignored. */
export function resolveLimits(stored: Partial<Record<string, unknown>> = {}): AgentLimits {
  const out = { ...DEFAULT_LIMITS }
  for (const key of Object.keys(DEFAULT_LIMITS) as (keyof AgentLimits)[]) {
    for (const raw of [process.env[envName(key)], stored[key]]) {
      const n = Number(raw)
      if (raw != null && raw !== '' && Number.isFinite(n) && n > 0) out[key] = Math.min(n, LIMIT_MAX[key] ?? Infinity)
    }
  }
  return out
}

export interface AgentSettings {
  /** The switch on the usage page (true when it has never been set, or 059 isn't applied). */
  switchOn: boolean
  limits: AgentLimits
  stored: Partial<AgentLimits>
  updatedBy: string | null
  updatedAt: string | null
  /** False before migration 059: the page can't change anything yet. */
  saved: boolean
}

const SETTINGS_KEY = 'agent:settings'

export function agentSettings(): Promise<AgentSettings> {
  return memo(SETTINGS_KEY, 15_000, async () => {
    const { data, error } = await createAdminClient().from('agent_settings').select('curtis_on, limits, updated_by, updated_at').eq('id', true).maybeSingle()
    if (error && !isMissingTable(error)) console.error('[agent] settings not read', error.message)
    const stored = (data?.limits && typeof data.limits === 'object' ? data.limits : {}) as Partial<AgentLimits>
    return {
      switchOn: data ? data.curtis_on !== false : true,
      limits: resolveLimits(stored),
      stored,
      updatedBy: (data?.updated_by as string | null) ?? null,
      updatedAt: (data?.updated_at as string | null) ?? null,
      saved: !error,
    }
  })
}

/**
 * The limits for one agent: the shared ones, raised to the agent's own floors (Curtis Live: every
 * thing said hands-free is a message) wherever neither the usage page nor a CURTIS_<NAME>
 * environment variable sets that limit. A value set either way wins, so it can still slow
 * everyone down.
 */
export function limitsWithFloors(settings: Pick<AgentSettings, 'limits' | 'stored'>, floors: Partial<AgentLimits> | undefined): AgentLimits {
  if (!floors) return settings.limits
  const out = { ...settings.limits }
  for (const [key, floor] of Object.entries(floors) as [keyof AgentLimits, number][]) {
    const setByHand = settings.stored[key] != null || Boolean(process.env[envName(key)]?.trim())
    if (!setByHand && typeof floor === 'number') out[key] = Math.min(Math.max(out[key], floor), LIMIT_MAX[key] ?? Infinity)
  }
  return out
}

export function forgetAgentSettings() {
  forget(SETTINGS_KEY)
}

export type Unavailable = 'env_off' | 'off' | 'not_configured'

export const UNAVAILABLE_MESSAGE: Record<Unavailable, string> = {
  env_off: 'Crazy Curtis is switched off for now. File a ticket below and it goes straight to the developers.',
  off: 'Crazy Curtis is switched off for now. File a ticket below and it goes straight to the developers.',
  not_configured: 'Crazy Curtis can’t reach his AI right now. File a ticket below and it goes straight to the developers.',
}

/**
 * Who is told: staff (the admin's Curtis, with a ticket form below the chat) or contractors (Crazy
 * Curtis in the contractor portal).
 */
export type Audience = 'staff' | 'contractor'

/**
 * For contractors, only why Curtis can't answer. When he can't, the portal chat's own box sends what
 * they type to the Crazy Seal team, and the chat says that once, in bold, after this message
 * (src/components/contractor/curtis/CurtisChat.tsx): a message that said it too read it twice.
 */
const UNAVAILABLE_WHY: Record<Unavailable, string> = {
  env_off: 'Crazy Curtis is switched off for now.',
  off: 'Crazy Curtis is switched off for now.',
  not_configured: 'Crazy Curtis can’t reach his AI right now.',
}

/**
 * Whether staff (or, with audience 'contractor', contractors in their portal) get Curtis, or the
 * plain form, and why not. CURTIS=off and the usage page's switch turn off both; CURTIS_PORTAL=off
 * turns off only the contractors' chat (their chat box then sends to the Crazy Seal team).
 */
export async function curtisStatus(audience: Audience = 'staff'): Promise<{ available: true; reason: null; message: null } | { available: false; reason: Unavailable; message: string }> {
  const off = (name: string) => (process.env[name] ?? '').trim().toLowerCase() === 'off'
  const reason: Unavailable | null =
    off('CURTIS') || (audience === 'contractor' && off('CURTIS_PORTAL'))
      ? 'env_off'
      : !(await agentSettings()).switchOn
        ? 'off'
        : !isConfigured(assistantSettings(audience === 'contractor' ? 'dealer' : 'staff').model)
          ? 'not_configured'
          : null
  return reason ? { available: false, reason, message: audience === 'staff' ? UNAVAILABLE_MESSAGE[reason] : UNAVAILABLE_WHY[reason] } : { available: true, reason: null, message: null }
}

// ─── Counting ───

const DAY = 86_400
const toMicros = (usd: number) => Math.max(0, Math.round(usd * 1_000_000))

export type LimitHit =
  | { ok: true }
  | {
      ok: false
      /** What ran out, for the audit log and the usage page. */
      limit: 'off' | 'turns' | 'user_rate' | 'user_day' | 'global_rate' | 'user_tokens' | 'user_cost' | 'global_tokens' | 'global_cost'
      message: string
      /** The person should be shown the ticket form now. */
      fallback: boolean
      status: 429 | 503
    }

/** After why, what staff can do instead. Contractors are told by their chat (UNAVAILABLE_WHY). */
const STAFF_FORM = ' You can still file a ticket: it goes straight to the developers.'

/**
 * Before a message goes to the model: the switch, the chat's length, the
 * person's and everyone's message rates (this message counts), and what's
 * left of today's tokens and cost.
 */
export async function checkBeforeTurn(input: { agent: string; who: string; turnsSoFar: number; floors?: Partial<AgentLimits>; audience?: Audience }): Promise<LimitHit> {
  const audience = input.audience ?? 'staff'
  const status = await curtisStatus(audience)
  if (!status.available) return { ok: false, limit: 'off', message: status.message, fallback: true, status: 503 }
  const FORM = audience === 'staff' ? STAFF_FORM : ''
  const limits = limitsWithFloors(await agentSettings(), input.floors)
  if (input.turnsSoFar >= limits.turnsPerChat) {
    return { ok: false, limit: 'turns', message: 'This chat is getting long. Start a new chat so I can keep up.', fallback: false, status: 429 }
  }
  const who = input.who.toLowerCase()
  const [burst, day] = await Promise.all([hit(`${input.agent}-msg-5m`, who, 300), hit(`${input.agent}-msg-day`, who, DAY)])
  if (burst > limits.userMessagesPer5Min) {
    return { ok: false, limit: 'user_rate', message: `You’re sending messages quickly. Give me a minute.${FORM}`, fallback: false, status: 429 }
  }
  if (day > limits.userMessagesPerDay) {
    return { ok: false, limit: 'user_day', message: `That’s all the messages I can take from you today.${FORM}`, fallback: true, status: 429 }
  }
  const [tokens, cost, allTokens, allCost] = await Promise.all([
    peek(`${input.agent}-tokens-day`, who, DAY),
    peek(`${input.agent}-cost-day`, who, DAY),
    peek(`${input.agent}-tokens-day`, 'all', DAY),
    peek(`${input.agent}-cost-day`, 'all', DAY),
  ])
  if (tokens >= limits.userTokensPerDay) return { ok: false, limit: 'user_tokens', message: `You’ve used today’s share of my time.${FORM}`, fallback: true, status: 429 }
  if (cost >= toMicros(limits.userCostPerDayUsd)) return { ok: false, limit: 'user_cost', message: `You’ve used today’s share of my time.${FORM}`, fallback: true, status: 429 }
  if (allTokens >= limits.globalTokensPerDay || allCost >= toMicros(limits.globalCostPerDayUsd)) {
    console.error(`[agent] ${input.agent}: today's overall limit reached`)
    return { ok: false, limit: allTokens >= limits.globalTokensPerDay ? 'global_tokens' : 'global_cost', message: `I’ve reached today’s limit for everyone.${FORM}`, fallback: true, status: 429 }
  }
  // Everyone's hourly count goes up last, only for a message that passed every other limit, so one
  // person (or a stuck page retrying) can't use up everyone's hour.
  if ((await hit(`${input.agent}-msg-hour`, 'all', 3600)) > limits.globalMessagesPerHour) {
    console.error(`[agent] ${input.agent}: everyone's hourly message limit reached`)
    return { ok: false, limit: 'global_rate', message: `I’m very busy right now.${FORM}`, fallback: true, status: 429 }
  }
  return { ok: true }
}

/** After a turn (or a decision): adds its tokens and cost to today's counts. */
export async function chargeUsage(input: { agent: string; who: string; tokens: number; costUsd: number | null }): Promise<void> {
  const who = input.who.toLowerCase()
  const tokens = Math.max(0, Math.round(input.tokens))
  const micros = toMicros(input.costUsd ?? 0)
  await Promise.all([
    tokens ? hit(`${input.agent}-tokens-day`, who, DAY, tokens) : null,
    tokens ? hit(`${input.agent}-tokens-day`, 'all', DAY, tokens) : null,
    micros ? hit(`${input.agent}-cost-day`, who, DAY, micros) : null,
    micros ? hit(`${input.agent}-cost-day`, 'all', DAY, micros) : null,
  ])
}

/** Today's counts for one person (or everyone, with who = 'all'), for the usage page. */
export async function usageToday(agent: string, who: string): Promise<{ messages: number; tokens: number; costUsd: number }> {
  const key = who === 'all' ? 'all' : who.toLowerCase()
  const [messages, tokens, micros] = await Promise.all([
    who === 'all' ? Promise.resolve(0) : peek(`${agent}-msg-day`, key, DAY),
    peek(`${agent}-tokens-day`, key, DAY),
    peek(`${agent}-cost-day`, key, DAY),
  ])
  return { messages, tokens, costUsd: micros / 1_000_000 }
}
