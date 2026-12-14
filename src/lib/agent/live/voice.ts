/**
 * Talking with Curtis Live out loud (docs/agents/architecture.md, section 7c): a live voice
 * conversation with GPT-Live through the Vercel AI Gateway, while his back office (Curtis Live's
 * agent, the one typing uses) does the work on the board. Plain module: the browser and the
 * server both use it.
 *
 *   browser ── mic (PCM16, 24 kHz) ──► GPT-Live (Live socket) ── speaks, listens, pushes back
 *                                         │ session.delegation.created ("do this")
 *                                         ▼
 *            what was said since the last hand-off ──► POST /api/admin/curtis/live (voice)
 *                                         │ the same agent, tools and checks as typing
 *            ◄── his answer ── session.commentary.append (GPT-Live says it in its own words)
 *
 * GPT-Live never calls tools itself; it hands the work off and says what comes back.
 */

export const VOICE_SAMPLE_RATE = 24_000
export const VOICE_SOCKET_URL = 'wss://ai-gateway.vercel.sh/v1/live/sessions'
export const VOICE_START_PATH = '/api/admin/curtis/live/voice/'
export const VOICE_USAGE_PATH = '/api/admin/curtis/live/voice/usage/'

/** GPT-Live's list price: $3.00 an hour, billed per second, silence and mute included. */
export const VOICE_CENTS_PER_MINUTE = 5
/** How often the page reports the seconds so far (and once more at the end). */
export const VOICE_HEARTBEAT_MS = 20_000
/**
 * Nobody has said anything for this long: the conversation ends by itself (it costs while open).
 * A minute since 2026-12-13 (was two): tapping Talk again picks up where it left off (VOICE_RECENT).
 */
export const VOICE_IDLE_SECONDS = 60
/** The quiet time before the hang-up, in words: "a minute". */
export const VOICE_IDLE_WORDS = VOICE_IDLE_SECONDS === 60 ? 'a minute' : `${Math.round(VOICE_IDLE_SECONDS / 60)} minutes`

/** What a new call is told of the conversation so far: its last lines, so Talk picks up where it left off. */
export const VOICE_RECENT = { lines: 12, charsPerLine: 300, chars: 2400 }
export interface RecentLine {
  who: 'rep' | 'curtis'
  text: string
}

/** The last lines as the page sent them, cleaned: who said it, and the words, cut short; the newest kept. */
export function cleanRecent(raw: unknown): RecentLine[] {
  if (!Array.isArray(raw)) return []
  const out: RecentLine[] = []
  let chars = 0
  for (const r of raw.slice(-VOICE_RECENT.lines).reverse()) {
    const line = r && typeof r === 'object' ? (r as Record<string, unknown>) : {}
    const who = line.who === 'rep' || line.who === 'curtis' ? line.who : null
    const text = typeof line.text === 'string' ? line.text.replace(/\s+/g, ' ').trim().slice(0, VOICE_RECENT.charsPerLine) : ''
    if (!who || !text) continue
    if (chars + text.length > VOICE_RECENT.chars) break
    chars += text.length
    out.unshift({ who, text })
  }
  return out
}
/** Curtis is told to wrap up this long before the conversation's limit. */
export const VOICE_WRAP_UP_SECONDS = 60
/** Shorter than this left today, and a conversation isn't started. */
export const VOICE_MIN_SECONDS = 60

/** The limits, in minutes, unless the environment sets others (voiceConfig, server side). */
export const VOICE_DEFAULTS = { sessionMinutes: 20, personMinutesPerDay: 120, siteMinutesPerDay: 1200 }

/** GPT-Live's English voices through the gateway (Vibration Fit tested all of them, 2026-11-15). */
export const VOICES = ['cedar', 'ash', 'echo', 'verse', 'ballad', 'alloy', 'beacon', 'ripple', 'stone', 'cinder', 'meridian', 'vesper', 'marin', 'gleam', 'coral', 'sage', 'shimmer', 'willow', 'quartz', 'delta'] as const
export type VoiceId = (typeof VOICES)[number]
/** Curtis's voice: natural and grounded, a little deeper. AI_LIVE_VOICE_NAME picks another. */
export const DEFAULT_VOICE: VoiceId = 'cedar'
export const DEFAULT_VOICE_MODEL = 'openai/gpt-live-1.1'

export function isVoiceId(v: unknown): v is VoiceId {
  return typeof v === 'string' && (VOICES as readonly string[]).includes(v)
}

// ─── Captions ───

export type VoiceSpeaker = 'rep' | 'curtis'

export interface VoiceTurn {
  /** Stable while the turn grows. */
  id: string
  speaker: VoiceSpeaker
  text: string
  startMs: number
  endMs: number
}

/** A pause longer than this starts a new turn for the same speaker. */
export const TURN_GAP_MS = 1600
const LOOKBACK_TURNS = 4

/**
 * GPT-Live streams words for both speakers at once, each piece with its place on the session's
 * timeline and no "turn done" event. A speaker's pieces join their latest turn while the gap stays
 * short, so "I need a quote" + " for John" stay one line even when Curtis says "mm" in between.
 */
export function appendTranscriptDelta(turns: VoiceTurn[], speaker: VoiceSpeaker, delta: string, startMs: number, endMs: number): VoiceTurn[] {
  if (!delta) return turns
  const start = Number.isFinite(startMs) ? startMs : turns.length ? turns[turns.length - 1].endMs : 0
  const end = Number.isFinite(endMs) && endMs >= start ? endMs : start
  for (let i = turns.length - 1; i >= Math.max(0, turns.length - LOOKBACK_TURNS); i--) {
    const turn = turns[i]
    if (turn.speaker !== speaker) continue
    if (start - turn.endMs <= TURN_GAP_MS) {
      const next = turns.slice()
      next[i] = { ...turn, text: turn.text + delta, endMs: Math.max(turn.endMs, end) }
      return next
    }
    break
  }
  const next = turns.concat({ id: `${speaker}-${start}-${turns.length}`, speaker, text: delta, startMs: start, endMs: end })
  // Timeline order: a piece can arrive after the other speaker's later words.
  next.sort((a, b) => a.startMs - b.startMs)
  return next
}

const squash = (s: string) => s.replace(/\s+/g, ' ').trim()

/**
 * What was said since the last hand-off: the rep's new words (the message his back office gets)
 * and what Curtis said meanwhile (context for it). `handed` is how much of each turn went before;
 * a turn that kept growing after a hand-off gives only its new words next time. `repFromMs` is
 * where the earliest turn with new rep words began on the session's timeline (the whole turn, not
 * just its new words: a "yes" that continues a sentence begun earlier counts from the beginning).
 * Words never go twice: with nothing new, `rep` is empty.
 */
export function spokenSince(turns: VoiceTurn[], handed: Readonly<Record<string, number>>): { rep: string; curtis: string[]; handed: Record<string, number>; repFromMs: number | null } {
  const rep: string[] = []
  const curtis: string[] = []
  const next: Record<string, number> = { ...handed }
  let repFromMs: number | null = null
  for (const t of turns) {
    const from = handed[t.id] ?? 0
    const fresh = squash(t.text.slice(from))
    next[t.id] = t.text.length
    if (!fresh) continue
    if (t.speaker === 'rep') {
      rep.push(fresh)
      repFromMs = repFromMs === null ? t.startMs : Math.min(repFromMs, t.startMs)
    } else curtis.push(fresh)
  }
  return { rep: rep.join(' '), curtis, handed: next, repFromMs }
}

/** "3:07" */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
