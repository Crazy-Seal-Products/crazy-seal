'use client'

import React, { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { CircleCheck, CircleAlert, Info, Loader2, RefreshCw, ShoppingCart } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { InfoTip, type Help } from '@/components/contractor/InfoTip'
import { portalButton, portalGhostButton, portalInput } from '@/components/portal/portal-styles'
import { MISSING_LABEL, usd, type Handoff, type MissingKey, type ShipTo } from '@/lib/pricing/types'
import { placePortalOrder, refreshPortalQuote, savePortalQuoteInfo } from '@/lib/quotes/portal-actions'
import type { QuoteStatus } from '@/lib/quotes/types'

/**
 * Ordering from a quote in the contractor portal: fill in what's missing,
 * then "Place order" (the Shopify checkout for the
 * quote, or for a contractor on terms, an order Crazy Seal invoices). Once
 * the price is no longer held, "Refresh my price" prices it again. Only roles
 * with orders.create (owner, admin, operations) can order.
 */

const BIG = twMerge(portalButton, 'w-full py-3 text-[15px]')

/** A big button with its "?" beside it (never inside it). */
function WithTip({ label, help, children }: { label: string; help: Help; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-1">
      {children}
      <InfoTip label={label} help={help} />
    </div>
  )
}

const REFRESH_HELP: Help = {
  what: 'The time Crazy Seal held this price is over. This prices the same materials again at today’s prices.',
  points: ['The new price may be higher or lower.', 'The new price is held for a set time again.', 'Nothing is ordered until you place the order.'],
}

const UNLOCKED_HELP: Help = {
  what: 'This quote was priced while one of your contractor discounts was waiting for Qualified. That discount applies now.',
  points: [
    'Refresh prices the same materials again at today’s prices, with your discount, and holds the new price again.',
    'You only see this when the new price is lower than the one held now.',
    'Nothing is ordered until you place the order.',
  ],
}

const CARD_ORDER_HELP: Help = {
  what: 'Takes you to Crazy Seal’s secure payment page for this quote, at the prices shown. Nothing is bought until you pay there.',
  points: [
    'Once it’s paid, this quote shows Ordered and the order is in Orders.',
    'If the quote is on a project, the order goes on that project too.',
    'If the quote is changed or priced again before you pay, this payment link stops working.',
  ],
}

const CHECKOUT_HELP: Help = {
  what: 'Checkout is already open for this quote. This takes you back to its payment page to finish paying.',
  points: ['Once it’s paid, this quote shows Ordered and the order is in Orders.'],
}

const TERMS_ORDER_HELP: Help = {
  what: 'Sends this order to Crazy Seal. You don’t pay online: Crazy Seal checks the order and sends you a bill (invoice).',
  points: ['After this, you can’t change or delete the quote here. To change it, ask Crazy Curtis to send the change to the Crazy Seal team.'],
}

/** A quiet note in the side panel. */
function Note({ children, tone = 'muted' }: { children: React.ReactNode; tone?: 'muted' | 'good' }) {
  return (
    <p
      className={twMerge(
        'flex gap-2.5 rounded-2xl px-4 py-3 text-sm leading-relaxed ring-1',
        tone === 'good'
          ? 'bg-[color-mix(in_oklab,var(--p-primary)_14%,transparent)] font-semibold text-[var(--p-ink)] ring-[color-mix(in_oklab,var(--p-primary)_35%,transparent)] shadow-[0_12px_30px_-18px_var(--p-primary)]'
          : 'bg-white/[0.04] text-[var(--p-muted)] ring-white/[0.07]',
      )}
    >
      {tone === 'good' ? <CircleCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--p-primary)]" /> : <Info className="mt-0.5 h-4 w-4 shrink-0 text-[var(--p-accent)]" />}
      <span>{children}</span>
    </p>
  )
}

const HANDOFF_COPY: Partial<Record<Handoff, string>> = {
  freight: 'This order ships freight. Crazy Seal will quote the freight and send the invoice.',
  no_access: 'Crazy Seal is finishing this checkout and will send the invoice.',
  specialist: 'A Crazy Seal specialist has this quote and will be in touch.',
}

