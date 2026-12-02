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
  last_login_at: string | null
  invited_at: string | null
  created_at: string
  password_hash?: string | null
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

/** No such column or function yet: the migration that adds it (047) isn't applied. */
const notThereYet = (error: { code?: string } | null | undefined) => ['PGRST202', 'PGRST204', '42883', '42703'].includes(error?.code ?? '')

/**
 * Saves a new password and signs the account out everywhere, in one step
 * (pro_set_password, migration 047): the account's credential version goes up,
 * so every session made before, even one a sign-in with the old password is
 * still creating, stops working. Returns the new version, for the session
 * that signs this browser back in (createSession). Before 047 is applied: the
 * password, then the sessions, as before, and null.
 */
export async function setPasswordHash(userId: string, passwordHash: string): Promise<number | null> {
  const supabase = createAdminClient()
  const { data, error } = await supabase.rpc('pro_set_password', { p_user: userId, p_hash: passwordHash })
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
 * A new session for the account. `credentialVersion` is the account's version
 * as it was when the caller checked the password or link (the user row it
 * read): if the password has changed since, the session is born stale and
 * getProUserFromToken refuses it.
 */
export async function createSession(proUserId: string, credentialVersion?: number | null): Promise<string> {
  const supabase = createAdminClient()
  const token = newSecretToken()
  const expires = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000).toISOString()
  const row = { pro_user_id: proUserId, token_hash: hashToken(token), expires_at: expires }
  const versioned = typeof credentialVersion === 'number' ? { ...row, credential_version: credentialVersion } : row
  let { error } = await supabase.from('pro_sessions').insert(versioned)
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
 * Voids every sign-in, sign-up and reset link for this email that hasn't been
 * used yet. Called when the password changes: a link emailed before then (and
 * perhaps read by whoever prompted the change) must not still open the
 * account afterwards.
 */
/**
 * A password set from an emailed link (a reset, or the link sign-up sends): in
 * one step (pro_reset_password, 047) the link is used, and only while the
 * password hasn't changed since the link was sent, the new password saved,
 * every earlier session ended and the account's other links voided. Returns
 * the account and its new credential version, or null for a link that doesn't
 * work. Before 047: the link, then the password, then the other links, as before.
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
  const version = await setPasswordHash(user.id, passwordHash)
  await voidMagicLinks(user.email)
  return { user, version }
}

export async function voidMagicLinks(email: string): Promise<void> {
  const { error } = await createAdminClient()
    .from('pro_magic_links')
    .update({ used_at: new Date().toISOString() })
    .eq('email', normalizeEmail(email))
    .is('used_at', null)
  if (error) throw error
}

export function applySessionCookie(response: NextResponse, token: string): NextResponse {
  response.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_DAYS * 24 * 60 * 60,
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
  // An admin viewing as this dealer (read-only); see ./view-as
  const viewing = await getViewAs()
  if (viewing) return viewing.user

  const jar = await cookies()
  const token = jar.get(SESSION_COOKIE)?.value
  if (!token) return null
  return getProUserFromToken(token)
}

export async function getProUserFromToken(token: string): Promise<ProUser | null> {
  const supabase = createAdminClient()
  // Every column, so this works before and after migration 047 adds credential_version.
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

  // Made before the password last changed: not a session any more.
  const sessionVersion = (session as { credential_version?: number | null }).credential_version
  const userVersion = (user as { credential_version?: number | null } | null)?.credential_version
  if (typeof sessionVersion === 'number' && typeof userVersion === 'number' && sessionVersion < userVersion) return null

  return (user as ProUser) ?? null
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
