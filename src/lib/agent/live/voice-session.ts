import { createHmac, timingSafeEqual } from 'node:crypto'
import { getVercelOidcToken } from '@vercel/oidc'
import { hit, peek } from '@/lib/security/rate-limit'
import { DEFAULT_VOICE, DEFAULT_VOICE_MODEL, isVoiceId, VOICE_CENTS_PER_MINUTE, VOICE_DEFAULTS, VOICE_MIN_SECONDS, type VoiceId } from './voice'

/**
 * The server's side of talking with Curtis Live (./voice.ts): the settings, the gateway pass for
 * one conversation, the conversation's signed ticket, and the minutes it used.
 *
 *   AI_LIVE_VOICE=off                       no voice conversations (Talk falls back to live words)
 *   AI_LIVE_VOICE_MODEL=openai/gpt-live-1.1 the gateway's GPT-Live model
 *   AI_LIVE_VOICE_NAME=cedar                Curtis's voice (one of VOICES)
 *   CURTIS_VOICE_SESSION_MINUTES=20         one conversation at most
 *   CURTIS_VOICE_MINUTES_PER_DAY=120        one person, a day (UTC)
 *   CURTIS_VOICE_SITE_MINUTES_PER_DAY=1200  everyone together, a day ($60 at list price)
 *
 * Minutes are counted from what the page reports (every 20 s and at the end), held to the time
 * that really passed since the conversation started and to its limit. The first minute is counted
 * when it starts (so starting costs something even if the page never reports). What a conversation
 * has been charged so far travels in its signed ticket, re-signed with each report, so no
 * server-side counter has to outlive the day. They're kept apart from the agent's own token and cost
 * counts, so a long talk never locks the back office out of its turns.
 */

export interface VoiceConfig {
  on: boolean
  model: string
  voice: VoiceId
  sessionSeconds: number
  personSecondsPerDay: number
  siteSecondsPerDay: number
}

const DAY = 86_400

function minutes(name: string, fallback: number, max: number): number {
  const n = Number(process.env[name]?.trim())
  return Number.isFinite(n) && n >= 1 ? Math.min(Math.floor(n), max) : fallback
}

export function voiceConfig(): VoiceConfig {
  const model = process.env.AI_LIVE_VOICE_MODEL?.trim() || DEFAULT_VOICE_MODEL
  const voice = process.env.AI_LIVE_VOICE_NAME?.trim().toLowerCase()
  return {
    on: process.env.AI_LIVE_VOICE?.trim().toLowerCase() !== 'off',
    model: model.includes('/') ? model : `openai/${model}`,
    voice: isVoiceId(voice) ? voice : DEFAULT_VOICE,
    sessionSeconds: minutes('CURTIS_VOICE_SESSION_MINUTES', VOICE_DEFAULTS.sessionMinutes, 60) * 60,
    personSecondsPerDay: minutes('CURTIS_VOICE_MINUTES_PER_DAY', VOICE_DEFAULTS.personMinutesPerDay, 24 * 60) * 60,
    siteSecondsPerDay: minutes('CURTIS_VOICE_SITE_MINUTES_PER_DAY', VOICE_DEFAULTS.siteMinutesPerDay, 100_000) * 60,
  }
}

// ─── The gateway pass ───

const CLIENT_SECRETS_URL = 'https://ai-gateway.vercel.sh/v1/realtime/client-secrets'

/** The gateway credential: the API key, or on Vercel the deployment's OIDC token. Null when there's neither. */
export async function gatewayCredential(): Promise<{ token: string; method: 'api-key' | 'oidc' } | null> {
  const key = process.env.AI_GATEWAY_API_KEY?.trim()
  if (key) return { token: key, method: 'api-key' }
  if (process.env.VERCEL_OIDC_TOKEN || process.env.VERCEL) {
    const token = await getVercelOidcToken().catch(() => undefined)
    if (token) return { token, method: 'oidc' }
  }
  return null
}

export class GatewayRefused extends Error {}

/**
 * A single-use, short-lived pass for one GPT-Live connection, made for `model` only. The browser
 * opens the Live socket with it; the gateway credential never leaves the server.
 */
