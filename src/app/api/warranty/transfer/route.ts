import { after, NextRequest, NextResponse } from 'next/server'
import { emailAddress, honeypotFilled, jsonBody, text } from '@/lib/forms/input'
import { flush, saveWithJobs } from '@/lib/outbox'
import { registrationFor } from '@/lib/warranty/match'
import { ipOverLimit } from '@/lib/security/rate-limit'
import { verifyTurnstile } from '@/lib/turnstile'
import { receivedJobs } from '@/lib/warranty/notify'

/** The public warranty transfer form. Saved, then its emails go through the outbox (src/lib/outbox). */
export const maxDuration = 60

export async function POST(request: NextRequest) {
  try {
    const body = await jsonBody(request)
    if (!body) return NextResponse.json({ error: 'Name, email, order number, and original owner email are required.' }, { status: 400 })

    if (honeypotFilled(body)) {
      return NextResponse.json({ success: true })
    }

    const new_owner_name = text(body.new_owner_name, 120)
    const new_owner_email = emailAddress(body.new_owner_email)
    const new_owner_phone = text(body.new_owner_phone, 40)
    const original_owner_email = emailAddress(body.original_owner_email)
    const order_number = text(body.order_number, 60)
    const transfer_notes = text(body.transfer_notes, 4000)

    if (!new_owner_name || !order_number || !text(body.new_owner_email, 254) || !text(body.original_owner_email, 254)) {
      return NextResponse.json(
        { error: 'Name, email, order number, and original owner email are required.' },
        { status: 400 }
      )
    }
    if (!new_owner_email || !original_owner_email) {
      return NextResponse.json({ error: 'Name, email, order number, and original owner email are required.' }, { status: 400 })
    }

    if (await ipOverLimit(request, 'warranty-form', { max: 10, windowSeconds: 10 * 60 })) {
      return NextResponse.json({ error: 'Failed to save transfer request.' }, { status: 429 })
    }

    const turnstileOk = await verifyTurnstile(typeof body.turnstile_token === 'string' ? body.turnstile_token : undefined, request)
    if (!turnstileOk) {
      return NextResponse.json({ error: 'Verification failed. Please try again.' }, { status: 403 })
    }

    // Link to the original owner's registration for that order number (lib/warranty/match).
    const existingId = await registrationFor({ orderNumber: order_number, ownerEmail: original_owner_email })
    const existing = existingId ? { id: existingId } : null

    // The request and its emails are saved together (one transaction), before the response.
    const result = await saveWithJobs(
      'warranty_transfers',
      {
        new_owner_name,
        new_owner_email,
        new_owner_phone: new_owner_phone || null,
        original_owner_email,
        order_number,
        transfer_notes: transfer_notes || null,
        warranty_registration_id: existing?.id ?? null,
      },
      (id) =>
        receivedJobs('warranty_transfers', id, {
        kind: 'transfer',
        name: new_owner_name,
        email: new_owner_email,
        fields: {
          Phone: new_owner_phone,
          'Order Number': order_number,
          'Original Owner Email': original_owner_email,
          'Transfer Notes': transfer_notes,
          'Matched Registration': existing?.id ? 'Yes' : 'No match found',
        },
      }),
    )
    if (result.error) {
      console.error('Warranty transfer insert error:', result.error)
      return NextResponse.json({ error: 'Failed to save transfer request.' }, { status: 500 })
    }
    const { saved: transfer, queued } = result
    after(() => flush(queued))

    return NextResponse.json({ success: true, id: transfer.id })
  } catch (err) {
    console.error('Warranty transfer API error:', err)
    return NextResponse.json({ error: 'Internal server error.' }, { status: 500 })
  }
}
