import { after, NextRequest, NextResponse } from 'next/server'
import { emailAddress, honeypotFilled, jsonBody, optionalText, text, tooManyPhotos, uploadUrls, uuidOrNull } from '@/lib/forms/input'
import { flush, saveWithJobs } from '@/lib/outbox'
import { ipOverLimit } from '@/lib/security/rate-limit'
import { createAdminClient } from '@/lib/supabase/admin'
import { verifyTurnstile } from '@/lib/turnstile'
import { adminReviewUrl, certificateUrl } from '@/lib/warranty/certificate'
import { registrationJobs, reviewReceivedJobs } from '@/lib/warranty/notify'
import { checkWarrantyOrder } from '@/lib/warranty/order-check'
import { logSubmitted, MISSING_COLUMN, reviewIsOn } from '@/lib/warranty/review'

/**
 * The public 50-year warranty registration form.
 *
 * The registration is saved with what the order-number check found
 * (src/lib/warranty/order-check.ts), and its emails are queued in the outbox
 * and delivered after the response, with retries (src/lib/outbox).
 *
 * With the warranty review on (migration 060, src/lib/warranty/review.ts) it
 * is saved as Needs review, and the customer gets only "we received it, our
 * team is reviewing it": the certificate is emailed when a reviewer approves
 * it, from the admin. Until 060 is applied, as before: the staff copy, the
 * customer's confirmation with the certificate and the installer's copy.
 */
export const maxDuration = 60

