import { NextResponse } from 'next/server'
import { requireStaff } from '@/lib/admin/require-staff'
import { sameOrigin } from '@/lib/security/origin'
import { objectName, presignExactPut, uploadedUrl } from '@/lib/storage/uploads'

/**
 * A link to upload the contractor portal's welcome video (Admin > Contractors
 * > Training > Welcome video). Staff who can open Training get a one-time
 * link for one video file of the exact type and size they named, under
 * site-assets/training/intro-video/. The browser sends the file straight to
 * storage, then saves its address with saveIntroVideo. Uploading puts nothing
 * in front of contractors until that save.
 */

// MP4 (and WebM) play on every phone and browser. MOV, an iPhone's own format, doesn't, so it isn't taken.
const TYPES: Record<string, string> = { 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/x-m4v': 'm4v' }

/** 2 GB: a long, high-quality welcome video still fits. */
const MAX_BYTES = 2 * 1024 * 1024 * 1024

export async function POST(request: Request) {
  if (!sameOrigin(request)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const staff = await requireStaff('accelerator')
  if (!staff) return NextResponse.json({ error: 'Sign in to the admin with access to Training.' }, { status: 401 })
  const body = (await request.json().catch(() => null)) as { contentType?: unknown; bytes?: unknown } | null
  const contentType = typeof body?.contentType === 'string' ? body.contentType : ''
  const bytes = Number(body?.bytes)
  const ext = TYPES[contentType]
  if (!ext) return NextResponse.json({ error: 'Upload an MP4 video (or WebM). A MOV from an iPhone won’t play on every phone: export it as MP4, or put it on YouTube or Vimeo and paste the link.' }, { status: 400 })
  if (!Number.isInteger(bytes) || bytes <= 0) return NextResponse.json({ error: 'That file is empty.' }, { status: 400 })
  if (bytes > MAX_BYTES) return NextResponse.json({ error: 'That video is over 2 GB. Make it smaller, or put it on YouTube or Vimeo and paste the link.' }, { status: 400 })
  const key = `site-assets/training/intro-video/${objectName(ext)}`
  try {
    // An hour to start a big upload on a slow connection.
    const uploadUrl = await presignExactPut({ key, contentType, bytes, expiresIn: 3600 })
    return NextResponse.json({ uploadUrl, url: uploadedUrl(key) })
  } catch (err) {
    console.error('[training] intro video link', err)
    return NextResponse.json({ error: 'Could not start the upload. Try again.' }, { status: 500 })
  }
}
