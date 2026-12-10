import { NextRequest, NextResponse } from 'next/server'
import { getVercelOidcToken } from '@vercel/oidc'
import { getPortalAdmin } from '@/lib/portal/admin/auth'
import { CROSS_ORIGIN, sameOrigin } from '@/lib/security/origin'
import { hit } from '@/lib/security/rate-limit'

/**
 * Live dictation's ticket (src/lib/voice/live-dictation.ts): a single-use gateway pass, good for
 * about a minute, that lets this person's browser open one live transcription connection to the
 * Vercel AI Gateway. The gateway key itself never leaves the server; the browser only gets the pass,
 * and the pass only works for the one model it was made for.
 *
 *   AI_LIVE_DICTATION=off                  turns live dictation off (the page falls back to
 *                                          record-then-transcribe, /api/admin/curtis/transcribe/)
 *   AI_LIVE_DICTATION_MODEL=<gateway id>   default microsoft/mai-transcribe-2-streaming
 *
 * Any signed-in staff member, from this site only. One pass per microphone start, so: one person,
 * 30 in ten minutes and 300 a day; everyone, 2,000 an hour.
 *
 * Authentication with the gateway: the API key when there is one, otherwise (on Vercel) the
 * deployment's OIDC token, sent the way the AI SDK's own gateway provider sends it when it makes
 * these passes (@ai-sdk/gateway 4.x, mintClientSecret: Bearer token + ai-gateway-auth-method).
 */

export const maxDuration = 15

const DEFAULT_LIVE_DICTATION_MODEL = 'microsoft/mai-transcribe-2-streaming'
const GATEWAY_CLIENT_SECRETS_URL = 'https://ai-gateway.vercel.sh/v1/realtime/client-secrets'

const PER_PERSON_10M = { max: 30, windowSeconds: 10 * 60 }
const PER_PERSON_DAY = { max: 300, windowSeconds: 86_400 }
const SITE_HOUR = { max: 2000, windowSeconds: 3600 }
const TIMEOUT_MS = 8000

const COULD_NOT_START = 'Live dictation couldn’t start this time.'

const json = (body: Record<string, unknown>, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })

export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return json({ error: CROSS_ORIGIN }, 403)
  const admin = await getPortalAdmin().catch(() => null)
  if (!admin) return json({ error: 'Your session ended. Sign in again.' }, 401)

  if (process.env.AI_LIVE_DICTATION?.trim().toLowerCase() === 'off') {
    return json({ error: 'Live dictation is switched off.', code: 'off' }, 503)
  }

  // Which credential the gateway gets: the key, or on Vercel the deployment's own OIDC token.
  let token = process.env.AI_GATEWAY_API_KEY?.trim()
  let method: 'api-key' | 'oidc' = 'api-key'
  if (!token && (process.env.VERCEL_OIDC_TOKEN || process.env.VERCEL)) {
    token = await getVercelOidcToken().catch(() => undefined)
    method = 'oidc'
  }
  if (!token) return json({ error: 'Live dictation isn’t set up here yet.', code: 'not_configured' }, 503)

  const who = admin.email.toLowerCase()
  const [burst, day] = await Promise.all([hit('live-dictation-10m', who, PER_PERSON_10M.windowSeconds), hit('live-dictation-day', who, PER_PERSON_DAY.windowSeconds)])
  if (burst > PER_PERSON_10M.max || day > PER_PERSON_DAY.max) {
    return json({ error: 'That’s a lot of dictation. Type it for now, or try again in a few minutes.', code: 'rate_limited' }, 429)
  }
  // Charged only for a request that passed its own limits, so one person can't use up everyone's.
  if ((await hit('live-dictation-site', 'all', SITE_HOUR.windowSeconds)) > SITE_HOUR.max) {
    console.error('[live-dictation] site-wide limit reached')
    return json({ error: 'Live dictation is paused for a little while. Type it for now.', code: 'rate_limited' }, 429)
  }

  const model = process.env.AI_LIVE_DICTATION_MODEL?.trim() || DEFAULT_LIVE_DICTATION_MODEL
  try {
    const res = await fetch(GATEWAY_CLIENT_SECRETS_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'ai-gateway-auth-method': method,
        'ai-gateway-protocol-version': '0.0.1',
      },
      body: JSON.stringify({ model, routeKind: 'transcription' }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: 'no-store',
    })
    if (!res.ok) {
      // The gateway's own words stay in the server log; the person gets a plain message.
      const detail = await res.text().catch(() => '')
      console.error('[live-dictation] the gateway refused a pass', res.status, method, detail.slice(0, 300))
      return json({ error: COULD_NOT_START }, 502)
    }
    const body = (await res.json().catch(() => ({}))) as { token?: unknown; expiresAt?: unknown }
    if (typeof body.token !== 'string' || !body.token) {
      console.error('[live-dictation] the gateway answered without a pass')
      return json({ error: COULD_NOT_START }, 502)
    }
    return json({ token: body.token, model, ...(typeof body.expiresAt === 'number' ? { expiresAt: body.expiresAt } : {}) })
  } catch (err) {
    console.error('[live-dictation] asking the gateway for a pass failed', err instanceof Error ? err.message : err)
    return json({ error: COULD_NOT_START }, 502)
  }
}
