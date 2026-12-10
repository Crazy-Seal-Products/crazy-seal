import Anthropic from '@anthropic-ai/sdk'
import type {
  BetaContentBlock,
  BetaMessageParam,
  BetaTool,
  BetaToolResultBlockParam,
} from '@anthropic-ai/sdk/resources/beta/messages/messages'
import OpenAI from 'openai'
import type { ResponseInput, Response as OpenAIResponse, FunctionTool } from 'openai/resources/responses/responses'
import { getVercelOidcToken } from '@vercel/oidc'
import { openaiRoute, providerFor, type Effort, type Usage } from './config'

/**
 * One way to run a chat turn on either provider: streams text as it arrives,
 * runs the assistant's lookups (tools) in a loop, and reports timing and
 * token use. Everything above this file is provider-neutral.
 */

export interface ChatTool {
  name: string
  description: string
  parameters: { type: 'object'; properties: Record<string, unknown>; required?: string[] }
  /** Returns text for the model. Throwing marks the call as failed (the model is told). */
  run: (input: Record<string, unknown>) => Promise<string>
}

export interface ChatTurn {
  role: 'user' | 'assistant'
  content: string
  /**
   * Pictures and PDFs the person sent with this turn (Curtis Live's photos and
   * measurement sheets), by a link the provider fetches. User turns only.
   */
  files?: ChatFile[]
}

export interface ChatFile {
  kind: 'image' | 'pdf'
  url: string
  name: string
}

/** A turn as OpenAI's Responses API takes it: plain text, or text plus its pictures and PDFs. */
function openaiTurn(t: ChatTurn): ResponseInput[number] {
  if (t.role !== 'user' || !t.files?.length) return { role: t.role, content: t.content }
  return {
    role: 'user',
    content: [
      { type: 'input_text', text: t.content },
      ...t.files.map((f) =>
        f.kind === 'image'
          ? ({ type: 'input_image', image_url: f.url, detail: 'auto' } as const)
          : ({ type: 'input_file', file_url: f.url, filename: f.name } as const),
      ),
    ],
  }
}

/** A turn as Anthropic's Messages API takes it. */
function anthropicTurn(t: ChatTurn): BetaMessageParam {
  if (t.role !== 'user' || !t.files?.length) return { role: t.role, content: t.content }
  return {
    role: 'user',
    content: [
      ...t.files.map((f) =>
        f.kind === 'image'
          ? ({ type: 'image', source: { type: 'url', url: f.url } } as const)
          : ({ type: 'document', source: { type: 'url', url: f.url }, title: f.name } as const),
      ),
      { type: 'text', text: t.content },
    ],
  }
}

export interface ToolCallLog {
  name: string
  input: Record<string, unknown>
  ok: boolean
}

export interface RunChatOptions {
  model: string
  effort: Effort
  system: string
  history: ChatTurn[]
  tools?: ChatTool[]
  maxTokens: number
  /** Groups requests for OpenAI's prompt cache (e.g. the assistant name). */
  cacheKey?: string
  onText?: (delta: string) => void
  onTool?: (name: string) => void
  /** Stops the turn (the agents' time limit). The provider's request is cancelled. */
  signal?: AbortSignal
  /** Rounds of lookups before the model must answer (default 5). */
  maxToolRounds?: number
}

export interface RunChatResult {
  text: string
  toolCalls: ToolCallLog[]
  usage: Usage
  /** Model that actually answered (differs if a fallback ran). */
  model: string
  ttftMs: number | null
  totalMs: number
  stop: 'end' | 'refusal' | 'max_tokens'
}

export class AiNotConfiguredError extends Error {}

const MAX_TOOL_ROUNDS = 5

let anthropicClient: Anthropic | null = null
let directOpenAI: OpenAI | null = null

const GATEWAY_URL = 'https://ai-gateway.vercel.sh/v1'

function anthropic(): Anthropic {
  if (!process.env.ANTHROPIC_API_KEY) throw new AiNotConfiguredError('ANTHROPIC_API_KEY is not set')
  anthropicClient ??= new Anthropic({ timeout: 90_000, maxRetries: 1 })
  return anthropicClient
}

