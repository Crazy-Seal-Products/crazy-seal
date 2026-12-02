'use client'

import { useEffect } from 'react'

/**
 * Sends an error the browser hit to the error tracker (/api/errors/), once
 * per error. Used by the error pages. Fire-and-forget: the page is already
 * showing the error, so a failed report changes nothing for the visitor.
 */
export function useReportError(error: (Error & { digest?: string }) | null | undefined) {
  useEffect(() => {
    if (!error) return
    try {
      const body = JSON.stringify({
        message: error.message || String(error),
        stack: error.stack ?? null,
        digest: error.digest ?? null,
        path: window.location.pathname,
      })
      void fetch('/api/errors/', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }).catch(() => {})
    } catch {
      // Reporting must never throw on the error page.
    }
  }, [error])
}
