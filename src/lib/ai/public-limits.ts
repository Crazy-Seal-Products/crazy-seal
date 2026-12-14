import { sendEmail } from '@/lib/email/gmail'
import { SUPPORT_EMAIL, SUPPORT_PHONE } from '@/lib/pro/config'
import { MAX_TURNS } from '@/lib/ai/config'
import { clear, clientIp, overLimit, secondsLeftInWindow, type RateRule } from '@/lib/security/rate-limit'
import { escapeHtml, reviewerEmails } from '@/lib/support/tickets'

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
 *   - Per chat: at most MAX_TURNS messages (src/lib/ai/config.ts), counted
 *     atomically so messages sent at once can't slip past it, and a few
 *     requests to a person a day.
 *   - Per email address: a few "we got your message" emails a day, so the
 *     form can't be used to flood someone's inbox.
 *   - Whole site: a daily ceiling on Curtis's AI answers (what he can cost)
 *     and on requests to a person. Above it Curtis says he's busy; Track my
 *     order and the phone number still work. The support team is emailed the
 *     first time a ceiling is reached in a day.
 * A visitor refused by a visitor limit never uses up the site's ceiling. If
 * the database can't be reached, each server counts on its own (see
 * rate-limit.ts), so for that time the ceilings are per server.
 * An outer layer worth adding in Vercel (Firewall → rate limiting on
 * /api/assistant/* and /api/orders/track) stops a flood before it costs a
 * function call.
 * The order lookup has its own limits (LOOKUP_LIMITS in src/lib/orders/lookup.ts).
 *
 * The numbers are generous for a person and a household or office sharing an
 * IP; the two site-wide ceilings can be changed with env vars, no code change:
 *   AI_CUSTOMER_DAILY_MESSAGES  Curtis's AI answers a day, site-wide (default 3000; 0 turns them off)
 *   SITE_HANDOFF_DAILY          requests to a person a day, site-wide (default 100; 0 turns them off)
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

/** A whole number from the env, 0 included (it switches that thing off); the default when unset or not a number. */
function envCount(name: string, fallback: number): number {
  const raw = process.env[name]?.trim()
  if (!raw) return fallback
  const n = Number(raw)
  return Number.isInteger(n) && n >= 0 ? n : fallback
}

/** Curtis's AI answers a day across the whole site. */
export function siteChatCeiling(): RateRule {
  return { max: envCount('AI_CUSTOMER_DAILY_MESSAGES', 3000), windowSeconds: 86_400 }
}

/** Requests to a person a day across the whole site. */
export function handoffCeiling(): RateRule {
  return { max: envCount('SITE_HANDOFF_DAILY', 100), windowSeconds: 86_400 }
}

/** A refusal for the widget to show: the status, the sentence it shows, and when to try again (seconds, for Retry-After). */
export interface Refusal {
  status: number
  error: string
  retryAfter: number
}

const refuse = (status: number, error: string, rule: RateRule): Refusal => ({ status, error, retryAfter: secondsLeftInWindow(rule.windowSeconds) })

/** The headers a refusal goes back with. */
export function refusalHeaders(r: Refusal): HeadersInit {
  return { 'Retry-After': String(r.retryAfter) }
}

/**
 * The visitor's key: their IP, or for IPv6 its /64 (one home or phone is
 * given a whole /64, so counting single addresses there would let one visitor
 * rotate past every limit).
 */
export function visitorKey(address: string | null): string {
  if (!address) return 'ip:unknown'
  if (!address.includes(':')) return `ip:${address}`
  const [head, tail = ''] = address.toLowerCase().split('%')[0].split('::')
  const left = head ? head.split(':') : []
  const right = address.includes('::') && tail ? tail.split(':') : []
  const groups = address.includes('::') ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right] : left
  return `ip6:${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':')}::/64`
}

const ip = (request: Request) => visitorKey(clientIp(request))

