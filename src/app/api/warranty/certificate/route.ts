import { after, NextRequest, NextResponse } from 'next/server'
import { emailAddress, honeypotFilled, jsonBody } from '@/lib/forms/input'
import { ipOverLimit, TOO_MANY } from '@/lib/security/rate-limit'
import { verifyTurnstile } from '@/lib/turnstile'
import { CERTIFICATE_REQUEST_ANSWER, sendCertificateLinks } from '@/lib/warranty/certificate-request'

/**
 * "Email me my warranty certificate" (the form on /warranty/certificate/, where the old
 * /pdf/ links now land). Sends the signed certificate link to the address a registration was
 * made with, and only there (src/lib/warranty/certificate-request.ts).
 *
 * The answer is the same whether or not anything matched, and the lookup runs after the
 * response, so neither the words nor the timing say whether an email or entry number is on file.
 */
export const maxDuration = 60

export async function POST(request: NextRequest) {
  const body = await jsonBody(request)
  if (!body) return NextResponse.json({ error: 'Bad request.' }, { status: 400 })
  const answer = () => NextResponse.json({ success: true, message: CERTIFICATE_REQUEST_ANSWER })
  if (honeypotFilled(body)) return answer()

  const email = emailAddress(body.email)
  if (!email) return NextResponse.json({ error: 'Enter the email address the warranty was registered with.' }, { status: 400 })
  const entry = Number(body.entry)
  const entryId = Number.isInteger(entry) && entry > 0 && entry < 2_000_000_000 ? entry : null

  if (await ipOverLimit(request, 'certificate-request', { max: 5, windowSeconds: 10 * 60 })) {
    return NextResponse.json({ error: TOO_MANY }, { status: 429 })
  }
  if (!(await verifyTurnstile(typeof body.turnstile_token === 'string' ? body.turnstile_token : undefined, request))) {
    return NextResponse.json({ error: 'Verification failed. Please try again.' }, { status: 403 })
  }

  after(() => sendCertificateLinks({ email, entryId }))
  return answer()
}
