import { after, NextRequest, NextResponse } from 'next/server'
import { clientIp, ipOverLimit } from '@/lib/security/rate-limit'
import { getPortalAdmin } from '@/lib/portal/admin/auth'
import { getPricingSettings } from '@/lib/pricing/settings'
import { QuoteError } from '@/lib/quotes/create'
import { flush, queue, type OutboxJob } from '@/lib/outbox'
import { quoteBuyerEmail, quoteStaffEmail } from '@/lib/quotes/emails'
import { cleanPublicQuote, createPublicQuote, quoteZohoJob } from '@/lib/quotes/public'
import { passesTurnstile } from '@/lib/turnstile'

/**
 * Saves a quote from the public roof-only builder (/quote/): honeypot,
 * per-IP limit and Turnstile like the site's other forms, then a lead and the
 * quote, priced again here from the price book. The buyer is emailed their
 * link and the lead inbox a copy after the response. Only while the builder
 * is live (pricing_settings.public_builder_live), or for signed-in staff
 * previewing it.
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Bad request.' }, { status: 400 })
  // Honeypot: bots fill the hidden "website" field. Look successful, save nothing.
  if (typeof body.website === 'string' && body.website.trim()) return NextResponse.json({ ok: true })

  const settings = await getPricingSettings().catch(() => null)
  const staff = settings?.public_builder_live ? null : await getPortalAdmin()
  if (!settings || (!settings.public_builder_live && !staff)) return NextResponse.json({ error: 'The quote builder isn’t open yet.' }, { status: 404 })

  if (await ipOverLimit(request, 'quote-create', { max: 6, windowSeconds: 10 * 60 })) {
    return NextResponse.json({ error: 'Too many quotes from here. Wait a few minutes and try again.' }, { status: 429 })
  }

  const req = cleanPublicQuote(body)
  if ('error' in req) return NextResponse.json({ error: req.error }, { status: 400 })
  if (!(await passesTurnstile(body.turnstile_token, request))) return NextResponse.json({ error: 'Verification failed. Please try again.' }, { status: 403 })

  try {
    const quote = await createPublicQuote(req, {
      visitorFingerprint: typeof body.visitor_id === 'string' ? body.visitor_id : null,
      sessionId: typeof body.session_id === 'string' ? body.session_id : null,
      referer: request.headers.get('referer'),
      userAgent: request.headers.get('user-agent'),
      ip: clientIp(request),
    })
    // The buyer's link, the staff copy and the Zoho push go through the outbox, so a failed one
    // is retried (src/lib/outbox).
    const subject = { table: 'quotes' as const, id: quote.id }
    const jobs: OutboxJob[] = [
      { kind: 'email', topic: 'quote.buyer', dedupeKey: `quote:${quote.id}:buyer`, subject, payload: quoteBuyerEmail(quote) },
      {
        kind: 'email',
        topic: 'quote.staff',
        dedupeKey: `quote:${quote.id}:staff`,
        subject,
        payload: await quoteStaffEmail(quote, staff ? `Preview quote from the builder (by ${staff.email})` : 'New quote from the builder'),
      },
    ]
    const zoho = staff ? null : quoteZohoJob(quote)
    if (zoho) jobs.push(zoho)
    const queued = await queue(jobs)
    after(() => flush(queued))
    return NextResponse.json({ ok: true, token: quote.token, url: `/quote/${quote.token}/` })
  } catch (err) {
    if (err instanceof QuoteError) return NextResponse.json({ error: err.message }, { status: 422 })
    console.error('[api/quotes]', err)
    return NextResponse.json({ error: 'Something went wrong. Please call us and we’ll quote it.' }, { status: 500 })
  }
}
