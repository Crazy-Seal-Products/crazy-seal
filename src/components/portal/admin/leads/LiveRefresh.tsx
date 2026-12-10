'use client'

import { useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'

/**
 * Keeps a Leads page current while it's open, so when one rep claims a lead
 * the others' boards and lists show it within half a minute, without a
 * reload. Every half minute while the tab is on screen (and straight away
 * when someone comes back to the tab) it asks the server whether the leads
 * have changed (a short value, `mark`, from /api/admin/leads/changes), and
 * reloads the page's data only when they have, or when five minutes have
 * passed (ages and "price lock ending" move on by themselves). Not while
 * `paused` (a card is being dragged or saved). Renders nothing.
 */
export function LiveRefresh({ mark, paused = false, seconds = 30 }: { mark: string; paused?: boolean; seconds?: number }) {
  const router = useRouter()
  const pausedRef = useRef(paused)
  const markRef = useRef(mark)
  const lastRefresh = useRef(0)
  const checking = useRef(false)
  useEffect(() => {
    pausedRef.current = paused
  }, [paused])
  // The page came back (this person's own change, or a reload): that is the new starting point.
  useEffect(() => {
    markRef.current = mark
    lastRefresh.current = Date.now()
  }, [mark])
  useEffect(() => {
    const check = async () => {
      if (document.visibilityState !== 'visible' || pausedRef.current || checking.current) return
      checking.current = true
      try {
        const res = await fetch('/api/admin/leads/changes/', { cache: 'no-store' })
        const body = res.ok ? ((await res.json()) as { mark?: string }) : null
        const changed = Boolean(body?.mark && body.mark !== markRef.current)
        if ((changed || Date.now() - lastRefresh.current > 5 * 60_000) && !pausedRef.current) {
          if (body?.mark) markRef.current = body.mark
          lastRefresh.current = Date.now()
          router.refresh()
        }
      } catch {
        // Offline for a moment: try again next time.
      } finally {
        checking.current = false
      }
    }
    const timer = window.setInterval(check, seconds * 1000)
    const onShow = () => {
      if (document.visibilityState === 'visible') void check()
    }
    window.addEventListener('focus', onShow)
    document.addEventListener('visibilitychange', onShow)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', onShow)
      document.removeEventListener('visibilitychange', onShow)
    }
  }, [router, seconds])
  return null
}
