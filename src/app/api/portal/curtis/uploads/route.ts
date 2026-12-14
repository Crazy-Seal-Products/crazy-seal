import { NextRequest, NextResponse } from 'next/server'
import { jsonBody, text } from '@/lib/forms/input'
import { contractorActor } from '@/lib/agent/dealer/agent'
import { CROSS_ORIGIN, sameOrigin } from '@/lib/security/origin'
import { hit } from '@/lib/security/rate-limit'
import { startAttachmentUpload } from '@/lib/support/attachments'
import type { AttachmentKind, AttachmentSource } from '@/lib/support/attachment-types'

/**
 * An upload link for one photo or video on a contractor's request to the
 * Crazy Seal team (Crazy Curtis in the portal, or its plain form). Any
 * signed-in portal account, from this site only. The link is signed for the
 * file's exact type and size; the reply also carries a handle, signed for this
 * account, that the request uses to attach it (src/lib/support/attachments.ts).
 *
 * One account: 30 links in ten minutes and 150 a day. Everyone: 1,000 an hour.
 */

const PER_PERSON_10M = { max: 30, windowSeconds: 10 * 60 }
const PER_PERSON_DAY = { max: 150, windowSeconds: 86_400 }
const SITE_HOUR = { max: 1000, windowSeconds: 3600 }

// Photos and videos only: a request never takes a PDF.
const KINDS: AttachmentKind[] = ['screenshot', 'video']
const SOURCES: AttachmentSource[] = ['camera', 'file']

export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return NextResponse.json({ error: CROSS_ORIGIN }, { status: 403 })
  const actor = await contractorActor()
  if (!actor) return NextResponse.json({ error: 'Your session ended. Sign in again.' }, { status: 401 })
  if (!actor.account.hasAccount) return NextResponse.json({ error: 'This portal has no account yet, so photos can’t be added here.' }, { status: 400 })
  const body = await jsonBody(request)
  if (!body) return NextResponse.json({ error: 'Bad request.' }, { status: 400 })

  const kind = KINDS.find((k) => k === body.kind)
  const bytes = Number(body.bytes)
  if (!kind || !Number.isInteger(bytes)) return NextResponse.json({ error: 'Bad request.' }, { status: 400 })
  const source = SOURCES.find((s) => s === body.source) ?? 'file'
  const durationMs = body.durationMs == null ? null : Number(body.durationMs)

  const who = `pro:${actor.proUserId}`
  const [burst, day] = await Promise.all([hit('portal-upload-10m', who, PER_PERSON_10M.windowSeconds), hit('portal-upload-day', who, PER_PERSON_DAY.windowSeconds)])
  if (burst > PER_PERSON_10M.max || day > PER_PERSON_DAY.max) {
    return NextResponse.json({ error: 'That’s a lot of photos. Wait a few minutes and try again.', code: 'rate_limited' }, { status: 429 })
  }
  // Charged only for a request that passed its own limits, so one account can't use up everyone's.
  if ((await hit('portal-upload-site', 'all', SITE_HOUR.windowSeconds)) > SITE_HOUR.max) {
    console.error('[portal-curtis/uploads] site-wide upload limit reached')
    return NextResponse.json({ error: 'Photos are paused for a little while. Try again soon.', code: 'rate_limited' }, { status: 429 })
  }

  try {
    const result = await startAttachmentUpload({
      email: actor.email,
      kind,
      mime: text(body.mime, 120),
      bytes,
      fileName: text(body.fileName, 200),
      durationMs: Number.isFinite(durationMs) ? durationMs : null,
      source,
      pagePath: text(body.pagePath, 300) || null,
    })
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status })
    return NextResponse.json({ handle: result.handle, uploadUrl: result.uploadUrl, contentType: result.contentType, url: result.url }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    console.error('[portal-curtis/uploads] presign failed', err)
    return NextResponse.json({ error: 'The upload couldn’t start. Try again.' }, { status: 500 })
  }
}
