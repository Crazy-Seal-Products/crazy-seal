import { after, NextRequest, NextResponse } from 'next/server'
import { emailAddress, honeypotFilled, jsonBody, text } from '@/lib/forms/input'
import { flush, queue } from '@/lib/outbox'
import { orderNumberVariants } from '@/lib/pro/status'
import { ipOverLimit, TOO_MANY } from '@/lib/security/rate-limit'
import { createAdminClient } from '@/lib/supabase/admin'
import { verifyTurnstile } from '@/lib/turnstile'
import { receivedJobs } from '@/lib/warranty/notify'

/** The public warranty transfer form. Saved, then its emails go through the outbox (src/lib/outbox). */
export const maxDuration = 60

export async function POST(request: NextRequest) {
  try {
    const body = await jsonBody(request)
    if (!body) return NextResponse.json({ error: 'Bad request.' }, { status: 400 })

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
      return NextResponse.json({ error: 'Enter valid email addresses for the new and the original owner.' }, { status: 400 })
    }

    if (await ipOverLimit(request, 'warranty-form', { max: 10, windowSeconds: 10 * 60 })) {
      return NextResponse.json({ error: TOO_MANY }, { status: 429 })
    }

    const turnstileOk = await verifyTurnstile(typeof body.turnstile_token === 'string' ? body.turnstile_token : undefined, request)
    if (!turnstileOk) {
      return NextResponse.json({ error: 'Verification failed. Please try again.' }, { status: 403 })
    }

    const supabase = createAdminClient()

    // Link to an existing registration when the order number matches
    const { data: existing } = await supabase
      .from('warranty_registrations')
      .select('id')
      .in('order_number', orderNumberVariants(order_number))
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    const { data: transfer, error } = await supabase
      .from('warranty_transfers')
      .insert({
        new_owner_name,
        new_owner_email,
        new_owner_phone: new_owner_phone || null,
        original_owner_email,
        order_number,
        transfer_notes: transfer_notes || null,
        warranty_registration_id: existing?.id ?? null,
      })
      .select()
      .single()

    if (error || !transfer) {
      console.error('Warranty transfer insert error:', error)
      return NextResponse.json({ error: 'Failed to save transfer request.' }, { status: 500 })
    }

    const queued = await queue(
      receivedJobs('warranty_transfers', transfer.id, {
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
    after(() => flush(queued))

    return NextResponse.json({ success: true, id: transfer.id })
  } catch (err) {
    console.error('Warranty transfer API error:', err)
    return NextResponse.json({ error: 'Internal server error.' }, { status: 500 })
  }
}
