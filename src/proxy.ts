import { NextRequest, NextResponse } from 'next/server'
import { createServerClient } from '@supabase/ssr'
import { hasAuthSearch } from '@/lib/auth/recovery'
import { readStaffViewCookie, STAFF_VIEW_CHANGES_OFF, STAFF_VIEW_COOKIE, STAFF_VIEW_REFUSED } from '@/lib/portal/admin/staff-view-cookie'
import { CROSS_ORIGIN, sameOrigin } from '@/lib/security/origin'

// Admin-managed redirects (managed_redirects table), applied at request time
// so redirects added in the admin's Redirects page work without a deploy. Rules are
// cached in module scope for a minute to keep the hot path fast.
// Next 16 proxy convention (formerly middleware.ts).

interface Rule {
  source: string
  destination: string
  permanent: boolean
}

const CACHE_TTL_MS = 60_000
/** The longest a page load waits on the redirect lookup. */
const LOOKUP_TIMEOUT_MS = 1500
let cache: { rules: Map<string, Rule>; fetchedAt: number } | null = null
let loading: Promise<Map<string, Rule>> | null = null

function normalize(path: string): string {
  const clean = path.replace(/\/+$/, '')
  return clean === '' ? '/' : clean
}

async function loadRules(): Promise<Map<string, Rule>> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  if (!url || !key) return new Map()

  try {
    const res = await fetch(
      `${url}/rest/v1/managed_redirects?select=source,destination,permanent&enabled=eq.true`,
      { headers: { apikey: key, Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS) },
    )
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const rows: Rule[] = await res.json()
    const rules = new Map(rows.map((r) => [normalize(r.source), r]))
    cache = { rules, fetchedAt: Date.now() }
    return rules
  } catch {
    // Fail open: never block page loads because the redirect lookup failed. The failure is
    // remembered for a minute too (with the rules we last had, or none), so a slow or down
    // Supabase costs one page load per instance a short wait, not every page load a long one.
    const rules = cache?.rules ?? new Map<string, Rule>()
    cache = { rules, fetchedAt: Date.now() }
    return rules
  }
}

async function getRules(): Promise<Map<string, Rule>> {
  if (cache && Date.now() - cache.fetchedAt < CACHE_TTL_MS) return cache.rules
  // One lookup at a time: page loads that arrive while it is running share it.
  loading ??= loadRules().finally(() => {
    loading = null
  })
  return loading
}

// Staff sign in to /portal/admin with Supabase Auth. Server components can't
// write cookies, so the session is refreshed here (the @supabase/ssr proxy
// step); without it a sign-in lapses when the hour-long access token expires.
function hasStaffSession(request: NextRequest): boolean {
  return request.cookies.getAll().some((c) => c.name.startsWith('sb-') && c.name.includes('-auth-token'))
}

async function refreshStaffSession(request: NextRequest): Promise<NextResponse> {
  let response = NextResponse.next({ request })
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  if (!url || !key) return response

  const supabase = createServerClient(url, key, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
        response = NextResponse.next({ request })
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options))
      },
    },
  })
  await supabase.auth.getClaims().catch(() => null)
  return response
}

const CHANGES_SOMETHING = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

/** Calls that only end something (the staff View as itself, a contractor View as, a Pro Hub sign-in), so they work during a staff View as too. */
const ENDS_SOMETHING = new Set(['/api/admin/staff-view/exit', '/api/admin/view-as/exit', '/api/pro/auth/logout'])

/**
 * A Developer viewing the admin as a staff member only looks (getStaffView in
 * src/lib/portal/admin/auth.ts). An API call or a plain form post that would
 * change something is refused here, on the cookie alone (signing in or out
 * clears it, and it ends by itself). Server actions carry the Next-Action
 * header and are refused in getPortalAdmin instead, which knows who signed in.
 */
function refusedInStaffView(request: NextRequest): NextResponse | null {
  if (!CHANGES_SOMETHING.has(request.method) || request.headers.has('next-action')) return null
  if (!readStaffViewCookie(request.cookies.get(STAFF_VIEW_COOKIE)?.value)) return null
  const { pathname } = request.nextUrl
  if (ENDS_SOMETHING.has(normalize(pathname))) return null
  // A form the browser posts as a page (View as and Open portal open a new tab this way) gets the
  // page that explains; a call from a page's script (fetch) gets the reason as JSON.
  const mode = request.headers.get('sec-fetch-mode')
  const navigation = mode ? mode === 'navigate' : (request.headers.get('accept') ?? '').includes('text/html')
  return navigation
    ? NextResponse.redirect(new URL(STAFF_VIEW_REFUSED, request.url), 303)
    : NextResponse.json({ error: STAFF_VIEW_CHANGES_OFF }, { status: 403 })
}

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl

  const refused = refusedInStaffView(request)
  if (refused) return refused

  // API routes: a request that changes something has to come from this site's own pages (or from
  // no browser page at all: Shopify's webhooks, Vercel Cron). See src/lib/security/origin.ts.
  if (pathname.startsWith('/api/')) {
    if (CHANGES_SOMETHING.has(request.method) && !sameOrigin(request)) {
      return NextResponse.json({ error: CROSS_ORIGIN }, { status: 403 })
    }
    return NextResponse.next()
  }
  if (normalize(pathname) === '/' && hasAuthSearch(search)) {
    const dest = request.nextUrl.clone()
    dest.pathname = '/portal/reset-password/'
    return NextResponse.redirect(dest)
  }

  const rules = await getRules()
  const rule = rules.get(normalize(pathname))
  if (rule) {
    const destination = rule.destination.startsWith('http')
      ? rule.destination
      : new URL(rule.destination, request.url)
    return NextResponse.redirect(destination, rule.permanent ? 301 : 302)
  }

  if (pathname.startsWith('/portal/admin') && hasStaffSession(request)) return refreshStaffSession(request)
  // The contractor portal sends signed-out visitors to sign in and back to the page they asked for
  // (an emailed support ticket, a warranty for one order): it reads that page from this header.
  if (pathname.startsWith('/portal/') && !pathname.startsWith('/portal/admin')) {
    const headers = new Headers(request.headers)
    headers.set('x-cs-portal-path', pathname + search)
    return NextResponse.next({ request: { headers } })
  }
  return NextResponse.next()
}

export const config = {
  // Pages: skip Next internals, API routes, and static files. The admin's Redirects
  // page refuses sources this skips (PROXY_SKIPS in lib/portal/admin/redirects.ts).
  // API routes: matched separately, only for the same-origin check above.
  matcher: ['/((?!_next/|api/|admin|pro|.*\\.).*)', '/api/:path*'],
}
