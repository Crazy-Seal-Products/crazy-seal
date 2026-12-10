import { createHash, randomBytes } from 'crypto'
import { cookies } from 'next/headers'
import { NextRequest, NextResponse } from 'next/server'
import { linkOrigin } from '@/lib/security/origin'
import { createAdminClient } from '@/lib/supabase/admin'
import {
  MAGIC_LINK_COOLDOWN_SECONDS,
  MAGIC_LINK_MINUTES,
  SESSION_COOKIE,
  SESSION_DAYS,
  SESSION_MAX_DAYS,
} from './config'
import { getViewAs } from './view-as'

export interface ProUser {
  id: string
  email: string
  display_name: string | null
  business_name: string | null
  phone: string | null
  shopify_customer_id: string | null
  status_override: string | null
  /** The last sign-in, or the last day a renewing session was used (renewSession). */
  last_login_at: string | null
  invited_at: string | null
  created_at: string
  password_hash?: string | null
  /** When the password was set by someone who had proved the email (055). Absent before that migration. */
  password_set_at?: string | null
  /** How this request's session was made (055): 'link', 'password', or null for an older session. Absent outside a session. */
  session_via?: 'link' | 'password' | null
}

/**
 * Whether this account's password, if any, was set by someone who proved they control the email
 * (055 password_set_at). Before that migration there's no record, and it counts as before (true).
 */
export function passwordTrusted(user: Pick<ProUser, 'password_hash' | 'password_set_at'>): boolean {
  if (!('password_set_at' in user)) return true
  return !user.password_hash || Boolean(user.password_set_at)
}

/**
 * Whether the person in this session proved they control the account's email: the session came from
 * an emailed link, or from a password set that way. Only such a session is linked to the contractor
 * with the account's email or accepts an invitation (link.ts, viewer.ts, invitation-actions.ts):
 * before 2026-11 sign-up could set a stranger's password on an email.
 */
export function sessionTrusted(user: Pick<ProUser, 'password_hash' | 'password_set_at' | 'session_via'>): boolean {
  if (user.session_via === 'link') return true
  return passwordTrusted(user)
}

