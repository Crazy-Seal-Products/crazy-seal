'use client'

import React, { useState } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowRight, CheckCircle2, Headset, Loader2, Phone, RefreshCw } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { REP_GOLD, REP_HOURS, REP_PHONE, REP_TEL } from '@/components/store/SpeakToRep'
import type { Handoff } from '@/lib/pricing/types'
import type { QuoteStatus } from '@/lib/quotes/types'

/**
 * What the buyer can do on their quote's page (/quote/<token>/). There is no
 * checkout on the site: a public quote is ordered through a Crazy Seal sales
 * rep. So the buyer can ask a sales rep to call ("Speak to a sales rep",
 * saving a phone number first when the quote has none), refresh the price
 * once the price lock ends ("Refresh my price", a new lock of offer_hours),
 * or, when staff have already sent an invoice (status checkout), open it.
 * Each posts to /api/quotes/<token>/….
 */

const INPUT =
  'w-full rounded-lg border border-gray-200 bg-slate-50/80 px-3 py-2.5 text-base text-gray-900 outline-none transition focus:border-accent focus:bg-white focus:ring-4 focus:ring-accent/15 sm:text-sm'
const LABEL = 'block space-y-1 text-[12px] font-semibold text-gray-600'
const PRIMARY =
  'inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-full bg-gradient-to-b from-accent-light to-accent px-5 py-3 text-sm font-bold text-white shadow-[0_8px_22px_-8px_rgba(91,164,17,0.7)] transition hover:-translate-y-0.5 disabled:opacity-60'
const GOLD = twMerge('inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-full px-5 py-3 text-sm font-extrabold transition hover:-translate-y-0.5 disabled:opacity-60', REP_GOLD)
const SECONDARY =
  'inline-flex w-full items-center justify-center gap-2 rounded-full border border-gray-200 bg-white px-5 py-2.5 text-sm font-semibold text-primary transition hover:border-accent/50 disabled:opacity-60'

const HANDOFF_COPY: Record<Handoff, string> = {
  freight: 'Your order ships freight. Your sales rep adds the freight and sends you an invoice to pay.',
  terms: 'Crazy Seal will invoice you for this order.',
  no_access: 'A Crazy Seal sales rep is finishing your order and will email you an invoice shortly.',
  incomplete: 'A Crazy Seal sales rep has your quote and will be in touch.',
  specialist: 'A Crazy Seal sales rep has your quote and will call you to go over it and help you order.',
}

async function post(url: string, body: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) })
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok) throw Object.assign(new Error(String(json.error || 'Something went wrong. Please try again.')), { json })
  return json
}

export function BuyerQuoteActions({
  token,
  status,
  handoff,
  expired,
  phone,
  invoiceUrl,
}: {
  token: string
  status: QuoteStatus
  handoff: Handoff | null
  expired: boolean
  phone: string | null
  /** The Shopify invoice staff sent for this quote, while it's at checkout. */
  invoiceUrl: string | null
}) {
  const router = useRouter()
  const base = `/api/quotes/${token}`
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [askOpen, setAskOpen] = useState(false)
  const [message, setMessage] = useState('')
  const [callAt, setCallAt] = useState(phone ?? '')

  async function run(key: string, fn: () => Promise<void>) {
    setBusy(key)
    setError(null)
    try {
      await fn()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.')
      router.refresh()
    } finally {
      setBusy(null)
    }
  }

  if (status === 'ordered') return <p className="rounded-xl bg-accent/10 px-4 py-3 text-sm font-semibold text-accent-dark">Ordered. Thank you! Your order confirmation is in your email.</p>
  if (status === 'lost' || status === 'cancelled') return <p className="rounded-xl bg-slate-100 px-4 py-3 text-sm text-gray-600">This quote is closed. Call us or build a new quote for today’s prices.</p>

  const call = (
    <a href={REP_TEL} className={SECONDARY}>
      <Phone className="h-4 w-4" /> Call {REP_PHONE}
    </a>
  )

  if (expired) {
    return (
      <div className="space-y-2.5">
        <button
          type="button"
          disabled={busy !== null}
          className={PRIMARY}
          onClick={() =>
            run('refresh', async () => {
              await post(`${base}/refresh/`, {})
              router.refresh()
            })
          }
        >
          {busy === 'refresh' ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} Refresh my price
        </button>
        {error && <p className="text-[13px] font-medium text-red-600">{error}</p>}
        {call}
      </div>
    )
  }

  if (status === 'checkout' && invoiceUrl) {
    return (
      <div className="space-y-2.5">
        <p className="rounded-xl bg-accent/[0.08] px-4 py-3 text-sm text-gray-700">Your sales rep sent your invoice. Pay it before your price lock ends.</p>
        <a href={invoiceUrl} className={PRIMARY}>
          Pay my invoice <ArrowRight className="h-4 w-4" />
        </a>
        {call}
      </div>
    )
  }

  if (handoff) {
    return (
      <div className="space-y-2.5">
        <p className="flex gap-2 rounded-xl bg-[#fff8dc] px-4 py-3 text-sm text-primary-dark ring-1 ring-[#f5c542]/60">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#c99a1a]" />
          <span>
            {HANDOFF_COPY[handoff]}
            {handoff === 'specialist' && phone ? ` We’ll call ${phone}.` : ''}
          </span>
        </p>
        <p className="px-1 text-[12.5px] text-gray-500">Want to talk sooner? Call us, {REP_HOURS}.</p>
        {call}
      </div>
    )
  }

  return (
    <div className="space-y-2.5">
      {askOpen ? (
        <form
          className="space-y-2.5 rounded-2xl bg-[#fff8dc] p-3.5 ring-1 ring-[#f5c542]/70"
          onSubmit={(e) => {
            e.preventDefault()
            run('specialist', async () => {
              const number = callAt.trim()
              if (number && number !== (phone ?? '')) await post(`${base}/info/`, { phone: number })
              await post(`${base}/specialist/`, { message })
              setAskOpen(false)
              router.refresh()
            })
          }}
        >
          <label className={LABEL}>
            <span>Phone your rep should call</span>
            <input required type="tel" autoComplete="tel" className={INPUT} value={callAt} onChange={(e) => setCallAt(e.target.value)} />
          </label>
          <label className={LABEL}>
            <span>What should your rep know? (optional)</span>
            <textarea rows={2} className={INPUT} placeholder="Best time to call, questions about your roof…" value={message} onChange={(e) => setMessage(e.target.value)} />
          </label>
          <button type="submit" disabled={busy !== null} className={GOLD}>
            {busy === 'specialist' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Headset className="h-4 w-4" />} Have a sales rep call me
          </button>
        </form>
      ) : (
        <button type="button" className={GOLD} onClick={() => setAskOpen(true)}>
          <Headset className="h-4 w-4" /> Speak to a sales rep to order
        </button>
      )}
      {error && <p className="text-[13px] font-medium text-red-600">{error}</p>}
      {call}
      <p className="px-1 text-center text-[12px] text-gray-500">Your rep places the order at this quote’s price while it’s locked.</p>
    </div>
  )
}