export async function mintVoicePass(model: string, cred: { token: string; method: 'api-key' | 'oidc' }): Promise<{ token: string; expiresAt: number | null }> {
  const res = await fetch(CLIENT_SECRETS_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${cred.token}`, 'Content-Type': 'application/json', 'ai-gateway-auth-method': cred.method, 'ai-gateway-protocol-version': '0.0.1' },
    body: JSON.stringify({ model, routeKind: 'live' }),
    signal: AbortSignal.timeout(8000),
    cache: 'no-store',
  })
  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    throw new GatewayRefused(`client secret ${res.status}: ${detail.slice(0, 300)}`)
  }
  const body = (await res.json().catch(() => ({}))) as { token?: unknown; expiresAt?: unknown }
  if (typeof body.token !== 'string' || !body.token) throw new GatewayRefused('client secret answer had no token')
  return { token: body.token, expiresAt: typeof body.expiresAt === 'number' ? body.expiresAt : null }
}

// ─── The conversation's ticket ───

/**
 * Who a conversation belongs to, when it started, how long it may run, and the seconds charged for it
 * so far. Signed, so the page can't change it; each report answers with the ticket re-signed.
 */
export interface VoiceTicket {
  id: string
  email: string
  startedAt: number
  maxSeconds: number
  charged: number
}

function secret(): Buffer {
  const key = process.env.SUPABASE_SECRET_KEY
  // Without the key anyone could make tickets: never fall back to a known one in production.
  if (!key && process.env.NODE_ENV === 'production') throw new Error('SUPABASE_SECRET_KEY is not set')
  return createHmac('sha256', key ?? 'dev-only').update('cs-curtis-voice:v1').digest()
}
const sign = (payload: string) => createHmac('sha256', secret()).update(payload).digest('base64url')

export function signVoiceTicket(t: VoiceTicket): string {
  const payload = Buffer.from(JSON.stringify(t)).toString('base64url')
  return `${payload}.${sign(payload)}`
}

/** The ticket, when it's genuine, this person's, and not older than its conversation could run (plus ten minutes for the last report). */
export function readVoiceTicket(raw: unknown, email: string, now = Date.now()): VoiceTicket | null {
  if (typeof raw !== 'string' || raw.length > 600) return null
  const [payload, mac] = raw.split('.')
  if (!payload || !mac) return null
  const want = Buffer.from(sign(payload))
  const got = Buffer.from(mac)
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null
  let t: VoiceTicket
  try {
    t = JSON.parse(Buffer.from(payload, 'base64url').toString())
  } catch {
    return null
  }
  if (typeof t?.id !== 'string' || typeof t.email !== 'string' || typeof t.startedAt !== 'number' || typeof t.maxSeconds !== 'number' || typeof t.charged !== 'number') return null
  if (t.email !== email.toLowerCase()) return null
  if (now - t.startedAt > (t.maxSeconds + 600) * 1000) return null
  return t
}

// ─── Minutes ───

const PERSON = 'curtis-voice-sec-day'
/** A conversation's own high-water mark, beside the ticket's: an old ticket sent again can't count its seconds twice. */
const MARK = 'curtis-voice-mark'

/** Seconds of talk today: this person's, and everyone's. */
export async function voiceSecondsToday(email: string): Promise<{ person: number; site: number }> {
  const [person, site] = await Promise.all([peek(PERSON, email.toLowerCase(), DAY), peek(PERSON, 'all', DAY)])
  return { person, site }
}

async function add(email: string, seconds: number) {
  if (seconds > 0) await Promise.all([hit(PERSON, email.toLowerCase(), DAY, seconds), hit(PERSON, 'all', DAY, seconds)])
}

/** A new conversation's ticket, with its first minute already counted for the person and the site. */
export async function openVoiceTicket(t: Omit<VoiceTicket, 'charged'>): Promise<VoiceTicket> {
  const charged = Math.min(VOICE_MIN_SECONDS, t.maxSeconds)
  await Promise.all([add(t.email, charged), hit(MARK, t.id, DAY, charged)])
  return { ...t, charged }
}

/**
 * Counts what a conversation used so far. `reported` is the page's figure; it's held to the time
 * since the ticket was made and to the conversation's limit, and only what's new since what was
 * counted (the larger of the ticket's `charged` and the conversation's mark) is added. Returns the
 * ticket to use next (re-signed with the new total). The mark lives a day, so an old ticket sent
 * again counts nothing; across midnight UTC the ticket's own count still holds. Two reports at the
 * same moment (a closing tab's beacon racing a heartbeat) can still count one stretch twice; never fewer.
 * `used` and `costUsd` are the time it really ran so far (held the same way) and its list price: a
 * ten-second conversation counts a minute against the limits but costs ten seconds.
 */
export async function chargeVoice(ticket: VoiceTicket, reported: unknown, now = Date.now()): Promise<{ ticket: VoiceTicket; added: number; total: number; used: number; costUsd: number }> {
  const elapsed = (now - ticket.startedAt) / 1000
  const asked = typeof reported === 'number' && Number.isFinite(reported) ? reported : 0
  const seconds = Math.floor(Math.max(0, Math.min(asked, elapsed + 5, ticket.maxSeconds + 60)))
  const mark = await peek(MARK, ticket.id, DAY)
  const counted = Math.max(ticket.charged, mark)
  const added = Math.max(0, seconds - counted)
  const total = counted + added
  await Promise.all([add(ticket.email, added), total > mark ? hit(MARK, ticket.id, DAY, total - mark) : null])
  // `total` is what counts against the limits (never under the first minute, so starting is never
  // free); `used` is the time the conversation really ran, which is what GPT-Live bills (by the second).
  return { ticket: { ...ticket, charged: total }, added, total, used: seconds, costUsd: voiceCostUsd(seconds) }
}

/** List price for so many seconds, in dollars. */
export function voiceCostUsd(seconds: number): number {
  return Math.round((seconds * VOICE_CENTS_PER_MINUTE * 100) / 60) / 10_000
}
