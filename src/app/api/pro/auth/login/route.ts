import { NextRequest, NextResponse } from 'next/server'
import { passesTurnstile } from '@/lib/turnstile'
import { applySessionCookie, createSession, getProUserByEmail, isMissingRelation, touchLogin } from '@/lib/pro/auth'
import { verifyPassword } from '@/lib/pro/password'
import { clientIp } from '@/lib/security/rate-limit'
import { beginSignInAttempt, clearSignInFailures } from '@/lib/security/sign-in-guard'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const WRONG = 'Email or password is wrong.'

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null)
    if (!(await passesTurnstile(body?.turnstileToken, request))) {
      return NextResponse.json({ error: 'Please complete the verification and try again.', verify: true }, { status: 403 })
    }
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : ''
    const password = typeof body?.password === 'string' ? body.password : ''
    if (!EMAIL_RE.test(email) || !password) {
      return NextResponse.json({ error: 'Enter your email and password.' }, { status: 400 })
    }

    // Every try is counted in the database, per account and per IP (sign-in-guard), before the
    // password is checked: guessing is slowed whichever Vercel instance answers, and tries sent
    // at once can't all slip past one check. A correct password clears the account's count.
    const ip = clientIp(request)
    const wait = await beginSignInAttempt('pro', email, ip)
    if (wait > 0) {
      // Main's message for this route.
      return NextResponse.json({ error: 'Could not sign in. Try again.' }, { status: 429, headers: { 'Retry-After': String(wait) } })
    }

    const user = await getProUserByEmail(email)
    if (!user?.password_hash) {
      return NextResponse.json({
        error: user
          ? 'This account does not have a password yet. Use Forgot password to set one, or email yourself a sign-in link.'
          : WRONG,
      }, { status: 401 })
    }

    const ok = await verifyPassword(password, user.password_hash)
    if (!ok) {
      return NextResponse.json({ error: WRONG }, { status: 401 })
    }

    await clearSignInFailures('pro', email, ip)
    await touchLogin(user.id)
    // The version read with the password checked above: if it changes before this session is
    // saved, the session is refused when used.
    const sessionToken = await createSession(user.id, { via: 'password', version: (user as { credential_version?: number }).credential_version ?? null })
    const response = NextResponse.json({ success: true })
    return applySessionCookie(response, sessionToken)
  } catch (err) {
    console.error('[pro/auth/login]', err)
    if (isMissingRelation(err)) {
      return NextResponse.json({
        error: 'Pro Hub tables are not in the database yet. Run supabase/migrations/013_pro_hub.sql.',
      }, { status: 503 })
    }
    return NextResponse.json({ error: 'Could not sign in. Try again.' }, { status: 500 })
  }
}