// Visitor limits are worded for the connection (an IP can be a whole office), never as if this
// person did something they didn't.
const SLOW_DOWN = 'You’re sending messages too quickly. Please wait a few minutes.'
const ENOUGH_TODAY = `That’s a lot of questions from this connection today, so Curtis is taking a break. You can still tap Track my order or Talk to a person, or call us at ${SUPPORT_PHONE}.`
const CHAT_FULL = 'This chat is getting long. Please start a new one so I can keep up.'
const CHATS_THIS_HOUR = `That’s a lot of new chats from this connection. Please try again in a little while, or call us at ${SUPPORT_PHONE}.`
const CHATS_TODAY = `That’s a lot of new chats from this connection today. Please try again tomorrow, or call us at ${SUPPORT_PHONE}.`
const BUSY = `Curtis is very busy right now. You can still tap Track my order or Talk to a person, or call us at ${SUPPORT_PHONE}.`
const SWITCHED_OFF = `Curtis isn’t answering questions right now. You can still tap Track my order or Talk to a person, or call us at ${SUPPORT_PHONE}.`
const REQUESTS_FROM_HERE = `We’ve had a lot of requests from this connection today. Please call us at ${SUPPORT_PHONE} or email ${SUPPORT_EMAIL}.`
const REQUESTS_FROM_CHAT = `You’ve sent us a few requests from this chat today, and the team will answer them by email. If it’s urgent, call us at ${SUPPORT_PHONE}.`
const REQUESTS_FOR_EMAIL = `We’ve already had a few requests for this email address today, and the team will answer by email. If it’s urgent, call us at ${SUPPORT_PHONE}.`
const REQUESTS_BUSY = `We can’t take more requests here right now. Please call us at ${SUPPORT_PHONE} or email ${SUPPORT_EMAIL}.`

/**
 * A ceiling reached: logged at most once an hour per server, and the support
 * team emailed the first time in a day (counted in Postgres, so once across
 * servers), so a real rush or an attack doesn't go unnoticed.
 */
const lastLogged = new Map<string, number>()
async function ceilingReached(what: string, envVar: string, rule: RateRule) {
  const now = Date.now()
  if (now - (lastLogged.get(what) ?? 0) >= 60 * 60_000) {
    lastLogged.set(what, now)
    console.error(`[public-limits] ${what}: the site-wide limit of ${rule.max} a day is reached. Raise it with ${envVar} if this is real traffic.`)
  }
  if (await overLimit('limit-alert', what, { max: 1, windowSeconds: 86_400 })) return
  try {
    const to = await reviewerEmails()
    if (!to.length) return
    await sendEmail({
      to,
      subject: `Crazy Curtis: ${what} reached today’s limit`,
      html: `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#1a1a1a;max-width:600px"><p>${escapeHtml(what)} on crazyseal.com reached the site-wide limit of ${rule.max} for today. It resets at midnight UTC (7 PM Eastern in winter, 8 PM in summer).</p><p>Until then Curtis tells visitors he’s busy and points them to Track my order, Talk to a person and the phone. If this is real traffic, a developer can raise the limit with the ${escapeHtml(envVar)} setting. If it isn’t, it’s probably a bot, and the limit is doing its job.</p></div>`,
    })
  } catch (err) {
    // Not sent: let the next refusal try again rather than lose today's alert.
    await clear('limit-alert', what)
    console.error('[public-limits] alert email failed', err instanceof Error ? err.message : err)
  }
}

/**
 * One inbox's key for the per-email limit: lower case, without a "+tag", and
 * for Gmail without dots, since those all reach the same inbox.
 */
export function inboxKey(email: string): string {
  const at = email.lastIndexOf('@')
  if (at < 1) return email.trim().toLowerCase()
  let user = email.slice(0, at).trim().toLowerCase().split('+')[0]
  let domain = email.slice(at + 1).trim().toLowerCase()
  if (domain === 'googlemail.com') domain = 'gmail.com'
  if (domain === 'gmail.com') user = user.replace(/\./g, '')
  return `${user}@${domain}`
}

