import { NextResponse, type NextRequest } from 'next/server'
import { clientIp as requestIp, ipOverLimit, TOO_MANY } from '@/lib/security/rate-limit'

/**
 * Extra bot screening for the Pro Hub forms that can create an account and email any address:
 * sign-up, "Email me a sign-in link" and Forgot password (which makes a contractor's owner account,
 * src/lib/contractor/invite.ts). Their routes check Turnstile first (passesTurnstile); a bot
 * used sign-up to mail strangers from Oct 27, 2026 (see signup-flags.ts). This adds:
 * - Honeypot: a hidden "website" field people never see. When it is filled, act as if it worked
 *   and do nothing, so the bot learns nothing.
 * - Per IP, five tries in ten minutes, counted in the database so it holds across Vercel
 *   instances (src/lib/security/rate-limit.ts).
 * Returns the response to send instead, or null to carry on.
 */
export async function screenProEmailForm(
  request: NextRequest,
  body: Record<string, unknown> | null,
  bucket: 'pro-signup' | 'pro-link' | 'pro-forgot',
  pretendItWorked: () => NextResponse,
): Promise<NextResponse | null> {
  if (typeof body?.website === 'string' && body.website.trim()) {
    console.warn(`[${bucket}] honeypot filled; nothing sent`)
    return pretendItWorked()
  }
  if (await ipOverLimit(request, bucket, { max: 5, windowSeconds: 10 * 60 })) {
    return NextResponse.json({ error: TOO_MANY }, { status: 429 })
  }
  return null
}

export function clientIp(request: NextRequest): string | null {
  return requestIp(request)
}

export function clientUserAgent(request: NextRequest): string | null {
  return request.headers.get('user-agent')
}
