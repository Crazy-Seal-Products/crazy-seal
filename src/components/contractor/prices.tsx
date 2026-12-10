'use client'

import { createContext, useContext } from 'react'

const ShowPrices = createContext(true)

/** Set once by the portal frame from the person's access (prices.view). */
export function PricesProvider({ show, children }: { show: boolean; children: React.ReactNode }) {
  return <ShowPrices.Provider value={show}>{children}</ShowPrices.Provider>
}

/**
 * Whether the person sees dollar amounts: false for a Team member without See
 * prices. The server already leaves the amounts out for them (job values come
 * as 0, estimates and plans not at all); this only tells a page to leave out
 * the places they'd show, rather than showing $0.
 */
export function useShowPrices(): boolean {
  return useContext(ShowPrices)
}
