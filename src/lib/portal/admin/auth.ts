import { createHmac, timingSafeEqual } from 'node:crypto'
import { cache } from 'react'
import { cookies, headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { verifyPassword } from '@/lib/pro/password'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'
import { homeFor, sectionsForRole } from './permissions'
import { normalizeRole, TOP_ROLE, type AdminRole, type AdminSection } from './sections'
import { readStaffViewCookie, STAFF_VIEW_COOKIE, STAFF_VIEW_REFUSED } from './staff-view-cookie'

/**
 * Crazy Seal Admin sign-in (the owner side of the portal at /portal/admin).
 *
 * Two ways in, checked in this order:
 *
 * 1. Staff accounts: the Supabase logins in the `staff` table (active rows
 *    only) that the old site admin used. Adding or removing someone is a row
 *    in that table, managed from the admin's Users & roles page. Their
 *    `staff.role` decides which sections they can open (see ./permissions).
 * 2. Env users, a fallback that works even if Supabase auth is down:
 *      PORTAL_ADMIN_USERS=email|Display Name|salt:hash[,email|Name|salt:hash…]
 *      PORTAL_SESSION_SECRET=<32+ random characters>
 *    Hashes use the same scrypt format as Pro Hub passwords — generate one
 *    with `node scripts/portal-admin-hash.mjs "<password>"`. With either
 *    variable missing, this path is off (fails closed). Env users always get
 *    the top role: they're the break-glass way in.
 */

export const ADMIN_COOKIE = 'cs_portal_admin'
const SESSION_SECONDS = 60 * 60 * 24 * 7

export interface PortalAdmin {
  email: string
  name: string
  role: AdminRole
  /** How they signed in: their staff account, or the env backup login. */
  via: 'staff' | 'env'
  /** Set while a Developer views the admin as this person (see getStaffView): the Developer. */
  viewedBy?: { email: string; name: string }
}

interface AdminEntry {
  email: string
  name: string
  hash: string
}

function envAdmin(entry: AdminEntry): PortalAdmin {
  return { email: entry.email, name: entry.name, role: TOP_ROLE, via: 'env' }
}

/** The backup logins from PORTAL_ADMIN_USERS (email and name only). */
export function envAdminList(): { email: string; name: string }[] {
  return [...adminEntries().values()].map(({ email, name }) => ({ email, name }))
}

function adminEntries(): Map<string, AdminEntry> {
  const map = new Map<string, AdminEntry>()
  for (const raw of (process.env.PORTAL_ADMIN_USERS ?? '').split(',')) {
    const [email, name, hash] = raw.split('|').map((p) => p?.trim() ?? '')
    if (!email || !hash) continue
    const key = email.toLowerCase()
    map.set(key, { email: key, name: name || key.split('@')[0], hash })
  }
  return map
}

function sessionSecret(): string | null {
  const secret = process.env.PORTAL_SESSION_SECRET ?? ''
  return secret.length >= 32 ? secret : null
}

export function isAdminEmail(email: string): boolean {
  return adminEntries().has(email.trim().toLowerCase())
}

// Wrong passwords are counted by the caller (portalSignIn, with
// src/lib/security/sign-in-guard.ts), in the database so the count holds
// across Vercel instances.
export async function verifyAdminCredentials(email: string, password: string): Promise<PortalAdmin | null> {
  const key = email.trim().toLowerCase()
  const entry = adminEntries().get(key)
  if (!entry || !sessionSecret()) return null
  return (await verifyPassword(password, entry.hash)) ? envAdmin(entry) : null
}

function sign(payload: string, secret: string) {
  return createHmac('sha256', secret).update(payload).digest('base64url')
}

export async function startAdminSession(admin: PortalAdmin) {
  const secret = sessionSecret()
  if (!secret) throw new Error('PORTAL_SESSION_SECRET is not set')
  // A new sign-in starts as itself, never in a View as left in this browser.
  await endStaffViewCookie()
  const payload = Buffer.from(
    JSON.stringify({ e: admin.email, x: Math.floor(Date.now() / 1000) + SESSION_SECONDS }),
  ).toString('base64url')
  const store = await cookies()
  store.set(ADMIN_COOKIE, `${payload}.${sign(payload, secret)}`, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: SESSION_SECONDS,
  })
}

export async function endAdminSession() {
  const store = await cookies()
  store.delete(ADMIN_COOKIE)
  store.delete(STAFF_VIEW_COOKIE)
  await (await createClient()).auth.signOut()
}

