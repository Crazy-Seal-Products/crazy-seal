/**
 * The cookie of a Developer's View as of a staff member (see getStaffView in
 * ./auth). Plain module (no server imports) so src/proxy.ts can read it too.
 *
 * It names the staff row and when the view ends, nothing more. It is only a
 * request: every page checks again that whoever signed in is a Developer and
 * the person is active staff below Developer, so on its own it opens nothing.
 */

export const STAFF_VIEW_COOKIE = 'cs_admin_view_staff'

/** How long a view lasts before it ends by itself. */
export const STAFF_VIEW_SECONDS = 2 * 60 * 60

/** Where a change tried during a View as lands. */
export const STAFF_VIEW_REFUSED = '/portal/admin/viewing-as/?changes=off'

/** What an API call that would change something hears during a View as. */
export const STAFF_VIEW_CHANGES_OFF =
  'You’re viewing the admin as someone else, so nothing can be saved or sent. Press “Back to my view” at the top of the admin first.'

/** The staff row id and end time a View as cookie holds, or null for none, a bad one or an ended one. */
export function readStaffViewCookie(value: string | undefined | null, now = Date.now()): { staffId: string; until: number } | null {
  const m = /^([0-9a-f-]{36})\.(\d{9,11})$/i.exec(value ?? '')
  if (!m) return null
  const until = Number(m[2]) * 1000
  return until > now ? { staffId: m[1].toLowerCase(), until } : null
}

export function staffViewCookieValue(staffId: string, now = Date.now()): string {
  return `${staffId}.${Math.floor(now / 1000) + STAFF_VIEW_SECONDS}`
}
