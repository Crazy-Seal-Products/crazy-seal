import { NextRequest, NextResponse } from 'next/server'
import { applySessionCookie, createSession, getProUser, isMissingRelation, setPasswordHash, voidMagicLinks } from '@/lib/pro/auth'
import { hashPassword, passwordError, verifyPassword } from '@/lib/pro/password'
import { isViewingAs, VIEW_AS_READ_ONLY } from '@/lib/pro/view-as'

export async function POST(request: NextRequest) {
  try {
    const user = await getProUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    if (await isViewingAs()) return NextResponse.json({ error: VIEW_AS_READ_ONLY }, { status: 403 })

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
    // One step: the password and the end of every earlier session (setPasswordHash).
    const version = await setPasswordHash(user.id, await hashPassword(password))
    // And any sign-in or reset link still sitting unused in an inbox.
    await voidMagicLinks(user.email)
    const sessionToken = await createSession(user.id, version)
    return applySessionCookie(NextResponse.json({ success: true }), sessionToken)
  } catch (err) {
    console.error('[pro/auth/password]', err)
    if (isMissingRelation(err)) {
      return NextResponse.json({ error: 'Pro Hub tables are not in the database yet.' }, { status: 503 })
    }
    return NextResponse.json({ error: 'Could not update the password. Try again.' }, { status: 500 })
  }
}
