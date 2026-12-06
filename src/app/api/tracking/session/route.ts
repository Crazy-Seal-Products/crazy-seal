import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { readTracking, redactUrl, skipped, str, stringMap, trackablePath, uuid } from '@/lib/tracking/ingest'

/**
 * The start of a visit: records the visitor (first time) and the session,
 * with where they landed and how they got there. Checked and trimmed by
 * src/lib/tracking/ingest.ts: ids must be UUIDs, text is cut to length, URL
 * parameters lose anything secret, and a visit that lands on a private page
 * (a certificate, a reset link, a quote, the admin) is not recorded.
 */
export async function POST(request: NextRequest) {
  try {
    const read = await readTracking(request)
    if (read instanceof NextResponse) return read
    const { body } = read
    const visitorId = uuid(body.visitorId)
    const sessionId = uuid(body.sessionId)

    if (!visitorId || !sessionId) {
      return NextResponse.json({ error: 'visitorId and sessionId are required' }, { status: 400 })
    }
    const landingPage = trackablePath(body.landingPage)
    if (!landingPage) return skipped('private')

    const referrer = redactUrl(str(body.referrer, 2000))
    const utm = stringMap(body.utm, 10, 200)
    const clickIds = stringMap(body.clickIds, 12, 300)
    const adClickData = stringMap(body.adClickData, 20, 300)
    const urlParams = stringMap(body.urlParams, 30, 300)
    const device = stringMap(body.device, 6, 60)
    const now = new Date().toISOString()

    const supabase = createAdminClient()

    if (body.isNewVisitor === true) {
      const { error: visitorError } = await supabase.from('visitors').insert({
        id: visitorId,
        fingerprint: visitorId,
        first_landing_page: landingPage,
        first_referrer: referrer,
        first_utm_source: utm.utm_source || null,
        first_utm_medium: utm.utm_medium || null,
        first_utm_campaign: utm.utm_campaign || null,
        first_utm_term: utm.utm_term || null,
        first_utm_content: utm.utm_content || null,
        first_gclid: clickIds.gclid || null,
        first_fbclid: clickIds.fbclid || null,
        first_msclkid: clickIds.msclkid || null,
        first_ttclid: clickIds.ttclid || null,
        first_url_params: urlParams,
        last_landing_page: landingPage,
        last_utm_source: utm.utm_source || null,
        last_utm_medium: utm.utm_medium || null,
        last_utm_campaign: utm.utm_campaign || null,
        first_seen_at: now,
        last_seen_at: now,
        session_count: 1,
        total_pageviews: 0,
      })

      if (visitorError && !visitorError.message.includes('duplicate')) {
        console.error('[Tracking] Visitor insert error:', visitorError)
      }
    } else {
      const { error: visitorUpdateError } = await supabase
        .from('visitors')
        .update({
          last_seen_at: now,
          last_landing_page: landingPage,
          last_utm_source: utm.utm_source || null,
          last_utm_medium: utm.utm_medium || null,
          last_utm_campaign: utm.utm_campaign || null,
          updated_at: now,
        })
        .eq('fingerprint', visitorId)

      if (visitorUpdateError) {
        console.error('[Tracking] Visitor update error:', visitorUpdateError)
      }
    }

    if (body.isNewSession === true) {
      const { data: visitor } = await supabase.from('visitors').select('id').eq('fingerprint', visitorId).maybeSingle()
      // A session needs its visitor: sessions.visitor_id points at that row.
      if (!visitor) return NextResponse.json({ success: true, warning: 'visitor_not_found' })

      const { error: sessionError } = await supabase.from('sessions').insert({
        id: sessionId,
        visitor_id: visitor.id,
        landing_page: landingPage,
        referrer,
        utm_source: utm.utm_source || null,
        utm_medium: utm.utm_medium || null,
        utm_campaign: utm.utm_campaign || null,
        utm_term: utm.utm_term || null,
        utm_content: utm.utm_content || null,
        gclid: clickIds.gclid || null,
        fbclid: clickIds.fbclid || null,
        msclkid: clickIds.msclkid || null,
        ttclid: clickIds.ttclid || null,
        li_fat_id: clickIds.li_fat_id || null,
        gbraid: clickIds.gbraid || null,
        wbraid: clickIds.wbraid || null,
        ad_click_data: Object.keys(adClickData).length > 0 ? adClickData : null,
        url_params: urlParams,
        device_type: device.type || null,
        browser: device.browser || null,
        os: device.os || null,
        started_at: now,
        last_activity_at: now,
        pageview_count: 0,
        converted: false,
      })

      if (sessionError && !sessionError.message.includes('duplicate')) {
        console.error('[Tracking] Session insert error:', sessionError)
      }
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('[Tracking] Session API error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
