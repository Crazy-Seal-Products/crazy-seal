import { NextRequest, NextResponse } from 'next/server'
import { requireStaff } from '@/lib/admin/require-staff'

export const dynamic = 'force-dynamic'

const BATCH_LIMIT = 30

// Checks a batch of site paths and reports the final HTTP status after
// following redirects. Used by the /admin/sitemap health check.
function safeOrigin(path: string, origin: string): string | null {
  try {
    return new URL(path, origin).origin
  } catch {
    return null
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
        const res = await fetch(new URL(path, origin), {
          method: 'HEAD',
          redirect: 'follow',
          signal: AbortSignal.timeout(15000),
        })
        return { path, status: res.status, redirected: res.redirected, finalUrl: res.url }
      } catch {
        return { path, status: 0, redirected: false, finalUrl: null }
      }
    }),
  )

  return NextResponse.json({ results })
}
