import { NextRequest, NextResponse } from 'next/server'
import { contractorActor } from '@/lib/agent/dealer/agent'
import { CROSS_ORIGIN, sameOrigin } from '@/lib/security/origin'
import { hit } from '@/lib/security/rate-limit'
import { AiNotConfiguredError } from '@/lib/ai/providers'
import { audioType, MAX_AUDIO_BYTES, transcribe } from '@/lib/ai/transcribe'

/**
 * The voice button in Crazy Curtis's chat in the contractor portal: a short
 * recording in, its words out (src/lib/ai/transcribe.ts), the same way the
 * admin's dictation works. Any signed-in portal account, from this site only.
 * The recording isn't stored anywhere.
 *
 * A recording is a minute at most (the button stops itself). One account: 20 in ten
 * minutes and 150 a day. Everyone in the portal: 1,000 an hour.
 */

export const maxDuration = 60

const PER_PERSON_10M = { max: 20, windowSeconds: 10 * 60 }
const PER_PERSON_DAY = { max: 150, windowSeconds: 86_400 }
const SITE_HOUR = { max: 1000, windowSeconds: 3600 }
const TIMEOUT_MS = 30_000

const json = (body: Record<string, unknown>, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })

export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return json({ error: CROSS_ORIGIN }, 403)
  const actor = await contractorActor()
  if (!actor) return json({ error: 'Your session ended. Sign in again.' }, 401)

  const mediaType = audioType(request.headers.get('content-type'))
  if (!mediaType) return json({ error: 'That recording isn’t a kind of audio we can read.' }, 415)
  const declared = Number(request.headers.get('content-length') ?? 0)
  if (declared > MAX_AUDIO_BYTES) return json({ error: 'That recording is too long. Keep it under a minute.' }, 413)

  const who = `pro:${actor.proUserId}`
  const [burst, day] = await Promise.all([hit('portal-dictation-10m', who, PER_PERSON_10M.windowSeconds), hit('portal-dictation-day', who, PER_PERSON_DAY.windowSeconds)])
  if (burst > PER_PERSON_10M.max || day > PER_PERSON_DAY.max) {
    return json({ error: 'That’s a lot of talking. Type it for now, or try again in a few minutes.', code: 'rate_limited' }, 429)
  }
  // Charged only for a request that passed its own limits, so one account can't use up everyone's.
  if ((await hit('portal-dictation-site', 'all', SITE_HOUR.windowSeconds)) > SITE_HOUR.max) {
    console.error('[portal-dictation] site-wide limit reached')
    return json({ error: 'The voice button is paused for a little while. Type it for now.', code: 'rate_limited' }, 429)
  }

  const audio = new Uint8Array(await request.arrayBuffer())
  if (audio.byteLength > MAX_AUDIO_BYTES) return json({ error: 'That recording is too long. Keep it under a minute.' }, 413)
  if (audio.byteLength < 200) return json({ text: '' })

  try {
    const result = await transcribe({ audio, mediaType, signal: AbortSignal.timeout(TIMEOUT_MS) })
    return json({ text: result.text })
  } catch (err) {
    if (err instanceof AiNotConfiguredError) return json({ error: 'The voice button isn’t set up yet. Type it instead.', code: 'not_configured' }, 503)
    console.error('[portal-dictation] transcription failed', err)
    return json({ error: 'Your words couldn’t be written down this time. Try again, or type it.' }, 502)
  }
}
