'use client'

import React from 'react'
import Link from 'next/link'
import { AnimatePresence, motion } from 'framer-motion'
import { ArrowRight, CircleCheck, CircleDashed, CircleDot, Loader2, RotateCcw, Save } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { InfoTip, type Help } from '@/components/contractor/InfoTip'
import { portalButton } from '@/components/portal/portal-styles'
import { usd } from '@/lib/pricing/types'
import type { SavedQuote } from '@/lib/quotes/portal-actions'

/**
 * The quote builder's save box, at the foot of the live proposal: it says
 * whether the quote is saved ("Not saved yet", "Saved", "Unsaved changes"),
 * with the one button that fits (Save quote, Open quote, Save changes), and
 * Discard changes or Cancel. Drawn on the white proposal sheet, so it uses
 * the sheet's colors. (Delete quote sits under the sheet, in the portal's
 * colors, which its dialog takes on.)
 */

export type SaveState = 'new' | 'saved' | 'changed'

const STATE: Record<SaveState, { icon: typeof CircleCheck; ring: string; dot: string }> = {
  new: { icon: CircleDashed, ring: 'bg-slate-50 ring-slate-200', dot: 'bg-slate-100 text-slate-400' },
  saved: { icon: CircleCheck, ring: 'bg-[#f0f9e8] ring-[#cfe9b4]', dot: 'bg-[#dff2c9] text-[#3f7d0c]' },
  changed: { icon: CircleDot, ring: 'bg-amber-50 ring-amber-200', dot: 'bg-amber-100 text-amber-600' },
}

/** The "?" on the white sheet: quiet slate, the sheet's green when open (the portal's yellow is hard to see on white). */
const SHEET_TIP = '-my-1.5 text-slate-400 hover:text-[#3F7F0C] aria-expanded:text-[#3F7F0C]'

const when = (iso: string) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

export function QuoteSavePanel({
  state,
  saved,
  canSave,
  pending,
  checkoutOpen,
  offerHours,
  error,
  notice,
  cancelHref,
  onSave,
  onDiscard,
  onLeave,
  practice = false,
}: {
  state: SaveState
  saved: SavedQuote | null
  /** The roof is answered and priced. */
  canSave: boolean
  pending: boolean
  /** The saved quote has a Shopify checkout open (saving changes closes it). */
  checkoutOpen: boolean
  offerHours: number
  error: string | null
  notice: string | null
  cancelHref: string
  onSave: () => void
  onDiscard: () => void
  /** Asks before leaving with unsaved work (prevents the click when they stay). */
  onLeave: (e: React.MouseEvent) => void
  /** Getting started's practice kit: saving keeps it as practice, not in All quotes. */
  practice?: boolean
}) {
  const s = STATE[state]
  const Icon = s.icon
  const title = state === 'new' ? 'Not saved yet' : state === 'changed' ? 'Unsaved changes' : `Saved · ${saved?.number}`
  const sub =
    state === 'new' && practice ? (
      'Practice: Save quote keeps this kit for your practice order. It doesn’t go into All quotes.'
    ) : state === 'new' ? (
      'Save it to keep your work. Saved quotes stay in All quotes, where you can come back to change, order or delete them.'
    ) : state === 'changed' ? (
      <>
        Saving prices it again at today’s prices as revision {(saved?.revision ?? 0) + 1}, with a new {offerHours}-hour hold.{checkoutOpen ? ' Its open checkout closes; open it again from the quote.' : ''}
      </>
    ) : (
      <>
        Revision {saved?.revision} · {usd(saved?.total ?? 0)} · price held until <span suppressHydrationWarning>{saved ? when(saved.expiresAt) : ''}</span>. Change anything above and save again.
      </>
    )
  const help: Help =
    state === 'new' && practice
      ? {
          what: 'Practice: Save quote keeps this kit as your practice and takes you to the practice order.',
          points: ['It isn’t a real quote: it doesn’t go into All quotes, and nothing is ordered or sent.', 'On a real quote, Save quote keeps it in All quotes and holds the price.'],
        }
      : state === 'new'
      ? {
          what: `Save quote keeps this quote in All quotes and holds this price for ${offerHours} hours.`,
          points: ['Saving doesn’t order anything or contact your customer.', 'Then open the quote to order the materials or make your customer’s proposal.'],
        }
      : state === 'changed'
        ? {
            what: `Save changes prices the quote again at today’s prices, as revision ${(saved?.revision ?? 0) + 1}, held for ${offerHours} hours.`,
            points: [
              'Discard changes puts back what was saved.',
              ...(checkoutOpen ? ['Its open checkout closes, so the old payment link stops working.'] : []),
            ],
          }
        : {
            what: 'This quote is saved and its price is held.',
            points: ['Open quote to order the materials or make your customer’s proposal.', 'Change anything here and save again for a new revision at today’s prices.'],
          }

  return (
    <div className="space-y-3">
      <motion.div key={state} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }} role="status" aria-live="polite" className={twMerge('flex items-start gap-3 rounded-2xl px-4 py-3 ring-1', s.ring)}>
        <span className={twMerge('grid h-8 w-8 shrink-0 place-items-center rounded-full', s.dot)}>
          <Icon className="h-4 w-4" />
        </span>
        <span className="min-w-0">
          <span className="flex items-center gap-0.5 text-sm font-semibold text-[#0F1A26]">
            {title}
            <InfoTip label={state === 'new' ? 'Not saved yet' : state === 'changed' ? 'Unsaved changes' : 'Saved'} help={help} size="xs" className={SHEET_TIP} />
          </span>
          <span className="mt-0.5 block text-xs leading-relaxed text-slate-500">{sub}</span>
        </span>
      </motion.div>

      {state === 'saved' && saved ? (
        <Link href={`/portal/quotes/${saved.id}/`} className={twMerge(portalButton, 'w-full py-3.5 text-base')}>
          Open quote <ArrowRight className="h-4 w-4" />
        </Link>
      ) : (
        <button type="button" className={twMerge(portalButton, 'w-full py-3.5 text-base')} disabled={pending || !canSave} onClick={onSave}>
          {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} {pending ? 'Saving…' : state === 'changed' ? 'Save changes' : 'Save quote'}
        </button>
      )}
      {!canSave && state !== 'saved' && !pending && <p className="text-center text-xs text-slate-400">Answer the roof questions to see the price, then save.</p>}

      <AnimatePresence>
        {error && (
          <motion.p initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm font-medium text-red-700 ring-1 ring-red-200">
            {error}
          </motion.p>
        )}
        {notice && !error && (
          <motion.p initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="rounded-xl bg-[#f0f9e8] px-3 py-2 text-sm font-medium text-[#2f5f09] ring-1 ring-[#cfe9b4]">
            {notice}
          </motion.p>
        )}
      </AnimatePresence>

      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
        {state === 'changed' && (
          <button type="button" onClick={onDiscard} disabled={pending} className="inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-xs font-semibold text-slate-500 transition hover:text-slate-800">
            <RotateCcw className="h-3.5 w-3.5" /> Discard changes
          </button>
        )}
        {!saved && (
          <Link href={cancelHref} onClick={onLeave} className="px-2 py-1 text-xs font-semibold text-slate-400 transition hover:text-slate-700">
            Cancel
          </Link>
        )}
      </div>
    </div>
  )
}