export async function POST(request: NextRequest) {
  try {
    const body = await jsonBody(request)
    if (!body) return NextResponse.json({ error: 'Name, email, and order number are required.' }, { status: 400 })

    if (honeypotFilled(body)) {
      return NextResponse.json({ success: true })
    }

    const name = text(body.name, 120)
    const email = emailAddress(body.email)
    const phone = text(body.phone, 40)
    const customer_details = text(body.customer_details, 2000)
    const order_number = text(body.order_number, 60)
    const project_type = text(body.project_type, 100)
    const rv_length = text(body.rv_length, 40)
    const square_footage = text(body.square_footage, 60)
    const install_type = ['diy', 'contractor'].includes(text(body.install_type, 20)) ? text(body.install_type, 20) : null
    const installer_name = text(body.installer_name, 120)
    const installer_phone = text(body.installer_phone, 40)
    // Optional, but when given it gets a copy of the certificate, so it must be one address.
    const installer_email = body.installer_email ? emailAddress(body.installer_email) : null
    const experience_notes = text(body.experience_notes, 4000)
    const contractor_notes = text(body.contractor_notes, 4000)
    const rating = Number.isInteger(body.rating) && (body.rating as number) >= 1 && (body.rating as number) <= 5 ? (body.rating as number) : null
    const photo_display_consent = body.photo_display_consent !== false
    const beforeUrls = uploadUrls(body.before_photo_urls)
    const afterUrls = uploadUrls(body.after_photo_urls)
    const combinedUrls = [...beforeUrls, ...afterUrls]

    if (!name || !order_number) {
      return NextResponse.json({ error: 'Name, email, and order number are required.' }, { status: 400 })
    }
    if (!email) return NextResponse.json({ error: 'Name, email, and order number are required.' }, { status: 400 })
    if (text(body.installer_email, 254) && !installer_email) {
      return NextResponse.json({ error: 'Failed to save registration.' }, { status: 400 })
    }

    if (!beforeUrls.length || !afterUrls.length) {
      return NextResponse.json({ error: 'Before and after photos are required.' }, { status: 400 })
    }
    if (tooManyPhotos(body.before_photo_urls, body.after_photo_urls)) return NextResponse.json({ error: 'Failed to save registration.' }, { status: 400 })

    // The box has to have been ticked: true, not just any value that reads as true.
    if (body.warranty_consent !== true) {
      return NextResponse.json({ error: 'Warranty consent is required.' }, { status: 400 })
    }

    if (await ipOverLimit(request, 'warranty-form', { max: 10, windowSeconds: 10 * 60 })) {
      return NextResponse.json({ error: 'Failed to save registration.' }, { status: 429 })
    }

    const turnstileOk = await verifyTurnstile(typeof body.turnstile_token === 'string' ? body.turnstile_token : undefined, request)
    if (!turnstileOk) {
      return NextResponse.json({ error: 'Verification failed. Please try again.' }, { status: 403 })
    }

    const supabase = createAdminClient()

    // Resolve tracking ids (fingerprint -> uuid)
    let actualVisitorId: string | null = null
    const fingerprint = text(body.visitor_id, 100)
    if (fingerprint) {
      const { data: visitor } = await supabase
        .from('visitors')
        .select('id')
        .eq('fingerprint', fingerprint)
        .maybeSingle()
      actualVisitorId = visitor?.id ?? null
    }

    // Is the order number a real order? Recorded for staff; never refuses the registration.
    const orderCheck = await checkWarrantyOrder(order_number, email)

    const row = {
      name,
      email,
      phone: phone || null,
      customer_details: [
        customer_details,
        project_type ? `Project type: ${project_type}` : null,
        square_footage ? `Square footage: ${square_footage}` : null,
      ].filter(Boolean).join('\n') || null,
      order_number,
      install_type,
      installer_name: installer_name || null,
      installer_phone: installer_phone || null,
      installer_email,
      photo_urls: combinedUrls,
      before_photo_urls: beforeUrls,
      after_photo_urls: afterUrls,
      rating,
      experience_notes: experience_notes || null,
      contractor_notes: contractor_notes || null,
      warranty_consent: true,
      photo_display_consent,
      visitor_id: actualVisitorId,
      session_id: uuidOrNull(body.session_id),
    }

    const emailFields = {
      Phone: phone,
      'Order Number': order_number,
      'Project Type': project_type,
      'RV Length': rv_length ? `${rv_length} ft` : undefined,
      'Square Footage': square_footage,
      'Customer Details': customer_details,
      'Install Type': install_type,
      "Installer's Name": installer_name,
      "Installer's Phone": installer_phone,
      "Installer's Email": installer_email,
      'Experience Rating': rating ? `${rating} / 5` : undefined,
      'Experience Notes': experience_notes,
      'Contractor Notes': contractor_notes,
      'Photo Display Consent': photo_display_consent ? 'Yes' : 'No',
    }

    // The registration and its emails are saved together (one transaction), before the response.
    // Under review: the staff copy (linking to the review) and the customer's "we received it".
    const reviewJobsFor = (id: string) =>
      reviewReceivedJobs(
        id,
        {
          kind: 'registration',
          name,
          email,
          fields: { ...emailFields, 'Review it': adminReviewUrl(id) },
          photo_urls: combinedUrls,
          before_photo_urls: beforeUrls,
          after_photo_urls: afterUrls,
        },
        {
          name,
          email,
          phone: optionalText(phone, 40),
          order_number,
          project_type,
          rv_length: rv_length ? `${rv_length} ft` : null,
          square_footage,
          customer_details,
          install_type,
          installer_name,
          installer_phone,
          installer_email,
          rating,
          experience_notes,
          contractor_notes,
          photo_urls: combinedUrls,
        },
      )
    // Before the review (migration 060): the certificate goes with the confirmation, as it always did.
    const jobsFor = (id: string) => {
      const certificate_url = certificateUrl(id)
      return registrationJobs(
        id,
        {
          kind: 'registration',
          name,
          email,
          fields: { ...emailFields, Certificate: certificate_url },
          photo_urls: combinedUrls,
          before_photo_urls: beforeUrls,
          after_photo_urls: afterUrls,
        },
        {
          name,
          email,
          phone: optionalText(phone, 40),
          order_number,
          project_type,
          rv_length: rv_length ? `${rv_length} ft` : null,
          square_footage,
          customer_details,
          install_type,
          installer_name,
          installer_phone,
          installer_email,
          rating,
          experience_notes,
          contractor_notes,
          photo_urls: combinedUrls,
          certificate_url,
        },
      )
    }
    // Saved as Needs review when the review is on. The order-check columns arrive with migration 040
    // and the review's with 060: until one is applied, the registration is saved without it rather
    // than turn a customer away (without the review's, it goes the old way, certificate and all).
    let review = await reviewIsOn()
    let checked = true
    const attempt = () =>
      saveWithJobs(
        'warranty_registrations',
        { ...row, ...(checked ? orderCheck : {}), ...(review ? { status: 'submitted', review_required: true } : {}) },
        review ? reviewJobsFor : jobsFor,
      )
    let result = await attempt()
    for (let tries = 0; tries < 2 && result.error && MISSING_COLUMN.has(result.error.code ?? ''); tries++) {
      if (review && /review_required/.test(result.error.message)) {
        console.error('[warranty] review columns missing (apply 060_warranty_review.sql); saved without the review, certificate sent at once as before')
        review = false
      } else if (checked) {
        console.error('[warranty] order-check columns missing (apply 040_warranty_order_check.sql); saved without them')
        checked = false
      } else break
      result = await attempt()
    }

    if (result.error) {
      console.error('Warranty registration insert error:', result.error)
      return NextResponse.json({ error: 'Failed to save registration.' }, { status: 500 })
    }
    const { saved: registration, queued } = result
    after(() => flush(queued))
    // The registration's timeline in the admin starts here: who sent it, and the emails it queued.
    if (review) after(() => logSubmitted(registration.id, 'website', reviewJobsFor(registration.id), queued))

    // Under review there is no certificate to link to yet: the page says it's being reviewed.
    if (review) return NextResponse.json({ success: true, id: registration.id, pending_review: true })
    return NextResponse.json({ success: true, id: registration.id, certificate_url: certificateUrl(registration.id) })
  } catch (err) {
    console.error('Warranty registration API error:', err)
    return NextResponse.json({ error: 'Internal server error.' }, { status: 500 })
  }
}
