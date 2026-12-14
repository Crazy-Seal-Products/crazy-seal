import { after, NextRequest, NextResponse } from 'next/server'
import { jsonBody, text, tooManyPhotos, uploadUrls } from '@/lib/forms/input'
import { flush } from '@/lib/outbox'
import { clearAdminCache } from '@/lib/portal/admin/cache'
import { CROSS_ORIGIN, sameOrigin } from '@/lib/security/origin'
import { ipOverLimit, TOO_MANY } from '@/lib/security/rate-limit'
import { createAdminClient } from '@/lib/supabase/admin'
import { adminReviewUrl, verifyMoreInfoToken } from '@/lib/warranty/certificate'
import { updatedJobs } from '@/lib/warranty/notify'
import { checkWarrantyOrder } from '@/lib/warranty/order-check'
import { emailsOf, reviewIsOn, reviewStep } from '@/lib/warranty/review'
import { MAX_FORM_PHOTOS } from '@/lib/storage/photo-types'
import { DEMO_REFUSAL, demoCompanyRefusal, isDemoEmail } from '@/lib/contractor/demo'

/**
 * "Add photos and details" (/warranty/more-info/<id>?t=…): the customer or their contractor sends
 * what a warranty reviewer asked for. The signed link is the only key (no sign-in), and it takes
 * additions only while the registration is waiting on them (status flagged). The new photos are
 * added to the ones already there, nothing is removed, and the registration goes back to the
 * review queue as Resubmitted, with a staff copy and a line on its timeline, in one step
 * (warranty_review_step, migration 060).
 */
export const maxDuration = 60

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const NOT_FOUND = 'This link doesn’t work. Use the button in the most recent email from Crazy Seal, or call (800) 963-0131.'
const NOT_WAITING = 'This warranty isn’t waiting for anything from you right now. Thank you!'
const NOTHING = 'Add at least one photo, the order number or a note, then send.'
const FAILED = 'Something went wrong. Try again, or call (800) 963-0131.'

interface Row {
  id: string
  name: string
  email: string
  order_number: string | null
  status: string | null
  before_photo_urls: string[] | null
  after_photo_urls: string[] | null
  photo_urls: string[] | null
  contractor_id: string | null
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

export async function POST(request: NextRequest) {
  try {
    if (!sameOrigin(request)) return NextResponse.json({ error: CROSS_ORIGIN }, { status: 403 })
    const body = await jsonBody(request)
    const id = typeof body?.id === 'string' && UUID.test(body.id) ? body.id.toLowerCase() : null
    if (!body || !id || !verifyMoreInfoToken(id, typeof body.t === 'string' ? body.t : null)) {
      return NextResponse.json({ error: NOT_FOUND }, { status: 404 })
    }
    if (await ipOverLimit(request, 'warranty-more-info', { max: 12, windowSeconds: 10 * 60 })) {
      return NextResponse.json({ error: TOO_MANY }, { status: 429 })
    }
    if (!(await reviewIsOn())) return NextResponse.json({ error: NOT_FOUND }, { status: 404 })

    if (tooManyPhotos(body.before_photo_urls, body.after_photo_urls, body.more_photo_urls)) return NextResponse.json({ error: FAILED }, { status: 400 })
    const before = uploadUrls(body.before_photo_urls, MAX_FORM_PHOTOS)
    const afterPhotos = uploadUrls(body.after_photo_urls, MAX_FORM_PHOTOS)
    const more = uploadUrls(body.more_photo_urls, MAX_FORM_PHOTOS)
    const orderNumber = text(body.order_number, 60)
    const details = text(body.details, 4000)
    if (!before.length && !afterPhotos.length && !more.length && !orderNumber && !details) {
      return NextResponse.json({ error: NOTHING }, { status: 400 })
    }

    const { data, error } = await createAdminClient()
      .from('warranty_registrations')
      .select('id, name, email, order_number, status, before_photo_urls, after_photo_urls, photo_urls, contractor_id')
      .eq('id', id)
      .maybeSingle<Row>()
    if (error) {
      console.error('[warranty/more-info] read', error.message)
      return NextResponse.json({ error: FAILED }, { status: 500 })
    }
    if (!data) return NextResponse.json({ error: NOT_FOUND }, { status: 404 })
    if (data.status !== 'flagged') return NextResponse.json({ error: NOT_WAITING, status: data.status }, { status: 409 })
    // A View as demo company's (src/lib/contractor/demo.ts) sends nothing to Crazy Seal: no staff copy, no resubmission.
    const demo = (await demoCompanyRefusal(data.contractor_id)) ?? (isDemoEmail(data.email) ? DEMO_REFUSAL : null)
    if (demo) return NextResponse.json({ error: demo }, { status: 403 })

    const merge = (had: string[] | null, added: string[]) => [...(had ?? []), ...added.filter((u) => !(had ?? []).includes(u))]
    const now = new Date().toISOString()
    const patch: Record<string, unknown> = {
      status: 'resubmitted',
      resubmitted_at: now,
      ...(before.length ? { before_photo_urls: merge(data.before_photo_urls, before) } : {}),
      ...(afterPhotos.length ? { after_photo_urls: merge(data.after_photo_urls, afterPhotos) } : {}),
      ...(before.length || afterPhotos.length || more.length ? { photo_urls: merge(data.photo_urls, [...before, ...afterPhotos, ...more]) } : {}),
      // A new order number is looked up again, as when the registration came in (src/lib/warranty/order-check.ts).
      ...(orderNumber && orderNumber !== data.order_number ? { order_number: orderNumber, ...(await checkWarrantyOrder(orderNumber, data.email)) } : {}),
    }
    const added = [
      before.length ? plural(before.length, 'before photo') : null,
      afterPhotos.length ? plural(afterPhotos.length, 'after photo') : null,
      more.length ? plural(more.length, 'more photo') : null,
      orderNumber && orderNumber !== data.order_number ? 'the order number' : null,
      details ? 'a note' : null,
    ].filter(Boolean) as string[]

    const tag = now.replace(/\D/g, '')
    const jobs = updatedJobs(
      id,
      {
        kind: 'registration',
        name: data.name,
        email: data.email,
        fields: {
          Added: added.join(', '),
          'Order Number': orderNumber && orderNumber !== data.order_number ? `${orderNumber} (was ${data.order_number || 'not given'})` : data.order_number,
          'Their Note': details,
          'Review it': adminReviewUrl(id),
        },
        photo_urls: more,
        before_photo_urls: before,
        after_photo_urls: afterPhotos,
      },
      tag,
    )
    const step = await reviewStep({
      id,
      from: ['flagged'],
      patch,
      jobs,
      event: {
        kind: 'resubmitted',
        actor_type: 'customer',
        note: details || null,
        detail: {
          added: { before, after: afterPhotos, more },
          ...(patch.order_number ? { order_number: { from: data.order_number, to: orderNumber } } : {}),
          emails: emailsOf(jobs),
        },
      },
    })
    if (!step.ok) {
      if (step.reason === 'status') return NextResponse.json({ error: NOT_WAITING, status: step.status }, { status: 409 })
      if (step.reason === 'not_found' || step.reason === 'off') return NextResponse.json({ error: NOT_FOUND }, { status: 404 })
      return NextResponse.json({ error: FAILED }, { status: 500 })
    }
    // This server's copy of the admin's lists shows it back in the queue straight away.
    clearAdminCache()
    after(() => flush({ queued: true, ids: step.outboxIds }))
    return NextResponse.json({ success: true })
  } catch (err) {
    console.error('[warranty/more-info]', err)
    return NextResponse.json({ error: FAILED }, { status: 500 })
  }
}
