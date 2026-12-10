'use client'

import React, { useState, useSyncExternalStore } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { Check, ChevronUp, Lock, PackageX, Truck, UserRound } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { EASE_OUT_EXPO } from '@/components/motion'
import { money, pct } from '@/lib/portal/admin/format'
import { shippingCopy, type PriceResult } from '@/lib/pricing/engine'
import { discountLabel } from '@/lib/pricing/types'
import { AVOID_FEEDBACK, InfoTip } from '@/components/portal/admin/ui'
import { AnimatedUsd } from '../QuoteFlow'
import { useEscape } from '@/components/portal/admin/modal'

/**
 * The staff builder's live price, always in view: a rail beside the
 * questions on wide screens, a bar along the bottom on phones and tablets
 * (tap it for the whole kit). It shows who the quote is for, the total as
 * the buyer will see it (cost and margin only for roles that can open
 * Pricing), the materials, and every step, each one a link back to it.
 */

export interface RailStep {
  key: string
  label: string
  /** The answer so far, in a few words. */
  value: string | null
  done: boolean
  /** Can be opened now (its earlier steps are answered). */
  reachable: boolean
}

export interface RailProps {
  /** The price lock, in a few words: a new one once saved, or (Edit) the one the buyer has. */
  lockNote: string
  customer: { name: string; email: string; company: string } | null
  pricingLabel: string
  result: PriceResult | null
  hours: number
  showCost: boolean
  steps: RailStep[]
  current: string
  onJump: (key: string) => void
}

function Total({ result, size }: { result: PriceResult | null; size: 'lg' | 'sm' }) {
  const priced = Boolean(result?.lines.length)
  if (!priced) return <span className={twMerge('font-extrabold tabular-nums text-adm-faint', size === 'lg' ? 'text-3xl' : 'text-lg')}>$—</span>
  return <AnimatedUsd value={result!.total} className={twMerge('font-black tracking-tight text-adm-ink', size === 'lg' ? 'text-[2.1rem] leading-none' : 'text-xl leading-none')} />
}

