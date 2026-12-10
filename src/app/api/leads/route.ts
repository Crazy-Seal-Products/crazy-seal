import { after, NextRequest, NextResponse } from 'next/server'
import { leadAutoReplyEmail, leadNotificationEmail } from '@/lib/email/gmail'
import { emailAddress, honeypotFilled, jsonBody, text, tooManyPhotos, uploadUrls, uuidOrNull } from '@/lib/forms/input'
import { newLeadAlertJobs, newLeadAlertRecipients } from '@/lib/leads/alerts'
import { flush, saveWithJobs, type OutboxJob } from '@/lib/outbox'
import { clientIp, ipOverLimit } from '@/lib/security/rate-limit'
import { createAdminClient } from '@/lib/supabase/admin'
import { fbcFromFbclid, isMetaCapiConfigured } from '@/lib/tracking/meta-capi'
import { verifyTurnstile } from '@/lib/turnstile'

/**
 * A lead from the site's contact, quote, dealer and kit-builder forms.
 *
 * The lead is saved first. Its follow-up (the staff email, the customer's
 * auto-reply, the Zoho CRM push and the Meta conversion event) is written to
 * the outbox before the response and delivered after it; whatever fails or is
 * cut off is retried by /api/cron/outbox/ (src/lib/outbox). Nothing is
 * started and left unwaited, which on Vercel could be dropped as soon as the
 * response went out.
 */
export const maxDuration = 60

