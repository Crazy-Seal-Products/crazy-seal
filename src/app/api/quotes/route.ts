import { after, NextRequest, NextResponse } from 'next/server'
import { clientIp, ipOverLimit } from '@/lib/security/rate-limit'
import { getPortalAdmin } from '@/lib/portal/admin/auth'
import { isLocalQuotePreview, isPublicBuilderLive } from '@/lib/pricing/builder-live'
import { getProUser } from '@/lib/pro/auth'
import { QuoteError } from '@/lib/quotes/create'
import { requestHandoff } from '@/lib/quotes/handoff'
import { newLeadAlertJobs, newLeadAlertRecipients } from '@/lib/leads/alerts'
import { flush, queue, type OutboxJob } from '@/lib/outbox'
import { roofSummary } from '@/lib/pricing/engine'
import { quoteBuyerEmail, quoteStaffEmail } from '@/lib/quotes/emails'
import { cleanPublicQuote, createPublicQuote, quoteZohoJob } from '@/lib/quotes/public'
import type { QuoteRow } from '@/lib/quotes/types'
import { passesTurnstile } from '@/lib/turnstile'

/**
 * Saves a quote from the public builder (/quote/): honeypot, per-IP limit and
 * Turnstile like the site's other forms, then a lead and the quote, priced
 * again here from the price book. The buyer is emailed their quote (good for
 * offer_hours, 72) and the lead inbox a copy after the response.
 *
 * Two ways to save, one request: "Email me my quote" (rep false), or "Speak
 * to a sales rep" (rep true, phone required), which saves and emails the
 * quote the same way and also hands it to staff as a specialist request
 * (requestHandoff, which sends the lead inbox its own email, so the plain
 * "new quote" copy isn't sent too). A visitor signed in to their Crazy Seal
 * account has the quote saved to it (created_by_pro_user).
 *
 * Only while the builder is live (pricing_settings.public_builder_live), or
 * for signed-in staff previewing it.
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Bad request.' }, { status: 400 })
  // Honeypot: bots fill the hidden "website" field. Look successful, save nothing.
  if (typeof body.website === 'string' && body.website.trim()) return NextResponse.json({ ok: true })

  const live = await isPublicBuilderLive()
  const staff = live ? null : await getPortalAdmin()
  if (!live && !staff) return NextResponse.json({ error: 'The quote builder isn’t open yet.' }, { status: 404 })
  // A developer's local preview (QUOTE_MODE_PREVIEW) saves like staff's preview: no CRM push, and
  // the lead inbox is told it's a preview.
  const preview = staff ? `by ${staff.email}` : isLocalQuotePreview() ? 'local preview, not a customer' : null

  if (await ipOverLimit(request, 'quote-create', { max: 6, windowSeconds: 10 * 60 })) {
    return NextResponse.json({ error: 'Too many quotes from here. Wait a few minutes and try again.' }, { status: 429 })
  }

  const req = cleanPublicQuote(body)
  if ('error' in req) return NextResponse.json({ error: req.error }, { status: 400 })
  if (!(await passesTurnstile(body.turnstile_token, request))) return NextResponse.json({ error: 'Verification failed. Please try again.' }, { status: 403 })

  const account = await getProUser().catch(() => null)

  try {
    let quote: QuoteRow = await createPublicQuote(req, {
      visitorFingerprint: typeof body.visitor_id === 'string' ? body.visitor_id : null,
      sessionId: typeof body.session_id === 'string' ? body.session_id : null,
      referer: request.headers.get('referer'),
      userAgent: request.headers.get('user-agent'),
      ip: clientIp(request),
      proUserId: account?.id ?? null,
    })

    // "Speak to a sales rep": the quote goes to staff now, with its own email to the lead inbox.
    let handedOff = false
    if (req.rep) {
      try {
        const message = [preview ? `Preview (${preview}).` : null, req.notes || 'Asked for a sales rep to call when saving the quote.'].filter(Boolean).join(' ')
        const asked = await requestHandoff(quote, 'specialist', { actor: quote.name, message })
        quote = asked.quote
        handedOff = asked.queued
      } catch (err) {
        // The quote is saved; the plain staff copy below still tells the lead inbox, with the request in its headline.
        console.error('[api/quotes] sales rep request failed', err)
      }
    }

    // The buyer's quote, the staff copy and the Zoho push go through the outbox, so a failed one
    // is retried (src/lib/outbox).
    const subject = { table: 'quotes' as const, id: quote.id }
    const jobs: OutboxJob[] = [{ kind: 'email', topic: 'quote.buyer', dedupeKey: `quote:${quote.id}:buyer`, subject, payload: quoteBuyerEmail(quote) }]
    if (!handedOff) {
      const headline = preview
        ? `Preview quote from the builder (${preview})`
        : req.rep
          ? 'New quote from the builder: wants a sales rep to call'
          : 'New quote from the builder'
      jobs.push({ kind: 'email', topic: 'quote.staff', dedupeKey: `quote:${quote.id}:staff`, subject, payload: await quoteStaffEmail(quote, headline) })
    }
    const zoho = preview ? null : quoteZohoJob(quote)
    if (zoho) jobs.push(zoho)
    // Sales reps' new-lead alert, when an admin has turned it on (Leads > Settings). Not for staff previews.
    if (!preview && quote.lead_id) {
      jobs.push(
        ...newLeadAlertJobs(await newLeadAlertRecipients('quote'), {
          id: quote.lead_id,
          name: quote.name,
          email: quote.email,
          phone: quote.phone,
          leadType: 'quote',
          interest: roofSummary(quote.inputs),
          source: 'Website quote builder',
          quoteNumber: quote.number,
          quoteTotal: quote.total,
          wantsCall: req.rep === true,
        }),
      )
    }
    const queued = await queue(jobs)
    after(() => flush(queued))
    // ?saved= tells the quote's page to say it was emailed (and that a rep will call).
    return NextResponse.json({ ok: true, token: quote.token, url: `/quote/${quote.token}/?saved=${req.rep ? 'rep' : 'email'}` })
  } catch (err) {
    if (err instanceof QuoteError) return NextResponse.json({ error: err.message }, { status: 422 })
    console.error('[api/quotes]', err)
    return NextResponse.json({ error: 'Something went wrong. Please call us and we’ll quote it.' }, { status: 500 })
  }
}