function Summary({ customer, pricingLabel, result, hours, showCost, lockNote }: Omit<RailProps, 'steps' | 'current' | 'onJump'>) {
  const priced = Boolean(result?.lines.length)
  const merchandise = result ? result.total - (result.shipping_total ?? 0) : 0
  const margin = showCost && result?.cost_total != null ? merchandise - result.cost_total : null
  return (
    <>
      <div className="flex items-start gap-2.5">
        <span aria-hidden="true" className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-adm-ink/[0.06] text-adm-muted">
          <UserRound className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-semibold text-adm-ink">{customer?.name || 'No customer yet'}</p>
          <p className="truncate text-[11.5px] text-adm-muted">{customer ? [customer.company, customer.email].filter(Boolean).join(' · ') || 'No email yet' : 'Pick or add them first'}</p>
          <p className="mt-1 inline-flex rounded bg-adm-gold/15 px-1.5 py-0.5 text-[10.5px] font-semibold text-adm-gold-text">{pricingLabel}</p>
        </div>
      </div>

      <div className="mt-4 border-t border-adm-line-soft pt-4">
        <p className="flex items-center gap-1 text-[10.5px] font-bold uppercase tracking-[0.16em] text-adm-muted">
          Live price
          <InfoTip
            label="the live price"
            size="xs"
            help={{
              what: 'What the customer will pay, worked out as you answer. It updates with every answer.',
              points: [
                'It uses the same prices and discounts as our website, or the contractor’s own discount.',
                `Once you save or send it, this price is locked for ${hours} hours.`,
                'Tax isn’t included. Shipping shows as it will on the quote.',
                ...(showCost ? ['Cost and margin show only to staff who can open Pricing. Customers never see them.'] : []),
              ],
            }}
          />
        </p>
        <div className="mt-1.5 flex items-end gap-2">
          <Total result={result} size="lg" />
          {priced && result!.discount_total > 0 && (
            <span className="pb-0.5 text-left">
              <span className="block text-[11.5px] font-semibold text-adm-faint line-through tabular-nums">{money(result!.subtotal_full)}</span>
              <span className="inline-block rounded-full bg-accent/15 px-1.5 py-0.5 text-[10.5px] font-bold text-adm-green">{discountLabel(result!.tier_name, result!.discount_pct)}</span>
            </span>
          )}
        </div>
        {priced && (
          <p className="mt-2 flex items-center gap-1.5 text-[11.5px] text-adm-muted">
            <Lock className="h-3.5 w-3.5 text-adm-gold-text" /> {lockNote}
          </p>
        )}
      </div>

      {priced && (
        <ul className="mt-3 divide-y divide-adm-line-soft border-y border-adm-line-soft">
          {result!.lines.map((l, i) => (
            <li key={`${l.variant_id}-${i}`} className="flex items-baseline gap-2 py-1.5 text-[12px]">
              <span className="min-w-0 flex-1 truncate text-adm-text">
                <span className="tabular-nums text-adm-muted">{l.quantity}×</span> {l.product_title} <span className="text-adm-faint">· {l.variant_title}</span>
              </span>
              <span className="shrink-0 tabular-nums text-adm-ink">{money(l.line_total)}</span>
            </li>
          ))}
          <li className="flex items-baseline gap-2 py-1.5 text-[12px]">
            <span className="flex min-w-0 flex-1 items-center gap-1 text-adm-muted">
              <Truck className="h-3.5 w-3.5" /> Shipping
            </span>
            <span className="shrink-0 text-adm-ink">{result!.shipping_total != null && result!.shipping_total > 0 ? money(result!.shipping_total) : shippingCopy(result!)}</span>
          </li>
          {margin != null && merchandise > 0 && (
            <li className="flex items-baseline gap-2 py-1.5 text-[12px]">
              <span className="min-w-0 flex-1 text-adm-muted">Cost · margin</span>
              <span className="shrink-0 tabular-nums text-adm-ink">
                {money(result!.cost_total)} · {pct(margin / merchandise)}
              </span>
            </li>
          )}
        </ul>
      )}
      {priced && result!.unavailable.length > 0 && (
        <p className="mt-2 flex gap-1.5 text-[11.5px] text-adm-warn">
          <PackageX className="mt-0.5 h-3.5 w-3.5 shrink-0" /> No price in the store for {result!.unavailable.join(', ')}: it goes to staff to add.
        </p>
      )}
    </>
  )
}

function Steps({ steps, current, onJump }: Pick<RailProps, 'steps' | 'current' | 'onJump'>) {
  return (
    <ol className="grid gap-0.5">
      {steps.map((s, i) => {
        const on = s.key === current
        return (
          <li key={s.key}>
            <button
              type="button"
              disabled={!s.reachable}
              aria-current={on ? 'step' : undefined}
              onClick={() => onJump(s.key)}
              className={twMerge(
                'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] transition disabled:cursor-not-allowed disabled:opacity-45',
                on ? 'bg-adm-blue-bright/10 text-adm-ink' : 'text-adm-text enabled:hover:bg-adm-ink/[0.04]',
              )}
            >
              <span
                aria-hidden="true"
                className={twMerge(
                  'grid h-5 w-5 shrink-0 place-items-center rounded-full text-[10px] font-bold',
                  s.done ? 'bg-accent text-white' : on ? 'bg-adm-blue-bright text-white' : 'bg-adm-ink/[0.07] text-adm-muted',
                )}
              >
                {s.done ? <Check className="h-3 w-3" strokeWidth={3} /> : i + 1}
              </span>
              <span className={twMerge('shrink-0 font-medium', on && 'font-semibold')}>{s.label}</span>
              <span className="min-w-0 flex-1 truncate text-right text-adm-muted">{s.value}</span>
            </button>
          </li>
        )
      })}
    </ol>
  )
}

