'use client'

import { TriangleAlert } from 'lucide-react'
import { Container, LinkButton } from '@/lib/design-system'
import { useReportError } from '@/components/system/report-error'

/**
 * Shown when a page throws while it renders (it used to be a blank screen).
 * The error is reported to the tracker (src/lib/ops/errors.ts); the visitor
 * sees what to do next and a reference they can quote, never the error's own
 * text.
 */
export default function PageError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useReportError(error)

  return (
    <Container size="xl">
      <div className="relative overflow-hidden rounded-3xl bg-primary">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_20%_50%,rgba(18,95,151,0.5),transparent_60%)]" />
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_80%_20%,rgba(91,164,17,0.1),transparent_40%)]" />
        <div className="relative z-10 px-4 py-6 text-center sm:py-10 md:px-6 md:py-14 lg:px-8 lg:py-18">
          <TriangleAlert className="mx-auto mb-4 h-10 w-10 text-highlight" aria-hidden="true" />
          <h1 className="text-2xl font-bold text-white sm:text-3xl lg:text-4xl xl:text-5xl">
            Something Went <span className="text-highlight">Wrong</span>
          </h1>
          <p className="mx-auto mt-4 max-w-2xl text-base text-white/80 sm:text-lg">
            This page hit a problem on our side, and we’ve been told about it. Try again, and if it keeps happening call us at{' '}
            <a href="tel:+18009630131" className="font-semibold text-white underline underline-offset-2">
              (800) 963-0131
            </a>
            .
          </p>
          <div className="mt-8 flex flex-col items-center justify-center gap-4 sm:flex-row">
            <button
              type="button"
              onClick={reset}
              className="btn-sheen inline-flex min-h-[44px] items-center justify-center rounded-full bg-gradient-to-b from-accent-light to-accent px-6 py-3 text-base font-semibold text-white shadow-[0_6px_18px_-6px_rgba(91,164,17,0.6)] transition hover:-translate-y-0.5"
            >
              Try Again
            </button>
            <LinkButton href="/" variant="outline-white" size="lg">
              Go to the Home Page
            </LinkButton>
          </div>
          {error.digest && <p className="mt-6 text-xs text-white/50">Reference: {error.digest}</p>}
        </div>
      </div>
    </Container>
  )
}