export function hasPassword(user: ProUser | null | undefined): boolean {
  return Boolean(user?.password_hash)
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export function newSecretToken(): string {
  return randomBytes(32).toString('hex')
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}

export async function upsertProUser(
  email: string,
  extras: Partial<Pick<ProUser, 'display_name' | 'business_name' | 'phone' | 'shopify_customer_id'>> = {},
): Promise<ProUser> {
  const supabase = createAdminClient()
  const normalized = normalizeEmail(email)

  const { data: existing } = await supabase
    .from('pro_users')
    .select('*')
    .eq('email', normalized)
    .maybeSingle()

  if (existing) {
    const patch: Record<string, unknown> = {}
    if (extras.display_name && !existing.display_name) patch.display_name = extras.display_name
    if (extras.business_name && !existing.business_name) patch.business_name = extras.business_name
    if (extras.phone && !existing.phone) patch.phone = extras.phone
    if (extras.shopify_customer_id) patch.shopify_customer_id = extras.shopify_customer_id
    if (Object.keys(patch).length === 0) return existing as ProUser
    const { data: updated, error } = await supabase
      .from('pro_users')
      .update(patch)
      .eq('id', existing.id)
      .select()
      .single()
    if (error) throw error
    return updated as ProUser
  }

  const { data, error } = await supabase
    .from('pro_users')
    .insert({
      email: normalized,
      display_name: extras.display_name || null,
      business_name: extras.business_name || null,
      phone: extras.phone || null,
      shopify_customer_id: extras.shopify_customer_id || null,
    })
    .select()
    .single()
  if (error) throw error
  return data as ProUser
}

export async function createMagicLink(
  email: string,
  opts: { createIfMissing?: boolean } = {},
): Promise<{ token: string; cooldown: boolean }> {
  const supabase = createAdminClient()
  const normalized = normalizeEmail(email)
  const createIfMissing = opts.createIfMissing !== false

  if (!createIfMissing) {
    const { data: existing } = await supabase
      .from('pro_users')
      .select('id, last_magic_link_at')
      .eq('email', normalized)
      .maybeSingle()
    if (!existing) return { token: '', cooldown: false }
  }

  const user = await upsertProUser(normalized)

  const { data: fresh } = await supabase
    .from('pro_users')
    .select('last_magic_link_at')
    .eq('id', user.id)
    .single()

  const lastSent = fresh?.last_magic_link_at ? new Date(fresh.last_magic_link_at).getTime() : 0
  if (lastSent && Date.now() - lastSent < MAGIC_LINK_COOLDOWN_SECONDS * 1000) {
    return { token: '', cooldown: true }
  }

  const token = newSecretToken()
  const expires = new Date(Date.now() + MAGIC_LINK_MINUTES * 60 * 1000).toISOString()

  // The account's credential version when the link is sent (047): a reset with it is refused once
  // the password has changed since.
  const row: Record<string, unknown> = { email: normalized, token_hash: hashToken(token), expires_at: expires }
  const version = (user as { credential_version?: number | null }).credential_version
  let { error } = await supabase.from('pro_magic_links').insert(typeof version === 'number' ? { ...row, credential_version: version } : row)
  if (error && typeof version === 'number' && notThereYet(error)) ({ error } = await supabase.from('pro_magic_links').insert(row))
  if (error) throw error

  await supabase
    .from('pro_users')
    .update({ last_magic_link_at: new Date().toISOString() })
    .eq('id', user.id)

  return { token, cooldown: false }
}

export async function getProUserByEmail(email: string): Promise<ProUser | null> {
  const supabase = createAdminClient()
  const { data } = await supabase
    .from('pro_users')
    .select('*')
    .eq('email', normalizeEmail(email))
    .maybeSingle()
  return (data as ProUser) ?? null
}

/** No such column or function yet: the migration that adds it (047, 055) isn't applied. */
const notThereYet = (error: { code?: string } | null | undefined) => ['PGRST202', 'PGRST204', '42883', '42703'].includes(error?.code ?? '')

/**
 * Saves a new password and signs the account out everywhere, in one step
 * (pro_set_password, migrations 047 and 055): the account's credential version
 * goes up, so every session made before, even one a sign-in with the old
 * password is still creating, stops working. `proven`: whoever sets it has
 * proved they control the email (an emailed link, or a trusted session on the
 * Account page), recorded as password_set_at (055). Returns the new version,
 * for the session that signs this browser back in (createSession). Before 047
 * is applied: the password, then the sessions, as before, and null.
 */
export async function setPasswordHash(userId: string, passwordHash: string, opts: { proven: boolean } = { proven: false }): Promise<number | null> {
  const supabase = createAdminClient()
  let { data, error } = await supabase.rpc('pro_set_password', { p_user: userId, p_hash: passwordHash, p_proven: opts.proven })
  // Before 055 there's no p_proven (and no password_set_at to record it in).
  if (error && notThereYet(error)) ({ data, error } = await supabase.rpc('pro_set_password', { p_user: userId, p_hash: passwordHash }))
  if (!error) return Number(data)
  if (!notThereYet(error)) throw error
  const { error: updateError } = await supabase
    .from('pro_users')
    .update({ password_hash: passwordHash, last_login_at: new Date().toISOString() })
    .eq('id', userId)
  if (updateError) throw updateError
  await endAllSessions(userId)
  return null
}

export async function touchLogin(userId: string): Promise<void> {
  const supabase = createAdminClient()
  await supabase
    .from('pro_users')
    .update({ last_login_at: new Date().toISOString() })
    .eq('id', userId)
}

/**
 * Uses a sign-in, sign-up or reset link. Marking it used is one conditional update, so when the
 * same link is opened twice at once only the request that wins it gets the account back.
 */
export async function consumeMagicLink(token: string): Promise<ProUser | null> {
  if (!token) return null
  const supabase = createAdminClient()
  const now = new Date().toISOString()
  const { data: won, error } = await supabase
    .from('pro_magic_links')
    .update({ used_at: now })
    .eq('token_hash', hashToken(token))
    .is('used_at', null)
    .gt('expires_at', now)
    .select('id, email')

  if (error) {
    console.error('[pro/auth] could not use the link:', error)
    return null
  }
  const link = won?.length === 1 ? won[0] : null
  if (!link) return null

  const user = await upsertProUser(link.email)
  await supabase
    .from('pro_users')
    .update({ last_login_at: new Date().toISOString() })
    .eq('id', user.id)

  return { ...user, last_login_at: new Date().toISOString() }
}

/**
 * A new session for the account. `via` records how it was made (055: 'link'
 * or 'password'). `version` is the account's credential version as it was
 * when the caller checked the password or link (the user row it read, or what
 * setPasswordHash and secureLinkSignIn returned): if the password has changed
 * since, the session is born stale and getProUserFromToken refuses it.
 */
export async function createSession(proUserId: string, opts: { via?: 'link' | 'password'; version?: number | null } = {}): Promise<string> {
  const supabase = createAdminClient()
  const token = newSecretToken()
  const expires = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000).toISOString()
  const row: Record<string, unknown> = { pro_user_id: proUserId, token_hash: hashToken(token), expires_at: expires }
  const versioned: Record<string, unknown> = typeof opts.version === 'number' ? { ...row, credential_version: opts.version } : row
  // Before 055 there's no via, and before 047 no credential_version.
  let { error } = await supabase.from('pro_sessions').insert(opts.via ? { ...versioned, via: opts.via } : versioned)
  if (error && opts.via && notThereYet(error)) ({ error } = await supabase.from('pro_sessions').insert(versioned))
  if (error && versioned !== row && notThereYet(error)) ({ error } = await supabase.from('pro_sessions').insert(row))
  if (error) throw error
  return token
}

