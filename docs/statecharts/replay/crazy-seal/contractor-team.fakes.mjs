// Fakes swapped in while the contractor-team replay runs Crazy Seal's real code. State lives on
// globalThis.__ct:
//   db     the database (createTeamDb below)
//   jar    the cookie jar of whoever runs outside asBrowser() (staff's browser)
//   admin  who is signed in to the Crazy Seal Admin there ({ email, name, role, via })
//   mail   each email the code sent
// asBrowser(jar, fn) runs fn as one browser: next/headers' cookies() then reads and writes that
// jar, even while other browsers' requests are in flight at the same time.
import { AsyncLocalStorage } from 'node:async_hooks'
import { createFakeDb } from '../fake-supabase.mjs'
import { installGuards } from './db-guards.mjs'

const browser = new AsyncLocalStorage()
export const asBrowser = (jar, fn) => browser.run(jar, fn)
/** The jar of the browser whose request is running now (for a test's hooks to tell requests apart). */
export const currentBrowser = () => browser.getStore() ?? null
const jar = () => browser.getStore() ?? globalThis.__ct.jar

// ../fake-supabase.mjs, plus what this code also asks of PostgREST: select(cols, { count, head })
// answers the row count (and no rows with head), like() matches % patterns, and returns() is a
// type cast. contractor_members has one row per account (its key is pro_user_id), and a new row
// gets the columns' defaults (027_contractor_portal.sql), with created_at in insert order. The
// migrations' triggers and functions run as their JavaScript copies (db-guards.mjs).
export function createTeamDb(tables) {
  const db = createFakeDb({ tables, unique: { contractor_members: [['pro_user_id']], pro_users: [['email']] } })
  const from = db.from
  db.from = (table) => {
    const q = from(table)
    const select = q.select.bind(q)
    q.select = (cols, opts) => {
      if (opts?.count) Object.assign(q, { counting: true, head: Boolean(opts.head) })
      return select(cols, opts)
    }
    q.like = (k, pattern) => {
      const re = new RegExp(`^${String(pattern).split('%').map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 's')
      q.filters.push((r) => re.test(String(r[k] ?? '')))
      return q
    }
    q.returns = () => q
    return q
  }
  let clock = Date.parse('2026-12-01T00:00:00Z')
  db.hooks.before.push(({ table, op, query }) => {
    if (op !== 'insert') return
    const stamp = () => new Date((clock += 1000)).toISOString()
    if (table === 'contractor_members')
      query.payload = query.payload.map((r) => ({ status: 'active', title: null, invited_by: null, created_at: stamp(), updated_at: stamp(), ...r }))
    if (table === 'pro_users')
      query.payload = query.payload.map((r) => ({ password_hash: null, last_login_at: null, last_magic_link_at: null, invited_at: null, created_at: stamp(), ...r }))
  })
  db.hooks.after.push(({ query, result }) => {
    // ../fake-supabase.mjs counts a select itself; this covers a count on anything else.
    if (!query.counting || typeof result.count === 'number') return
    result.count = Array.isArray(result.data) ? result.data.length : result.data ? 1 : 0
    if (query.head) result.data = null
  })
  // The database's own guards and functions since 2026-12-05 (050-053), as db-guards.mjs copies them.
  return installGuards(db)
}

// src/lib/supabase/admin.ts
export const createAdminClient = () => globalThis.__ct.db

// next/headers
export async function cookies() {
  const j = jar()
  return {
    get: (name) => (j.has(name) ? { name, value: j.get(name) } : undefined),
    has: (name) => j.has(name),
    set: (name, value, options) => (options?.maxAge === 0 ? j.delete(name) : j.set(name, value)),
    // delete(name) or delete({ name, path }), as Next's cookies() takes; each is noted (with its path),
    // since a browser only removes a cookie given the path it was set with.
    delete: (arg) => {
      const name = typeof arg === 'string' ? arg : arg?.name
      ;(globalThis.__ct.cookieDeletes ??= []).push(typeof arg === 'string' ? { name, path: '/' } : { path: '/', ...arg })
      return j.delete(name)
    },
  }
}
export async function headers() {
  return new Headers({ host: 'crazyseal.com', 'x-forwarded-proto': 'https' })
}

// next/cache
export function revalidatePath() {}
export function revalidateTag() {}
export const unstable_cache = (fn) => fn
export function unstable_noStore() {}

// next/navigation: a server action's redirect ends it, as in Next.js.
export function redirect(url) {
  throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;replace;${url}`, redirectedTo: url })
}
export function notFound() {
  throw Object.assign(new Error('NEXT_NOT_FOUND'), { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' })
}

// src/lib/portal/admin/auth.ts: staff signed in to the Crazy Seal Admin with every section.
export async function getPortalAdmin() {
  return globalThis.__ct.admin
}
export async function adminCan() {
  return Boolean(globalThis.__ct.admin)
}
export async function requirePortalAdmin() {
  if (!globalThis.__ct.admin) throw new Error('fake: no admin signed in')
  return globalThis.__ct.admin
}

// src/lib/email/gmail.ts: records each email instead of sending it.
const record = (kind) => async (...args) => {
  ;(globalThis.__ct.mail ??= []).push({ kind, args })
}
export const sendEmail = record('email')
export const sendLeadNotification = record('lead')
export const sendLeadAutoReply = record('lead-reply')
export const sendWarrantyNotification = record('warranty')
export const sendWarrantyAutoReply = record('warranty-reply')
export const sendStaffPasswordLink = record('staff-password')
export const sendProMagicLink = record('sign-in')
export const sendProSignupLink = record('signup')
export const sendProPasswordReset = record('reset')
// The rest of gmail.ts's exports, for code that only imports them (the outbox, the warranty emails).
export class UndeliverableEmailError extends Error {}
export async function verifyGmail() {}
const built = (kind) => (data) => ({ to: data?.email ?? 'staff@crazyseal.com', subject: kind, html: '' })
export const leadNotificationEmail = built('lead')
export const leadAutoReplyEmail = built('lead-reply')
export const warrantyNotificationEmail = built('warranty')
export const warrantyAutoReplyEmail = built('warranty-reply')

// src/lib/shopify/admin.ts: no live Shopify in this replay.
export async function getShopifyAdminToken() {
  throw new Error('fake: the live Shopify Admin API is not available in replays')
}
export async function shopifyAdminGraphql() {
  throw new Error('fake: the live Shopify Admin API is not available in replays')
}
