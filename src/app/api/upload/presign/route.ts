import { NextRequest, NextResponse } from 'next/server'
import { requireStaff } from '@/lib/admin/require-staff'
import { jsonBody, text } from '@/lib/forms/input'
import { getPortalAdmin } from '@/lib/portal/admin/auth'
import { getProUser } from '@/lib/pro/auth'
import { CROSS_ORIGIN, sameOrigin } from '@/lib/security/origin'
import { clientIp, hit, overLimit } from '@/lib/security/rate-limit'
import { MAX_PHOTO_BYTES, photoProblem, resolvePhotoType } from '@/lib/storage/photo-types'
import { GRANT_MAX_FILES, objectName, presignExactPut, readUploadGrant, uploadedUrl, uploadGrantRequired } from '@/lib/storage/uploads'

/**
 * Issues a presigned S3 PUT for one photo from a form, so photos go straight
 * to the bucket instead of through the serverless request-body limit.
 *
 * What a caller gets is a link for one object and nothing more
 * (src/lib/storage/uploads.ts):
 * - only JPEG, PNG, WebP and HEIC, at most 25 MB, and the link is signed for
 *   that exact type and that exact size;
 * - the object's name and extension are chosen here, under
 *   user-uploads/<one of four folders>/;
 * - the caller is signed in (a contractor or staff), or holds an upload grant
 *   from passing the human check (/api/upload/grant);
 * - a browser page on another origin can't call it at all;
 * - one IP gets 80 links in ten minutes and 400 a day, one grant 120, and the
 *   whole site 3,000 an hour, counted in the database.
 *
 * It used to hand anyone a one-hour link for any image type of any size, with
 * the caller's own file name in the key.
 */

const PUBLIC_FOLDERS = ['lead-photos', 'warranty', 'content-requests'] as const
/** Edited warranty photos are added by staff from the admin. */
const STAFF_FOLDERS = ['warranty-edited'] as const

const PER_IP_BURST = { max: 80, windowSeconds: 10 * 60 }
const PER_IP_DAY = { max: 400, windowSeconds: 86_400 }
const SITE_HOUR = { max: 3000, windowSeconds: 3600 }

export async function POST(request: NextRequest) {
  try {
    if (!sameOrigin(request)) return NextResponse.json({ error: CROSS_ORIGIN }, { status: 403 })
    const body = await jsonBody(request)
    if (!body) return NextResponse.json({ error: 'Bad request.' }, { status: 400 })

    const fileName = text(body.fileName, 200)
    const fileType = text(body.fileType, 100)
    const bytes = Number(body.fileSize)
    if (!fileName) return NextResponse.json({ error: 'fileName is required' }, { status: 400 })
    if (!Number.isInteger(bytes) || bytes <= 0) return NextResponse.json({ error: 'fileSize is required' }, { status: 400 })
    const problem = photoProblem(fileName, fileType, bytes)
    if (problem) return NextResponse.json({ error: problem, code: bytes > MAX_PHOTO_BYTES ? 'too_large' : 'bad_type' }, { status: bytes > MAX_PHOTO_BYTES ? 413 : 415 })
    const photo = resolvePhotoType(fileName, fileType)!

    const wanted = text(body.folder, 40)
    const staffFolder = (STAFF_FOLDERS as readonly string[]).includes(wanted)
    const folder = staffFolder ? wanted : (PUBLIC_FOLDERS as readonly string[]).includes(wanted) ? wanted : 'lead-photos'

    // Who is asking: staff, a signed-in contractor, or a visitor with a grant.
    let caller: string
    if (staffFolder) {
      // A session that can't be read is treated as no session.
      const staff = await requireStaff('warranties').catch(() => null)
      if (!staff) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
      caller = `staff:${staff.email}`
    } else {
      const staff = await getPortalAdmin().catch(() => null)
      const pro = staff ? null : await getProUser().catch(() => null)
      if (staff) caller = `staff:${staff.email}`
      else if (pro) caller = `pro:${pro.id}`
      else if (!uploadGrantRequired()) caller = `ip:${clientIp(request) ?? 'unknown'}`
      else {
        const grantId = readUploadGrant(body.grant)
        if (!grantId) return NextResponse.json({ error: 'Please confirm you’re not a robot to upload photos.', code: 'grant_required' }, { status: 401 })
        if (await overLimit('upload-grant-files', grantId, { max: GRANT_MAX_FILES, windowSeconds: 2 * 3600 })) {
          return NextResponse.json({ error: 'That’s a lot of photos. Please confirm you’re not a robot again.', code: 'grant_required' }, { status: 401 })
        }
        caller = `grant:${grantId}`
      }
    }

    const ip = `ip:${clientIp(request) ?? 'unknown'}`
    const [burst, day] = await Promise.all([hit('upload-ip-10m', ip, PER_IP_BURST.windowSeconds), hit('upload-ip-day', ip, PER_IP_DAY.windowSeconds)])
    if (burst > PER_IP_BURST.max || day > PER_IP_DAY.max) {
      return NextResponse.json({ error: 'Too many uploads from here. Wait a few minutes and try again.', code: 'rate_limited' }, { status: 429 })
    }
    // The site-wide hour is charged only for a request that passed its own limits, so someone
    // already refused can't use up everyone else's uploads.
    const site = await hit('upload-site-hour', 'all', SITE_HOUR.windowSeconds)
    if (site > SITE_HOUR.max) {
      console.error(`[Upload] site-wide upload limit reached (${site} links this hour); refusing ${caller}`)
      return NextResponse.json({ error: 'Uploads are busy right now. Try again in a few minutes.', code: 'rate_limited' }, { status: 429 })
    }

    const key = `user-uploads/${folder}/${objectName(photo.ext)}`
    const presignedUrl = await presignExactPut({ key, contentType: photo.contentType, bytes })

    // contentType: the exact Content-Type header the browser has to send with the PUT.
    return NextResponse.json({ presignedUrl, publicUrl: uploadedUrl(key), contentType: photo.contentType }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    console.error('[Upload] Presign error:', error)
    return NextResponse.json({ error: 'Failed to generate upload URL' }, { status: 500 })
  }
}