/**
 * An OpenAI client for this request. With an OPENAI_API_KEY it talks to
 * OpenAI directly. Otherwise it goes through Crazy Seal's Vercel AI Gateway,
 * signed in with an AI_GATEWAY_API_KEY if set, or else the project's Vercel
 * OIDC token. On Vercel that token comes with each request and changes, so
 * it's fetched every time rather than cached.
 */
export async function openaiClient(): Promise<OpenAI> {
  return openai()
}

async function openai(): Promise<OpenAI> {
  if (openaiRoute() === 'direct') {
    directOpenAI ??= new OpenAI({ timeout: 90_000, maxRetries: 1 })
    return directOpenAI
  }
  return gatewayClient()
}

/** Whether the Vercel AI Gateway can be reached: a gateway key, a pulled OIDC token (local dev), or running on Vercel. */
export function gatewayConfigured(): boolean {
  return Boolean(process.env.AI_GATEWAY_API_KEY || process.env.VERCEL_OIDC_TOKEN || process.env.VERCEL)
}

/**
 * An OpenAI-format client for the Vercel AI Gateway, whatever OPENAI_API_KEY
 * says: models from other providers (google/gemini-decision-1) are only
 * reachable this way.
 */
export async function gatewayClient(): Promise<OpenAI> {
  let apiKey = process.env.AI_GATEWAY_API_KEY
  if (!apiKey) {
    try {
      apiKey = await getVercelOidcToken()
    } catch (err) {
      throw new AiNotConfiguredError(
        `No Vercel OIDC token for the AI Gateway (locally, run \`vercel env pull\` or set AI_GATEWAY_API_KEY): ${err instanceof Error ? err.message : String(err)}`,
      )
    }
  }
  return new OpenAI({ apiKey, baseURL: GATEWAY_URL, timeout: 90_000, maxRetries: 1 })
}

/** The model id to send: the gateway wants `openai/…`, OpenAI itself the bare id. */
function openaiModel(model: string): string {
  const bare = model.replace(/^openai\//, '')
  return openaiRoute() === 'gateway' ? `openai/${bare}` : bare
}

export function runChat(opts: RunChatOptions): Promise<RunChatResult> {
  return providerFor(opts.model) === 'openai' ? runOpenAI(opts) : runAnthropic(opts)
}

async function runTool(tools: ChatTool[], name: string, input: Record<string, unknown>): Promise<{ text: string; ok: boolean }> {
  const tool = tools.find((t) => t.name === name)
  if (!tool) return { text: `Unknown tool: ${name}`, ok: false }
  try {
    return { text: await tool.run(input), ok: true }
  } catch (err) {
    return { text: `The lookup failed: ${err instanceof Error ? err.message : String(err)}`, ok: false }
  }
}

function emptyUsage(): Usage {
  return { input: 0, cached: 0, cacheWrite: 0, output: 0 }
}

// ─── Anthropic ───────────────────────────────────────────────────────────

/** Models that accept server-side refusal fallbacks (a declined request is retried on another model). */
function supportsFallback(model: string): boolean {
  return /^claude-(sonnet-5-5|opus-5-5|opus-5|fable-5)/.test(model)
}

async function runAnthropic(opts: RunChatOptions): Promise<RunChatResult> {
  const client = anthropic()
  const tools = opts.tools ?? []
  const started = Date.now()
  let ttft: number | null = null
  let text = ''
  let served = opts.model
  const usage = emptyUsage()
  const toolCalls: ToolCallLog[] = []
  const messages: BetaMessageParam[] = opts.history.map(anthropicTurn)
  const toolDefs: BetaTool[] = tools.map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.parameters,
    eager_input_streaming: true,
  }))

  for (let round = 0; ; round++) {
    const stream = client.beta.messages.stream({
      model: opts.model,
      max_tokens: opts.maxTokens,
      system: [{ type: 'text', text: opts.system, cache_control: { type: 'ephemeral' } }],
      messages,
      ...(toolDefs.length ? { tools: toolDefs } : {}),
      output_config: { effort: opts.effort },
      ...(supportsFallback(opts.model) ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
    }, opts.signal ? { signal: opts.signal } : undefined)

    for await (const event of stream) {
      if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
        ttft ??= Date.now() - started
        text += event.delta.text
        opts.onText?.(event.delta.text)
      }
    }
    const message = await stream.finalMessage()
    served = message.model
    usage.input += message.usage.input_tokens + (message.usage.cache_read_input_tokens ?? 0) + (message.usage.cache_creation_input_tokens ?? 0)
    usage.cached += message.usage.cache_read_input_tokens ?? 0
    usage.cacheWrite += message.usage.cache_creation_input_tokens ?? 0
    usage.output += message.usage.output_tokens

    if (message.stop_reason === 'refusal') return done('refusal')
    const uses = message.content.filter((b): b is Extract<BetaContentBlock, { type: 'tool_use' }> => b.type === 'tool_use')
    if (message.stop_reason === 'max_tokens') return done('max_tokens')
    if (message.stop_reason !== 'tool_use' || !uses.length) return done('end')
    if (round >= (opts.maxToolRounds ?? MAX_TOOL_ROUNDS)) return done('end')

    messages.push({ role: 'assistant', content: message.content })
    const results: BetaToolResultBlockParam[] = []
    for (const use of uses) {
      // Out of time: no further lookups in this round (each one runs to its own limit).
      opts.signal?.throwIfAborted()
      const input = (use.input && typeof use.input === 'object' ? use.input : {}) as Record<string, unknown>
      opts.onTool?.(use.name)
      const r = await runTool(tools, use.name, input)
      toolCalls.push({ name: use.name, input, ok: r.ok })
      results.push({ type: 'tool_result', tool_use_id: use.id, content: r.text, ...(r.ok ? {} : { is_error: true }) })
    }
    // All results go back in one user message.
    messages.push({ role: 'user', content: results })
    if (text && !text.endsWith('\n')) {
      text += '\n\n'
      opts.onText?.('\n\n')
    }
  }

  function done(stop: RunChatResult['stop']): RunChatResult {
    return { text: text.trim(), toolCalls, usage, model: served, ttftMs: ttft, totalMs: Date.now() - started, stop }
  }
}

