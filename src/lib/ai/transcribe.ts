import { getVercelOidcToken } from '@vercel/oidc'
import { AiNotConfiguredError, gatewayConfigured } from './providers'

/**
 * Speech to text through the Vercel AI Gateway's transcription models, for dictation in the admin
 * (src/components/curtis/useDictation.tsx). The browser records with the person's own microphone,
 * turns the recording into 16 kHz mono WAV, and sends it to /api/admin/curtis/transcribe/; nothing
 * is kept.
 *
 *   AI_TRANSCRIBE_MODEL=microsoft/mai-transcribe-2.5        (default)
 *   AI_TRANSCRIBE_FALLBACK_MODEL=openai/gpt-transcribe      (default; tried once when the first fails;
 *                                                            "none" turns it off)
 *
 * Chosen on 2026-12-10 from every gateway transcription model, on 12 recordings made in the browser
 * (six business sentences in six English accents, clean and with background noise):
 *   - microsoft/mai-transcribe-2.5: $0.0017 a minute, 28 of 30 key details right (order and quote
 *     numbers, names, product words), under a second, and the provider keeps nothing and doesn't
 *     train on it. It reads WAV and MP4/AAC but refuses WebM, hence the WAV from the browser.
 *   - openai/gpt-transcribe: as many key details (28/30) with the fewest small slips, but $0.0045 a
 *     minute. It reads WebM and Ogg too, so it is the fallback, including for a recording the browser
 *     couldn't convert.
 *   - elevenlabs/scribe-v2 ($0.0037, 27/30), google/gemini-3.5-transcribe (~$0.003, 26/30),
 *     assemblyai/universal-2 ($0.0025, 24/30, 3–4 s), openai/gpt-4o-mini-transcribe (~$0.003,
 *     21/30 on WebM, worst in noise). spacexai/grok-stt and mistral/voxtral-mini-transcribe-3 failed
 *     through the gateway.
 *
 * The gateway's transcription isn't OpenAI's /audio/transcriptions: it is the AI SDK's own protocol
 * (POST /v3/ai/transcription-model, JSON with the audio in base64), as @ai-sdk/gateway sends it.
 */

export const DEFAULT_TRANSCRIBE_MODEL = 'microsoft/mai-transcribe-2.5'
export const DEFAULT_TRANSCRIBE_FALLBACK = 'openai/gpt-transcribe'
export const GATEWAY_TRANSCRIBE_URL = 'https://ai-gateway.vercel.sh/v3/ai/transcription-model'

/** Recordings bigger than this are refused (a minute, the most the button records, is about 1.9 MB as 16 kHz WAV). */
export const MAX_AUDIO_BYTES = 3 * 1024 * 1024

export function transcribeModel(): string {
  return process.env.AI_TRANSCRIBE_MODEL?.trim() || DEFAULT_TRANSCRIBE_MODEL
}

/** The model tried when the first one fails (an outage, or audio it doesn't read), or null for none. */
export function transcribeFallbackModel(): string | null {
  const v = process.env.AI_TRANSCRIBE_FALLBACK_MODEL?.trim() || DEFAULT_TRANSCRIBE_FALLBACK
  return v === 'none' || v === transcribeModel() ? null : v
}

const AUDIO_TYPES: Record<string, string> = {
  'audio/webm': 'audio/webm',
  'video/webm': 'audio/webm',
  'audio/ogg': 'audio/ogg',
  'audio/mp4': 'audio/mp4',
  'audio/x-m4a': 'audio/mp4',
  'audio/m4a': 'audio/mp4',
  'audio/aac': 'audio/aac',
  'audio/mpeg': 'audio/mpeg',
  'audio/wav': 'audio/wav',
  'audio/x-wav': 'audio/wav',
  'audio/wave': 'audio/wav',
}

/** The recording's type without its codecs ("audio/webm;codecs=opus" is audio/webm), or null when it isn't audio we take. */
export function audioType(contentType: string | null | undefined): string | null {
  const bare = (contentType ?? '').split(';')[0].trim().toLowerCase()
  return AUDIO_TYPES[bare] ?? null
}

export interface Transcript {
  text: string
  /** The model that wrote it (the fallback's, when the first failed). */
  model: string
  /** How long the recording was, when the model says. */
  seconds: number | null
}

export async function transcribe(input: { audio: Uint8Array; mediaType: string; signal?: AbortSignal }): Promise<Transcript> {
  if (!gatewayConfigured()) throw new AiNotConfiguredError('No AI Gateway for transcription (set AI_GATEWAY_API_KEY, or run on Vercel)')
  let token = process.env.AI_GATEWAY_API_KEY
  let method = 'api-key'
  if (!token) {
    try {
      token = await getVercelOidcToken()
      method = 'oidc'
    } catch (err) {
      throw new AiNotConfiguredError(`No Vercel OIDC token for the AI Gateway: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  const call = { token, method, audio: Buffer.from(input.audio).toString('base64'), mediaType: input.mediaType, signal: input.signal }
  const model = transcribeModel()
  try {
    return await ask(model, call)
  } catch (err) {
    const fallback = transcribeFallbackModel()
    if (!fallback || input.signal?.aborted) throw err
    console.error(`[dictation] ${model} failed, trying ${fallback}:`, err instanceof Error ? err.message : err)
    return ask(fallback, call)
  }
}

async function ask(model: string, call: { token: string; method: string; audio: string; mediaType: string; signal?: AbortSignal }): Promise<Transcript> {
  const res = await fetch(GATEWAY_TRANSCRIBE_URL, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${call.token}`,
      'content-type': 'application/json',
      'ai-gateway-auth-method': call.method,
      'ai-gateway-protocol-version': '0.0.1',
      'ai-transcription-model-specification-version': '3',
      'ai-model-id': model,
    },
    body: JSON.stringify({ audio: call.audio, mediaType: call.mediaType }),
    signal: call.signal,
  })
  if (!res.ok) throw new Error(`transcription ${res.status}: ${(await res.text().catch(() => '')).slice(0, 300)}`)
  const body = (await res.json()) as { text?: unknown; durationInSeconds?: unknown }
  return {
    text: typeof body.text === 'string' ? body.text.trim() : '',
    model,
    seconds: typeof body.durationInSeconds === 'number' ? body.durationInSeconds : null,
  }
}
