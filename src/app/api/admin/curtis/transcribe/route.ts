import { NextRequest, NextResponse } from 'next/server'
import { getPortalAdmin } from '@/lib/portal/admin/auth'
import { CROSS_ORIGIN, sameOrigin } from '@/lib/security/origin'
import { hit } from '@/lib/security/rate-limit'
import { AiNotConfiguredError } from '@/lib/ai/providers'
import { audioType, MAX_AUDIO_BYTES, transcribe } from '@/lib/ai/transcribe'

/**
 * Dictation: a short recording from the person's microphone in, its words out
 * (src/lib/ai/transcribe.ts). Any signed-in staff member, from this site only.
 * The recording isn't stored anywhere. It works whether or not Crazy Curtis is
 * switched on: the plain ticket form and ticket comments use it too.
 *
 * A recording is a minute at most (the button stops itself). One person: 20 in ten
 * minutes and 150 a day. Everyone: 1,000 an hour.
 */

export const maxDuration = 60

const PER_PERSON_10M = { max: 20, windowSeconds: 10 * 60 }
const PER_PERSON_DAY = { max: 150, windowSeconds: 86_400 }
const SITE_HOUR = { max: 1000, windowSeconds: 3600 }
const TIMEOUT_MS = 30_000

const json = (body: Record<string, unknown>, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })

export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return json({ error: CROSS_ORIGIN }, 403)
  const admin = await getPortalAdmin().catch(() => null)
  if (!admin) return json({ error: 'Your session ended. Sign in again.' }, 401)

  const mediaType = audioType(request.headers.get('content-type'))
  if (!mediaType) return json({ error: 'That recording isn’t a kind of audio we can read.' }, 415)
  const declared = Number(request.headers.get('content-length') ?? 0)
  if (declared > MAX_AUDIO_BYTES) return json({ error: 'That recording is too long. Keep it under a minute.' }, 413)

  const who = admin.email.toLowerCase()
  const [burst, day] = await Promise.all([hit('dictation-10m', who, PER_PERSON_10M.windowSeconds), hit('dictation-day', who, PER_PERSON_DAY.windowSeconds)])
  if (burst > PER_PERSON_10M.max || day > PER_PERSON_DAY.max) {
    return json({ error: 'That’s a lot of dictation. Type it for now, or try again in a few minutes.', code: 'rate_limited' }, 429)
  }
  // Charged only for a request that passed its own limits, so one person can't use up everyone's.
  if ((await hit('dictation-site', 'all', SITE_HOUR.windowSeconds)) > SITE_HOUR.max) {
    console.error('[dictation] site-wide limit reached')
    return json({ error: 'Dictation is paused for a little while. Type it for now.', code: 'rate_limited' }, 429)
  }

  const audio = new Uint8Array(await request.arrayBuffer())
  if (audio.byteLength > MAX_AUDIO_BYTES) return json({ error: 'That recording is too long. Keep it under a minute.' }, 413)
  if (audio.byteLength < 200) return json({ text: '' })

  try {
    const result = await transcribe({ audio, mediaType, signal: AbortSignal.timeout(TIMEOUT_MS) })
    return json({ text: result.text })
  } catch (err) {
    if (err instanceof AiNotConfiguredError) return json({ error: 'Dictation isn’t set up here yet. Type it instead.', code: 'not_configured' }, 503)
    console.error('[dictation] transcription failed', err)
    return json({ error: 'Your words couldn’t be written down this time. Try again, or type it.' }, 502)
  }
}