/** Signs the account out everywhere, e.g. before a password reset signs this browser back in. */
export async function endAllSessions(proUserId: string): Promise<void> {
  const supabase = createAdminClient()
  const { error } = await supabase.from('pro_sessions').delete().eq('pro_user_id', proUserId)
  if (error) throw error
}

/**
 * Cancels every unused sign-in, sign-up and reset link sent to this email:
 * once the password is set or changed, an older link (perhaps one someone
 * else asked for, or read by whoever prompted the change) can't open the
 * account. Ended by expiry, not marked used: used_at means someone opened
 * the link (emailProven).
 */
export async function voidMagicLinks(email: string): Promise<void> {
  const now = new Date().toISOString()
  const { error } = await createAdminClient()
    .from('pro_magic_links')
    .update({ expires_at: now })
    .eq('email', normalizeEmail(email))
    .is('used_at', null)
    .gt('expires_at', now)
  if (error) throw error
}

/**
 * A password set from an emailed link (a reset, or the link sign-up sends): in
 * one step (pro_reset_password, 047 and 055) the link is used, and only while
 * the password hasn't changed since the link was sent, the new password saved
 * (as proven: the link proves the email), every earlier session ended and the
 * account's other links voided. Returns the account and its new credential
 * version, or null for a link that doesn't work. Before 047: the link, then
 * the password, then the other links, as before.
 */
export async function resetPasswordWithLink(token: string, passwordHash: string): Promise<{ user: ProUser; version: number | null } | null> {
  if (!token) return null
  const supabase = createAdminClient()
  const { data, error } = await supabase.rpc('pro_reset_password', { p_token_hash: hashToken(token), p_hash: passwordHash })
  if (!error) {
    const done = data as { user_id: string; email: string; version: number } | null
    if (!done) return null
    const { data: user } = await supabase.from('pro_users').select('*').eq('id', done.user_id).maybeSingle()
    return user ? { user: user as ProUser, version: Number(done.version) } : null
  }
  if (!notThereYet(error)) throw error
  const user = await consumeMagicLink(token)
  if (!user) return null
  const version = await setPasswordHash(user.id, passwordHash, { proven: true })
  await voidMagicLinks(user.email)
  return { user, version }
}

