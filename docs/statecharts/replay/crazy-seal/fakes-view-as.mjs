// Fakes for the View as and contractor portal replays. State lives on globalThis.__vs:
//   jar       Map of cookie name -> value: the one browser in the model
//   headers   the request's headers (optional)
//   admin     who is signed in to the Crazy Seal Admin there ({ email, name, role, via }) or null
//   sections  the admin sections their role can open

// next/headers
export async function cookies() {
  const jar = globalThis.__vs.jar
  return {
    get: (name) => (jar.has(name) ? { name, value: jar.get(name) } : undefined),
    has: (name) => jar.has(name),
    set: (name, value, options) => (options?.maxAge === 0 ? jar.delete(name) : jar.set(name, value)),
    delete: (name) => jar.delete(name),
  }
}

// The request's headers: globalThis.__vs.headers when a test sets them (a Headers object).
export async function headers() {
  return globalThis.__vs?.headers ?? new Headers()
}

// src/lib/portal/admin/auth.ts
export async function getPortalAdmin() {
  return globalThis.__vs.admin
}

export async function adminCan(section) {
  return Boolean(globalThis.__vs.admin) && globalThis.__vs.sections.includes(section)
}

// src/lib/supabase/server.ts, for replays that run the real src/lib/portal/admin/auth.ts
// (register-view-as-portal.mjs): the staff login in this browser is globalThis.__vs.staffUserId
// (a Supabase auth user id), or null when signed out.
export async function createClient() {
  return {
    auth: {
      getClaims: async () => ({ data: globalThis.__vs.staffUserId ? { claims: { sub: globalThis.__vs.staffUserId } } : null }),
      signOut: async () => {
        globalThis.__vs.staffUserId = null
      },
    },
  }
}
