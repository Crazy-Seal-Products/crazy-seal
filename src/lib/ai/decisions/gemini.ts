import type { DecisionAnswer, DecisionInput, DecisionQuestion, DecisionUsage } from './types'

/**
 * Google's own Gemini Decisions API (v1beta), checked against
 * aistudio.google.com/docs/decisions-api on 2026-12-08:
 *
 *   POST https://generativelanguage.googleapis.com/v1beta/decisions
 *   x-goog-api-key: GEMINI_API_KEY
 *   { model: 'gemini-decision-1', input, questions: { key: { type, instructions, criteria } } }
 *
 * Question types: noul (yes/no: `noul` is P(yes), 0.01 to 0.99), choice
 * (criteria: option → description) and score (criteria: levels, lowest
 * first). Input blocks: text, image, audio, video and document, by `data`
 * (base64) or `uri` (a public or signed HTTPS URL, up to 15 MB). Adjacent
 * text blocks are joined with no separator. A request blocked by Google's
 * safety filters answers 400 with error.code 'safety' and friends; here that
 * is a refusal of every question, not a failure.
 *
 * This is the route for video and audio: the AI Gateway's HTTP Decisions API
 * takes only text and images.
 */

export const GEMINI_DECISIONS_URL = 'https://generativelanguage.googleapis.com/v1beta/decisions'

const SAFETY_CODES = new Set(['safety', 'prohibited_content', 'blocklist', 'image_safety', 'content_blocked'])

type Block =
  | { type: 'text'; text: string }
  | { type: 'image' | 'video' | 'audio'; uri?: string; data?: string; mime_type: string; resolution?: 'low' | 'medium' | 'high' }

/** Types Google names differently from browsers: an iPhone .MOV is video/quicktime to a browser, video/mov to Gemini. */
const GEMINI_MIME: Record<string, string> = { 'video/quicktime': 'video/mov', 'video/x-m4v': 'video/mp4' }
const geminiMime = (mime: string) => GEMINI_MIME[mime.toLowerCase().split(';')[0].trim()] ?? mime

export function toGeminiInput(input: DecisionInput): string | Block[] {
  if (typeof input === 'string') return input
  return input.map((p): Block => {
    if (p.type === 'text') return { type: 'text', text: p.text.endsWith('\n') ? p.text : `${p.text}\n` }
    if (p.type === 'json') return { type: 'text', text: `${JSON.stringify(p.value)}\n` }
    const where = p.url ? { uri: p.url } : { data: p.data }
    if (p.type === 'image') return { type: 'image', ...where, mime_type: p.mimeType, resolution: p.detail === 'high' ? 'high' : 'low' }
    return { type: p.type, ...where, mime_type: geminiMime(p.mimeType), ...(p.type === 'video' ? { resolution: 'low' as const } : {}) }
  })
}

export function toGeminiQuestions(questions: Record<string, DecisionQuestion>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(questions).map(([key, q]) => {
      if (q.type === 'yesno') {
        return [key, { type: 'noul', instructions: q.instructions, ...(q.criteria ? { criteria: { true_description: q.criteria.yes, false_description: q.criteria.no } } : {}) }]
      }
      if (q.type === 'choice') return [key, { type: 'choice', instructions: q.instructions, criteria: q.options }]
      return [key, { type: 'score', instructions: q.instructions, criteria: q.levels.map((l) => (l.description ? `${l.label}: ${l.description}` : l.label)) }]
    }),
  )
}

interface GeminiAnswer {
  type: 'noul' | 'choice' | 'score'
  noul?: number
  choice?: string
  score?: number
  probabilities?: Record<string, number>
  confidence?: number
}

export function fromGeminiAnswer(a: GeminiAnswer | undefined, q: DecisionQuestion): DecisionAnswer {
  if (!a) return { type: 'refusal' }
  if (a.type === 'noul' && typeof a.noul === 'number') return { type: 'yesno', probability: a.noul, confidence: a.confidence ?? Math.max(a.noul, 1 - a.noul) }
  if (a.type === 'choice' && typeof a.choice === 'string') return { type: 'choice', choice: a.choice, probabilities: a.probabilities ?? {}, confidence: a.confidence ?? 0 }
  if (a.type === 'score' && typeof a.score === 'number' && q.type === 'score') {
    // Levels come back by index ("0", "1"…); give them their labels.
    const probs = Object.fromEntries(Object.entries(a.probabilities ?? {}).map(([i, p]) => [q.levels[Number(i)]?.label ?? i, p]))
    const top = Object.entries(probs).sort((x, y) => y[1] - x[1])[0]
    return { type: 'score', score: a.score, level: top?.[0] ?? '', probabilities: probs, confidence: a.confidence ?? 0 }
  }
  return { type: 'refusal' }
}

export class GeminiDecisionsError extends Error {
  readonly status: number
  constructor(message: string, status: number) {
    super(message)
    this.name = 'GeminiDecisionsError'
    this.status = status
  }
}

export async function geminiDecide(opts: {
  apiKey: string
  input: DecisionInput
  questions: Record<string, DecisionQuestion>
  signal?: AbortSignal
}): Promise<{ answers: Record<string, DecisionAnswer>; model: string; usage: DecisionUsage }> {
  const res = await fetch(GEMINI_DECISIONS_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': opts.apiKey },
    body: JSON.stringify({ model: 'gemini-decision-1', input: toGeminiInput(opts.input), questions: toGeminiQuestions(opts.questions) }),
    signal: opts.signal,
  })
  const body = (await res.json().catch(() => null)) as {
    answers?: Record<string, GeminiAnswer>
    usage?: { total_input_tokens?: number }
    error?: { code?: string | number; message?: string; status?: string }
    prompt_feedback?: { block_reason?: string }
  } | null
  const refuseAll = () => Object.fromEntries(Object.keys(opts.questions).map((k) => [k, { type: 'refusal' } as DecisionAnswer]))
  if (!res.ok) {
    if (res.status === 400 && SAFETY_CODES.has(String(body?.error?.code ?? ''))) {
      return { answers: refuseAll(), model: 'gemini-decision-1', usage: { input: 0, cached: 0, cacheWrite: 0 } }
    }
    throw new GeminiDecisionsError(`Gemini Decisions ${res.status}: ${body?.error?.message ?? res.statusText}`, res.status)
  }
  const usage = { input: body?.usage?.total_input_tokens ?? 0, cached: 0, cacheWrite: 0 }
  if (body?.prompt_feedback?.block_reason) return { answers: refuseAll(), model: 'gemini-decision-1', usage }
  const answers = Object.fromEntries(Object.entries(opts.questions).map(([k, q]) => [k, fromGeminiAnswer(body?.answers?.[k], q)]))
  return { answers, model: 'gemini-decision-1', usage }
}
