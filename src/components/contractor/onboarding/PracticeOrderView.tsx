'use client'

import { useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowRight, Boxes, Check, Loader2, Pencil, ShoppingCart } from 'lucide-react'
import { InfoTip, Panel, PanelTitle, type Help } from '@/components/portal/ui'
import { portalButton, portalGhostButton } from '@/components/portal/portal-styles'
import { ProposalSheet } from '@/components/quotes/ProposalSheet'
import { portalDiscountName } from '@/components/quotes/portal-quote-rows'
import { placePracticeOrder } from '@/lib/onboarding/actions'
import type { PracticeKit, PracticeOrder } from '@/lib/onboarding/practice'
import { GET_STARTED } from '@/lib/onboarding/steps'
import type { PublicQuoteLine } from '@/lib/pricing/types'

const ORDER_HELP: Help = {
  what: 'On a real quote, Place order opens Crazy Seal’s secure payment page for it, at the prices shown. Nothing is bought until you pay there.',
  points: [
    'Here it’s practice: nothing opens, nothing is charged and nothing ships.',
    'On a real quote you can change it first: open it from your saved quotes (Quote builder in the menu), change it, save, then order.',
  ],
}

const AFTER_HELP: Help = {
  what: 'What happens after you pay for a real order.',
  points: [
    'The quote shows Ordered, and the order is in Orders with its status.',
    'When it ships, its tracking numbers show in Orders. Tap one to follow it.',
    'A big order can arrive in more than one box, on different days. That’s normal.',
    'When the job is done, register its warranty for that order.',
  ],
}

/**
 * Getting started's practice order: the practice quote as its material
 * proposal, Change it (back to the builder), and Place practice order, which
 * records the step and nothing else. Then what happens with a real order, and
 * on to the practice warranty.
 */
export function PracticeOrderView({
  kit,
  order,
  contractorName,
  canOrder,
  canQuote,
  viewAs,
  held = false,
  whoCan = [],
}: {
  kit: PracticeKit
  order: PracticeOrder | null
  contractorName: string
  canOrder: boolean
  /** Their role can build quotes (Change it opens the builder). */
  canQuote: boolean
  viewAs: boolean
  /** Held at Get started (a new contractor): the rest of the portal (Orders) isn't open yet. */
  held?: boolean
  /** When they can't order: who on their team can. */
  whoCan?: string[]
}) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [error, setError] = useState<string | null>(null)

  const lines: PublicQuoteLine[] = kit.lines.map((l, i) => ({
    variant_id: `practice-${i}`,
    product_handle: '',
    product_title: l.title,
    variant_title: l.size,
    image: l.image,
    quantity: l.quantity,
    unit_full: l.unitFull,
    unit_price: l.unitPrice,
    line_total: l.lineTotal,
    detail: l.detail,
  }))
  const totals = {
    subtotal_full: kit.subtotalFull,
    discount_pct: kit.discountPct,
    discount_total: kit.discountTotal,
    tier_name: portalDiscountName(kit.discountName),
    shipping: kit.shipping,
    shipping_total: kit.shippingTotal,
    total: kit.total,
  }

  function place() {
    setError(null)
    start(async () => {
      const r = await placePracticeOrder()
      if (!r.ok) return setError(r.error)
      router.refresh()
    })
  }

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
      <ProposalSheet brandName={contractorName} preparedFor="Practice quote" subtitle={kit.summary} meta={[order ? `Practice order ${order.number}` : 'Practice quote']} lines={lines} totals={totals} />

      <div className="grid min-w-0 gap-5">
        {order ? (
          <Panel>
            <PanelTitle help={AFTER_HELP} helpLabel="After you order">
              <span className="inline-flex items-center gap-2">
                <Check className="h-5 w-5 text-emerald-300" /> Practice order {order.number} placed
              </span>
            </PanelTitle>
            <ul className="space-y-2 text-sm text-[var(--p-muted)]">
              <li>With a real order, the quote shows Ordered and the order shows in Orders with its status.</li>
              <li>When it ships, its tracking numbers show in Orders.</li>
              <li className="flex items-start gap-2 font-semibold text-[var(--p-ink)]">
                <Boxes className="mt-0.5 h-4 w-4 shrink-0 text-[var(--p-accent)]" /> A big order can arrive in more than one box, on different days.
              </li>
              <li>When the job is done, you register its warranty for that order. That’s the next step.</li>
            </ul>
            <div className="mt-5 flex flex-wrap gap-2">
              <Link href={`${GET_STARTED}warranty/`} className={portalButton}>
                Next: register the warranty <ArrowRight className="h-4 w-4" />
              </Link>
              {!held && (
                <Link href="/portal/orders/" className={portalGhostButton}>
                  See Orders
                </Link>
              )}
            </div>
          </Panel>
        ) : (
          <Panel>
            <PanelTitle help={ORDER_HELP} helpLabel="Order the materials">
              Order the materials
            </PanelTitle>
            <p className="text-sm text-[var(--p-muted)]">
              This is your practice quote. Want something different? Change it first. When it looks right, place the order.
            </p>
            {error && (
              <p role="alert" className="mt-3 rounded-xl bg-red-500/10 px-3 py-2 text-sm text-red-200 ring-1 ring-red-400/30">
                {error}
              </p>
            )}
            {viewAs && <p className="mt-3 text-xs text-[var(--p-muted)]">You’re viewing as this contractor: they place the practice order themselves.</p>}
            {!canOrder && !viewAs && (
              <p className="mt-3 text-xs text-[var(--p-muted)]">Your access can’t place orders. Ask {whoCan.length ? whoCan.join(' or ') : 'your company’s owner or an admin'} to do this step.</p>
            )}
            <div className="mt-5 flex flex-wrap items-center gap-2">
              {canQuote && (
                <Link href={`${GET_STARTED}quote/`} className={portalGhostButton}>
                  <Pencil className="h-4 w-4" /> Change it
                </Link>
              )}
              {canOrder && !viewAs && (
                <span className="inline-flex items-center gap-1">
                  <button type="button" onClick={place} disabled={pending} className={portalButton}>
                    {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShoppingCart className="h-4 w-4" />} Place practice order
                  </button>
                  <InfoTip label="Place practice order" help={ORDER_HELP} />
                </span>
              )}
            </div>
          </Panel>
        )}
      </div>
    </div>
  )
}
