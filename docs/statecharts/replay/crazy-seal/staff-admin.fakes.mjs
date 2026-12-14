// Fakes swapped in while the staff-admin replays (lead-claims.test.mjs, prospects.test.mjs) run
// Crazy Seal's real admin code. State lives on globalThis.__sa:
//   db     the database: a fake from ../fake-supabase.mjs with the flow's SQL functions as
//          JavaScript copies (lead-claims.fakes.mjs for 058, prospects.fakes.mjs for 069)
//   admin  who is signed in outside asStaff() ({ email, name, role, via, sections })
//   mail   each email the code sent; after: the after() tasks queued; cookies: one cookie jar
// asStaff(admin, fn) runs fn as one signed-in person: requirePortalAdmin and getPortalAdmin then
// answer with them, even while other people's requests are in flight at the same time.
// A person's sections come from the real DEFAULT_PERMISSIONS (src/lib/portal/admin/sections.ts).
import { AsyncLocalStorage } from 'node:async_hooks'

const signedIn = new AsyncLocalStorage()
export const asStaff = (admin, fn) => signedIn.run(admin, fn)
const me = () => signedIn.getStore() ?? globalThis.__sa.admin

// src/lib/supabase/admin.ts
export const createAdminClient = () => globalThis.__sa.db

// src/lib/portal/admin/auth.ts: the signed-in person (asStaff), with the sections their role has.
export async function getPortalAdmin() {
  const a = me()
  return a ? { email: a.email, name: a.name, role: a.role, via: a.via ?? 'staff' } : null
}
export async function getAdminSections() {
  return [...(me()?.sections ?? [])]
}
export async function adminCan(section) {
  return Boolean(me()?.sections.includes(section))
}
export async function requirePortalAdmin(section) {
  const a = me()
  if (!a) redirect('/portal/login/')
  const wanted = section ? [section].flat() : []
  if (wanted.length && !wanted.some((s) => a.sections.includes(s))) redirect(`/portal/admin/no-access/?section=${wanted[0]}`)
  return { email: a.email, name: a.name, role: a.role, via: a.via ?? 'staff' }
}

// next/headers
export async function cookies() {
  const jar = (globalThis.__sa.cookies ??= new Map())
  return {
    get: (name) => (jar.has(name) ? { name, value: jar.get(name) } : undefined),
    has: (name) => jar.has(name),
    set: (name, value) => jar.set(name, value),
    delete: (name) => jar.delete(typeof name === 'string' ? name : name?.name),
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

// next/server: the real NextResponse and NextRequest; after() queues its task.
export { NextRequest, NextResponse } from 'next/server.js'
export function after(task) {
  ;(globalThis.__sa.after ??= []).push(task)
}

// next/navigation: a redirect ends the request, as in Next.js.
export function redirect(url) {
  throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;replace;${url}`, redirectedTo: url })
}
export function notFound() {
  throw Object.assign(new Error('NEXT_NOT_FOUND'), { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' })
}

// src/lib/email/gmail.ts: records each email instead of sending it.
export async function sendEmail(...args) {
  ;(globalThis.__sa.mail ??= []).push(args)
}
export class UndeliverableEmailError extends Error {}
const built = (kind) => (data) => ({ to: data?.email ?? 'staff@crazyseal.com', subject: kind, html: '' })
export const warrantyNotificationEmail = built('warranty')
export const warrantyAutoReplyEmail = built('warranty-reply')

// src/lib/shopify/admin.ts: no live Shopify in this replay.
export async function shopifyAdminGraphql() {
  throw new Error('fake: the live Shopify Admin API is not available in replays')
}
