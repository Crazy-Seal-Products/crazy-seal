import { cookies } from 'next/headers'
import { logAccess } from './access-log'
import { getSignedInAdmin, getStaffView } from './auth'
import { roleLabel } from './sections'
import { readStaffViewCookie, STAFF_VIEW_COOKIE } from './staff-view-cookie'

/**
 * Ends a Developer's View as of a staff member ("Back to my view", or "Clear
 * it" for one that no longer counts) and says where to go next: back to that
 * person on Users & roles, else the admin, else sign-in. Anyone can end it:
 * it only removes the cookie. The end is logged for the Developer while the
 * view still counted.
 */
export async function endStaffViewNow(): Promise<string> {
  const jar = await cookies()
  const named = readStaffViewCookie(jar.get(STAFF_VIEW_COOKIE)?.value)
  const view = named ? await getStaffView() : null
  jar.delete(STAFF_VIEW_COOKIE)
  if (view) await logAccess(view.by, 'staff_view_end', view.admin.email, { role: roleLabel(view.admin.role) })
  if (!(await getSignedInAdmin())) return '/portal/login/'
  return view && named ? `/portal/admin/users/?u=${encodeURIComponent(`staff:${named.staffId}`)}` : '/portal/admin/'
}

/** This browser holds a View as cookie that no longer counts (the person's access or role changed, or someone else signed in). */
export async function hasEndedStaffView(): Promise<boolean> {
  return Boolean(readStaffViewCookie((await cookies()).get(STAFF_VIEW_COOKIE)?.value)) && !(await getStaffView())
}
