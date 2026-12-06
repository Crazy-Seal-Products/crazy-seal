import { NextRequest, NextResponse } from 'next/server'
import { isSingleEmailAddress } from '@/lib/email/html'
import { createAdminClient } from '@/lib/supabase/admin'
import { readTracking, str, uuid } from '@/lib/tracking/ingest'

/**
 * Called by a form after it is sent, to mark the visit as one that gave us an
 * email. It stores nothing about the person (the lead holds that): it only
 * marks the visitor's own session converted, and only when a lead with that
 * email really came from it, so a script can't mark visits converted. Says
 * honestly whether anything was marked.
 */
export async function POST(request: NextRequest) {
  try {
    const read = await readTracking(request)
    if (read instanceof NextResponse) return read
    const { body } = read
    const visitorId = uuid(body.visitorId)
    const email = str(body.email, 254)?.toLowerCase() ?? null

    if (!visitorId || !email) {
      return NextResponse.json({ error: 'visitorId and email are required' }, { status: 400 })
    }
    if (!isSingleEmailAddress(email)) {
      return NextResponse.json({ error: 'Invalid email format' }, { status: 400 })
    }

    const supabase = createAdminClient()

    const { data: visitor, error: visitorError } = await supabase.from('visitors').select('id').eq('fingerprint', visitorId).maybeSingle()
    if (visitorError || !visitor) {
      return NextResponse.json({ error: 'Visitor not found' }, { status: 404 })
    }

    const sessionId = uuid(body.sessionId)
    if (!sessionId) return NextResponse.json({ success: true, converted: false })

    const { data: session } = await supabase.from('sessions').select('id, visitor_id').eq('id', sessionId).maybeSingle()
    if (!session || session.visitor_id !== visitor.id) return NextResponse.json({ success: true, converted: false })

    const { data: lead } = await supabase.from('leads').select('id').eq('session_id', session.id).eq('email', email).limit(1)
    if (!lead?.length) return NextResponse.json({ success: true, converted: false })

    const { error } = await supabase
      .from('sessions')
      .update({ converted: true, conversion_type: 'email', conversion_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq('id', session.id)
    if (error) {
      console.error('[Tracking] Identify update error:', error)
      return NextResponse.json({ error: 'Failed to record the conversion' }, { status: 500 })
    }

    return NextResponse.json({ success: true, converted: true })
  } catch (error) {
    console.error('[Tracking] Identify API error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
