import { estimateCost } from '../config'
import { gatewayConfigured } from '../providers'
import { geminiDecide } from './gemini'
import { openaiDecide } from './openai'
import type { DecideOptions, DecideResult, DecisionAnswer, DecisionInput, DecisionProvider } from './types'

export type { DecideOptions, DecideResult, DecisionAnswer, DecisionInput, DecisionPart, DecisionQuestion } from './types'
export { chosen, yes } from './types'

/**
 * The decisions layer: quick typed judgements (yes or no, pick one, a score)
 * with a confidence on each, from whichever provider is set, behind one call.
 * See docs/agents/architecture.md, section 3.
 *
 *   AI_DECISIONS_MODEL=gemini-decision-1   (default) Gemini Decision 1
 *   AI_DECISIONS_MODEL=gpt-6-luna          OpenAI's Decisions API
 *
 * Gemini goes to Google's own API when GEMINI_API_KEY is set (text, images,
 * video, audio), otherwise through the Vercel AI Gateway as
 * google/gemini-decision-1 (text and images; a video becomes its
 * description). OpenAI goes straight to OpenAI with OPENAI_API_KEY, otherwise
 * through the gateway, exactly as the chat screen always did.
 */

export const DEFAULT_DECISIONS_MODEL = 'gemini-decision-1'

/** Videos Google fetches by URL can be at most 15 MB. Bigger ones are described instead. */
const MAX_URL_MEDIA_BYTES = 15 * 1024 * 1024

export class DecisionsNotConfiguredError extends Error {}

export function decisionsModel(): string {
  return process.env.AI_DECISIONS_MODEL?.trim() || DEFAULT_DECISIONS_MODEL
}

export function isGeminiDecisions(model: string): boolean {
  return /gemini-decision/.test(model)
}

/** Where a decision for this model goes, and the model id to send. */
export function decisionRoute(model: string): { provider: DecisionProvider; send: string; configured: boolean } {
  if (isGeminiDecisions(model)) {
    if (process.env.GEMINI_API_KEY?.trim()) return { provider: 'gemini', send: 'gemini-decision-1', configured: true }
    return { provider: 'gateway', send: 'google/gemini-decision-1', configured: gatewayConfigured() }
  }
  if (process.env.OPENAI_API_KEY) return { provider: 'openai', send: 'gpt-6-luna', configured: true }
  return { provider: 'gateway', send: 'openai/gpt-6-luna-decisions', configured: gatewayConfigured() }
}

export function decisionsConfigured(model = decisionsModel()): boolean {
  return decisionRoute(model).configured
}

/** Media Google can't fetch by URL (over 15 MB) go as their description. */
function forGemini(input: DecisionInput): DecisionInput {
  if (typeof input === 'string') return input
  return input.map((p) => ((p.type === 'video' || p.type === 'audio') && p.url && (p.bytes ?? 0) > MAX_URL_MEDIA_BYTES ? { type: 'text' as const, text: `[${p.describe}]` } : p))
}

export async function decide<K extends string>(opts: DecideOptions<K>): Promise<DecideResult<K>> {
  const model = opts.model ?? decisionsModel()
  const route = decisionRoute(model)
  if (!route.configured) throw new DecisionsNotConfiguredError(`No way to reach ${model} for decisions (set GEMINI_API_KEY, OPENAI_API_KEY or AI_GATEWAY_API_KEY)`)
  const started = Date.now()
  const controller = new AbortController()
  const timer = opts.timeoutMs ? setTimeout(() => controller.abort(new Error(`decisions timed out after ${opts.timeoutMs} ms`)), opts.timeoutMs) : null
  try {
    const result =
      route.provider === 'gemini'
        ? await geminiDecide({ apiKey: process.env.GEMINI_API_KEY!.trim(), input: forGemini(opts.input), questions: opts.questions, signal: controller.signal })
        : await openaiDecide({
            model: route.send,
            via: route.provider === 'gateway' ? 'gateway' : 'openai',
            input: opts.input,
            questions: opts.questions,
            cacheKey: opts.cacheKey,
            signal: opts.timeoutMs ? controller.signal : undefined,
          })
    // Every question gets an answer: one the provider left out counts as declined.
    const answers = Object.fromEntries(Object.keys(opts.questions).map((k) => [k, result.answers[k] ?? ({ type: 'refusal' } as DecisionAnswer)])) as Record<K, DecisionAnswer>
    const usage = { ...result.usage, output: 0 }
    return {
      answers,
      provider: route.provider,
      model: result.model,
      usage: result.usage,
      costUsd: estimateCost(result.model, usage) ?? estimateCost(isGeminiDecisions(model) ? 'gemini-decision-1' : 'gpt-6-luna', usage),
      ms: Date.now() - started,
    }
  } finally {
    if (timer) clearTimeout(timer)
  }
}
