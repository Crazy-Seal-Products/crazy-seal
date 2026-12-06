import { NextRequest, NextResponse } from 'next/server'
import { currentSessionToken, endOtherSessions, getProUser, isMissingRelation, revokeOpenLinks, sessionTrusted, setPasswordHash } from '@/lib/pro/auth'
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

    // A new password signs the account out on every other device and cancels any unused emailed
    // link, so whoever had the old password, a session or a link loses it.
    // Proven only in a session from a link, or from a password set that way.
    await setPasswordHash(user.id, await hashPassword(password), { proven: sessionTrusted(user) })
    await revokeOpenLinks(user.email)
    await endOtherSessions(user.id, await currentSessionToken())
    return NextResponse.json({ success: true })
  } catch (err) {
    console.error('[pro/auth/password]', err)
    if (isMissingRelation(err)) {
      return NextResponse.json({ error: 'Pro Hub tables are not in the database yet.' }, { status: 503 })
    }
    return NextResponse.json({ error: 'Could not update the password. Try again.' }, { status: 500 })
  }
}
