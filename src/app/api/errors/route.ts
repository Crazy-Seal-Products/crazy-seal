import { NextRequest, NextResponse } from 'next/server'
import { jsonBody, text } from '@/lib/forms/input'
import { reportError } from '@/lib/ops/errors'
import { ipOverLimit } from '@/lib/security/rate-limit'

/**
 * Where the error pages (src/app/error.tsx, global-error.tsx) report what
 * broke in a visitor's browser, so it reaches the error tracker
 * (src/lib/ops/errors.ts) like a server error does. Takes a message, a stack,
 * the digest and the page's path, and nothing else; ten a minute per IP.
 * Always answers 204: the page that called it is already showing an error.
 */
export async function POST(request: NextRequest) {
  const done = () => new NextResponse(null, { status: 204 })
  const body = await jsonBody(request)
  if (!body) return done()
  if (await ipOverLimit(request, 'client-errors', { max: 10, windowSeconds: 60 })) return done()
  const message = text(body.message, 1000)
  if (!message) return done()
  await reportError({
    source: 'client',
    message,
    stack: text(body.stack, 6000) || null,
    digest: text(body.digest, 100) || null,
    path: text(body.path, 500) || null,
    route: null,
    method: null,
  })
  return done()
}
