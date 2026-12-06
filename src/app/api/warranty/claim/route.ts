import { after, NextRequest, NextResponse } from 'next/server'
import { emailAddress, honeypotFilled, jsonBody, text, tooManyPhotos, uploadUrls } from '@/lib/forms/input'
import { flush, saveWithJobs } from '@/lib/outbox'
import { registrationFor } from '@/lib/warranty/match'
import { ipOverLimit } from '@/lib/security/rate-limit'
import { verifyTurnstile } from '@/lib/turnstile'
import { receivedJobs } from '@/lib/warranty/notify'

/** The public warranty claim form. Saved, then its emails go through the outbox (src/lib/outbox). */
export const maxDuration = 60

export async function POST(request: NextRequest) {
  try {
    const body = await jsonBody(request)
    if (!body) return NextResponse.json({ error: 'Name, email, and a description of the issue are required.' }, { status: 400 })

    if (honeypotFilled(body)) {
      return NextResponse.json({ success: true })
    }

    const name = text(body.name, 120)
    const email = emailAddress(body.email)
    const phone = text(body.phone, 40)
    const order_number = text(body.order_number, 60)
    const failure_description = text(body.failure_description, 5000)
    const photo_urls = uploadUrls(body.photo_urls)
    if (tooManyPhotos(body.photo_urls)) return NextResponse.json({ error: 'Failed to save claim.' }, { status: 400 })

    if (!name || !failure_description) {
      return NextResponse.json(
        { error: 'Name, email, and a description of the issue are required.' },
        { status: 400 }
      )
    }
    if (!email) return NextResponse.json({ error: 'Name, email, and a description of the issue are required.' }, { status: 400 })

    if (await ipOverLimit(request, 'warranty-form', { max: 10, windowSeconds: 10 * 60 })) {
      return NextResponse.json({ error: 'Failed to save claim.' }, { status: 429 })
    }

    const turnstileOk = await verifyTurnstile(typeof body.turnstile_token === 'string' ? body.turnstile_token : undefined, request)
    if (!turnstileOk) {
      return NextResponse.json({ error: 'Verification failed. Please try again.' }, { status: 403 })
    }

    // Only the claimant's own registration for that order number (lib/warranty/match).
    const registrationId = await registrationFor({ orderNumber: order_number, ownerEmail: email })

    // The claim and its emails are saved together (one transaction), before the response.
    const result = await saveWithJobs(
      'warranty_claims',
      {
        name,
        email,
        phone: phone || null,
        order_number: order_number || null,
        failure_description,
        photo_urls,
        warranty_registration_id: registrationId,
      },
      (id) =>
        receivedJobs('warranty_claims', id, {
        kind: 'claim',
        name,
        email,
        fields: {
          Phone: phone,
          'Order Number': order_number,
          'Issue Description': failure_description,
          'Matched Registration': registrationId ? 'Yes' : 'No match found',
        },
        photo_urls,
      }),
    )
    if (result.error) {
      console.error('Warranty claim insert error:', result.error)
      return NextResponse.json({ error: 'Failed to save claim.' }, { status: 500 })
    }
    const { saved: claim, queued } = result
    after(() => flush(queued))

    return NextResponse.json({ success: true, id: claim.id })
  } catch (err) {
    console.error('Warranty claim API error:', err)
    return NextResponse.json({ error: 'Internal server error.' }, { status: 500 })
  }
}
