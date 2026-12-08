'use client'

/** Opens the Crazy Curtis panel from anywhere on an admin page (the Support page's buttons, a link in a ticket). */
export type CurtisView = 'chat' | 'ticket'

export const OPEN_CURTIS = 'curtis:open'

export function openCurtis(view: CurtisView = 'chat') {
  window.dispatchEvent(new CustomEvent<CurtisView>(OPEN_CURTIS, { detail: view }))
}
