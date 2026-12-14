'use client'

import React, { useActionState, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2, Trash2 } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { ActionButton, type ActionResult } from '@/components/portal/admin/controls'
import { Modal } from '@/components/portal/admin/modal'
import { BUTTON, inputCls, labelCls, textareaCls } from '@/components/portal/admin/styles'
import { InfoTip, type Help } from '@/components/portal/admin/ui'
import {
  addQuoteNote,
  cancelQuote,
  clearQuoteOverride,
  closeOldCheckout,
  createQuoteCheckout,
  deleteQuoteAsStaff,
  linkQuoteOrder,
  markQuoteLost,
  overrideQuotePrice,
  reopenQuote,
  repriceQuoteAsStaff,
} from '@/lib/quotes/admin-actions'
import type { PriceOverride, QuoteStatus } from '@/lib/quotes/types'

/** Staff controls on a quote (Admin > Quotes > a quote). Each calls a server action in lib/quotes/admin-actions. */

function Result({ r }: { r: ActionResult | null }) {
  if (!r) return null
  return <span className={twMerge('text-[11.5px]', r.ok ? 'text-adm-green' : 'text-adm-red')}>{r.ok ? r.message ?? 'Done' : r.error}</span>
}

function useRun() {
  const [pending, start] = useTransition()
  const [result, setResult] = useState<ActionResult | null>(null)
  const run = (fn: () => Promise<ActionResult>) => {
    setResult(null)
    start(async () => setResult(await fn()))
  }
  return { pending, result, run }
}

