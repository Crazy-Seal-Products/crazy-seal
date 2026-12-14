'use client'

/** Opens Crazy Curtis's panel from anywhere in the contractor portal (the Support page's buttons, a tour step). */
export type PortalCurtisView = 'chat' | 'ticket'

export const OPEN_PORTAL_CURTIS = 'portal-curtis:open'

export function openPortalCurtis(view: PortalCurtisView = 'chat') {
  window.dispatchEvent(new CustomEvent<PortalCurtisView>(OPEN_PORTAL_CURTIS, { detail: view }))
}

/**
 * The Support page tells the seal button how many requests still have an unread reply (it knows
 * the moment one is opened; the portal frame only counts when a page loads).
 */
export const PORTAL_UNREAD = 'portal-curtis:unread'

export function setPortalUnread(count: number) {
  window.dispatchEvent(new CustomEvent<number>(PORTAL_UNREAD, { detail: count }))
}

/** A request or a reply was just sent from Curtis's panel: the Support page reads its list again. */
export const PORTAL_REQUESTS_CHANGED = 'portal-curtis:requests-changed'

export function portalRequestsChanged() {
  window.dispatchEvent(new Event(PORTAL_REQUESTS_CHANGED))
}

/**
 * Asks Curtis something as if they'd typed it (the Crazy Curtis page's list of requests: "Show me
 * request #51"). The chat on screen sends it.
 */
export const ASK_PORTAL_CURTIS = 'portal-curtis:ask'

export function askPortalCurtis(text: string) {
  window.dispatchEvent(new CustomEvent<string>(ASK_PORTAL_CURTIS, { detail: text }))
}
