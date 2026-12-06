import { createHash, randomBytes } from 'crypto'
import { cookies } from 'next/headers'
import { NextRequest, NextResponse } from 'next/server'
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
  /** When the password was set by someone who had proved the email (044). Absent before that migration. */
  password_set_at?: string | null
  /** How this request's session was made (044): 'link', 'password', or null for an older session. Absent outside a session. */
  session_via?: 'link' | 'password' | null
}

/** A column a migration adds isn't there yet (Postgres, and PostgREST's schema cache). */
const missingColumn = (e: { code?: string } | null) => e?.code === '42703' || e?.code === 'PGRST204'

/**
 * Whether this account's password, if any, was set by someone who proved they control the email
 * (044 password_set_at). Before that migration there's no record, and it counts as before (true).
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

  const { error } = await supabase.from('pro_magic_links').insert({
    email: normalized,
    token_hash: hashToken(token),
    expires_at: expires,
  })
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

/**
 * Sets the password. `proven`: whoever sets it has proved they control the email (an emailed link,
 * or a trusted session on the Account page), recorded as password_set_at (044).
 */
export async function setPasswordHash(userId: string, passwordHash: string, opts: { proven: boolean }): Promise<void> {
  const supabase = createAdminClient()
  const now = new Date().toISOString()
  const base = { password_hash: passwordHash, last_login_at: now }
  let { error } = await supabase.from('pro_users').update({ ...base, password_set_at: opts.proven ? now : null }).eq('id', userId)
  // Before migration 044 there's no password_set_at.
  if (missingColumn(error)) ({ error } = await supabase.from('pro_users').update(base).eq('id', userId))
  if (error) throw error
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

/** A session for this account; `via` records how it was made (044: 'link' or 'password'). */
export async function createSession(proUserId: string, via: 'link' | 'password'): Promise<string> {
  const supabase = createAdminClient()
  const token = newSecretToken()
  const expires = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000).toISOString()
  const row = { pro_user_id: proUserId, token_hash: hashToken(token), expires_at: expires }
  let { error } = await supabase.from('pro_sessions').insert({ ...row, via })
  // Before migration 044 there's no via.
  if (missingColumn(error)) ({ error } = await supabase.from('pro_sessions').insert(row))
  if (error) throw error
  return token
}

/** Signs the account out everywhere, e.g. before a password reset signs this browser back in. */
export async function endAllSessions(proUserId: string): Promise<void> {
  const supabase = createAdminClient()
  const { error } = await supabase.from('pro_sessions').delete().eq('pro_user_id', proUserId)
  if (error) throw error
}

/** Signs the account out everywhere but this browser (its session cookie's token), e.g. after a password change. */
export async function endOtherSessions(proUserId: string, keepToken: string | null | undefined): Promise<void> {
  const supabase = createAdminClient()
  let del = supabase.from('pro_sessions').delete().eq('pro_user_id', proUserId)
  if (keepToken) del = del.neq('token_hash', hashToken(keepToken))
  const { error } = await del
  if (error) throw error
}

/** This browser's session token, if it has one. */
export async function currentSessionToken(): Promise<string | null> {
  return (await cookies()).get(SESSION_COOKIE)?.value ?? null
}

/**
 * Cancels every unused sign-in, sign-up and reset link sent to this email:
 * once the password is set or changed, an older link (perhaps one someone
 * else asked for) can't sign anyone in.
 */
export async function revokeOpenLinks(email: string): Promise<void> {
  const supabase = createAdminClient()
  // Ended by expiry, not marked used: used_at means someone opened the link (emailProven).
  const now = new Date().toISOString()
  const { error } = await supabase
    .from('pro_magic_links')
    .update({ expires_at: now })
    .eq('email', normalizeEmail(email))
    .is('used_at', null)
    .gt('expires_at', now)
  if (error) throw error
}

/**
 * Run when someone has just opened a link sent to the account's email, before this browser's
 * session is made. A password nobody proved (set before 2026-11 without a link, so possibly a
 * stranger's: 044 password_set_at is empty), and every session on the account, go: the person who
 * reads the inbox is the owner, and can set a password on the Account page. Before migration 044
 * there's no record: then the first link the account ever opens does the same.
 */
export async function secureLinkSignIn(user: Pick<ProUser, 'id' | 'email' | 'password_hash' | 'password_set_at'>): Promise<void> {
  const supabase = createAdminClient()
  const clearPassword = async () => {
    await endAllSessions(user.id)
    if (!user.password_hash) return
    const { error } = await supabase.from('pro_users').update({ password_hash: null }).eq('id', user.id)
    if (error) throw error
  }
  if ('password_set_at' in user) {
    if (user.password_hash && !user.password_set_at) await clearPassword()
    return
  }
  // Before migration 044: the first link the account ever opens does it.
  const { count, error } = await supabase
    .from('pro_magic_links')
    .select('id', { count: 'exact', head: true })
    .eq('email', normalizeEmail(user.email))
    .not('used_at', 'is', null)
  if (error) throw error
  if ((count ?? 0) <= 1) await clearPassword()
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
  // Every column, so `via` (044) comes along once it exists.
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
  return 'via' in session ? { ...(user as ProUser), session_via: (session.via as ProUser['session_via']) ?? null } : (user as ProUser)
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

/** This request's own address, for redirects within it (never for a link that gets emailed: see emailLinkOrigin). */
export function requestOrigin(request: NextRequest): string {
  return request.nextUrl.origin.replace(/\/$/, '')
}

/**
 * The address an emailed link (sign-in, sign-up, reset, invite) points at. In
 * production it is always the live site (siteOrigin), never a host taken from
 * the request: a request can name another host, and the link's token would
 * then go to whoever runs it. In development, this request's address, so
 * links open on localhost.
 */
export function emailLinkOrigin(requestAddress: string): string {
  return process.env.NODE_ENV === 'production' ? siteOrigin() : requestAddress.replace(/\/$/, '')
}

export function isMissingRelation(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err)
  const code = typeof err === 'object' && err && 'code' in err ? String((err as { code?: string }).code) : ''
  return code === '42P01' || code === 'PGRST205' || /could not find the table|relation .* does not exist|schema cache/i.test(message)
}
