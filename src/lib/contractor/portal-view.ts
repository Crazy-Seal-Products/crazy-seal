import { cookies } from 'next/headers'
import type { PortalView } from './nav'
import type { AccountViewer } from './viewer'

/**
 * Which portal someone sees: the simple one (everyone's default) or the full
 * one ("View all", the switch at the top right). See src/lib/contractor/nav.ts
 * for what each one lists.
 *
 * The choice is remembered per person, on their account (pro_users.portal_view,
 * 066_simple_portal_team.sql), so it follows them from their computer to their
 * phone. Until 066 is applied it's remembered in this browser instead, in a
 * cookie that names the account it belongs to, so whoever signs in next on the
 * same computer starts from their own choice. Account wins when it has one.
 *
 * In View as, Crazy Seal staff first see the portal the way the person does;
 * switching there is remembered only in the staff member's browser, for that
 * one view (the view's own tag), and never changes the person's account.
 */

export const PORTAL_VIEW_COOKIE = 'cs_portal_view'
export const VIEW_AS_PORTAL_VIEW_COOKIE = 'cs_portal_view_as'
export const DEFAULT_PORTAL_VIEW: PortalView = 'simple'

export function isPortalView(value: unknown): value is PortalView {
  return value === 'simple' || value === 'full'
}

/** The key a remembered choice is filed under: the account, or in View as the one view. */
export function viewKey(account: Pick<AccountViewer, 'proUserId' | 'viewAs'>, contractorId: string | null): string {
  return account.viewAs ? `${contractorId ?? 'personal'}:${account.proUserId}:${account.viewAs.mark ?? 'view'}` : account.proUserId
}

/** "<key>|<view>" → the view, when the key is this one. */
function fromCookie(value: string | undefined, key: string): PortalView | null {
  if (!value) return null
  const cut = value.lastIndexOf('|')
  if (cut < 0 || value.slice(0, cut) !== key) return null
  const view = value.slice(cut + 1)
  return isPortalView(view) ? view : null
}

export function cookieValue(key: string, view: PortalView): string {
  return `${key}|${view}`
}

/** The portal this person sees on this request. */
export async function getPortalView(account: Pick<AccountViewer, 'proUserId' | 'viewAs' | 'user'>, contractorId: string | null): Promise<PortalView> {
  const jar = await cookies()
  const key = viewKey(account, contractorId)
  const saved = (account.user as { portal_view?: unknown }).portal_view
  if (account.viewAs) return fromCookie(jar.get(VIEW_AS_PORTAL_VIEW_COOKIE)?.value, key) ?? (isPortalView(saved) ? saved : DEFAULT_PORTAL_VIEW)
  if (isPortalView(saved)) return saved
  return fromCookie(jar.get(PORTAL_VIEW_COOKIE)?.value, key) ?? DEFAULT_PORTAL_VIEW
}
