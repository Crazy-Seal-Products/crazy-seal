import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { eventData, readTracking, str, trackablePath, uuid } from '@/lib/tracking/ingest'

/**
 * Events a visitor's browser reports (a form started, a video played, a phone
 * number clicked). Checked and trimmed by src/lib/tracking/ingest.ts.
 *
 * `lead_created` is not accepted here: the lead routes write that event
 * themselves when a lead is really saved. And an event only marks the visit
 * as converted when a lead from that visit exists, so nobody can inflate the
 * marketing report by posting "form_submitted".
 */
const VALID_EVENT_TYPES = [
  'email_captured',
  'form_started',
  'form_submitted',
  'video_played',
  'gallery_viewed',
  'faq_expanded',
  'phone_clicked',
  'email_clicked',
  'quote_requested',
  // Sent by the warranty registration form and the kit builder. They were missing from this
  // list, so each was answered 400 and never recorded.
  'warranty_registered',
  'kit_built',
]

const CONVERSION_EVENTS = ['email_captured', 'form_submitted']

export async function POST(request: NextRequest) {
  try {
    const read = await readTracking(request)
    if (read instanceof NextResponse) return read
    const { body } = read
    const visitorId = uuid(body.visitorId)
    const eventType = str(body.eventType, 60)

    if (!visitorId || !eventType) {
      return NextResponse.json({ error: 'visitorId and eventType are required' }, { status: 400 })
    }

    if (!VALID_EVENT_TYPES.includes(eventType)) {
      return NextResponse.json(
        { error: `Invalid event type. Must be one of: ${VALID_EVENT_TYPES.join(', ')}` },
        { status: 400 }
      )
    }

    const supabase = createAdminClient()

    const { data: visitor } = await supabase.from('visitors').select('id').eq('fingerprint', visitorId).maybeSingle()
    if (!visitor) {
      return NextResponse.json({ success: true, warning: 'visitor_not_found' })
    }

    // Only this visitor's own session.
    let validSessionId: string | null = null
    const sessionId = uuid(body.sessionId)
    if (sessionId) {
      const { data: session } = await supabase.from('sessions').select('id, visitor_id').eq('id', sessionId).maybeSingle()
      validSessionId = session && session.visitor_id === visitor.id ? session.id : null
    }

    const { error: eventError } = await supabase.from('journey_events').insert({
      visitor_id: visitor.id,
      session_id: validSessionId,
      event_type: eventType,
      event_data: eventData(body.eventData),
      // A private page's address is left out; the event itself is still counted.
      page_path: trackablePath(body.pagePath),
      created_at: new Date().toISOString(),
    })

    if (eventError) {
      console.error('[Tracking] Event insert error:', eventError)
      return NextResponse.json({ error: 'Failed to track event' }, { status: 500 })
    }

    if (CONVERSION_EVENTS.includes(eventType) && validSessionId) {
      const { data: lead } = await supabase.from('leads').select('id').eq('session_id', validSessionId).limit(1)
      if (lead?.length) {
        await supabase
          .from('sessions')
          .update({ converted: true, conversion_type: eventType, conversion_at: new Date().toISOString(), updated_at: new Date().toISOString() })
          .eq('id', validSessionId)
      }
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('[Tracking] Event API error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
