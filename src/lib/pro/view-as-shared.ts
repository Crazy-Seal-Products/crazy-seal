/**
 * View as names the portal's own script needs too (src/lib/pro/view-as.ts is
 * server-only).
 */

/** Where Back to admin goes when it has nowhere better: the admin's View as list. */
export const VIEW_AS_HOME = '/portal/admin/dealers/view-as/'

/**
 * A short tag of the view in this browser that the page's script can read (the
 * view cookie itself is httpOnly). A browser holds one view at a time, so
 * pressing View as again in another tab replaces the view under any portal tab
 * already open; the portal compares this tag with the one it was drawn with
 * and stops a stale tab from being used (StaleViewGuard). Never read for access.
 */
export const VIEW_AS_MARK_COOKIE = 'cs_view_as_tab'
