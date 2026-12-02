// src/lib/supabase/server.ts in tests: the staff sign-in session. A test signs a staff member in by
// setting globalThis.__cs.staffUserId to their Supabase auth id (the staff table holds the rest).
export async function createClient() {
  return {
    auth: {
      getClaims: async () => ({ data: globalThis.__cs.staffUserId ? { claims: { sub: globalThis.__cs.staffUserId } } : null, error: null }),
      signOut: async () => ({ error: null }),
      signInWithPassword: async () => ({ data: { user: null }, error: { message: 'fake: no password sign-in in tests' } }),
    },
  }
}
