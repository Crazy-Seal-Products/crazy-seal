import { getVercelOidcToken } from '@vercel/oidc'
import { AiNotConfiguredError, gatewayConfigured } from './providers'

/**
 * Speech to text through the Vercel AI Gateway's transcription models, for dictation in the admin
 * (src/components/curtis/useDictation.tsx). The browser records a few seconds with the person's
 * own microphone and sends the recording to /api/admin/curtis/transcribe/; nothing is kept.
 *
 *   AI_TRANSCRIBE_MODEL=openai/gpt-transcribe   (default) takes WebM, Ogg, MP4/M4A, MP3 and WAV,
 *                                                which covers what Chrome, Edge, Firefox and Safari record
 *
 * Other gateway models work too (google/gemini-3.5-transcribe, microsoft/mai-transcribe-2.5…), but
 * check they take WebM/Opus, which Chrome and Firefox record.
 *
 * The gateway's transcription isn't OpenAI's /audio/transcriptions: it is the AI SDK's own protocol
 * (POST /v3/ai/transcription-model, JSON with the audio in base64), as @ai-sdk/gateway sends it.
 */

export const DEFAULT_TRANSCRIBE_MODEL = 'openai/gpt-transcribe'
export const GATEWAY_TRANSCRIBE_URL = 'https://ai-gateway.vercel.sh/v3/ai/transcription-model'

/** Recordings bigger than this are refused (two minutes of AAC from Safari is about 2 MB). */
export const MAX_AUDIO_BYTES = 8 * 1024 * 1024

export function transcribeModel(): string {
  return process.env.AI_TRANSCRIBE_MODEL?.trim() || DEFAULT_TRANSCRIBE_MODEL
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
  const model = transcribeModel()
  const res = await fetch(GATEWAY_TRANSCRIBE_URL, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      'ai-gateway-auth-method': method,
      'ai-gateway-protocol-version': '0.0.1',
      'ai-transcription-model-specification-version': '3',
      'ai-model-id': model,
    },
    body: JSON.stringify({ audio: Buffer.from(input.audio).toString('base64'), mediaType: input.mediaType }),
    signal: input.signal,
  })
  if (!res.ok) throw new Error(`transcription ${res.status}: ${(await res.text().catch(() => '')).slice(0, 300)}`)
  const body = (await res.json()) as { text?: unknown; durationInSeconds?: unknown }
  return {
    text: typeof body.text === 'string' ? body.text.trim() : '',
    model,
    seconds: typeof body.durationInSeconds === 'number' ? body.durationInSeconds : null,
  }
}
