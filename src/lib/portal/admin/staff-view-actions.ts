'use server'

import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import type { ActionResult } from '@/components/portal/admin/controls'
import { logAccess, logAccessFirst } from './access-log'
import { getSignedInAdmin, getStaffView, staffToView } from './auth'
import { homeFor, sectionsForRole } from './permissions'
import { roleLabel, TOP_ROLE } from './sections'
import { readStaffViewCookie, STAFF_VIEW_COOKIE, STAFF_VIEW_SECONDS, staffViewCookieValue } from './staff-view-cookie'

/**
 * A Developer's View as of a staff member (getStaffView in ./auth): start it
 * from Users & roles, end it from the bar at the top of the admin. Both use
 * who really signed in (getSignedInAdmin), never the person being viewed.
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

/** Ends the view (whoever is signed in: ending it only removes the cookie) and goes back to that person on Users & roles. */
export async function endStaffView(): Promise<void> {
  const jar = await cookies()
  const named = readStaffViewCookie(jar.get(STAFF_VIEW_COOKIE)?.value)
  const view = named ? await getStaffView() : null
  jar.delete(STAFF_VIEW_COOKIE)
  if (view) await logAccess(view.by, 'staff_view_end', view.admin.email, { role: roleLabel(view.admin.role) })
  const by = await getSignedInAdmin()
  if (!by) redirect('/portal/login/')
  redirect(named ? `/portal/admin/users/?u=${encodeURIComponent(`staff:${named.staffId}`)}` : '/portal/admin/')
}
