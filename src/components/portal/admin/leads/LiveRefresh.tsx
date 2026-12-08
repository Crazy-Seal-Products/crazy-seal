'use client'

import { useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'

/**
 * Keeps a Leads page current while it's open, so when one rep claims a lead
 * everyone else's board and list show it within a minute, without a reload:
 * it reloads the page's data every `seconds` while the tab is on screen, and
 * straight away when someone comes back to the tab. Not while `paused` (a
 * card is being dragged or saved). Renders nothing.
 */
export function LiveRefresh({ seconds = 45, paused = false }: { seconds?: number; paused?: boolean }) {
  const router = useRouter()
  const pausedRef = useRef(paused)
  const last = useRef(0)
  useEffect(() => {
    pausedRef.current = paused
  }, [paused])
  useEffect(() => {
    last.current = Date.now()
    const refresh = () => {
      // Coming back to the tab fires both focus and visibilitychange: one reload is enough.
      if (document.visibilityState !== 'visible' || pausedRef.current || Date.now() - last.current < 5_000) return
      last.current = Date.now()
      router.refresh()
    }
    const timer = window.setInterval(refresh, seconds * 1000)
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [router, seconds])
  return null
}
