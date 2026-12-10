'use client'

import React, { useEffect, useId, useState } from 'react'
import { ArrowRight, Loader2, Search, UserPlus } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { dateShort, money0, num } from '@/lib/portal/admin/format'
import type { QuoteCustomerHit } from '@/lib/quotes/customer-search'
import { QUOTE_STATUS_LABEL } from '@/lib/quotes/types'
import { Badge } from '@/components/portal/admin/ui'
import { KeyCap } from '../QuoteFlow'

/**
 * "Who's calling?": type a name, email, phone or company and pick the
 * person, or add someone new. Arrow keys move through the list and Enter
 * picks; the last row is always "New customer", so there's no dead end when
 * nobody matches. Searches GET /api/admin/quotes/customers/ as they type.
 */

export interface NewCustomerSeed {
  name?: string
  email?: string
  phone?: string
}

/** What the search box holds, as the start of a new customer: an email, a phone number or a name. */
export function seedFrom(q: string): NewCustomerSeed {
  const v = q.trim()
  if (!v) return {}
  if (v.includes('@')) return { email: v }
  if (/^[\d\s()+.-]+$/.test(v) && v.replace(/\D/g, '').length >= 4) return { phone: v }
  return { name: v }
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('') || '?'

export function CustomerFinder({
  onPick,
  onNew,
  canSearchCustomers,
  loadingKey,
  localHits = null,
}: {
  onPick: (hit: QuoteCustomerHit) => void
  onNew: (seed: NewCustomerSeed) => void
  canSearchCustomers: boolean
  loadingKey: string | null
  /** The developer preview's made-up people, searched here instead of asking the server. */
  localHits?: QuoteCustomerHit[] | null
}) {
  const [q, setQ] = useState('')
  // The last answer, for the term it was for: results stay on screen while the next search runs.
  const [found, setFound] = useState<{ term: string; hits: QuoteCustomerHit[]; error: string | null }>({ term: '', hits: [], error: null })
  const [active, setActive] = useState(0)
  const listId = useId()
  const optionId = (i: number) => `${listId}-o${i}`
  const term = q.trim()
  const typed = term.replace(/[\s@.]/g, '').length >= 2

  useEffect(() => {
    if (!typed) return
    const ctl = new AbortController()
    const t = window.setTimeout(async () => {
      if (localHits) {
        const words = term.toLowerCase().split(/\s+/)
        const hits = localHits.filter((h) => words.every((w) => [h.name, h.company, h.email, h.phone].join(' ').toLowerCase().includes(w)))
        setFound({ term, hits, error: null })
        setActive(0)
        return
      }
      try {
        const res = await fetch(`/api/admin/quotes/customers/?q=${encodeURIComponent(term)}`, { signal: ctl.signal, cache: 'no-store' })
        const json = (await res.json().catch(() => ({}))) as { hits?: QuoteCustomerHit[]; error?: string }
        if (!res.ok) throw new Error(json.error || 'Search isn’t working right now. Add them as a new customer.')
        setFound({ term, hits: json.hits ?? [], error: null })
        setActive(0)
      } catch (err) {
        if ((err as Error).name === 'AbortError') return
        setFound({ term, hits: [], error: (err as Error).message })
      }
    }, 220)
    return () => {
      ctl.abort()
      window.clearTimeout(t)
    }
  }, [term, typed, localHits])

  const hits = typed ? found.hits : []
  const searching = typed && found.term !== term
  const error = typed && found.term === term ? found.error : null

  // The rows: each hit, then "New customer".
  const count = hits.length + 1
  const choose = (i: number) => {
    if (loadingKey) return
    if (i < hits.length) onPick(hits[i])
    else onNew(seedFrom(q))
  }
  return (
    <div className="mx-auto max-w-xl text-left">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-adm-faint" />
        <input
          // The first thing a rep does on a call: type who it is.
          autoFocus
          type="text"
          enterKeyHint="search"
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={optionId(Math.min(active, count - 1))}
          aria-label="Find the customer"
          autoComplete="off"
          spellCheck={false}
          placeholder="Name, email, phone, company"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              setActive((i) => Math.min(i + 1, count - 1))
            } else if (e.key === 'ArrowUp') {
              e.preventDefault()
              setActive((i) => Math.max(i - 1, 0))
            } else if (e.key === 'Enter') {
              e.preventDefault()
              // Still searching for what was just typed: the rows on screen are for the last search, so
              // Enter would pick the wrong person (or add a duplicate). Wait for the results.
              if (searching) return
              choose(Math.min(active, count - 1))
            }
          }}
          className="h-14 w-full rounded-2xl border border-adm-line bg-adm-input pl-11 pr-10 text-base text-adm-ink shadow-[inset_0_2px_6px_rgb(0_0_0/0.08)] outline-none transition placeholder:text-adm-faint focus:border-accent focus:ring-4 focus:ring-accent/20 sm:text-[15px]"
        />
        {searching && <Loader2 className="absolute right-3.5 top-1/2 h-5 w-5 -translate-y-1/2 animate-spin text-adm-muted" aria-label="Searching" />}
      </div>
      <p className="mt-2 min-h-5 text-[12px] text-adm-muted" role={error ? 'alert' : undefined}>
        {error ??
          (typed
            ? !searching && !hits.length
              ? `Nobody found for “${q.trim()}”. Add them as a new customer below.`
              : `${canSearchCustomers ? 'Shopify customers, ' : ''}contractors and past quotes.`
            : `Try a last name, an email, or the last 4 digits of their phone. Searches ${canSearchCustomers ? 'Shopify customers, ' : ''}contractors and past quotes.`)}
      </p>

      <ul id={listId} role="listbox" aria-label="People found" className="mt-3 grid gap-1.5">
        {hits.map((h, i) => (
          <li key={h.key} id={optionId(i)} role="option" aria-selected={i === active}>
            <button
              type="button"
              disabled={Boolean(loadingKey)}
              onMouseEnter={() => setActive(i)}
              onClick={() => choose(i)}
              className={twMerge(
                'flex w-full cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition disabled:opacity-60',
                i === active ? 'border-accent/60 bg-accent/[0.08] ring-2 ring-accent/20' : 'border-adm-line bg-adm-input hover:border-adm-blue-bright/50',
              )}
            >
              <span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-gradient-to-br from-secondary to-primary text-[13px] font-extrabold text-white">
                {initials(h.name)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] font-semibold text-adm-ink">
                  {h.name}
                  {h.company && h.company !== h.name && <span className="font-normal text-adm-muted"> · {h.company}</span>}
                </span>
                <span className="block truncate text-[12px] text-adm-muted">{[h.email, h.phone].filter(Boolean).join(' · ') || 'No email or phone on file'}</span>
                <span className="mt-1 flex flex-wrap gap-1">
                  {h.contractor && <Badge tone="gold">Contractor{h.contractor.place ? ` · ${h.contractor.place}` : ''}{h.contractor.mine ? ' · yours' : ''}</Badge>}
                  {h.customer && (
                    <Badge tone="info">
                      {h.customer.isDealer ? 'Dealer' : 'Customer'} · {num(h.customer.orders)} order{h.customer.orders === 1 ? '' : 's'}
                      {h.customer.spent ? ` · ${money0(h.customer.spent)}` : ''}
                    </Badge>
                  )}
                  {h.quotes && (
                    <Badge tone="neutral">
                      {h.quotes.count > 1 ? `${h.quotes.count} quotes, last ` : ''}
                      {h.quotes.lastNumber} · {QUOTE_STATUS_LABEL[h.quotes.lastStatus]} · {dateShort(h.quotes.lastAt)}
                    </Badge>
                  )}
                </span>
              </span>
              {loadingKey === h.key ? <Loader2 className="h-4 w-4 shrink-0 animate-spin text-adm-muted" /> : <ArrowRight className={twMerge('h-4 w-4 shrink-0 text-adm-faint transition', i === active && 'translate-x-0.5 text-accent')} />}
            </button>
          </li>
        ))}
        <li id={optionId(hits.length)} role="option" aria-selected={active >= hits.length}>
          <button
            type="button"
            disabled={Boolean(loadingKey)}
            onMouseEnter={() => setActive(hits.length)}
            onClick={() => choose(hits.length)}
            className={twMerge(
              'flex w-full cursor-pointer items-center gap-3 rounded-xl border border-dashed px-3 py-2.5 text-left transition disabled:opacity-60',
              active >= hits.length ? 'border-accent/70 bg-accent/[0.08] ring-2 ring-accent/20' : 'border-adm-line hover:border-adm-blue-bright/50',
            )}
          >
            <span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-accent/15 text-adm-green">
              <UserPlus className="h-5 w-5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[14px] font-semibold text-adm-ink">{typed ? `Add “${q.trim()}” as a new customer` : 'New customer'}</span>
              <span className="block text-[12px] text-adm-muted">Name and email; phone and company if you have them.</span>
            </span>
            {active >= hits.length && <KeyCap>Enter</KeyCap>}
          </button>
        </li>
      </ul>
    </div>
  )
}