// ─── Staff accounts (Supabase auth + the `staff` table) ───

export interface StaffRow {
  id: string
  auth_user_id: string | null
  name: string | null
  email: string
  role: string | null
  is_active: boolean
  created_at?: string
  /** Sessions started before this don't count (migration 047): set when a login became a staff login. */
  sessions_valid_from?: string | null
}

async function activeStaff(column: 'email' | 'auth_user_id', value: string): Promise<StaffRow | null> {
  const { data } = await createAdminClient()
    .from('staff')
    .select('*')
    .eq(column, value)
    .eq('is_active', true)
    .maybeSingle()
  return (data as StaffRow | null) ?? null
}

function staffAdmin(row: StaffRow): PortalAdmin {
  const email = row.email.toLowerCase()
  return { email, name: row.name?.trim() || email.split('@')[0], role: normalizeRole(row.role), via: 'staff' }
}

export async function isStaffEmail(email: string): Promise<boolean> {
  return Boolean(await activeStaff('email', email.trim().toLowerCase()))
}

/** Signs in with the staff member's Supabase password (sets the Supabase session cookies). */
export async function verifyStaffCredentials(email: string, password: string): Promise<PortalAdmin | null> {
  const key = email.trim().toLowerCase()
  const supabase = await createClient()
  const { data, error } = await supabase.auth.signInWithPassword({ email: key, password })
  const staff = !error && data.user ? await activeStaff('auth_user_id', data.user.id) : null
  if (!staff) {
    if (data?.user) await supabase.auth.signOut()
    return null
  }
  // A new sign-in starts as itself, never in a View as left in this browser.
  await endStaffViewCookie()
  return staffAdmin(staff)
}

async function getStaffAdmin(): Promise<PortalAdmin | null> {
  const supabase = await createClient()
  // Checked against the project's signing keys locally, so admin pages skip a
  // round trip to Supabase Auth. src/proxy.ts refreshes the session cookies.
  // A cookie it can't read counts as signed out.
  const { data } = await supabase.auth.getClaims().catch(() => ({ data: null }))
  const userId = data?.claims.sub
  if (!userId) return null
  // Read fresh on every request (getPortalAdmin caches it for the request only), so deactivating
  // someone or changing their role applies on their next page, on every server.
  const staff = await activeStaff('auth_user_id', userId)
  if (!staff) return null
  // A token issued before the login became a staff login (someone held a session for it then)
  // doesn't carry the role.
  const issuedAt = Number(data?.claims.iat) * 1000
  if (staff.sessions_valid_from && !(issuedAt >= Date.parse(staff.sessions_valid_from))) return null
  return staffAdmin(staff)
}

/**
 * Who signed in, from either path, never a View as. Cached per request. For
 * starting and ending a View as, and for asking whether a session is staff;
 * everything else uses getPortalAdmin.
 */
export const getSignedInAdmin = cache(async (): Promise<PortalAdmin | null> => {
  return (await getEnvAdmin()) ?? (await getStaffAdmin())
})

async function getEnvAdmin(): Promise<PortalAdmin | null> {
  const secret = sessionSecret()
  if (!secret) return null
  const token = (await cookies()).get(ADMIN_COOKIE)?.value
  if (!token) return null

  const [payload, sig] = token.split('.')
  if (!payload || !sig) return null
  const expected = Buffer.from(sign(payload, secret))
  const given = Buffer.from(sig)
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null

  try {
    const { e, x } = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { e?: string; x?: number }
    if (!e || !x || x * 1000 < Date.now()) return null
    // Removing someone from PORTAL_ADMIN_USERS ends their session too.
    const entry = adminEntries().get(e)
    return entry ? envAdmin(entry) : null
  } catch {
    return null
  }
}

// ─── View as a staff member (Developers only) ───
//
// A Developer can look at this admin as another staff member sees it: their
// role's sections, their Your day, quotes and numbers. Only to look: while a
// view is on, nothing can be saved or sent (a change would be done as them).
//  - Server actions stop in getPortalAdmin, getAdminSections and
//    requirePortalAdmin, which send the Developer to /portal/admin/viewing-as/.
//    The few actions that only read (the account menu, a contractor's prices
//    in the quote builder) pass { readOnly: true }.
//  - API calls and plain form posts that change something are refused in
//    src/proxy.ts before they reach a route (it only reads the cookie).
// The cookie (./staff-view-cookie) names the staff row and when the view
// ends. It is only a request: each request checks again that the signed-in
// admin is a Developer and the person is active staff below Developer, so it
// gives nobody else anything. Signing in or out ends it. Starting it
// (./staff-view-actions) and ending it (./staff-view) are logged.