// ─── OpenAI (Responses API) ──────────────────────────────────────────────

async function runOpenAI(opts: RunChatOptions): Promise<RunChatResult> {
  const client = await openai()
  const tools = opts.tools ?? []
  const started = Date.now()
  let ttft: number | null = null
  let text = ''
  let served = opts.model
  const usage = emptyUsage()
  const toolCalls: ToolCallLog[] = []
  const toolDefs: FunctionTool[] = tools.map((t) => ({
    type: 'function',
    name: t.name,
    description: t.description,
    parameters: t.parameters,
    strict: false,
  }))

  let input: ResponseInput = opts.history.map(openaiTurn)
  let previous: string | undefined
  // The AI Gateway answers with its own ids (gen_…), which OpenAI refuses as previous_response_id
  // ("Expected an ID that begins with 'resp'"): through the gateway, each round after a tool call
  // sends the turn so far again (what the model said and called, then the tools' answers).
  const chain = openaiRoute() !== 'gateway'

  for (let round = 0; ; round++) {
    const stream = await client.responses.create({
      model: openaiModel(opts.model),
      instructions: opts.system,
      input,
      reasoning: { effort: opts.effort },
      max_output_tokens: opts.maxTokens,
      ...(toolDefs.length ? { tools: toolDefs } : {}),
      ...(previous ? { previous_response_id: previous } : {}),
      ...(opts.cacheKey ? { prompt_cache_key: opts.cacheKey } : {}),
      stream: true,
    }, opts.signal ? { signal: opts.signal } : undefined)

    let final: OpenAIResponse | null = null
    for await (const event of stream) {
      if (event.type === 'response.output_text.delta') {
        ttft ??= Date.now() - started
        text += event.delta
        opts.onText?.(event.delta)
      } else if (event.type === 'response.completed' || event.type === 'response.incomplete') {
        final = event.response
      } else if (event.type === 'response.failed') {
        throw new Error(event.response.error?.message ?? 'OpenAI response failed')
      } else if (event.type === 'error') {
        throw new Error(event.message)
      }
    }
    if (!final) throw new Error('OpenAI stream ended without a response')
    served = final.model
    usage.input += final.usage?.input_tokens ?? 0
    usage.cached += final.usage?.input_tokens_details?.cached_tokens ?? 0
    usage.output += final.usage?.output_tokens ?? 0

    const refused = final.output.some((o) => o.type === 'message' && o.content.some((c) => c.type === 'refusal'))
    if (refused) return done('refusal')
    if (final.status === 'incomplete') return done('max_tokens')
    const calls = final.output.filter((o) => o.type === 'function_call')
    if (!calls.length || round >= (opts.maxToolRounds ?? MAX_TOOL_ROUNDS)) return done('end')

    const outputs: ResponseInput = []
    for (const call of calls) {
      // Out of time: no further lookups in this round (each one runs to its own limit).
      opts.signal?.throwIfAborted()
      let parsed: Record<string, unknown> = {}
      try {
        parsed = JSON.parse(call.arguments || '{}') as Record<string, unknown>
      } catch {
        parsed = {}
      }
      opts.onTool?.(call.name)
      const r = await runTool(tools, call.name, parsed)
      toolCalls.push({ name: call.name, input: parsed, ok: r.ok })
      outputs.push({ type: 'function_call_output', call_id: call.call_id, output: r.text })
    }
    if (chain) {
      input = outputs
      previous = final.id
    } else {
      input = [...input, ...replayable(final.output), ...outputs]
    }
    if (text && !text.endsWith('\n')) {
      text += '\n\n'
      opts.onText?.('\n\n')
    }
  }

  function done(stop: RunChatResult['stop']): RunChatResult {
    return { text: text.trim(), toolCalls, usage, model: served, ttftMs: ttft, totalMs: Date.now() - started, stop }
  }
}

