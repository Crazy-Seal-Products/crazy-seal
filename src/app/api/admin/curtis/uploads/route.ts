import { NextRequest, NextResponse } from 'next/server'
import { jsonBody, text } from '@/lib/forms/input'
import { getPortalAdmin } from '@/lib/portal/admin/auth'
import { CROSS_ORIGIN, sameOrigin } from '@/lib/security/origin'
import { hit } from '@/lib/security/rate-limit'
import { startAttachmentUpload } from '@/lib/support/attachments'
import type { AttachmentKind, AttachmentSource } from '@/lib/support/attachment-types'

/**
 * An upload link for one screenshot or video on a staff ticket (Crazy Curtis,
 * or the "Just file a ticket" form). Any signed-in staff member, from this
 * site only. The link is signed for the file's exact type and size; the reply
 * also carries a handle the ticket uses to attach it (src/lib/support/attachments.ts).
 *
 * One person: 30 links in ten minutes and 150 a day. Everyone: 1,000 an hour.
 */

const PER_PERSON_10M = { max: 30, windowSeconds: 10 * 60 }
const PER_PERSON_DAY = { max: 150, windowSeconds: 86_400 }
const SITE_HOUR = { max: 1000, windowSeconds: 3600 }

// 'document' (a PDF) is for Curtis Live only: support tickets never link one (their table takes pictures and videos).
const KINDS: AttachmentKind[] = ['screenshot', 'video', 'document']
const SOURCES: AttachmentSource[] = ['page', 'screen', 'camera', 'file']

export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return NextResponse.json({ error: CROSS_ORIGIN }, { status: 403 })
  const admin = await getPortalAdmin().catch(() => null)
  if (!admin) return NextResponse.json({ error: 'Your session ended. Sign in again.' }, { status: 401 })
  const body = await jsonBody(request)
  if (!body) return NextResponse.json({ error: 'Bad request.' }, { status: 400 })

  const kind = KINDS.find((k) => k === body.kind)
  const bytes = Number(body.bytes)
  if (!kind || !Number.isInteger(bytes)) return NextResponse.json({ error: 'Bad request.' }, { status: 400 })
  const source = SOURCES.find((s) => s === body.source) ?? null
  const durationMs = body.durationMs == null ? null : Number(body.durationMs)

  const who = admin.email.toLowerCase()
  const [burst, day] = await Promise.all([hit('support-upload-10m', who, PER_PERSON_10M.windowSeconds), hit('support-upload-day', who, PER_PERSON_DAY.windowSeconds)])
  if (burst > PER_PERSON_10M.max || day > PER_PERSON_DAY.max) {
    return NextResponse.json({ error: 'That’s a lot of uploads. Wait a few minutes and try again.', code: 'rate_limited' }, { status: 429 })
  }
  // Charged only for a request that passed its own limits, so one person can't use up everyone's.
  if ((await hit('support-upload-site', 'all', SITE_HOUR.windowSeconds)) > SITE_HOUR.max) {
    console.error('[curtis/uploads] site-wide upload limit reached')
    return NextResponse.json({ error: 'Uploads are paused for a little while. Try again soon.', code: 'rate_limited' }, { status: 429 })
  }

  try {
    const result = await startAttachmentUpload({
      email: who,
      kind,
      mime: text(body.mime, 120),
      bytes,
      fileName: text(body.fileName, 200),
      durationMs: Number.isFinite(durationMs) ? durationMs : null,
      source,
      pagePath: text(body.pagePath, 300) || null,
    })
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status })
    return NextResponse.json(
      { handle: result.handle, uploadUrl: result.uploadUrl, contentType: result.contentType, url: result.url },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (err) {
    console.error('[curtis/uploads] presign failed', err)
    return NextResponse.json({ error: 'The upload couldn’t start. Try again.' }, { status: 500 })
  }
}