/**
 * Run when someone has just opened a link sent to the account's email, before
 * this browser's session is made. A password nobody proved (set before 2026-11
 * without a link, so possibly a stranger's: 055's password_set_at is empty),
 * and every session on the account, go: the person who reads the inbox is the
 * owner, and can set a password on the Account page. In one step with the
 * credential version going up (pro_secure_link_sign_in, 055), so a sign-in
 * with that password already under way can't hand out a session either.
 * Returns the account's credential version for the new session (undefined:
 * the one the caller read still holds). Before 055 there's no record: then the
 * first link the account ever opens does the same, as separate writes.
 */
export async function secureLinkSignIn(user: Pick<ProUser, 'id' | 'email' | 'password_hash' | 'password_set_at'>): Promise<number | null | undefined> {
  const supabase = createAdminClient()
  const clearPassword = async () => {
    await endAllSessions(user.id)
    if (!user.password_hash) return
    const { error } = await supabase.from('pro_users').update({ password_hash: null }).eq('id', user.id)
    if (error) throw error
  }
  if ('password_set_at' in user) {
    if (!user.password_hash || user.password_set_at) return undefined
    const { data, error } = await supabase.rpc('pro_secure_link_sign_in', { p_user: user.id })
    if (!error) return data == null ? undefined : Number(data)
    if (!notThereYet(error)) throw error
    await clearPassword()
    return undefined
  }
  // Before migration 055: the first link the account ever opens does it.
  const { count, error } = await supabase
    .from('pro_magic_links')
    .select('id', { count: 'exact', head: true })
    .eq('email', normalizeEmail(user.email))
    .not('used_at', 'is', null)
  if (error) throw error
  if ((count ?? 0) <= 1) await clearPassword()
  return undefined
}

/**
 * Whether this account has ever signed in with a link sent to its email,
 * which proves the person controls it (a password set from a reset or
 * sign-up link did too). Accounts made before 2026-12 could set a password
 * without one.
 */
export async function emailProven(email: string): Promise<boolean> {
  const { count } = await createAdminClient()
    .from('pro_magic_links')
    .select('id', { count: 'exact', head: true })
    .eq('email', normalizeEmail(email))
    .not('used_at', 'is', null)
  return Boolean(count)
}

/**
 * The session cookie. It lasts as long as a sign-in can (SESSION_MAX_DAYS), so the browser keeps it
 * while the session keeps being renewed; whether it still works is the session row's expires_at,
 * checked on every request (getProUserFromToken).
 */
export function applySessionCookie(response: NextResponse, token: string): NextResponse {
  response.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_MAX_DAYS * 24 * 60 * 60,
  })
  return response
}

export function clearSessionCookie(response: NextResponse): NextResponse {
  response.cookies.set(SESSION_COOKIE, '', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  })
  return response
}

export async function getProUser(): Promise<ProUser | null> {
  // An admin viewing as this dealer; see ./view-as
  const viewing = await getViewAs()
  if (viewing) return viewing.user

  const jar = await cookies()
  const token = jar.get(SESSION_COOKIE)?.value
  if (!token) return null
  return getProUserFromToken(token)
}

export async function getProUserFromToken(token: string): Promise<ProUser | null> {
  const supabase = createAdminClient()
  // Every column, so this works before and after migrations 047 (credential_version) and 055 (via).
  const { data: session } = await supabase
    .from('pro_sessions')
    .select('*')
    .eq('token_hash', hashToken(token))
    .gt('expires_at', new Date().toISOString())
    .maybeSingle()

  if (!session) return null

  const { data: user } = await supabase
    .from('pro_users')
    .select('*')
    .eq('id', session.pro_user_id)
    .maybeSingle()

  if (!user) return null
  // Made before the password last changed: not a session any more.
  const sessionVersion = (session as { credential_version?: number | null }).credential_version
  const userVersion = (user as { credential_version?: number | null }).credential_version
  if (typeof sessionVersion === 'number' && typeof userVersion === 'number' && sessionVersion < userVersion) return null
  await renewSession(session as SessionRow)
  return 'via' in session ? { ...(user as ProUser), session_via: (session.via as ProUser['session_via']) ?? null } : (user as ProUser)
}