/**
 * A round's output as input for the next round, for when it can't be referred to by id: the
 * model's words and its tool calls, without ids (the gateway's aren't OpenAI's). Its reasoning
 * isn't sent back: without stored responses there is nothing for it to point at.
 */
export function replayable(output: OpenAIResponse['output']): ResponseInput {
  const items: ResponseInput = []
  for (const o of output) {
    if (o.type === 'function_call') {
      items.push({ type: 'function_call', call_id: o.call_id, name: o.name, arguments: o.arguments })
    } else if (o.type === 'message') {
      const said = o.content.map((c) => (c.type === 'output_text' ? c.text : '')).join('')
      if (said) items.push({ role: 'assistant', content: said })
    }
  }
  return items
}

// ─── Structured JSON (the auto-screen) ───────────────────────────────────

export async function runJson<T>(opts: {
  model: string
  system: string
  prompt: string
  name: string
  schema: Record<string, unknown>
}): Promise<{ data: T; usage: Usage; model: string }> {
  if (providerFor(opts.model) === 'openai') {
    const res = await (await openai()).responses.create({
      model: openaiModel(opts.model),
      instructions: opts.system,
      input: opts.prompt,
      reasoning: { effort: 'low' },
      max_output_tokens: 1500,
      text: { format: { type: 'json_schema', name: opts.name, schema: opts.schema, strict: true } },
    })
    return {
      data: JSON.parse(res.output_text) as T,
      usage: {
        input: res.usage?.input_tokens ?? 0,
        cached: res.usage?.input_tokens_details?.cached_tokens ?? 0,
        cacheWrite: 0,
        output: res.usage?.output_tokens ?? 0,
      },
      model: res.model,
    }
  }

  const res = await anthropic().messages.create({
    model: opts.model,
    max_tokens: 1500,
    system: opts.system,
    messages: [{ role: 'user', content: opts.prompt }],
    output_config: { effort: 'low', format: { type: 'json_schema', schema: opts.schema } },
  })
  if (res.stop_reason === 'refusal') throw new Error('The screen model declined this transcript')
  const block = res.content.find((b) => b.type === 'text')
  if (!block || block.type !== 'text') throw new Error('The screen model returned no text')
  return {
    data: JSON.parse(block.text) as T,
    usage: {
      input: res.usage.input_tokens + (res.usage.cache_read_input_tokens ?? 0),
      cached: res.usage.cache_read_input_tokens ?? 0,
      cacheWrite: res.usage.cache_creation_input_tokens ?? 0,
      output: res.usage.output_tokens,
    },
    model: res.model,
  }
}

/** The model id OpenAI decisions go to: the gateway's `openai/gpt-6-luna-decisions`, or OpenAI's own `gpt-6-luna`. */
export function openaiDecisionsModel(): string {
  return openaiRoute() === 'gateway' ? 'openai/gpt-6-luna-decisions' : 'gpt-6-luna'
}
