import { createHmac, timingSafeEqual } from 'node:crypto'
import { cache } from 'react'
import { cookies } from 'next/headers'
import { createAdminClient } from '@/lib/supabase/admin'
import { adminCan, getPortalAdmin, type PortalAdmin } from '@/lib/portal/admin/auth'
import type { ProUser } from './auth'
import { VIEW_AS_HOME, VIEW_AS_MARK_COOKIE } from './view-as-shared'

/**
 * "View as" for Crazy Seal Admins: open the Pro Hub as a dealer and use it as
 * they would, changes included.
 *
 * Opening a view touches neither the dealer's sessions nor their account. The
 * admin's browser gets a short signed cookie naming the dealer, and it only
 * counts while that same browser is still signed in to the Crazy Seal Admin as
 * the admin who started it. So the cookie alone is useless, and dealers can
 * never use it. Whatever the admin does in the view (a quote, a project, a
 * support request…) is saved to the dealer's account as if they did it,
 * except the password: the password route refuses View as, so staff can never
 * set one and sign in as the dealer outside the view and its log.
 * Looking alone changes nothing: loadProContext skips its pro_users sync and
 * an opened request stays unread for the dealer (see isViewingAs). Every start
 * and end goes in admin_view_as_log: ending a view (Exit, or pressing View as
 * again) logs it even when the view no longer counts.
 *
 * A dealer on the roster with no Pro Hub account still gets a base view: the
 * Pro Hub built from their Shopify customer record, which is what they'd see
 * after signing up with that email. Once they sign up, the view shows their
 * account instead.
 *
 * A contractor can be opened the same way for the contractor portal (/portal):
 * the view shows the contractor's owner account, or a base view of the
 * contractor's portal when nobody on their team has an account yet.
 *
 * The model of all this is docs/statecharts/view-as (skill verify-view-as-model).
 */

export const VIEW_AS_COOKIE = 'cs_pro_view_as'
export { VIEW_AS_HOME, VIEW_AS_MARK_COOKIE }
const VIEW_AS_SECONDS = 60 * 60

/**
 * The account id in a base view. A uuid no row has, so lookups by account
 * (warranties they filed, support chats) come back empty, as for a new account.
 */
export const NO_ACCOUNT_ID = '00000000-0000-0000-0000-000000000000'

export interface ViewAs {
  user: ProUser
  admin: PortalAdmin
  expiresAt: number
  /** False in a base view of a dealer with no Pro Hub account. */
  hasAccount: boolean
  /** Set when the view was opened for a contractor's portal rather than an account. */
  contractorId: string | null
  /** This view's tag (VIEW_AS_MARK_COOKIE), or null for a view started before the tag existed. */
  mark: string | null
}

export type ViewAsTarget = { proUserId: string } | { customerId: string } | { contractorId: string }

/**
 * The address itself when it's a page in the admin, with at most a plain query
 * (a search, a filter, a page number), else null: never another site, a "#",
 * a "." or a "\\".
 */
export function adminPage(path: unknown): string | null {
  return typeof path === 'string' && path.length <= 300 && /^\/portal\/admin\/[a-z0-9/_-]*(\?[a-z0-9=&%+._~-]*)?$/i.test(path) ? path : null
}

interface Payload {
  u?: string // pro user id
  c?: string // Shopify customer id, for a dealer with no Pro Hub account
  k?: string // contractor id, for a contractor's portal
  b?: string // the admin page the view was opened from, where Back to admin returns
  a: string // admin email
  x: number // expiry, epoch seconds
}

// Keyed off a server-only secret that's always set in production.
function key(): Buffer {
  return createHmac('sha256', process.env.SUPABASE_SECRET_KEY ?? '').update('cs-pro-view-as:v1').digest()
}

function sign(payload: string): string {
  return createHmac('sha256', key()).update(payload).digest('base64url')
}

/** The view's tag: its own short HMAC, not a piece of the cookie's signature. */
function markOf(payload: string): string {
  return createHmac('sha256', key()).update(`mark:${payload}`).digest('base64url').slice(0, 16)
}

function readCookie(value: string | undefined): Payload | null {
  if (!value || !process.env.SUPABASE_SECRET_KEY) return null
  const [payload, sig] = value.split('.')
  if (!payload || !sig) return null
  const expected = Buffer.from(sign(payload))
  const given = Buffer.from(sig)
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null
  try {
    const p = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Payload
    return (p.u || p.c || p.k) && p.a && p.x * 1000 > Date.now() ? p : null
  } catch {
    return null
  }
}