/** The rail beside the questions, from the lg breakpoint up. */
export function PriceRail(props: RailProps) {
  return (
    <aside aria-label="Live price and steps" className="adm-glass sticky top-[60px] hidden max-h-[calc(100vh-76px)] overflow-y-auto rounded-2xl p-4 pb-16 lg:block">
      <Summary {...props} />
      <div className="mt-4 border-t border-adm-line-soft pt-3">
        <p className="mb-1.5 flex items-center gap-1 text-[10.5px] font-bold uppercase tracking-[0.16em] text-adm-muted">
          Steps
          <InfoTip label="the steps" size="xs" help="Click any step you’ve reached to go back to it. Your other answers stay as they are." />
        </p>
        <Steps steps={props.steps} current={props.current} onJump={props.onJump} />
      </div>
    </aside>
  )
}

const WIDE = '(min-width: 1024px)'
const subscribeWide = (onChange: () => void) => {
  const mq = window.matchMedia(WIDE)
  mq.addEventListener('change', onChange)
  return () => mq.removeEventListener('change', onChange)
}

/**
 * The bar along the bottom on phones and tablets: the total, and the whole kit and the steps when
 * tapped. Not drawn at all on wide screens (the rail shows it there), so the feedback button only
 * moves up for it where it's on screen.
 */
export function MobilePriceBar(props: RailProps) {
  const wide = useSyncExternalStore(
    subscribeWide,
    () => window.matchMedia(WIDE).matches,
    () => false,
  )
  if (wide) return null
  return <MobileBar {...props} />
}

function MobileBar(props: RailProps) {
  const [open, setOpen] = useState(false)
  const reduce = useReducedMotion()
  useEscape(() => setOpen(false))
  // Moving to another step closes the sheet.
  const [seen, setSeen] = useState(props.current)
  if (seen !== props.current) {
    setSeen(props.current)
    setOpen(false)
  }
  const result = props.result
  const priced = Boolean(result?.lines.length)
  return (
    <div className={twMerge('fixed inset-x-0 bottom-0 z-[45] lg:hidden', AVOID_FEEDBACK)}>
      <AnimatePresence>
        {open && (
          <motion.button
            key="shade"
            type="button"
            aria-label="Close the kit"
            onClick={() => setOpen(false)}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 -z-10 bg-black/40"
          />
        )}
      </AnimatePresence>
      <div className="adm-glass mx-auto max-w-3xl rounded-t-2xl border-b-0 shadow-[0_-18px_40px_-20px_rgb(0_0_0/0.5)]">
        <AnimatePresence initial={false}>
          {open && (
            <motion.div
              key="sheet"
              id="quote-kit-sheet"
              initial={reduce ? { opacity: 0 } : { height: 0, opacity: 0 }}
              animate={reduce ? { opacity: 1 } : { height: 'auto', opacity: 1 }}
              exit={reduce ? { opacity: 0 } : { height: 0, opacity: 0 }}
              transition={{ duration: 0.35, ease: EASE_OUT_EXPO }}
              className="overflow-hidden"
            >
              <div className="max-h-[62vh] overflow-y-auto px-4 pb-2 pt-4">
                <Summary {...props} />
                <div className="mt-4 border-t border-adm-line-soft pt-3">
                  <Steps steps={props.steps} current={props.current} onJump={props.onJump} />
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
        <button
          type="button"
          aria-expanded={open}
          aria-controls="quote-kit-sheet"
          onClick={() => setOpen((v) => !v)}
          className="flex w-full items-center gap-3 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] text-left"
        >
          <span className="min-w-0 flex-1">
            <span className="block text-[10.5px] font-bold uppercase tracking-[0.16em] text-adm-muted">{priced ? `Live price · ${result!.lines.length} item${result!.lines.length === 1 ? '' : 's'}` : 'Live price'}</span>
            <span className="block truncate text-[12px] text-adm-muted">{props.customer?.name || 'No customer yet'}</span>
          </span>
          <Total result={result} size="sm" />
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-adm-ink/[0.06] text-adm-muted">
            <ChevronUp className={twMerge('h-4 w-4 transition', open && 'rotate-180')} />
          </span>
          <span className="sr-only">{open ? 'Hide the kit' : 'Show the kit and steps'}</span>
        </button>
      </div>
    </div>
  )
}
