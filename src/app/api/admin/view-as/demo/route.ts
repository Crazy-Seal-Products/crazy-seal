import { after, NextRequest, NextResponse } from 'next/server'
import { adminCan, getPortalAdmin } from '@/lib/portal/admin/auth'
import { adminPage, endViewAs, startViewAs } from '@/lib/pro/view-as'
import { clearDemoUploads, freshDemo } from '@/lib/contractor/demo'
import { CROSS_ORIGIN, sameOrigin } from '@/lib/security/origin'
import { PORTAL_THEME_COOKIE } from '@/lib/contractor/theme'
import { cookies } from 'next/headers'

/**
 * Admin-only: "New contractor demo" on the View as page. Deletes this staff
 * member's last demo with everything done in it, makes a brand-new contractor
 * and owner login (src/lib/contractor/demo.ts), and opens the portal as them
 * through View as, in the tab the button opened. Every press starts over.
 * Anyone with View as may use it (sales reps by default).
 */
export async function POST(request: NextRequest) {
  const url = new URL(request.url)
  if (!sameOrigin(request)) return NextResponse.json({ error: CROSS_ORIGIN }, { status: 403 })
  const admin = await getPortalAdmin()
  if (!admin) return NextResponse.redirect(new URL('/portal/login/', url), 303)
  if (!(await adminCan('view_as'))) return NextResponse.json({ error: 'Your role can’t use View as' }, { status: 403 })

  let from: string | null = null
  try {
    const page = new URL(request.headers.get('referer') ?? '')
    from = adminPage(page.pathname + page.search) ?? adminPage(page.pathname)
  } catch {
    from = null
  }

  try {
    // The view this browser holds ends first, so the log names the demo it was (it's deleted next).
    await endViewAs()
    const demo = await freshDemo(admin.email)
    // The old demo's photos, documents and logo go after the answer (best effort, off the press's
    // clock), whether or not the new one opens: the old company is gone either way.
    if (demo.cleared.length) {
      const sweep = () => clearDemoUploads(demo.cleared)
      try {
        after(sweep)
      } catch {
        void sweep() // outside a request (tests)
      }
    }
    const user = await startViewAs(admin, { proUserId: demo.proUserId }, from)
    if (!user) return NextResponse.json({ error: 'The demo was made but couldn’t be opened. Press the button again.' }, { status: 500 })
  } catch (err) {
    console.error('[view-as demo]', err)
    return NextResponse.json({ error: 'Couldn’t start a demo. Try again in a moment.' }, { status: 500 })
  }
  // A new contractor's portal has the standard look: the Look picked in this browser (Account, one
  // cookie for the browser, not per portal) goes, so it doesn't carry into the demo. It's set on
  // /portal (theme-actions.ts), and a cookie is only removed with the path it was set with.
  ;(await cookies()).delete({ name: PORTAL_THEME_COOKIE, path: '/portal' })
  // No "Crazy Seal visits" line: a new contractor's Activity starts empty.
  return NextResponse.redirect(new URL('/portal/', url), 303)
}
