/**
 * The decisions layer's own words, the same for every provider
 * (docs/agents/architecture.md, section 3). Each provider file turns these
 * into its own request and its answers back into these.
 */

/** Part of the shared input every question is asked about. */
export type DecisionPart =
  | { type: 'text'; text: string }
  /** Structured data (an order, a ticket). Sent as JSON, never as instructions. */
  | { type: 'json'; value: Record<string, unknown> | Record<string, unknown>[] }
  | { type: 'image'; url?: string; data?: string; mimeType: string; detail?: 'low' | 'high' }
  /**
   * Video and audio: Gemini (through Google's own API) looks at them. Where a
   * provider can't, `describe` is sent as text instead ("A 0:42 screen
   * recording of the Orders page").
   */
  | { type: 'video' | 'audio'; url?: string; data?: string; mimeType: string; describe: string; bytes?: number }

export type DecisionInput = string | DecisionPart[]

export type DecisionQuestion =
  /** Yes or no. `criteria` says what each answer means when the question alone is unclear. */
  | { type: 'yesno'; instructions: string; criteria?: { yes: string; no: string } }
  /** One of a fixed set: option key → when it applies ('' when the key says it all). */
  | { type: 'choice'; instructions: string; options: Record<string, string> }
  /** A point on an ordered scale, lowest first. */
  | { type: 'score'; instructions: string; levels: { label: string; description?: string }[] }

export type DecisionAnswer =
  | { type: 'yesno'; probability: number; confidence: number }
  | { type: 'choice'; choice: string; probabilities: Record<string, number>; confidence: number }
  /** score: the probability-weighted level (0 = the first level); level: the most likely level's label. */
  | { type: 'score'; score: number; level: string; probabilities: Record<string, number>; confidence: number }
  | { type: 'refusal' }

export type DecisionProvider = 'gemini' | 'gateway' | 'openai'

export interface DecisionUsage {
  input: number
  cached: number
  cacheWrite: number
}

export interface DecideOptions<K extends string> {
  /** What this decision is for, e.g. 'classify_ticket': logged, and shown on the usage page. */
  task: string
  input: DecisionInput
  questions: Record<K, DecisionQuestion>
  /** Default: AI_DECISIONS_MODEL, else gemini-decision-1. */
  model?: string
  timeoutMs?: number
  /** OpenAI's prompt cache partition (ignored by Gemini, which has no cache for decisions). */
  cacheKey?: string
}

export interface DecideResult<K extends string> {
  answers: Record<K, DecisionAnswer>
  provider: DecisionProvider
  model: string
  usage: DecisionUsage
  costUsd: number | null
  ms: number
}

/** A question's answer as a yes probability, or null when it wasn't a yes/no answer. */
export function yes(a: DecisionAnswer | undefined): number | null {
  return a?.type === 'yesno' ? a.probability : null
}

/** A choice and how sure, or null. */
export function chosen(a: DecisionAnswer | undefined): { choice: string; confidence: number } | null {
  return a?.type === 'choice' ? { choice: a.choice, confidence: a.confidence } : null
}
