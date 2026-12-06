import { NextRequest, NextResponse } from 'next/server'
import { applySessionCookie, createSession, isMissingRelation, resetPasswordWithLink } from '@/lib/pro/auth'
import { hashPassword, passwordError } from '@/lib/pro/password'

// Sets the password from an emailed link: a reset from /pro/forgot/, or the link sign-up sends.
export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null)
    const token = typeof body?.token === 'string' ? body.token : ''
    const password = typeof body?.password === 'string' ? body.password : ''
    const confirm = typeof body?.confirm === 'string' ? body.confirm : undefined
    const invalid = passwordError(password, confirm)
    if (invalid) {
      return NextResponse.json({ error: invalid }, { status: 400 })
    }

    // One step: the link used, the new password saved (only if it hasn't changed since the link
    // was sent), every earlier session ended and the other links voided (resetPasswordWithLink).
    const done = await resetPasswordWithLink(token, await hashPassword(password))
    if (!done) {
      return NextResponse.json({ error: 'That link expired or was already used. Request a new one.' }, { status: 400 })
    }
    const sessionToken = await createSession(done.user.id, { via: 'link', version: done.version })
    const response = NextResponse.json({ success: true })
    return applySessionCookie(response, sessionToken)
  } catch (err) {
    console.error('[pro/auth/reset]', err)
    if (isMissingRelation(err)) {
      return NextResponse.json({ error: 'Pro Hub tables are not in the database yet.' }, { status: 503 })
    }
    return NextResponse.json({ error: 'Could not reset the password. Try again.' }, { status: 500 })
  }
}
