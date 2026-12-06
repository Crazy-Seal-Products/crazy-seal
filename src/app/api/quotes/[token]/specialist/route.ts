import { NextRequest, NextResponse } from 'next/server'
import { ipOverLimit } from '@/lib/security/rate-limit'
import { sweepEndedCheckoutsSoon } from '@/lib/quotes/checkout'
import { getQuoteByToken } from '@/lib/quotes/data'
import { requestHandoff } from '@/lib/quotes/handoff'

/** "Talk to a specialist": hands the quote to Crazy Seal staff and tells the lead inbox. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  if (await ipOverLimit(request, 'quote-specialist', { max: 5, windowSeconds: 10 * 60 })) return NextResponse.json({ error: 'Too many tries. Wait a few minutes.' }, { status: 429 })
  const quote = await getQuoteByToken((await params).token)
  if (!quote) return NextResponse.json({ error: 'Quote not found.' }, { status: 404 })
  // A contractor's quote is changed from their portal, which checks the team member's role and
  // that the quote is theirs. Its link (resent or forwarded) must not be a way around that.
  if (quote.audience === 'contractor') return NextResponse.json({ error: 'Quote not found.' }, { status: 403 })
  sweepEndedCheckoutsSoon()
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  const asked = await requestHandoff(quote, 'specialist', { actor: quote.name, message: typeof body.message === 'string' ? body.message : null })
  // A quote that is already ordered, lost or cancelled can't be handed to anyone: say so.
  if (!asked.queued) return NextResponse.json({ error: 'Quote not found.' }, { status: 409 })
  return NextResponse.json({ ok: true })
}
