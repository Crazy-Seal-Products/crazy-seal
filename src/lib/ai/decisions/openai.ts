import type { Decision, DecisionCreateParams } from 'openai/resources/decisions'
import { gatewayClient, openaiClient } from '../providers'
import type { DecisionAnswer, DecisionInput, DecisionQuestion, DecisionUsage } from './types'

/**
 * OpenAI's Decisions API request format: OpenAI itself (gpt-6-luna), and the
 * Vercel AI Gateway's /v1/decisions, which takes the same format for every
 * decision model it serves, google/gemini-decision-1 included. The gateway's
 * HTTP API takes text, JSON and images; a video or audio part goes as its
 * one-line description instead.
 */

type Question = DecisionCreateParams['questions'][number]
type Part = { type: 'input_text'; text: string } | { type: 'input_image'; image_url: string; detail?: 'low' | 'high' } | { type: 'input_json'; data: Record<string, unknown> | Record<string, unknown>[] }

export function toOpenAIInput(input: DecisionInput): DecisionCreateParams['input'] {
  if (typeof input === 'string') return input
  const content: Part[] = input.map((p): Part => {
    if (p.type === 'text') return { type: 'input_text', text: p.text }
    if (p.type === 'json') return { type: 'input_json', data: p.value }
    if (p.type === 'image') return { type: 'input_image', image_url: p.url ?? `data:${p.mimeType};base64,${p.data}`, ...(p.detail ? { detail: p.detail } : {}) }
    return { type: 'input_text', text: `[${p.describe}]` }
  })
  return [{ role: 'user', content } as DecisionCreateParams.DecisionInputUserMessage]
}

export function toOpenAIQuestions(questions: Record<string, DecisionQuestion>): Question[] {
  return Object.entries(questions).map(([name, q]): Question => {
    if (q.type === 'yesno') {
      // OpenAI's predicate has no criteria field: they're written into the question.
      const instructions = q.criteria ? `${q.instructions} Answer yes if: ${q.criteria.yes} Answer no if: ${q.criteria.no}` : q.instructions
      return { type: 'predicate', name, instructions }
    }
    if (q.type === 'choice') {
      return { type: 'choice', name, instructions: q.instructions, choices: Object.entries(q.options).map(([value, description]) => (description ? { value, description } : { value })) } as Question
    }
    return { type: 'score', name, instructions: q.instructions, levels: q.levels.map((l) => (l.description ? { label: l.label, description: l.description } : { label: l.label })) } as Question
  })
}

export function fromOpenAIAnswer(a: Decision['answers'][number]): DecisionAnswer {
  if (a.type === 'predicate') return { type: 'yesno', probability: a.probability, confidence: Math.max(a.probability, 1 - a.probability) }
  if (a.type === 'choice') {
    return {
      type: 'choice',
      choice: String(a.choice),
      probabilities: Object.fromEntries((a.probabilities ?? []).map((p) => [String(p.value), p.probability])),
      confidence: a.confidence,
    }
  }
  if (a.type === 'score') {
    const probs = a.probabilities ?? []
    const top = [...probs].sort((x, y) => y.probability - x.probability)[0]
    return { type: 'score', score: a.score, level: top?.label ?? '', probabilities: Object.fromEntries(probs.map((p) => [p.label, p.probability])), confidence: a.confidence }
  }
  return { type: 'refusal' }
}

export async function openaiDecide(opts: {
  /** The id to send: 'gpt-6-luna', 'openai/gpt-6-luna-decisions' or 'google/gemini-decision-1'. */
  model: string
  input: DecisionInput
  questions: Record<string, DecisionQuestion>
  cacheKey?: string
  signal?: AbortSignal
  /** 'gateway': always the AI Gateway (a model from another provider); 'openai': OpenAI directly with a key, else the gateway. */
  via: 'gateway' | 'openai'
}): Promise<{ answers: Record<string, DecisionAnswer>; model: string; usage: DecisionUsage }> {
  const client = opts.via === 'gateway' ? await gatewayClient() : await openaiClient()
  const res = await client.decisions.create(
    {
      model: opts.model,
      input: toOpenAIInput(opts.input),
      questions: toOpenAIQuestions(opts.questions),
      ...(opts.cacheKey ? { prompt_cache_key: opts.cacheKey } : {}),
    },
    opts.signal ? { signal: opts.signal } : undefined,
  )
  const answers: Record<string, DecisionAnswer> = {}
  for (const a of res.answers) if (a.name) answers[a.name] = fromOpenAIAnswer(a)
  return {
    answers,
    model: res.model,
    usage: {
      input: res.usage?.input_tokens ?? 0,
      cached: res.usage?.input_tokens_details?.cached_tokens ?? 0,
      cacheWrite: res.usage?.input_tokens_details?.cache_write_tokens ?? 0,
    },
  }
}