async function endStaffViewCookie() {
  ;(await cookies()).delete(STAFF_VIEW_COOKIE)
}

/** Who a Developer can view as: an active staff member below Developer, not themselves. */
export async function staffToView(staffId: string, by: Pick<PortalAdmin, 'email' | 'role'>): Promise<PortalAdmin | null> {
  if (by.role !== TOP_ROLE || !/^[0-9a-f-]{36}$/i.test(staffId)) return null
  const { data } = await createAdminClient().from('staff').select('*').eq('id', staffId).eq('is_active', true).maybeSingle()
  const row = data as StaffRow | null
  if (!row?.email) return null
  const them = staffAdmin(row)
  return them.role === TOP_ROLE || them.email === by.email.toLowerCase() ? null : them
}

/** The View as in this request: who the Developer is looking as, and the Developer. Cached per request. */
export const getStaffView = cache(async (): Promise<{ admin: PortalAdmin; by: PortalAdmin; until: number } | null> => {
  const view = readStaffViewCookie((await cookies()).get(STAFF_VIEW_COOKIE)?.value)
  if (!view) return null
  const by = await getSignedInAdmin()
  if (!by || by.role !== TOP_ROLE) return null
  const them = await staffToView(view.staffId, by)
  return them ? { admin: { ...them, viewedBy: { email: by.email, name: by.name } }, by, until: view.until } : null
})

/**
 * A server action during a View as: refused (redirect), so nothing is saved or
 * sent as the person being viewed. Pages and API reads aren't actions. Next.js
 * marks an action call with the Next-Action header; plain form posts and API
 * writes are stopped in src/proxy.ts. When an action redirects, Next.js drops
 * the header before it renders the page it lands on.
 */
async function refuseChangesInStaffView(use?: AdminUse) {
  if (use?.readOnly) return
  if (!(await headers()).get('next-action')) return
  if (await getStaffView()) redirect(STAFF_VIEW_REFUSED)
}

/** How a caller uses the admin: `readOnly` for a server action that only reads, so it runs during a View as. */
export interface AdminUse {
  readOnly?: boolean
}

const currentAdmin = cache(async (): Promise<PortalAdmin | null> => {
  return (await getStaffView())?.admin ?? (await getSignedInAdmin())
})

/**
 * The admin this request is for, from either sign-in path, or the person a
 * Developer is viewing the admin as (viewedBy is then set). Cached per
 * request. In a server action during a View as it redirects instead (see
 * refuseChangesInStaffView), unless the action only reads.
 */
export async function getPortalAdmin(use?: AdminUse): Promise<PortalAdmin | null> {
  await refuseChangesInStaffView(use)
  return currentAdmin()
}

const currentSections = cache(async (): Promise<AdminSection[]> => {
  const admin = await currentAdmin()
  return admin ? sectionsForRole(admin.role) : []
})

/** The sections the admin's role can open (during a View as, the viewed person's role). Cached per request. */
export async function getAdminSections(use?: AdminUse): Promise<AdminSection[]> {
  await refuseChangesInStaffView(use)
  return currentSections()
}

export async function adminCan(section: AdminSection, use?: AdminUse): Promise<boolean> {
  return (await getAdminSections(use)).includes(section)
}

/**
 * Signed-in admin, or off to the sign-in page. With `section` (or a list,
 * any one of which will do), someone whose role can't open it is sent to a
 * page that explains why. Use it at the top of every admin page, server
 * action and route. A server action that only reads passes { readOnly: true }
 * so it also runs while a Developer views the admin as someone.
 */
export async function requirePortalAdmin(section?: AdminSection | AdminSection[], use?: AdminUse): Promise<PortalAdmin> {
  const admin = await getPortalAdmin(use)
  if (!admin) redirect('/portal/login/')
  if (section) {
    const wanted = Array.isArray(section) ? section : [section]
    const allowed = await getAdminSections(use)
    if (!wanted.some((s) => allowed.includes(s))) {
      // The Dashboard (where sign-in lands) and Overview: skip straight to a section they have.
      if (wanted[0] === 'today' || wanted[0] === 'overview') redirect(homeFor(allowed))
      redirect(`/portal/admin/no-access/?section=${wanted[0]}`)
    }
  }
  return admin
}
