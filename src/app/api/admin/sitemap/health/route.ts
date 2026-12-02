import { NextRequest, NextResponse } from 'next/server'
import { requireStaff } from '@/lib/admin/require-staff'

export const dynamic = 'force-dynamic'

const BATCH_LIMIT = 30

// Checks a batch of site paths and reports the final HTTP status after
// following redirects on this site. Used by the /admin/sitemap health check.
// A redirect to another site is reported (its status and where it goes) but
// not followed: the server only ever fetches this site's own addresses.
function safeOrigin(path: string, origin: string): string | null {
  try {
    return new URL(path, origin).origin
  } catch {
    return null
  }
}

const MAX_HOPS = 5

/** Follows redirects while they stay on `origin`; one to another site ends the walk unfetched. */
async function finalStatus(start: URL, origin: string): Promise<{ status: number; redirected: boolean; finalUrl: string; offsite?: boolean }> {
  let url = start
  let redirected = false
  for (let hop = 0; ; hop++) {
    const res = await fetch(url, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(15000) })
    const location = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null
    if (!location || hop === MAX_HOPS) return { status: res.status, redirected, finalUrl: url.href }
    const next = new URL(location, url)
    redirected = true
    if (next.origin !== origin) return { status: res.status, redirected, finalUrl: next.href, offsite: true }
    url = next
  }
}

export async function POST(request: NextRequest) {
  const staff = await requireStaff('sitemap')
  if (!staff) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { paths } = await request.json()

  if (
    !Array.isArray(paths) ||
    paths.length === 0 ||
    paths.length > BATCH_LIMIT ||
    paths.some((p) => typeof p !== 'string' || !p.startsWith('/') || p.startsWith('//'))
  ) {
    return NextResponse.json({ error: 'Invalid paths' }, { status: 400 })
  }

  const origin = request.nextUrl.origin
  // Only this site is checked. "/\\host" and friends start with a slash but resolve to another
  // host, which would make the server fetch whatever address it was handed.
  if (paths.some((p: string) => /[\\\u0000-\u001f]/.test(p) || safeOrigin(p, origin) !== origin)) {
    return NextResponse.json({ error: 'Invalid paths' }, { status: 400 })
  }
  const results = await Promise.all(
    paths.map(async (path: string) => {
      try {
        return { path, ...(await finalStatus(new URL(path, origin), origin)) }
      } catch {
        return { path, status: 0, redirected: false, finalUrl: null }
      }
    }),
  )

  return NextResponse.json({ results })
}
