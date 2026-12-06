import { NextRequest, NextResponse } from 'next/server'
import { ipOverLimit } from '@/lib/security/rate-limit'
import { QuoteError, updateBuyerInfo } from '@/lib/quotes/create'
import { sweepEndedCheckoutsSoon } from '@/lib/quotes/checkout'
import { getQuoteByToken } from '@/lib/quotes/data'
import { cleanShipTo } from '@/lib/quotes/public'

/** The buyer fills in what the quote still needs before checkout (phone, ship-to address). */
export async function POST(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  if (await ipOverLimit(request, 'quote-info', { max: 20, windowSeconds: 10 * 60 })) return NextResponse.json({ error: 'Too many tries. Wait a few minutes.' }, { status: 429 })
  const quote = await getQuoteByToken((await params).token)
  if (!quote) return NextResponse.json({ error: 'Quote not found.' }, { status: 404 })
  // A contractor's quote is changed from their portal, which checks the team member's role and
  // that the quote is theirs. Its link (resent or forwarded) must not be a way around that.
  if (quote.audience === 'contractor') return NextResponse.json({ error: 'Quote not found.' }, { status: 403 })
  sweepEndedCheckoutsSoon()
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  if (!body) return NextResponse.json({ error: 'Bad request.' }, { status: 400 })

  const phone = typeof body.phone === 'string' ? body.phone.trim().slice(0, 40) : undefined
  if (phone && phone.replace(/\D/g, '').length < 10) return NextResponse.json({ error: 'Check the phone number.' }, { status: 400 })
  const shipTo = 'shipTo' in body ? cleanShipTo(body.shipTo) : undefined
  if (shipTo?.zip && !/^\d{5}(-\d{4})?$/.test(shipTo.zip)) return NextResponse.json({ error: 'The ZIP needs 5 digits.' }, { status: 400 })

  try {
    const next = await updateBuyerInfo(quote, { phone, shipTo }, quote.name)
    return NextResponse.json({ ok: true, missing: next.missing, handoff: next.handoff })
  } catch (err) {
    if (err instanceof QuoteError) return NextResponse.json({ error: err.message }, { status: 409 })
    console.error('[api/quotes/info]', err)
    return NextResponse.json({ error: 'Couldn’t save that. Try again.' }, { status: 500 })
  }
}
