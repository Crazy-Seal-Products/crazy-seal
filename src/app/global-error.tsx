'use client'

import { useReportError } from '@/components/system/report-error'

/**
 * The last resort: shown when the root layout itself throws, so nothing of
 * the site (its header, styles or fonts) can be relied on. Everything here is
 * inline and self-contained. The error is reported to the tracker
 * (src/lib/ops/errors.ts) like any other.
 */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useReportError(error)

  return (
    <html lang="en">
      <body style={{ margin: 0, minHeight: '100vh', display: 'grid', placeItems: 'center', background: '#003365', color: '#ffffff', fontFamily: 'Arial, Helvetica, sans-serif', padding: '24px' }}>
        <main style={{ maxWidth: 560, textAlign: 'center' }}>
          <p style={{ margin: 0, fontSize: 12, fontWeight: 700, letterSpacing: '0.2em', textTransform: 'uppercase', color: '#F9EA1C' }}>Crazy Seal</p>
          <h1 style={{ margin: '12px 0 0', fontSize: 30, lineHeight: 1.2 }}>Something went wrong</h1>
          <p style={{ margin: '16px 0 0', fontSize: 16, lineHeight: 1.6, color: 'rgba(255,255,255,0.8)' }}>
            The site hit a problem on our side, and we’ve been told about it. Try again in a moment, or call us at{' '}
            <a href="tel:+18009630131" style={{ color: '#ffffff', fontWeight: 700 }}>
              (800) 963-0131
            </a>
            .
          </p>
          <p style={{ margin: '28px 0 0', display: 'flex', gap: 12, justifyContent: 'center', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={reset}
              style={{ minHeight: 44, padding: '12px 24px', border: 0, borderRadius: 999, background: '#5BA411', color: '#ffffff', fontSize: 16, fontWeight: 700, cursor: 'pointer' }}
            >
              Try again
            </button>
            {/* A full page load on purpose: the app that would handle a client-side link is what failed. */}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a href="/" style={{ minHeight: 44, boxSizing: 'border-box', padding: '12px 24px', borderRadius: 999, border: '2px solid rgba(255,255,255,0.4)', color: '#ffffff', fontSize: 16, fontWeight: 700, textDecoration: 'none' }}>
              Go to the home page
            </a>
          </p>
          {error.digest && <p style={{ margin: '24px 0 0', fontSize: 12, color: 'rgba(255,255,255,0.5)' }}>Reference: {error.digest}</p>}
        </main>
      </body>
    </html>
  )
}