export function PortalQuoteActions({
  quoteId,
  status,
  missing,
  handoff,
  expired,
  terms,
  canOrder,
  canEdit,
  phone,
  shipTo,
  invoiceUrl,
  orderRequestedAt,
  unlocked = false,
  refreshTo = null,
}: {
  quoteId: string
  status: QuoteStatus
  missing: MissingKey[]
  handoff: Handoff | null
  expired: boolean
  terms: boolean
  canOrder: boolean
  canEdit: boolean
  phone: string | null
  shipTo: ShipTo | null
  invoiceUrl: string | null
  /** When a contractor on terms already asked Crazy Seal to invoice this quote. */
  orderRequestedAt: string | null
  /** Priced while a discount waited for Qualified, and it applies now (Qualified, or they keep their discounts): a refresh adds it (lockedSincePriced). */
  unlocked?: boolean
  /** What the early refresh would price it at now (lower than the held price). */
  refreshTo?: number | null
}) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [info, setInfo] = useState({ phone: phone ?? '', street: shipTo?.street ?? '', city: shipTo?.city ?? '', state: shipTo?.state ?? '', zip: shipTo?.zip ?? '' })

  function run(key: string, fn: () => Promise<{ ok: true; message?: string; url?: string } | { ok: false; error: string }>) {
    setBusy(key)
    setError(null)
    setNotice(null)
    start(async () => {
      const r = await fn()
      setBusy(null)
      if (!r.ok) {
        setError(r.error)
        router.refresh()
        return
      }
      if (r.url) {
        window.location.assign(r.url)
        return
      }
      if (r.message) setNotice(r.message)
      router.refresh()
    })
  }

  if (status === 'ordered') return <Note tone="good">Ordered. The order is on the project and in Orders.</Note>
  if (status === 'lost' || status === 'cancelled') return <Note>This quote is closed. Make a new one for today’s prices.</Note>

  let main: React.ReactNode
  if (expired) {
    main = canEdit ? (
      <WithTip label="Refresh my price" help={REFRESH_HELP}>
        <button type="button" className={BIG} disabled={pending} onClick={() => run('refresh', () => refreshPortalQuote(quoteId))}>
          {busy === 'refresh' ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} Refresh my price
        </button>
      </WithTip>
    ) : (
      <Note>This price is no longer held. Ask whoever made the quote to refresh it.</Note>
    )
  } else if (missing.length) {
    main = canEdit ? (
      <form
        className="space-y-2.5 rounded-2xl bg-[color-mix(in_oklab,var(--p-accent)_8%,transparent)] p-4 ring-1 ring-[color-mix(in_oklab,var(--p-accent)_28%,transparent)]"
        onSubmit={(e) => {
          e.preventDefault()
          run('info', () =>
            savePortalQuoteInfo(quoteId, {
              ...(missing.includes('phone') ? { phone: info.phone } : {}),
              ...(missing.includes('ship_to') ? { shipTo: { street: info.street, city: info.city, state: info.state, zip: info.zip } } : {}),
            }),
          )
        }}
      >
        <p className="flex items-start gap-2 text-sm font-semibold text-[var(--p-ink)]">
          <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-[var(--p-accent)]" />
          <span className="min-w-0 flex-1">Before ordering, add the {missing.map((m) => MISSING_LABEL[m].toLowerCase()).join(' and ')}.</span>
          <InfoTip
            label="Before ordering"
            size="xs"
            className="-my-1"
            help="Crazy Seal needs this to deliver a bigger order. Saving it doesn’t change the price."
          />
        </p>
        {missing.includes('phone') && <input required type="tel" className={portalInput} placeholder="Phone for delivery" value={info.phone} onChange={(e) => setInfo({ ...info, phone: e.target.value })} />}
        {missing.includes('ship_to') && (
          // An @container: this sits in the quote page's side column on wide screens, so the
          // fields go by the room the form has, not the screen width.
          <div className="@container">
            <div className="grid grid-cols-6 gap-2">
              <input required className={`${portalInput} col-span-6`} placeholder="Street address" value={info.street} onChange={(e) => setInfo({ ...info, street: e.target.value })} />
              <input required className={`${portalInput} col-span-6 @sm:col-span-3`} placeholder="City" value={info.city} onChange={(e) => setInfo({ ...info, city: e.target.value })} />
              <input required className={`${portalInput} col-span-2 px-2 text-center @sm:col-span-1`} placeholder="ST" maxLength={2} value={info.state} onChange={(e) => setInfo({ ...info, state: e.target.value.toUpperCase() })} />
              <input required className={`${portalInput} col-span-4 @sm:col-span-2`} placeholder="ZIP" value={info.zip} onChange={(e) => setInfo({ ...info, zip: e.target.value })} />
            </div>
          </div>
        )}
        <button type="submit" className={twMerge(portalGhostButton, 'w-full')} disabled={pending}>
          {busy === 'info' && <Loader2 className="h-4 w-4 animate-spin" />} Save
        </button>
      </form>
    ) : (
      <Note>This quote still needs the {missing.map((m) => MISSING_LABEL[m].toLowerCase()).join(' and ')}.</Note>
    )
  } else if (!canOrder) {
    main = <Note>Your owner, an admin or someone allowed to order can place the order.</Note>
  } else if (terms && orderRequestedAt) {
    main = (
      <Note tone="good">
        Order sent to Crazy Seal on {new Date(orderRequestedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}. They’ll confirm it and invoice you.
      </Note>
    )
  } else if (terms) {
    main = (
      <div className="space-y-2.5">
        <WithTip label="Place order" help={TERMS_ORDER_HELP}>
          <button type="button" className={BIG} disabled={pending} onClick={() => run('order', () => placePortalOrder(quoteId))}>
            {busy === 'order' ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShoppingCart className="h-4 w-4" />} Place order
          </button>
        </WithTip>
        <p className="text-center text-xs text-[var(--p-muted)]">Crazy Seal will invoice you.</p>
      </div>
    )
  } else if (handoff && HANDOFF_COPY[handoff]) {
    main = <Note>{HANDOFF_COPY[handoff]}</Note>
  } else {
    main = (
      <div className="space-y-2.5">
        <WithTip label={status === 'checkout' ? 'Continue to checkout' : 'Place order'} help={status === 'checkout' ? CHECKOUT_HELP : CARD_ORDER_HELP}>
          <button type="button" className={BIG} disabled={pending} onClick={() => run('order', () => placePortalOrder(quoteId))}>
            {busy === 'order' ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShoppingCart className="h-4 w-4" />} {status === 'checkout' ? 'Continue to checkout' : 'Place order'}
          </button>
        </WithTip>
        {status === 'checkout' && invoiceUrl && <p className="text-center text-xs text-[var(--p-muted)]">Checkout is open for this revision.</p>}
      </div>
    )
  }

  return (
    <div className="space-y-2.5">
      {unlocked && !expired && canEdit && (status === 'open' || status === 'checkout') && (
        <div className="space-y-2">
          <Note tone="good">
            Your contractor discount applies now. Refresh this quote to add it{refreshTo != null ? `: ${usd(refreshTo)} at today’s prices` : ''}. The new price is held again.
          </Note>
          <WithTip label="Refresh my price" help={UNLOCKED_HELP}>
            <button type="button" className={BIG} disabled={pending} onClick={() => run('refresh', () => refreshPortalQuote(quoteId))}>
              {busy === 'refresh' ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} Refresh my price
            </button>
          </WithTip>
        </div>
      )}
      {main}
      {error && (
        <p role="alert" className="rounded-xl bg-red-500/10 px-3 py-2 text-sm font-medium text-red-200 ring-1 ring-red-400/30">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="rounded-xl bg-[color-mix(in_oklab,var(--p-primary)_12%,transparent)] px-3 py-2 text-sm font-medium text-[var(--p-ink)] ring-1 ring-[color-mix(in_oklab,var(--p-primary)_30%,transparent)]">
          {notice}
        </p>
      )}
    </div>
  )
}