async function accountUser(proUserId: string): Promise<ProUser | null> {
  const { data } = await createAdminClient().from('pro_users').select('*').eq('id', proUserId).maybeSingle()
  return (data as ProUser | null) ?? null
}

interface CustomerForView {
  shopify_id: string
  display_name: string | null
  email: string | null
  phone: string | null
  company: string | null
}

async function customerForView(customerId: string): Promise<CustomerForView | null> {
  const { data } = await createAdminClient()
    .from('shopify_customers')
    .select('shopify_id, display_name, email, phone, company:default_address->>company')
    .eq('shopify_id', customerId)
    .is('deleted_at', null)
    .maybeSingle<CustomerForView>()
  return data
}

/** The Pro Hub user a dealer with no account would be, from their Shopify record. */
function baseUser(c: CustomerForView): ProUser | null {
  const email = c.email?.trim().toLowerCase()
  if (!email) return null
  return {
    id: NO_ACCOUNT_ID,
    email,
    display_name: c.display_name,
    business_name: c.company,
    phone: c.phone,
    shopify_customer_id: c.shopify_id,
    status_override: null,
    last_login_at: null,
    invited_at: null,
    created_at: new Date().toISOString(),
    password_hash: null,
  }
}

/** Their Pro Hub account, if they've made one since the roster was loaded. */
async function accountForCustomer(c: CustomerForView): Promise<ProUser | null> {
  const db = createAdminClient()
  const { data: linked } = await db.from('pro_users').select('*').eq('shopify_customer_id', c.shopify_id).limit(1).maybeSingle()
  if (linked) return linked as ProUser
  const email = c.email?.trim().toLowerCase()
  if (!email) return null
  const { data } = await db.from('pro_users').select('*').eq('email', email).maybeSingle()
  return (data as ProUser | null) ?? null
}

interface ContractorForView {
  id: string
  email: string | null
  company: string | null
  first_name: string | null
  goes_by: string | null
  last_name: string | null
  phone: string | null
}

/**
 * A contractor's portal: the account of their earliest owner who isn't
 * disabled, or a base user standing in for the contractor when nobody on the
 * team has an account yet.
 */
async function contractorView(contractorId: string): Promise<{ user: ProUser; hasAccount: boolean } | null> {
  const db = createAdminClient()
  const { data: contractor } = await db
    .from('contractors')
    .select('id, email, company, first_name, goes_by, last_name, phone')
    .eq('id', contractorId)
    .maybeSingle<ContractorForView>()
  if (!contractor) return null
  // Its active owner's account (an owner who is only invited hasn't taken the company yet, as in
  // hasActiveOwner): without one, the contractor's base view.
  const { data: owner } = await db
    .from('contractor_members')
    .select('pro_user_id')
    .eq('contractor_id', contractorId)
    .eq('role', 'owner')
    .eq('status', 'active')
    .order('created_at')
    .limit(1)
    .maybeSingle<{ pro_user_id: string }>()
  const account = owner ? await accountUser(owner.pro_user_id) : null
  if (account) return { user: account, hasAccount: true }
  const person = [contractor.goes_by || contractor.first_name, contractor.last_name].filter(Boolean).join(' ') || null
  return {
    hasAccount: false,
    user: {
      id: NO_ACCOUNT_ID,
      email: contractor.email?.trim().toLowerCase() ?? '',
      display_name: person,
      business_name: contractor.company,
      phone: contractor.phone,
      shopify_customer_id: null,
      status_override: null,
      last_login_at: null,
      invited_at: null,
      created_at: new Date().toISOString(),
      password_hash: null,
    },
  }
}

/** The dealer a view shows: their account, or for a roster dealer the base view until they sign up. */
async function viewedUser(p: Payload): Promise<{ user: ProUser; hasAccount: boolean } | null> {
  if (p.k) return contractorView(p.k)
  if (p.u) {
    const user = await accountUser(p.u)
    return user ? { user, hasAccount: true } : null
  }
  const customer = p.c ? await customerForView(p.c) : null
  if (!customer) return null
  const account = await accountForCustomer(customer)
  if (account) return { user: account, hasAccount: true }
  const base = baseUser(customer)
  return base ? { user: base, hasAccount: false } : null
}

