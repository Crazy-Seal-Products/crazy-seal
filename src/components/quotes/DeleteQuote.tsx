'use client'

import React, { useCallback, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2, Trash2 } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { Modal } from '@/components/contractor/projects/kit'
import { portalGhostButton } from '@/components/portal/portal-styles'
import { usd } from '@/lib/pricing/types'
import { deletePortalQuote } from '@/lib/quotes/portal-actions'

/**
 * "Delete quote" in the contractor portal: a trash button (the All quotes
 * list), a quiet text button (the quote page and the builder) or a ghost
 * button, each asking first in a dialog that names the quote. On the quote's
 * own pages a delete goes back to All quotes; on the list it refreshes. The
 * server refuses an ordered quote, or one already sent to Crazy Seal to
 * invoice, and says why in the dialog.
 */

const DANGER =
  'inline-flex items-center justify-center gap-2 rounded-full bg-[#d92d20] px-4 py-2.5 text-sm font-semibold text-[#fff] shadow-[0_10px_30px_-12px_rgba(217,45,32,0.8)] transition duration-300 hover:-translate-y-0.5 hover:bg-[#e5483b] active:translate-y-0 disabled:opacity-50 disabled:hover:translate-y-0'

export function DeleteQuoteButton({
  quoteId,
  number,
  summary,
  total,
  variant = 'text',
  goToList = true,
  className,
}: {
  quoteId: string
  number: string
  /** The roof, as on the list ("RV · 32 ft · White"). */
  summary?: string
  total?: number
  variant?: 'text' | 'icon' | 'ghost'
  /** After deleting, go to All quotes (from the quote's own pages) rather than refresh. */
  goToList?: boolean
  className?: string
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  const close = useCallback(() => {
    if (pending) return
    setOpen(false)
    setError(null)
  }, [pending])

  function confirm() {
    setError(null)
    start(async () => {
      const r = await deletePortalQuote(quoteId)
      if (!r.ok) {
        setError(r.error)
        router.refresh()
        return
      }
      setOpen(false)
      if (goToList) router.push('/portal/quotes/')
      router.refresh()
    })
  }

  const trigger =
    variant === 'icon' ? (
      <button
        type="button"
        aria-label={`Delete quote ${number}`}
        title="Delete quote"
        onClick={() => setOpen(true)}
        className={twMerge(
          'grid h-8 w-8 place-items-center rounded-full text-[var(--p-muted)] transition duration-200 hover:bg-[rgba(217,45,32,0.12)] hover:text-[#e5483b] focus-visible:bg-[rgba(217,45,32,0.12)] focus-visible:text-[#e5483b]',
          className,
        )}
      >
        <Trash2 className="h-4 w-4" />
      </button>
    ) : variant === 'ghost' ? (
      <button type="button" onClick={() => setOpen(true)} className={twMerge(portalGhostButton, 'hover:text-[#e5483b]', className)}>
        <Trash2 className="h-4 w-4" /> Delete quote
      </button>
    ) : (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={twMerge('inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-xs font-semibold text-[var(--p-muted)] transition hover:text-[#e5483b]', className)}
      >
        <Trash2 className="h-3.5 w-3.5" /> Delete quote
      </button>
    )

  return (
    // Clicks in the dialog (rendered at the end of <body>) still bubble through React to here: they
    // stop, so a list row under it doesn't open the quote.
    <span className="contents" onClick={(e) => e.stopPropagation()}>
      {trigger}
      <Modal title={`Delete quote ${number}?`} open={open} onClose={close}>
        {(summary || total != null) && (
          <p className="rounded-2xl border border-[var(--p-line)] px-4 py-3 text-sm text-[var(--p-ink)]">
            <span className="font-mono text-xs font-semibold">{number}</span>
            {summary && <span className="mt-0.5 block text-[var(--p-muted)]">{summary}</span>}
            {total != null && <span className="mt-1 block font-semibold tabular-nums">{usd(total)}</span>}
          </p>
        )}
        <p className="mt-4 text-sm leading-relaxed text-[var(--p-muted)]">
          It comes off All quotes for your whole team, with its customer proposal and history. An open checkout for it is closed, so its invoice link stops working. This can’t be undone.
        </p>
        {error && (
          <p role="alert" className="mt-4 rounded-xl bg-[rgba(217,45,32,0.12)] px-3 py-2 text-sm font-medium text-[#e5483b] ring-1 ring-[rgba(217,45,32,0.3)]">
            {error}
          </p>
        )}
        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" className={portalGhostButton} onClick={close} disabled={pending}>
            Keep it
          </button>
          <button type="button" className={DANGER} onClick={confirm} disabled={pending}>
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />} {pending ? 'Deleting…' : 'Delete quote'}
          </button>
        </div>
      </Modal>
    </span>
  )
}
