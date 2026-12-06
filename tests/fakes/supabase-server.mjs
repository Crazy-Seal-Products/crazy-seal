// src/lib/supabase/server.ts in tests: the staff sign-in session. A test signs a staff member in by
// setting globalThis.__cs.staffUserId to their Supabase auth id (the staff table holds the rest).
export async function createClient() {
  return {
    auth: {
      // iat: when the token was issued (seconds); a test can set __cs.staffTokenIssuedAt to an older time.
      getClaims: async () => ({ data: globalThis.__cs.staffUserId ? { claims: { sub: globalThis.__cs.staffUserId, iat: Math.floor((globalThis.__cs.staffTokenIssuedAt ?? Date.now()) / 1000) } } : null, error: null }),
      signOut: async () => ({ error: null }),
      signInWithPassword: async () => ({ data: { user: null }, error: { message: 'fake: no password sign-in in tests' } }),
    },
  }
}