async function log(admin: { email: string; name: string | null }, user: Pick<ProUser, 'id' | 'email'>, action: 'start' | 'exit') {
  const { error } = await createAdminClient()
    .from('admin_view_as_log')
    .insert({
      admin_email: admin.email,
      admin_name: admin.name,
      pro_user_id: user.id === NO_ACCOUNT_ID ? null : user.id,
      pro_user_email: user.email || '(unknown)',
      action,
    })
  if (error) console.error('[view-as] log failed', error.message)
}

/** The active admin view in this request, or null. Cached per request. */
export const getViewAs = cache(async (): Promise<ViewAs | null> => {
  const jar = await cookies()
  const raw = jar.get(VIEW_AS_COOKIE)?.value
  const p = readCookie(raw)
  if (!p || !raw) return null
  const admin = await getPortalAdmin()
  // A Developer looking at the admin as a staff member (viewedBy) sees no portal through View as:
  // not that person's view (a cookie they left in this browser), and not their own.
  if (!admin || admin.viewedBy || admin.email !== p.a || !(await adminCan('view_as'))) return null
  const viewed = await viewedUser(p)
  // A view started before the tag existed has none: the portal then skips the stale-tab check.
  const mark = jar.has(VIEW_AS_MARK_COOKIE) ? markOf(raw.split('.')[0]) : null
  return viewed ? { ...viewed, admin, expiresAt: p.x * 1000, contractorId: p.k ?? null, mark } : null
})

export async function isViewingAs(): Promise<boolean> {
  return Boolean(await getViewAs())
}

/**
 * This browser holds a view cookie, whether or not the view still counts (its
 * admin may have signed out or lost View as). "Exit admin view" ends it either
 * way, so it can't come back when the admin signs in again.
 */
export async function hasViewAsCookie(): Promise<boolean> {
  return Boolean(readCookie((await cookies()).get(VIEW_AS_COOKIE)?.value))
}

/** Logs the end of the view a cookie names, for the admin it names. */
async function logEnd(p: Payload) {
  const viewed = await viewedUser(p)
  const admin = await getPortalAdmin()
  await log({ email: p.a, name: admin?.email === p.a ? admin.name : null }, viewed?.user ?? { id: NO_ACCOUNT_ID, email: '' }, 'exit')
}

/**
 * Starts a view of a dealer's Pro Hub for the signed-in admin: their account,
 * or for a roster dealer with no account, the base view.
 */
export async function startViewAs(admin: PortalAdmin, target: ViewAsTarget, from?: string | null): Promise<ProUser | null> {
  let user: ProUser | null
  let named: Pick<Payload, 'u' | 'c' | 'k'>
  if ('contractorId' in target) {
    user = (await contractorView(target.contractorId))?.user ?? null
    named = { k: target.contractorId }
  } else if ('proUserId' in target) {
    user = await accountUser(target.proUserId)
    named = { u: user?.id }
  } else {
    const customer = await customerForView(target.customerId)
    if (!customer) return null
    const account = await accountForCustomer(customer)
    user = account ?? baseUser(customer)
    named = account ? { u: account.id } : { c: customer.shopify_id }
  }
  if (!user) return null

  // Pressing View as again replaces the view in this browser: log that one's end first.
  const jar = await cookies()
  const replaced = readCookie(jar.get(VIEW_AS_COOKIE)?.value)
  if (replaced) await logEnd(replaced)

  const payload = Buffer.from(
    JSON.stringify({ ...named, b: adminPage(from) ?? undefined, a: admin.email, x: Math.floor(Date.now() / 1000) + VIEW_AS_SECONDS } satisfies Payload),
  ).toString('base64url')
  const options = { sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: VIEW_AS_SECONDS } as const
  jar.set(VIEW_AS_COOKIE, `${payload}.${sign(payload)}`, { ...options, httpOnly: true })
  jar.set(VIEW_AS_MARK_COOKIE, markOf(payload), { ...options, httpOnly: false })
  await log(admin, user, 'start')
  return user
}

/**
 * Ends the view in this browser: always deletes the cookie, and logs the end
 * of the view it named even when that view no longer counts. Returns the admin
 * page the view was opened from, when the cookie recorded one.
 */
export async function endViewAs(): Promise<string | null> {
  const jar = await cookies()
  const p = readCookie(jar.get(VIEW_AS_COOKIE)?.value)
  jar.delete(VIEW_AS_COOKIE)
  jar.delete(VIEW_AS_MARK_COOKIE)
  if (p) await logEnd(p)
  return adminPage(p?.b)
}
