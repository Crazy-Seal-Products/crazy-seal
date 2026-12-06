import { NextRequest, NextResponse } from 'next/server'
import { applySessionCookie, createSession, getProUser, isMissingRelation, sessionTrusted, setPasswordHash, voidMagicLinks } from '@/lib/pro/auth'
import { hashPassword, passwordError, verifyPassword } from '@/lib/pro/password'
import { isViewingAs, NO_ACCOUNT_ID } from '@/lib/pro/view-as'

export async function POST(request: NextRequest) {
  try {
    const user = await getProUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    // View as works in someone's portal, but never sets their password: that would let staff sign
    // in as them later, outside the view and its log, and sign them out everywhere.
    if (await isViewingAs()) return NextResponse.json({ error: 'Staff in View as can’t set or change this account’s password.' }, { status: 403 })
    // A base view (View as of someone with no account) has no account to set a password on.
    if (user.id === NO_ACCOUNT_ID) return NextResponse.json({ error: 'This portal has no account yet, so there’s no password to set.' }, { status: 400 })

    const body = await request.json().catch(() => null)
    const current = typeof body?.current === 'string' ? body.current : ''
    const password = typeof body?.password === 'string' ? body.password : ''
    const confirm = typeof body?.confirm === 'string' ? body.confirm : undefined
    const invalid = passwordError(password, confirm)
    if (invalid) {
      return NextResponse.json({ error: invalid }, { status: 400 })
    }

    if (user.password_hash) {
      const ok = await verifyPassword(current, user.password_hash)
      if (!ok) {
        return NextResponse.json({ error: 'Current password is wrong.' }, { status: 401 })
      }
    }

    // New password first, so the old one can't start new sessions, then sign out everywhere and
    // sign this browser back in (as a reset does). Someone who learned the old password, or left a
    // session open on another device, is out the moment the password changes.
    // One step: the password and the end of every earlier session (setPasswordHash). Proven only
    // in a session from a link, or from a password set that way (055).
    const version = await setPasswordHash(user.id, await hashPassword(password), { proven: sessionTrusted(user) })
    // And any sign-in or reset link still sitting unused in an inbox.
    await voidMagicLinks(user.email)
    const sessionToken = await createSession(user.id, { via: user.session_via === 'link' ? 'link' : 'password', version })
    return applySessionCookie(NextResponse.json({ success: true }), sessionToken)
  } catch (err) {
    console.error('[pro/auth/password]', err)
    if (isMissingRelation(err)) {
      return NextResponse.json({ error: 'Pro Hub tables are not in the database yet.' }, { status: 503 })
    }
    return NextResponse.json({ error: 'Could not update the password. Try again.' }, { status: 500 })
  }
}
