// Fakes for the warranty review replay that the tests' own (tests/fakes) don't give: who is signed
// in to the Crazy Seal Admin, per request. The rest of the world is tests/helpers.mjs's: the
// database (with 039's outbox_claim and 060's warranty_review_step as JavaScript copies), the mail
// Gmail would have sent (globalThis.__cs.mail), and the work routes queue with after()
// (globalThis.__cs.after).
//
// asStaff(who, fn) runs fn as one staff member's browser: next/headers' cookies() and headers(), and
// the Supabase sign-in src/lib/portal/admin/auth.ts reads (src/lib/supabase/server.ts), are that
// browser's, even while another staff member's request is in flight at the same time. who is
// { staffUserId } (their Supabase auth id; the staff table holds the rest).
import { AsyncLocalStorage } from 'node:async_hooks'

const browser = new AsyncLocalStorage()
export const asStaff = (who, fn) => browser.run({ jar: new Map(), headers: new Headers(), ...who }, fn)
const current = () => browser.getStore() ?? null

// next/headers
export async function cookies() {
  const jar = current()?.jar ?? (globalThis.__cs.cookies ??= new Map())
  return {
    get: (name) => (jar.has(name) ? { name, value: jar.get(name) } : undefined),
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    has: (name) => jar.has(name),
    set: (name, value) => void jar.set(typeof name === 'object' ? name.name : name, typeof name === 'object' ? name.value : value),
    delete: (name) => void jar.delete(typeof name === 'object' ? name.name : name),
  }
}
export async function headers() {
  return current()?.headers ?? (globalThis.__cs.headers ??= new Headers())
}

// src/lib/supabase/server.ts: the staff sign-in of the browser whose request this is.
export async function createClient() {
  const sub = current()?.staffUserId ?? globalThis.__cs.staffUserId ?? null
  return {
    auth: {
      getClaims: async () => ({ data: sub ? { claims: { sub, iat: Math.floor(Date.now() / 1000) } } : null, error: null }),
      signOut: async () => ({ error: null }),
      signInWithPassword: async () => ({ data: { user: null }, error: { message: 'fake: no password sign-in in replays' } }),
    },
  }
}
