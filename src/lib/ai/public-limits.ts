import { SUPPORT_PHONE } from '@/lib/pro/config'
import { clientIp, overLimit, type RateRule } from '@/lib/security/rate-limit'

/**
 * How much anyone on the internet can use Crazy Curtis, the chat on
 * crazyseal.com, and its "Talk to a person" form. Every limit is counted in
 * Postgres (src/lib/security/rate-limit.ts), so it holds across Vercel's
 * servers, and falls back to a per-server count if the database is down.
 *
 * Layers, from the outside in:
 *   - Same-origin: other websites can't post to these routes (src/proxy.ts).
 *   - Turnstile: a new chat, and a request to a person sent without a chat,
 *     need Cloudflare's human check.
 *   - Per visitor (IP): a burst limit and a daily one, for messages, new
 *     chats, reopening a chat, and requests to a person.
 *   - Per chat: at most MAX_TURNS messages (src/lib/ai/config.ts), and a few
 *     requests to a person a day.
 *   - Per email address: a few "we got your message" emails a day, so the
 *     form can't be used to flood someone's inbox.
 *   - Whole site: a daily ceiling on Curtis's AI answers (what he can cost)
 *     and on requests to a person. Above it Curtis says he's busy; Track my
 *     order and the phone number still work.
 * The order lookup has its own limits (LOOKUP_LIMITS in src/lib/orders/lookup.ts).
 *
 * The numbers are generous for a person and a household or office sharing an
 * IP; the two site-wide ceilings can be changed with env vars, no code change:
 *   AI_CUSTOMER_DAILY_MESSAGES  Curtis's AI answers a day, site-wide (default 3000)
 *   SITE_HANDOFF_DAILY          requests to a person a day, site-wide (default 300)
 */

export const SITE_CHAT_LIMITS = {
  /** Messages from one IP: a burst, then a day. */
  ipBurst: { max: 20, windowSeconds: 5 * 60 },
  ipDaily: { max: 150, windowSeconds: 86_400 },
  /** New chats from one IP (each also passes Turnstile). */
  newChatsHourly: { max: 10, windowSeconds: 60 * 60 },
  newChatsDaily: { max: 30, windowSeconds: 86_400 },
  /** Reopening a saved chat (a read of the chat so far). */
  ipReads: { max: 60, windowSeconds: 5 * 60 },
} satisfies Record<string, RateRule>

export const HANDOFF_LIMITS = {
  /** Requests to a person from one IP: a burst, then a day. */
  ipBurst: { max: 5, windowSeconds: 10 * 60 },
  ipDaily: { max: 10, windowSeconds: 86_400 },
  /** From one chat, a day. */
  perChatDaily: { max: 3, windowSeconds: 86_400 },
  /** "We got your message" emails to one address, a day. */
  perEmailDaily: { max: 3, windowSeconds: 86_400 },
} satisfies Record<string, RateRule>

function envCount(name: string, fallback: number): number {
  const n = Number(process.env[name])
  return Number.isInteger(n) && n > 0 ? n : fallback
}

/** Curtis's AI answers a day across the whole site. */
export function siteChatCeiling(): RateRule {
  return { max: envCount('AI_CUSTOMER_DAILY_MESSAGES', 3000), windowSeconds: 86_400 }
}

/** Requests to a person a day across the whole site. */
export function handoffCeiling(): RateRule {
  return { max: envCount('SITE_HANDOFF_DAILY', 300), windowSeconds: 86_400 }
}

/** A refusal for the widget to show: the status and the sentence it shows. */
export interface Refusal {
  status: number
  error: string
}

const ip = (request: Request) => `ip:${clientIp(request) ?? 'unknown'}`

const SLOW_DOWN = 'You’re sending messages too quickly. Please wait a minute.'
const ENOUGH_TODAY = `That’s a lot of questions for one day, so Curtis is taking a break. You can still track your order or talk to a person below, or call us at ${SUPPORT_PHONE}.`
const TOO_MANY_CHATS = `That’s a lot of new chats from here today. Please carry on in this one, or call us at ${SUPPORT_PHONE}.`
const BUSY = `Curtis is very busy right now. You can still track your order or talk to a person below, or call us at ${SUPPORT_PHONE}.`
const ENOUGH_REQUESTS = `You’ve sent us a few requests already today, and the team will answer them by email. If it’s urgent, call us at ${SUPPORT_PHONE}.`
const REQUESTS_BUSY = `We can’t take more requests here right now. Please call us at ${SUPPORT_PHONE} or email info@crazyseal.com.`

