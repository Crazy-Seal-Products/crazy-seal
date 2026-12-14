import { NextRequest, NextResponse } from 'next/server'
import { emailAddress, honeypotFilled, jsonBody } from '@/lib/forms/input'
import { loadCustomerOrder, orderStatusForAssistant, type OrderStatusSummary } from '@/lib/orders/customer-order'
import { orderPagePath } from '@/lib/orders/links'
import { callerOverLimit, findOrderForCustomer, NO_MATCH_ANSWER, NO_MATCH_PHONE_ANSWER, parseOrderNumber, phoneKey, subjectOverLimit, type OrderContact } from '@/lib/orders/lookup'
import { SUPPORT_PHONE } from '@/lib/pro/config'
import { clientIp, TOO_MANY } from '@/lib/security/rate-limit'
import { verifyTurnstile } from '@/lib/turnstile'

/**
 * "Track your order" (the form on /track-order/, and "Track my order" in
 * Crazy Curtis, the site chat): an order number and the email on the order,
 * or (Curtis only) its phone number. When both match one order, the answer is
 * that order's private page address, plus with `detail` the order in short
 * for Curtis's card (orderStatusForAssistant: no prices, addresses, emails or
 * phone numbers). Otherwise it is always the same "no match", whether the
 * order doesn't exist or the contact detail is wrong (src/lib/orders/lookup.ts).
 * Tries are counted per IP (before Turnstile), then per order number and per
 * email or phone (after it), each for an hour and a day.
 */
export async function POST(request: NextRequest) {
  const body = await jsonBody(request)
  if (!body) return NextResponse.json({ error: 'Bad request.' }, { status: 400 })
  const orderNumber = parseOrderNumber(body.order)
  const email = emailAddress(body.email)
  // A phone number only when no email was given, and only one that can identify someone.
  const phone = !email && typeof body.phone === 'string' && phoneKey(body.phone) ? body.phone.trim().slice(0, 40) : null
  const byPhone = !email && body.phone !== undefined
  // A bot filled the hidden field: the plain "no match", as for anyone else.
  if (honeypotFilled(body)) return NextResponse.json({ found: false, message: byPhone ? NO_MATCH_PHONE_ANSWER : NO_MATCH_ANSWER })
  if (!orderNumber) return NextResponse.json({ error: 'Enter your order number, like 7173 or #7173. It’s in your order confirmation email.' }, { status: 400 })
  if (!email && !phone) {
    return NextResponse.json({ error: byPhone ? 'Enter the email address or phone number you used when you ordered.' : 'Enter the email address you used when you ordered.' }, { status: 400 })
  }
  const contact: OrderContact = email ? { email } : { phone }
  const noMatch = email ? NO_MATCH_ANSWER : NO_MATCH_PHONE_ANSWER

  // The IP first; then Turnstile, so bots can't use up the order number's and the email's tries;
  // then those.
  if (await callerOverLimit([`ip:${clientIp(request) ?? 'unknown'}`])) {
    return NextResponse.json({ error: TOO_MANY }, { status: 429 })
  }
  if (!(await verifyTurnstile(typeof body.turnstile_token === 'string' ? body.turnstile_token : undefined, request))) {
    return NextResponse.json({ error: 'Verification failed. Please try again.' }, { status: 403 })
  }
  if (await subjectOverLimit(orderNumber, contact)) {
    return NextResponse.json({ error: TOO_MANY }, { status: 429 })
  }

  let path: string | null = null
  let summary: OrderStatusSummary | null = null
  try {
    const order = await findOrderForCustomer(orderNumber, contact)
    path = order ? orderPagePath(order.legacyId) : null
    if (order && path && body.detail === true) {
      // Curtis's card. The same as the order page shows; the page link still works if this fails.
      const view = await loadCustomerOrder(order.legacyId, { live: true }).catch((err) => {
        console.error('[orders/track] order summary failed', err instanceof Error ? err.message : err)
        return null
      })
      summary = view ? orderStatusForAssistant(view) : null
    }
  } catch (err) {
    console.error('[orders/track] lookup failed', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: `We couldn’t look that up just now. Please try again in a minute, or call us at ${SUPPORT_PHONE}.` }, { status: 503 })
  }
  if (!path) return NextResponse.json({ found: false, message: noMatch })
  return NextResponse.json(summary ? { found: true, url: path, order: summary } : { found: true, url: path })
}