interface SessionRow {
  token_hash: string
  expires_at: string
  created_at?: string | null
}

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * When a session that was just used should now end: SESSION_DAYS from now, but never later than
 * SESSION_MAX_DAYS after it was made. Null when there's nothing to change: it was renewed in the
 * last day (so a busy page doesn't write on every request), it has ended, or it's at its limit.
 */
export function sessionRenewal(session: { expires_at: string; created_at?: string | null }, now = Date.now()): string | null {
  const ends = Date.parse(session.expires_at)
  if (!Number.isFinite(ends) || ends <= now) return null
  const made = session.created_at ? Date.parse(session.created_at) : NaN
  const limit = Number.isFinite(made) ? made + SESSION_MAX_DAYS * DAY_MS : Infinity
  const renewed = Math.min(now + SESSION_DAYS * DAY_MS, limit)
  if (renewed - ends < DAY_MS) return null
  return new Date(renewed).toISOString()
}

/**
 * Renews a session that was just used (sessionRenewal), so it ends SESSION_DAYS after its last use
 * rather than after signing in. Only moves the end later, and only while the row still exists and
 * hasn't ended: a session signed out, ended by a password change or expired in the meantime stays
 * ended. A failed write changes nothing for this request; the next one tries again.
 *
 * A renewal also stamps the account's last_login_at. The admin's Active / Idle and its active counts
 * read it (src/lib/portal/admin/dealers.ts, users.ts), and with sessions that renew, someone who
 * opens the portal every day may not sign in again for a year. So last_login_at now means the last
 * sign-in or the last use, to the day. Nothing decides access by it, and an account with a session
 * has signed in, so it never goes from empty to set here.
 */
async function renewSession(session: SessionRow): Promise<void> {
  const now = Date.now()
  const until = sessionRenewal(session, now)
  if (!until) return
  try {
    const db = createAdminClient()
    const { data, error } = await db
      .from('pro_sessions')
      .update({ expires_at: until })
      .eq('token_hash', session.token_hash)
      .gt('expires_at', new Date(now).toISOString())
      .lt('expires_at', until)
      .select('pro_user_id')
    if (error) return console.error('[pro/auth] could not renew the session:', error)
    const who = (data as { pro_user_id: string }[] | null)?.[0]?.pro_user_id
    if (!who) return
    const { error: seen } = await db.from('pro_users').update({ last_login_at: new Date(now).toISOString() }).eq('id', who)
    if (seen) console.error('[pro/auth] could not record the visit:', seen)
  } catch (err) {
    console.error('[pro/auth] could not renew the session:', err)
  }
}

export async function destroySession(): Promise<void> {
  const jar = await cookies()
  const token = jar.get(SESSION_COOKIE)?.value
  if (!token) return
  const supabase = createAdminClient()
  await supabase.from('pro_sessions').delete().eq('token_hash', hashToken(token))
}

export async function markInvited(email: string, staffId: string | null): Promise<ProUser> {
  const user = await upsertProUser(email)
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('pro_users')
    .update({
      invited_at: new Date().toISOString(),
      invited_by: staffId,
    })
    .eq('id', user.id)
    .select()
    .single()
  if (error) throw error
  return data as ProUser
}

export function siteOrigin(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL || 'https://crazyseal.com').replace(/\/$/, '')
}

/**
 * The origin for links and redirects made while answering this request. In
 * production it is the site's own address (NEXT_PUBLIC_SITE_URL), never the
 * host the request named; on a preview or localhost it is the request's
 * origin, so local magic links hit localhost, not production (linkOrigin).
 */
export function requestOrigin(request: NextRequest): string {
  return linkOrigin(request.nextUrl.origin)
}


export function isMissingRelation(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err)
  const code = typeof err === 'object' && err && 'code' in err ? String((err as { code?: string }).code) : ''
  return code === '42P01' || code === 'PGRST205' || /could not find the table|relation .* does not exist|schema cache/i.test(message)
}
