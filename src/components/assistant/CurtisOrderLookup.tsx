'use client'

import React, { useRef, useState } from 'react'
import { type TurnstileInstance } from '@marsidev/react-turnstile'
import { ArrowRight, ExternalLink, Loader2, MessageCircle, Package, Search, UserRound } from 'lucide-react'
import { FormTurnstile, ensureTurnstileToken, TURNSTILE_RETRY_MESSAGE } from '@/components/forms/FormTurnstile'
import { SeparateBoxesNotice } from '@/components/orders/SeparateBoxesNotice'
import type { OrderStatusSummary } from '@/lib/orders/customer-order'
import { STAGE_LABEL } from '@/lib/orders/shipments'

/**
 * "Track my order" inside Crazy Curtis (the site chat): the order number and
 * the email or phone on the order. A match shows the order right here, each
 * box with its tracking link, with a button to the full order page; anything
 * else gets the same "we couldn't find it" whether or not the order exists
 * (/api/orders/track/, the same check as /track-order/).
 */

interface Found {
  url: string
  order: OrderStatusSummary | null
}

// 16px on phones, so iOS doesn't zoom the page when a field is tapped.
const field =
  'w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-[16px] text-gray-900 sm:text-[14px] placeholder:text-gray-400 focus:border-[#003365] focus:outline-none focus:ring-2 focus:ring-[#003365]/20'

export function CurtisOrderLookup({
  onOpenPage,
  onTalkToPerson,
  onBackToChat,
}: {
  /** Leaves for the order page (a whole page load, so the chat closes first). */
  onOpenPage: (url: string) => void
  /** "Something wrong?": Talk to a person, with the order number already in the message. */
  onTalkToPerson: (draft: string) => void
  onBackToChat: () => void
}) {
  const [order, setOrder] = useState('')
  const [contact, setContact] = useState('')
  const [website, setWebsite] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [found, setFound] = useState<Found | null>(null)
  const [token, setToken] = useState<string | null>(null)
  const turnstileRef = useRef<TurnstileInstance>(null)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const verified = await ensureTurnstileToken(turnstileRef, token)
      if (!verified) {
        setError(TURNSTILE_RETRY_MESSAGE)
        return
      }
      const value = contact.trim()
      const res = await fetch('/api/orders/track/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          order,
          ...(value.includes('@') ? { email: value } : { phone: value }),
          turnstile_token: verified,
          website,
          detail: true,
        }),
      })
      const data = (await res.json().catch(() => null)) as { found?: boolean; url?: string; order?: OrderStatusSummary; message?: string; error?: string } | null
      if (!res.ok) throw new Error(data?.error || 'That didn’t go through. Please try again.')
      if (data?.found && typeof data.url === 'string' && data.url.startsWith('/order-status/')) {
        setFound({ url: data.url, order: data.order ?? null })
        return
      }
      throw new Error(data?.message || 'We couldn’t find an order with that order number and email or phone.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.')
      turnstileRef.current?.reset()
      setToken(null)
    } finally {
      setBusy(false)
    }
  }

  if (found) {
    return (
      <OrderCard
        found={found}
        onOpenPage={onOpenPage}
        onTalkToPerson={onTalkToPerson}
        onAnother={() => {
          setFound(null)
          setOrder('')
          turnstileRef.current?.reset()
          setToken(null)
        }}
        onBackToChat={onBackToChat}
      />
    )
  }

  return (
    <form onSubmit={submit} className="flex flex-1 flex-col gap-3 overflow-y-auto p-4">
      <div className="flex items-start gap-2.5">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#F9EA1C] text-[#003365]">
          <Package className="h-5 w-5" aria-hidden="true" />
        </span>
        <p className="text-[14px] leading-relaxed text-gray-700">Give me your order number and the email or phone number you ordered with, and I’ll show you where everything is.</p>
      </div>
      <label className="block">
        <span className="mb-1 block text-[13px] font-semibold text-gray-800">Order number</span>
        <input className={field} value={order} onChange={(e) => setOrder(e.target.value)} required inputMode="numeric" autoComplete="off" placeholder="e.g. 7173" maxLength={20} />
        <span className="mt-1 block text-[12px] text-gray-500">It’s in your order confirmation email, after the #.</span>
      </label>
      <label className="block">
        <span className="mb-1 block text-[13px] font-semibold text-gray-800">Email or phone on the order</span>
        <input
          className={field}
          value={contact}
          onChange={(e) => setContact(e.target.value)}
          required
          autoComplete="email"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          placeholder="you@example.com or (555) 123-4567"
          maxLength={254}
        />
      </label>
      <input type="text" tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} className="hidden" aria-hidden="true" />
      <div className="flex justify-center empty:hidden">
        <FormTurnstile id="site-chat-track-turnstile" turnstileRef={turnstileRef} onToken={setToken} appearance="interaction-only" />
      </div>
      {error && (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-700">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={busy}
        className="flex items-center justify-center gap-2 rounded-xl bg-[#003365] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#002347] disabled:opacity-50"
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
        {busy ? 'Looking it up…' : 'Find my order'}
      </button>
      <button type="button" onClick={onBackToChat} className="mx-auto flex items-center gap-1.5 text-[13px] font-semibold text-[#003365] underline-offset-2 hover:underline">
        <MessageCircle className="h-3.5 w-3.5" />
        Back to chat
      </button>
    </form>
  )
}

