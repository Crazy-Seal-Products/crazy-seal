'use server'

import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import type { ActionResult } from '@/components/portal/admin/controls'
import { logAccessFirst } from './access-log'
import { getSignedInAdmin, staffToView } from './auth'
import { homeFor, sectionsForRole } from './permissions'
import { roleLabel, TOP_ROLE } from './sections'
import { STAFF_VIEW_COOKIE, STAFF_VIEW_SECONDS, staffViewCookieValue } from './staff-view-cookie'

/**
 * A Developer's View as of a staff member (getStaffView in ./auth): started
 * from Users & roles, as who really signed in (getSignedInAdmin), never the
 * person being viewed. It ends at /api/admin/staff-view/exit (./staff-view).
 * A 'use server' module: only async functions are exported.
 */

/** Starts looking at the admin as a staff member, on their start page. Logged first: no log line, no view. */
export async function startStaffView(staffId: string): Promise<ActionResult> {
  const by = await getSignedInAdmin()
  if (!by) redirect('/portal/login/')
  if (by.role !== TOP_ROLE) return { ok: false, error: `Only ${roleLabel(TOP_ROLE)}s can view the admin as someone else.` }
  const id = String(staffId ?? '').toLowerCase()
  const them = await staffToView(id, by)
  if (!them) return { ok: false, error: `You can view as staff who have access and aren’t ${roleLabel(TOP_ROLE)}s, not as yourself.` }
  const logged = await logAccessFirst(by, 'staff_view', them.email, { role: roleLabel(them.role) })
  if (!logged) return { ok: false, error: 'Couldn’t record the view, so it didn’t start. Try again in a minute.' }
  ;(await cookies()).set(STAFF_VIEW_COOKIE, staffViewCookieValue(id), {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: STAFF_VIEW_SECONDS,
  })
  redirect(homeFor(await sectionsForRole(them.role)))
}