/** Every chat message: the IP's burst, then its day. Checked before anything else is read. */
export async function chatMessageRefused(request: Request): Promise<Refusal | null> {
  if (await overLimit('site-chat', ip(request), SITE_CHAT_LIMITS.ipBurst)) return refuse(429, SLOW_DOWN, SITE_CHAT_LIMITS.ipBurst)
  if (await overLimit('site-chat-day', ip(request), SITE_CHAT_LIMITS.ipDaily)) return refuse(429, ENOUGH_TODAY, SITE_CHAT_LIMITS.ipDaily)
  return null
}

/** A new chat, once it has passed Turnstile: the IP's new chats this hour and today. */
export async function newChatRefused(request: Request): Promise<Refusal | null> {
  if (await overLimit('site-chat-new', ip(request), SITE_CHAT_LIMITS.newChatsHourly)) return refuse(429, CHATS_THIS_HOUR, SITE_CHAT_LIMITS.newChatsHourly)
  if (await overLimit('site-chat-new-day', ip(request), SITE_CHAT_LIMITS.newChatsDaily)) return refuse(429, CHATS_TODAY, SITE_CHAT_LIMITS.newChatsDaily)
  return null
}

/**
 * One message in this chat, counted atomically (the stored messages are only
 * read, so messages sent at the same moment could each see room for one
 * more). The window is the 90 days a customer chat is kept.
 */
export async function chatTurnRefused(conversationId: string): Promise<Refusal | null> {
  const rule = { max: MAX_TURNS.customer, windowSeconds: 90 * 86_400 }
  if (await overLimit('site-chat-turns', `chat:${conversationId}`, rule)) return refuse(409, CHAT_FULL, rule)
  return null
}

/** The whole site's AI answers today, counted last, just before Curtis answers. 0 switches them off (no alert). */
export async function siteChatCeilingRefused(): Promise<Refusal | null> {
  const rule = siteChatCeiling()
  if (rule.max === 0) return refuse(503, SWITCHED_OFF, rule)
  if (!(await overLimit('site-chat-all', 'site', rule))) return null
  await ceilingReached('Curtis’s AI answers', 'AI_CUSTOMER_DAILY_MESSAGES', rule)
  return refuse(503, BUSY, rule)
}

/** Reopening a chat: a read, but still bounded. */
export async function chatReadRefused(request: Request): Promise<boolean> {
  return overLimit('site-chat-read', ip(request), SITE_CHAT_LIMITS.ipReads)
}

/** "Talk to a person", before the form is read: the IP's burst. */
export async function handoffRefused(request: Request): Promise<Refusal | null> {
  if (await overLimit('site-handoff', ip(request), HANDOFF_LIMITS.ipBurst)) return refuse(429, 'Please wait a few minutes before sending another request.', HANDOFF_LIMITS.ipBurst)
  return null
}

/**
 * "Talk to a person", once the form is valid and verified (so a fumbled form
 * doesn't count): the IP's requests today, this chat's, the inbox's
 * confirmation emails, then the whole site's requests.
 */
export async function handoffSendRefused(request: Request, conversationId: string | null, email: string): Promise<Refusal | null> {
  if (await overLimit('site-handoff-day', ip(request), HANDOFF_LIMITS.ipDaily)) return refuse(429, REQUESTS_FROM_HERE, HANDOFF_LIMITS.ipDaily)
  if (conversationId && (await overLimit('site-handoff-chat', `chat:${conversationId}`, HANDOFF_LIMITS.perChatDaily))) return refuse(429, REQUESTS_FROM_CHAT, HANDOFF_LIMITS.perChatDaily)
  if (await overLimit('site-handoff-email', `email:${inboxKey(email)}`, HANDOFF_LIMITS.perEmailDaily)) return refuse(429, REQUESTS_FOR_EMAIL, HANDOFF_LIMITS.perEmailDaily)
  const rule = handoffCeiling()
  if (rule.max === 0) return refuse(503, REQUESTS_BUSY, rule)
  if (await overLimit('site-handoff-all', 'site', rule)) {
    await ceilingReached('Requests to a person', 'SITE_HANDOFF_DAILY', rule)
    return refuse(503, REQUESTS_BUSY, rule)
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