const STATUS_TONE: Record<string, string> = {
  Delivered: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  Cancelled: 'bg-gray-100 text-gray-700 ring-gray-200',
}
const DEFAULT_TONE = 'bg-[#003365]/[0.07] text-[#003365] ring-[#003365]/20'

function OrderCard({
  found,
  onOpenPage,
  onTalkToPerson,
  onAnother,
  onBackToChat,
}: {
  found: Found
  onOpenPage: (url: string) => void
  onTalkToPerson: (draft: string) => void
  onAnother: () => void
  onBackToChat: () => void
}) {
  const o = found.order

  return (
    <div className="flex flex-1 flex-col gap-3 overflow-y-auto p-4">
      {!o ? (
        <div className="rounded-xl border border-gray-200 bg-white p-4 text-[14px] text-gray-700">
          <p className="font-semibold text-gray-900">Found it.</p>
          <p className="mt-1">Your order page has every box, its tracking and what you ordered.</p>
        </div>
      ) : (
        <>
          <div className="rounded-xl border border-gray-200 bg-white p-3.5">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <p className="text-[16px] font-bold text-[#003365]">Order {o.order}</p>
              {o.placed && <p className="text-[12px] text-gray-500">Placed {o.placed}</p>}
            </div>
            <p className="mt-1.5">
              <span className={`inline-block rounded-full px-2.5 py-0.5 text-[12px] font-semibold ring-1 ring-inset ${STATUS_TONE[o.status] ?? DEFAULT_TONE}`}>{o.status}</span>
            </p>
            <p className="mt-1.5 text-[13.5px] leading-relaxed text-gray-700">{o.status_detail}</p>
          </div>

          {o.separate_boxes_notice && <SeparateBoxesNotice compact />}

          {o.shipments.map((s) => (
            <div key={s.box} className="rounded-xl border border-gray-200 bg-white p-3.5 text-[13.5px]">
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                <p className="font-semibold text-gray-900">
                  Box {s.box}
                  {o.shipments.length > 1 ? ` of ${o.shipments.length}` : ''}
                  {s.carrier ? <span className="font-normal text-gray-500"> · {s.carrier}</span> : null}
                </p>
                <span className={`rounded-full px-2 py-0.5 text-[11.5px] font-semibold ring-1 ring-inset ${STATUS_TONE[s.status] ?? DEFAULT_TONE}`}>{s.status}</span>
              </div>
              {(s.delivered || s.expected || s.shipped) && (
                <p className="mt-1 text-[12.5px] text-gray-600">{s.delivered ? `Delivered ${s.delivered}` : s.expected ? `Expected ${s.expected}` : `${s.status === STAGE_LABEL.preparing ? 'Label created' : 'Shipped'} ${s.shipped}`}</p>
              )}
              {s.tracking.length > 0 && (
                <ul className="mt-2 space-y-1.5">
                  {s.tracking.map((t) => (
                    <li key={t.number} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="text-[12.5px] tabular-nums text-gray-700 [overflow-wrap:anywhere]">{t.number}</span>
                      {t.link && (
                        // A button, not a link: the tracking number stays out of link-click tags on this page.
                        <button
                          type="button"
                          onClick={() => window.open(t.link as string, '_blank', 'noopener,noreferrer')}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#003365]/25 px-2.5 py-1 text-[12.5px] font-semibold text-[#003365] hover:bg-[#003365]/5"
                        >
                          Track on {s.carrier ?? 'the carrier’s site'}
                          <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {s.tracking_note && <p className="mt-1.5 text-[12.5px] text-gray-600">{s.tracking_note}</p>}
              {s.items.length > 0 && <p className="mt-1.5 text-[12px] text-gray-500">In this box: {s.items.join(', ')}</p>}
            </div>
          ))}

          {o.still_to_ship.length > 0 && (
            <div className="rounded-xl border border-dashed border-gray-300 bg-white/60 p-3.5 text-[13px] text-gray-700">
              <p className="font-semibold text-gray-900">Still to ship</p>
              <p className="mt-0.5">{o.still_to_ship.join(', ')}</p>
            </div>
          )}
          {o.not_marked_shipped && o.not_marked_shipped.length > 0 && (
            <div className="rounded-xl border border-dashed border-gray-300 bg-white/60 p-3.5 text-[13px] text-gray-700">
              <p className="font-semibold text-gray-900">Never marked shipped</p>
              <p className="mt-0.5">{o.not_marked_shipped.join(', ')}</p>
              <p className="mt-1 text-[12px] text-gray-500">If you’re missing any of these, tap Talk to a person below or call us.</p>
            </div>
          )}
        </>
      )}

      <button
        type="button"
        // A button, not a link: the page address is private, and a whole page load keeps it from any tag script here.
        onClick={() => onOpenPage(found.url)}
        className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#003365] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#002347]"
      >
        See your full order
        <ArrowRight className="h-4 w-4" />
      </button>
      <button
        type="button"
        onClick={() => onTalkToPerson(o ? `About order ${o.order}: ` : 'About my order: ')}
        className="flex w-full items-center justify-center gap-2 rounded-xl border border-[#003365]/25 bg-white px-4 py-2.5 text-sm font-semibold text-[#003365] hover:bg-[#003365]/5"
      >
        <UserRound className="h-4 w-4" />
        Something wrong? Talk to a person
      </button>
      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[13px] font-semibold text-[#003365]">
        <button type="button" onClick={onAnother} className="underline-offset-2 hover:underline">
          Look up another order
        </button>
        <button type="button" onClick={onBackToChat} className="underline-offset-2 hover:underline">
          Back to chat
        </button>
      </div>
    </div>
  )
}