export async function POST(request: NextRequest) {
  try {
    const body = await jsonBody(request)
    if (!body) return NextResponse.json({ error: 'Name and email are required.' }, { status: 400 })

    // Honeypot: bots fill the hidden "website" field. Look successful, save nothing.
    if (honeypotFilled(body)) {
      return NextResponse.json({ success: true, lead_id: 'ok' })
    }

    // Everything the form sent, as text of a sane length. The email is exactly one address: it
    // becomes the auto-reply's recipient.
    const name = text(body.name, 120)
    const email = emailAddress(body.email)
    const phone = text(body.phone, 40)
    const street_address = text(body.street_address, 200)
    const city = text(body.city, 100)
    const state = text(body.state, 60)
    const zip_code = text(body.zip_code, 20)
    const project_type = text(body.project_type, 100)
    const rv_length = text(body.rv_length, 40)
    const square_footage = text(body.square_footage, 60)
    const business_name = text(body.business_name, 200)
    const business_type = text(body.business_type, 100)
    const business_website = text(body.business_website, 300)
    const lead_type = /^[a-z_]{1,40}$/.test(text(body.lead_type, 40)) ? text(body.lead_type, 40) : 'contact'
    const how_heard = text(body.how_heard, 200)
    const message = text(body.message, 5000)
    const source_page = text(body.source_page, 300)
    const event_id = text(body.event_id, 100)
    const visitor_id = text(body.visitor_id, 100)
    const session_id = uuidOrNull(body.session_id)
    const texting_consent = body.texting_consent === true
    // Photos are only ever files on our own media host (what /api/upload/presign hands back).
    const photo_urls = uploadUrls([...(Array.isArray(body.photo_urls) ? body.photo_urls : []), body.photo_url])
    if (tooManyPhotos(body.photo_urls)) return NextResponse.json({ error: 'Failed to save lead.' }, { status: 400 })

    if (!name) return NextResponse.json({ error: 'Name and email are required.' }, { status: 400 })
    if (!email) return NextResponse.json({ error: 'Name and email are required.' }, { status: 400 })

    if (await ipOverLimit(request, 'lead-form', { max: 10, windowSeconds: 10 * 60 })) {
      return NextResponse.json({ error: 'Failed to save lead.' }, { status: 429 })
    }

    // Verify Cloudflare Turnstile token
    if (typeof body.turnstile_token !== 'string' || !body.turnstile_token) {
      return NextResponse.json({ error: 'Verification required.' }, { status: 400 })
    }
    if (!(await verifyTurnstile(body.turnstile_token, request))) {
      return NextResponse.json({ error: 'Verification failed. Please try again.' }, { status: 403 })
    }

    const supabase = createAdminClient()

    const userAgent = text(request.headers.get('user-agent'), 500) || null
    const userIp = clientIp(request)
    const referer = text(request.headers.get('referer'), 1000) || null

    // Waterfall: fetch visitor first-touch attribution
    let firstTouch: Record<string, string | null> = {}
    let actualVisitorId: string | null = null
    if (visitor_id) {
      const { data: visitor } = await supabase
        .from('visitors')
        .select('*')
        .eq('fingerprint', visitor_id)
        .maybeSingle()

      if (visitor) {
        actualVisitorId = visitor.id
        firstTouch = {
          first_utm_source: visitor.first_utm_source,
          first_utm_medium: visitor.first_utm_medium,
          first_utm_campaign: visitor.first_utm_campaign,
          first_gclid: visitor.first_gclid,
          first_fbclid: visitor.first_fbclid,
          first_landing_page: visitor.first_landing_page,
          first_referrer: visitor.first_referrer,
          first_seen_at: visitor.first_seen_at,
        }
      }
    }

    // Fetch converting session last-touch
    let lastTouch: Record<string, string | null> = {}
    let validSessionId: string | null = null
    if (session_id) {
      const { data: session } = await supabase
        .from('sessions')
        .select('*')
        .eq('id', session_id)
        .maybeSingle()

      if (session) {
        validSessionId = session.id
        lastTouch = {
          converting_utm_source: session.utm_source,
          converting_utm_medium: session.utm_medium,
          converting_landing_page: session.landing_page,
        }

        await supabase
          .from('sessions')
          .update({ converted: true, conversion_type: 'lead', conversion_at: new Date().toISOString() })
          .eq('id', session.id)
      }
    }

    // The lead with full attribution
    const leadRow = {
        name,
        email,
        phone: phone || null,
        location: [city, state, zip_code].filter(Boolean).join(', ') || null,
        project_type: project_type || null,
        rv_length: rv_length || null,
        square_footage: square_footage || null,
        business_name: business_name || null,
        business_type: business_type || null,
        website: business_website || null,
        lead_type,
        how_heard: how_heard || null,
        texting_consent,
        photo_url: photo_urls[0] || null,
        photo_urls: photo_urls.length ? photo_urls : null,
        message: message || null,
        source_page: source_page || null,
        source_url: referer,
        user_agent: userAgent,
        user_ip: userIp,
        visitor_id: actualVisitorId || null,
        session_id: validSessionId,
        ...firstTouch,
        ...lastTouch,
    }

    const nameParts = name.split(/\s+/)
    const firstName = nameParts[0] || ''
    const lastName = nameParts.slice(1).join(' ') || name

    // 'quote' = purchase lead, 'business' = dealer/pro network lead
    const zohoLeadSource = lead_type === 'business' ? 'Website - Dealer Inquiry' : 'Website - Purchase Quote'

    const emailData = {
      name, email, phone: phone || undefined,
      lead_type,
      street_address: street_address || undefined,
      city: city || undefined,
      state: state || undefined,
      zip_code: zip_code || undefined,
      project_type: project_type || undefined,
      rv_length: rv_length || undefined,
      square_footage: square_footage || undefined,
      business_name: business_name || undefined,
      business_type: business_type || undefined,
      message: message || undefined,
    }
    // Sales reps' new-lead alert, when an admin has turned it on (Leads > Settings).
    const alertTo = await newLeadAlertRecipients(lead_type)
    const jobsFor = (leadId: string): OutboxJob[] => {
      const subject = { table: 'leads' as const, id: leadId }
      const jobs: OutboxJob[] = [
        {
          kind: 'email',
          topic: 'lead.notification',
          dedupeKey: `lead:${leadId}:notification`,
          subject,
          payload: leadNotificationEmail({ ...emailData, photo_urls, texting_consent, source_page: source_page || undefined }),
        },
        {
          kind: 'email',
          topic: 'lead.auto_reply',
          dedupeKey: `lead:${leadId}:auto_reply`,
          subject,
          payload: leadAutoReplyEmail(emailData),
        },
        {
          kind: 'zoho_lead',
          topic: 'lead.zoho',
          dedupeKey: `lead:${leadId}:zoho`,
          subject,
          payload: {
            leadId,
            noteTitle: lead_type === 'business' ? 'New dealer enquiry from crazyseal.com' : 'New enquiry from crazyseal.com',
            lead: {
              First_Name: firstName,
              Last_Name: lastName,
              Email: email,
              Phone: phone || undefined,
              Street: street_address || undefined,
              City: city || undefined,
              State: state || undefined,
              Zip_Code: zip_code || undefined,
              Lead_Source: zohoLeadSource,
              How_did_you_hear_about_us: how_heard || undefined,
              Lead_Form_Comments: [
                `Lead type: ${lead_type}`,
                project_type ? `Project type: ${project_type}` : null,
                rv_length ? `RV length: ${rv_length} ft` : null,
                square_footage ? `Square footage: ${square_footage}` : null,
                business_name ? `Business: ${business_name} (${business_type || 'n/a'})` : null,
                message || null,
              ].filter(Boolean).join('\n') || undefined,
              Photo_URLS: photo_urls.length ? photo_urls.join('\n') : undefined,
              UTM_Source: (firstTouch.first_utm_source as string) || undefined,
              UTM_Medium: (firstTouch.first_utm_medium as string) || undefined,
              UTM_Campaign: (firstTouch.first_utm_campaign as string) || undefined,
              Landing_Page: (firstTouch.first_landing_page as string) || undefined,
              Referrer: (firstTouch.first_referrer as string) || undefined,
            },
          },
        },
      ]

      // Meta Conversions API (server-side Lead), deduplicated with the browser Pixel by event_id.
      if (event_id && isMetaCapiConfigured()) {
        jobs.push({
          kind: 'meta_event',
          topic: 'lead.meta',
          dedupeKey: `lead:${leadId}:meta`,
          subject,
          // Meta only takes events for a few days after they happened; no point trying for longer.
          maxAttempts: 6,
          payload: {
            eventName: 'Lead',
            eventId: event_id,
            eventTime: Math.floor(Date.now() / 1000),
            eventSourceUrl: referer || `https://crazyseal.com${source_page.startsWith('/') ? source_page : ''}`,
            userData: {
              email,
              phone,
              firstName,
              lastName,
              city,
              state,
              zip: zip_code,
              country: 'us',
              fbc: text(request.cookies.get('_fbc')?.value, 300) || fbcFromFbclid(firstTouch.first_fbclid as string | null | undefined),
              fbp: text(request.cookies.get('_fbp')?.value, 300) || null,
              clientIpAddress: userIp,
              clientUserAgent: userAgent,
            },
            customData: { content_name: source_page || 'contact_form' },
          },
        })
      }

      jobs.push(
        ...newLeadAlertJobs(alertTo, {
          id: leadId,
          name,
          email,
          phone: phone || null,
          leadType: lead_type,
          interest: [business_name, project_type, rv_length ? `${rv_length} ft` : null, square_footage ? `${square_footage} sq ft` : null].filter(Boolean).join(' · ') || null,
          source: source_page ? `Website form (${source_page})` : 'Website form',
        }),
      )

      return jobs
    }

    // The lead and its deliveries are saved together (one transaction), before the response;
    // they are delivered after it, and retried by the cron if anything fails.
    const result = await saveWithJobs('leads', leadRow, jobsFor)
    if (result.error) {
      console.error('Lead insert error:', result.error)
      return NextResponse.json({ error: 'Failed to save lead.' }, { status: 500 })
    }
    const { saved: lead, queued } = result
    after(() => flush(queued))

    // Fire journey event
    if (actualVisitorId) {
      await supabase.from('journey_events').insert({
        visitor_id: actualVisitorId,
        session_id: validSessionId,
        lead_id: lead.id,
        event_type: 'lead_created',
        event_data: { email, source_page, name },
      })
    }

    return NextResponse.json({ success: true, lead_id: lead.id })
  } catch (err) {
    console.error('Lead API error:', err)
    return NextResponse.json({ error: 'Internal server error.' }, { status: 500 })
  }
}
