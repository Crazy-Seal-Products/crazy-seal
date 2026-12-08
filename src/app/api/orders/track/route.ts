import { NextRequest, NextResponse } from 'next/server'
import { emailAddress, honeypotFilled, jsonBody } from '@/lib/forms/input'
import { orderPagePath } from '@/lib/orders/links'
import { callerOverLimit, findOrderForCustomer, NO_MATCH_ANSWER, parseOrderNumber, subjectOverLimit } from '@/lib/orders/lookup'
import { SUPPORT_PHONE } from '@/lib/pro/config'
import { clientIp, TOO_MANY } from '@/lib/security/rate-limit'
import { verifyTurnstile } from '@/lib/turnstile'

/**
 * "Track your order" (the form on /track-order/): an order number and the
 * email on the order. When both match one order, the answer is that order's
 * private page address; otherwise it is always the same "no match", whether
 * the order doesn't exist or the email is wrong (src/lib/orders/lookup.ts).
 * Tries are counted per IP (before Turnstile), then per order number and per
 * email (after it), each for an hour and a day.
 */
export async function POST(request: NextRequest) {
  const body = await jsonBody(request)
  if (!body) return NextResponse.json({ error: 'Bad request.' }, { status: 400 })
  // A bot filled the hidden field: the plain "no match", as for anyone else.
  if (honeypotFilled(body)) return NextResponse.json({ found: false, message: NO_MATCH_ANSWER })

  const orderNumber = parseOrderNumber(body.order)
  const email = emailAddress(body.email)
  if (!orderNumber) return NextResponse.json({ error: 'Enter your order number, like 7173 or #7173. It’s in your order confirmation email.' }, { status: 400 })
  if (!email) return NextResponse.json({ error: 'Enter the email address you used when you ordered.' }, { status: 400 })

  // The IP first; then Turnstile, so bots can't use up the order number's and the email's tries;
  // then those.
  if (await callerOverLimit([`ip:${clientIp(request) ?? 'unknown'}`])) {
    return NextResponse.json({ error: TOO_MANY }, { status: 429 })
  }
  if (!(await verifyTurnstile(typeof body.turnstile_token === 'string' ? body.turnstile_token : undefined, request))) {
    return NextResponse.json({ error: 'Verification failed. Please try again.' }, { status: 403 })
  }
  if (await subjectOverLimit(orderNumber, { email })) {
    return NextResponse.json({ error: TOO_MANY }, { status: 429 })
  }

  let path: string | null = null
  try {
    const order = await findOrderForCustomer(orderNumber, { email })
    path = order ? orderPagePath(order.legacyId) : null
  } catch (err) {
    console.error('[orders/track] lookup failed', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: `We couldn’t look that up just now. Please try again in a minute, or call us at ${SUPPORT_PHONE}.` }, { status: 503 })
  }
  return NextResponse.json(path ? { found: true, url: path } : { found: false, message: NO_MATCH_ANSWER })
}
