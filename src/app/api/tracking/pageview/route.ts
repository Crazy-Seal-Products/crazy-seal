import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { readTracking, redactUrl, skipped, str, trackablePath, uuid } from '@/lib/tracking/ingest'

/** One page view. Checked and trimmed by src/lib/tracking/ingest.ts before anything is saved. */
export async function POST(request: NextRequest) {
  try {
    const read = await readTracking(request)
    if (read instanceof NextResponse) return read
    const { body } = read
    const sessionId = uuid(body.sessionId)
    const visitorId = uuid(body.visitorId)
    if (!sessionId || !visitorId || !str(body.pagePath, 500)) {
      return NextResponse.json({ error: 'sessionId, visitorId, and pagePath are required' }, { status: 400 })
    }
    // Certificates, reset links, quotes and the admin are never recorded.
    const pagePath = trackablePath(body.pagePath)
    if (!pagePath) return skipped('private')

    const supabase = createAdminClient()

    const { data: visitor } = await supabase.from('visitors').select('id').eq('fingerprint', visitorId).maybeSingle()
    if (!visitor) {
      return NextResponse.json({ success: true, warning: 'visitor_not_found' })
    }

    // The session has to be this visitor's: a page view can't be filed under someone else's visit.
    const { data: session } = await supabase.from('sessions').select('id, visitor_id').eq('id', sessionId).maybeSingle()
    if (!session || session.visitor_id !== visitor.id) {
      return NextResponse.json({ success: true, warning: 'session_not_found' })
    }

    const order = Number(body.viewOrder)
    const { error: pageViewError } = await supabase.from('page_views').insert({
      session_id: sessionId,
      visitor_id: visitor.id,
      page_path: pagePath,
      page_title: str(body.pageTitle, 300),
      page_url: redactUrl(str(body.pageUrl, 2000)),
      view_order: Number.isInteger(order) && order > 0 && order < 100_000 ? order : 1,
      viewed_at: new Date().toISOString(),
    })

    if (pageViewError) {
      console.error('[Tracking] PageView insert error:', pageViewError)
      return NextResponse.json({ error: 'Failed to track page view' }, { status: 500 })
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('[Tracking] PageView API error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
