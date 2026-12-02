import { NextRequest, NextResponse } from 'next/server'
import { jsonBody } from '@/lib/forms/input'
import { CROSS_ORIGIN, sameOrigin } from '@/lib/security/origin'
import { ipOverLimit, TOO_MANY } from '@/lib/security/rate-limit'
import { issueUploadGrant } from '@/lib/storage/uploads'
import { passesTurnstile } from '@/lib/turnstile'

/**
 * Hands a visitor who passes the human check an upload grant, good for an
 * hour of photo uploads (src/lib/storage/uploads.ts). /api/upload/presign
 * asks for it from anyone who isn't signed in.
 */
export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return NextResponse.json({ error: CROSS_ORIGIN }, { status: 403 })
  const body = await jsonBody(request)
  if (!body) return NextResponse.json({ error: 'Bad request.' }, { status: 400 })
  if (await ipOverLimit(request, 'upload-grant', { max: 20, windowSeconds: 10 * 60 })) {
    return NextResponse.json({ error: TOO_MANY }, { status: 429 })
  }
  if (!(await passesTurnstile(body.turnstile_token, request))) {
    return NextResponse.json({ error: 'Verification failed. Please try again.', verify: true }, { status: 403 })
  }
  return NextResponse.json(issueUploadGrant(), { headers: { 'Cache-Control': 'no-store' } })
}