export function OverrideForm({ id, current, disabled }: { id: string; current: PriceOverride | null; disabled: boolean }) {
  const [v, setV] = useState({ discountPct: current?.discountPct != null ? String(current.discountPct) : '', freight: current?.freight != null ? String(current.freight) : '', reason: '' })
  const { pending, result, run } = useRun()
  return (
    <form
      className="grid gap-2 p-3"
      onSubmit={(e) => {
        e.preventDefault()
        run(() => overrideQuotePrice(id, v))
      }}
    >
      <div className="grid grid-cols-2 gap-2">
        <label className={labelCls}>
          <span>Discount % (replaces every other discount)</span>
          <input className={inputCls} inputMode="decimal" disabled={disabled} value={v.discountPct} onChange={(e) => setV({ ...v, discountPct: e.target.value })} placeholder="Best discount" />
        </label>
        <label className={labelCls}>
          <span>Freight $</span>
          <input className={inputCls} inputMode="decimal" disabled={disabled} value={v.freight} onChange={(e) => setV({ ...v, freight: e.target.value })} placeholder="None" />
        </label>
      </div>
      <label className={labelCls}>
        <span>Reason (staff only)</span>
        <input className={inputCls} disabled={disabled} value={v.reason} onChange={(e) => setV({ ...v, reason: e.target.value })} placeholder="e.g. matched a competitor’s price" />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" disabled={pending || disabled} className={BUTTON.gold}>
          {pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Override and reprice
        </button>
        {current && !disabled && (
          <button type="button" disabled={pending} className={BUTTON.default} onClick={() => run(() => clearQuoteOverride(id))}>
            Remove override
          </button>
        )}
        <Result r={result} />
      </div>
    </form>
  )
}

function ReasonAction({
  label,
  placeholder,
  tone,
  action,
  required,
  help,
}: {
  label: string
  placeholder: string
  tone: 'default' | 'danger'
  action: (reason: string) => Promise<ActionResult>
  required?: boolean
  /** What the button does, behind a "?" beside it. */
  help?: Help
}) {
  const [reason, setReason] = useState('')
  const { pending, result, run } = useRun()
  return (
    <div className="flex flex-wrap items-center gap-2">
      <input className={twMerge(inputCls, 'min-w-[10rem] flex-1')} placeholder={placeholder} value={reason} onChange={(e) => setReason(e.target.value)} />
      <button type="button" disabled={pending || (required && !reason.trim())} className={BUTTON[tone]} onClick={() => run(() => action(reason))}>
        {pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
        {label}
      </button>
      {help && <InfoTip label={label} help={help} />}
      <Result r={result} />
    </div>
  )
}

export function QuoteStaffActions({
  id,
  status,
  hasOrder,
  handoff,
  stuckDraft,
}: {
  id: string
  status: QuoteStatus
  hasOrder: boolean
  handoff: string | null
  /** A Shopify draft the quote still points at that couldn't be closed (it may still be payable). */
  stuckDraft?: string | null
}) {
  const active = status === 'open' || status === 'checkout'
  const [order, setOrder] = useState('')
  const { pending, result, run } = useRun()
  return (
    <div className="grid gap-3 p-3">
      {stuckDraft && (
        <div className="grid gap-2 rounded-lg bg-adm-gold/10 p-3 text-[13px] ring-1 ring-adm-gold/30">
          <p>
            An old Shopify checkout (draft {stuckDraft.replace(/^gid:\/\/shopify\/DraftOrder\//, '#')}) couldn’t be closed, so it may still be payable. Its link is no longer
            handed out. Delete it in Shopify if this keeps failing, then close it here.
          </p>
          <div className="flex items-center gap-1">
            <ActionButton action={closeOldCheckout.bind(null, id)} tone="gold">
              Close old checkout
            </ActionButton>
            <InfoTip
              label="Close old checkout"
              help="Tries again to delete the old Shopify checkout, so nobody can pay that old price. If the buyer already paid it, the quote turns Ordered instead."
            />
          </div>
        </div>
      )}
      {active && (
        <div className="flex flex-wrap gap-2">
          <ActionButton action={createQuoteCheckout.bind(null, id)} tone={handoff ? 'gold' : 'default'} confirm={handoff ? 'Open a Shopify checkout for this handed-off quote?' : undefined}>
            Create checkout
          </ActionButton>
          <ActionButton action={repriceQuoteAsStaff.bind(null, id)} confirm="Reprice from today’s price list, costs and discounts? This makes a new revision with a new live offer.">
            Reprice
          </ActionButton>
          <InfoTip
            label="these buttons"
            className="self-center"
            help={{
              what: 'What each button does.',
              points: [
                'Create checkout: makes a Shopify link where the buyer can pay this price. It shows in the Checkout row above. It doesn’t email the buyer: use Send or Resend at the top for that.',
                'When they pay through it, they get our order confirmation with the tracking and warranty links. A website quote with no sales rep becomes yours when you open its checkout.',
                'Reprice: prices the quote again with today’s prices and discounts, and starts a new offer time. Any checkout link already sent stops working.',
              ],
            }}
          />
        </div>
      )}
      {active && (
        <ReasonAction
          label="Mark lost"
          placeholder="Why it was lost"
          tone="danger"
          required
          action={markQuoteLost.bind(null, id)}
          help="Closes the quote as a lost sale. Say why. Any checkout link stops working. You can reopen it later."
        />
      )}
      {active && (
        <ReasonAction
          label="Cancel"
          placeholder="Reason (optional)"
          tone="danger"
          action={cancelQuote.bind(null, id)}
          help="Closes the quote without counting it as lost. A reason is optional. Any checkout link stops working. You can reopen it later."
        />
      )}
      {(status === 'lost' || status === 'cancelled') && (
        <div className="flex items-center gap-1">
          <ActionButton action={reopenQuote.bind(null, id)}>Reopen</ActionButton>
          <InfoTip label="Reopen" help="Opens this quote again so the buyer can order. If its offer time has ended, reprice it before checkout." />
        </div>
      )}
      {!hasOrder && (
        <div className="flex flex-wrap items-center gap-2">
          <input className={twMerge(inputCls, 'w-40')} placeholder="Order #1234" value={order} onChange={(e) => setOrder(e.target.value)} />
          <button type="button" disabled={pending || !order.trim()} className={BUTTON.default} onClick={() => run(() => linkQuoteOrder(id, order))}>
            {pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Link order
          </button>
          <InfoTip
            label="Link order"
            help="Connects a Shopify order to this quote by hand, for example when the buyer ordered without the quote’s link. Type the order number, like #1234. The quote turns Ordered, and this can’t be undone here. We don’t email our order confirmation for an order linked by hand."
          />
          <Result r={result} />
        </div>
      )}
    </div>
  )
}

export function QuoteNoteForm({ id }: { id: string }) {
  const [state, formAction, pending] = useActionState(addQuoteNote.bind(null, id), null)
  return (
    <form action={formAction} className="grid gap-2 border-b border-adm-line-soft p-3">
      <textarea name="note" className={textareaCls} placeholder="Add a note for staff (the buyer never sees it)" />
      <div className="flex items-center gap-2">
        <button type="submit" disabled={pending} className={BUTTON.default}>
          {pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Add note
        </button>
        <Result r={state} />
      </div>
    </form>
  )
}

/**
 * The bin next to "Buyer's page" (Admins and Developers): deletes the quote for good, after a
 * dialog that names it and says what goes with it. Then back to the Quotes list. The server
 * refuses an ordered quote too, and says why in the dialog.
 */
export function DeleteQuoteButton({ id, number, who, total, ordered }: { id: string; number: string; who: string; total: string; ordered: boolean }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  const close = () => {
    if (pending) return
    setOpen(false)
    setError(null)
  }

  function confirm() {
    setError(null)
    start(async () => {
      const r = await deleteQuoteAsStaff(id)
      if (!r.ok) {
        setError(r.error)
        router.refresh()
        return
      }
      router.push('/portal/admin/quotes/')
    })
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`Delete quote ${number}`}
        title="Delete quote"
        className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-adm-line bg-adm-input text-adm-muted transition hover:border-red-400/50 hover:bg-red-500/10 hover:text-adm-red focus-visible:border-red-400/50 focus-visible:text-adm-red"
      >
        <Trash2 className="h-4 w-4" />
      </button>
      {open && (
        <Modal title={`Delete ${number}?`} icon={<Trash2 className="h-4 w-4 text-adm-red" />} onClose={close}>
          <div className="space-y-3 px-4 py-3.5 text-[13px] leading-relaxed text-adm-text">
            <div className="rounded-lg border border-adm-line bg-adm-ink/[0.03] px-3 py-2">
              <p className="font-semibold text-adm-ink">
                {number} · {who}
              </p>
              <p className="text-[12px] text-adm-muted">{total}</p>
            </div>
            {ordered ? (
              <p className="text-adm-red">An ordered quote stays on record with its order, so it can’t be deleted.</p>
            ) : (
              <>
                <p>
                  This deletes the quote for good, with its history. It’s for test quotes and mistakes. To keep a record of a real one, mark it lost or
                  cancel it under Checkout instead.
                </p>
                <ul className="list-disc space-y-1 pl-4 text-[12.5px] text-adm-muted">
                  <li>The buyer’s link to it stops working.</li>
                  <li>An open checkout link is closed in Shopify first, so it can’t be paid.</li>
                  <li>A contractor’s quote also goes from their portal, and their Activity says who deleted it.</li>
                </ul>
              </>
            )}
            {error && (
              <p role="alert" className="rounded-md bg-red-500/10 px-3 py-2 text-[12.5px] text-adm-red">
                {error}
              </p>
            )}
          </div>
          <footer className="flex justify-end gap-2 border-t border-adm-line px-4 py-3">
            <button type="button" onClick={close} disabled={pending} className={BUTTON.default}>
              {ordered ? 'Close' : 'Cancel'}
            </button>
            {!ordered && (
              <button
                type="button"
                onClick={confirm}
                disabled={pending}
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-red-600 px-3 text-[12px] font-semibold text-white shadow-sm transition hover:bg-red-500 disabled:opacity-60"
              >
                {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                Delete quote
              </button>
            )}
          </footer>
        </Modal>
      )}
    </>
  )
}