/** Logs a ceiling being reached at most once an hour per server, so it shows in Vercel's logs without flooding them. */
const lastLogged = new Map<string, number>()
function logCeiling(what: string, rule: RateRule) {
  const now = Date.now()
  if (now - (lastLogged.get(what) ?? 0) < 60 * 60_000) return
  lastLogged.set(what, now)
  console.error(`[public-limits] ${what}: the site-wide limit of ${rule.max} a day is reached. Raise it with its env var if this is real traffic.`)
}

/** Every chat message: the IP's burst, then its day. Checked before anything else is read. */
export async function chatMessageRefused(request: Request): Promise<Refusal | null> {
  if (await overLimit('site-chat', ip(request), SITE_CHAT_LIMITS.ipBurst)) return { status: 429, error: SLOW_DOWN }
  if (await overLimit('site-chat-day', ip(request), SITE_CHAT_LIMITS.ipDaily)) return { status: 429, error: ENOUGH_TODAY }
  return null
}

/** A new chat, once it has passed Turnstile: the IP's new chats this hour and today. */
export async function newChatRefused(request: Request): Promise<Refusal | null> {
  if (await overLimit('site-chat-new', ip(request), SITE_CHAT_LIMITS.newChatsHourly)) return { status: 429, error: TOO_MANY_CHATS }
  if (await overLimit('site-chat-new-day', ip(request), SITE_CHAT_LIMITS.newChatsDaily)) return { status: 429, error: TOO_MANY_CHATS }
  return null
}

/** The whole site's AI answers today, counted last, just before Curtis answers. */
export async function siteChatCeilingRefused(): Promise<Refusal | null> {
  const rule = siteChatCeiling()
  if (!(await overLimit('site-chat-all', 'site', rule))) return null
  logCeiling('Curtis’s AI answers', rule)
  return { status: 503, error: BUSY }
}

/** Reopening a chat: a read, but still bounded. */
export async function chatReadRefused(request: Request): Promise<boolean> {
  return overLimit('site-chat-read', ip(request), SITE_CHAT_LIMITS.ipReads)
}

/** "Talk to a person", before the form is read: the IP's burst, then its day. */
export async function handoffRefused(request: Request): Promise<Refusal | null> {
  if (await overLimit('site-handoff', ip(request), HANDOFF_LIMITS.ipBurst)) return { status: 429, error: 'Please wait a few minutes before sending another request.' }
  if (await overLimit('site-handoff-day', ip(request), HANDOFF_LIMITS.ipDaily)) return { status: 429, error: ENOUGH_REQUESTS }
  return null
}

/**
 * "Talk to a person", once the form is valid: this chat's requests today, the
 * email address's confirmation emails today, then the whole site's requests.
 */
export async function handoffSendRefused(conversationId: string | null, email: string): Promise<Refusal | null> {
  if (conversationId && (await overLimit('site-handoff-chat', `chat:${conversationId}`, HANDOFF_LIMITS.perChatDaily))) return { status: 429, error: ENOUGH_REQUESTS }
  if (await overLimit('site-handoff-email', `email:${email}`, HANDOFF_LIMITS.perEmailDaily)) return { status: 429, error: ENOUGH_REQUESTS }
  const rule = handoffCeiling()
  if (await overLimit('site-handoff-all', 'site', rule)) {
    logCeiling('Requests to a person', rule)
    return { status: 503, error: REQUESTS_BUSY }
  }
  return null
}

/** A request that started its own chat counts as that chat's first, so the chat's daily limit holds from the start. */
export async function countHandoffForNewChat(conversationId: string): Promise<void> {
  await overLimit('site-handoff-chat', `chat:${conversationId}`, HANDOFF_LIMITS.perChatDaily)
}

/** For tests: forget when a ceiling was last logged. */
export function resetCeilingLogs(): void {
  lastLogged.clear()
}
