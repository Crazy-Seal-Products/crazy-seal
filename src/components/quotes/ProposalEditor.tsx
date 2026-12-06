'use client'

import React, { useMemo, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { AnimatePresence, motion } from 'framer-motion'
import { FileDown, Info, Loader2, Lock, Plus, Save, Trash2 } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { portalButton, portalGhostButton, portalInput } from '@/components/portal/portal-styles'
import { round2 } from '@/lib/pricing/engine'
import { usd, type PublicQuoteLine } from '@/lib/pricing/types'
import { savePortalProposal } from '@/lib/quotes/portal-actions'
import { itemId, PROPOSAL_UNITS, proposalBreakdown, qtyLabel, repricedSinceSaved, type Proposal, type ProposalComponent, type ProposalUnit } from '@/lib/quotes/proposal'
import { TweenMoney } from './ProposalSheet'

const LABEL = 'mb-1.5 block text-xs font-medium text-[var(--p-muted)]'
const CELL = twMerge(portalInput, 'rounded-lg px-2.5 py-1.5 text-sm')
const SECTION = 'text-[11px] font-semibold uppercase tracking-[0.2em] text-[var(--p-kicker)]'

interface ItemDraft {
  id: string
  component: ProposalComponent
  description: string
  quantity: string
  unit: ProposalUnit
  rate: string
}

/** The builder's copy of a proposal: numbers as typed, so a field can be half-written. */
interface Draft {
  customerName: string
  customerEmail: string
  customerPhone: string
  siteAddress: string
  title: string
  scope: string
  materialMarkupPct: string
  items: ItemDraft[]
  discount: string
  taxPct: string
  taxMaterialsOnly: boolean
  depositPct: string
  validDays: string
  workmanshipYears: string
  terms: string
  showLinePrices: boolean
}

const str = (n: number | null | undefined) => (n == null ? '' : String(n))
const n = (s: string) => {
  const v = Number(s.replace(/[$,%\s]/g, ''))
  return Number.isFinite(v) ? v : 0
}

function toDraft(p: Proposal): Draft {
  return {
    customerName: p.customerName ?? '',
    customerEmail: p.customerEmail ?? '',
    customerPhone: p.customerPhone ?? '',
    siteAddress: p.siteAddress ?? '',
    title: p.title,
    scope: p.scope ?? '',
    materialMarkupPct: str(p.materialMarkupPct),
    items: p.items.map((i) => ({ ...i, quantity: str(i.quantity), rate: i.rate ? str(i.rate) : '' })),
    discount: p.discount ? str(p.discount) : '',
    taxPct: p.taxPct ? str(p.taxPct) : '',
    taxMaterialsOnly: p.taxMaterialsOnly,
    depositPct: str(p.depositPct),
    validDays: str(p.validDays),
    workmanshipYears: str(p.workmanshipYears),
    terms: p.terms ?? '',
    showLinePrices: p.showLinePrices,
  }
}

/** The draft as numbers, rounded to the cent the way savePortalProposal rounds them, so the live total is the saved one. */
function toInput(d: Draft): Partial<Proposal> {
  return {
    ...d,
    materialMarkupPct: round2(n(d.materialMarkupPct)),
    items: d.items.map((i) => ({ ...i, quantity: round2(n(i.quantity)), rate: round2(n(i.rate)) })),
    discount: round2(n(d.discount)),
    taxPct: round2(n(d.taxPct)),
    depositPct: round2(n(d.depositPct)),
    validDays: n(d.validDays) || 30,
    workmanshipYears: d.workmanshipYears.trim() ? n(d.workmanshipYears) : null,
  }
}

/**
 * The contractor's proposal to their own customer, built on this quote and
 * laid out by the job's components (lib/quotes/proposal.ts): each one's
 * Crazy Seal products, synced from the quote at the contractor's markup, and
 * the labor and other lines they add. Beside it, the customer's price as it
 * builds, and what the contractor makes (never on the proposal). "Save and
 * open PDF" saves, then opens the printable proposal (/print/proposal/<id>/).
 */
export function ProposalEditor({
  quoteId,
  lines,
  freight,
  proposal,
  saved,
  canEdit,
}: {
  quoteId: string
  /** The quote's Crazy Seal lines, at the contractor's price (no costs). */
  lines: PublicQuoteLine[]
  /** Freight on the Crazy Seal order, passed through to the customer. */
  freight: number
  proposal: Proposal
  /** Whether a proposal has been saved on this quote. */
  saved: boolean
  canEdit: boolean
}) {
  const router = useRouter()
  const [d, setD] = useState<Draft>(() => toDraft(proposal))
  const [savedJson, setSavedJson] = useState(() => (saved ? JSON.stringify(toDraft(proposal)) : ''))
  const [pending, start] = useTransition()
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)
  const set = (patch: Partial<Draft>) => {
    setD((x) => ({ ...x, ...patch }))
    setResult(null)
  }
  const setItem = (id: string, patch: Partial<ItemDraft>) => set({ items: d.items.map((i) => (i.id === id ? { ...i, ...patch } : i)) })
  const addItem = (component: ProposalComponent) =>
    set({ items: [...d.items, { id: itemId(), component, description: '', quantity: '1', unit: component === 'additional' ? 'lot' : 'sq ft', rate: '' }] })
  const removeItem = (id: string) => set({ items: d.items.filter((i) => i.id !== id) })

  const b = useMemo(() => proposalBreakdown(lines, freight, toInput(d) as Proposal), [lines, freight, d])
  // Crazy Seal repriced the quote after this proposal was saved: the PDF keeps the saved prices until it's saved again.
  const [repriced, setRepriced] = useState(() => saved && repricedSinceSaved(proposal, lines, freight))
  const dirty = JSON.stringify(d) !== savedJson || repriced
  const pdfHref = `/print/proposal/${quoteId}/`

  function save(thenOpen: boolean) {
    // Open the tab inside the click, so the browser lets it; it loads once the save lands.
    const tab = thenOpen ? window.open('about:blank', '_blank') : null
    start(async () => {
      const r = await savePortalProposal(quoteId, toInput(d))
      if (!r.ok) {
        tab?.close()
        return setResult({ ok: false, text: r.error })
      }
      setSavedJson(JSON.stringify(d))
      setRepriced(false)
      setResult({ ok: true, text: r.message ?? 'Saved' })
      if (tab) tab.location.href = pdfHref
      router.refresh()
    })
  }

  return (
    <div className="space-y-7">
      {repriced && (
        <p className="flex gap-2 rounded-xl bg-[color-mix(in_oklab,var(--p-accent)_12%,transparent)] p-3 text-xs leading-relaxed text-[var(--p-ink)] ring-1 ring-[color-mix(in_oklab,var(--p-accent)_30%,transparent)]">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--p-accent)]" />
          Crazy Seal’s prices on this quote changed after you saved this proposal. The PDF still shows the prices you saved; the builder below shows today’s.{' '}
          {canEdit ? 'Save to update the proposal.' : ''}
        </p>
      )}
      {/* Who and where */}
      <section>
        <p className={SECTION}>Customer and job site</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Field label="Customer" value={d.customerName} onChange={(customerName) => set({ customerName })} placeholder="Who it’s for" disabled={!canEdit} />
          <Field label="Job site" value={d.siteAddress} onChange={(siteAddress) => set({ siteAddress })} placeholder="Street, city, state ZIP" disabled={!canEdit} />
          <Field label="Email" value={d.customerEmail} onChange={(customerEmail) => set({ customerEmail })} placeholder="customer@email.com" disabled={!canEdit} />
          <Field label="Phone" value={d.customerPhone} onChange={(customerPhone) => set({ customerPhone })} placeholder="(555) 555-0123" disabled={!canEdit} />
        </div>
      </section>

      {/* What */}
      <section>
        <p className={SECTION}>The job</p>
        <div className="mt-3 space-y-3">
          <Field label="Proposal title" value={d.title} onChange={(title) => set({ title })} placeholder="Commercial roof restoration" disabled={!canEdit} />
          <label className="block">
            <span className={LABEL}>Scope of work</span>
            <textarea className={portalInput} rows={3} disabled={!canEdit} value={d.scope} onChange={(e) => set({ scope: e.target.value })} />
          </label>
        </div>
      </section>

      {/* The components, with the summary beside them on wide screens */}
      <div className="grid items-start gap-5 2xl:grid-cols-[minmax(0,1fr)_300px]">
        <section className="min-w-0 space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className={SECTION}>Components</p>
              <p className="mt-1 text-xs text-[var(--p-muted)]">Crazy Seal products come from this quote at your markup. Add your labor and anything else to each part of the job.</p>
            </div>
            <label className="flex items-center gap-2 text-xs font-medium text-[var(--p-muted)]">
              Markup on materials
              <span className="relative">
                <input className={twMerge(CELL, 'w-20 pr-6 text-right tabular-nums')} inputMode="decimal" disabled={!canEdit} value={d.materialMarkupPct} onChange={(e) => set({ materialMarkupPct: e.target.value })} />
                <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-xs">%</span>
              </span>
            </label>
          </div>

          {b.components.map((c, ci) => {
            const items = d.items.filter((i) => i.component === c.key)
            const materials = c.rows.filter((r) => r.kind === 'material')
            return (
              <div key={c.key} className="overflow-hidden rounded-2xl border border-[var(--p-line)] bg-white/[0.025]">
                <div className="flex items-start justify-between gap-3 border-b border-[var(--p-line)] px-4 py-3">
                  <div className="flex min-w-0 items-start gap-3">
                    <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-[var(--p-primary)] bg-[image:var(--p-primary-grad)] text-xs font-bold text-[var(--p-primary-ink)] shadow-[var(--p-glow)]">{ci + 1}</span>
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-[var(--p-ink)]">{c.title}</p>
                      <p className="mt-0.5 text-xs leading-relaxed text-[var(--p-muted)]">{c.summary}</p>
                    </div>
                  </div>
                  <p className="shrink-0 text-sm font-bold tabular-nums text-[var(--p-ink)]">{usd(c.subtotal)}</p>
                </div>

                <div className="divide-y divide-[var(--p-line)]">
                  {materials.map((r) => (
                    <div key={r.key} className="flex items-start gap-3 px-4 py-2.5 text-sm">
                      <Lock className="mt-1 h-3.5 w-3.5 shrink-0 text-[var(--p-muted)] opacity-70" aria-label="From the materials quote" />
                      <div className="min-w-0 flex-1">
                        <p className="font-medium text-[var(--p-ink)]">{r.description}</p>
                        {r.detail && <p className="text-xs text-[var(--p-muted)]">{r.detail}</p>}
                      </div>
                      <p className="w-16 shrink-0 text-right tabular-nums text-[var(--p-muted)]">× {qtyLabel(r.quantity, r.unit)}</p>
                      <p className="w-24 shrink-0 text-right tabular-nums text-[var(--p-muted)]">{usd(r.unitPrice)}</p>
                      <p className="w-24 shrink-0 text-right font-semibold tabular-nums text-[var(--p-ink)]">{usd(r.amount)}</p>
                      <span className="w-8 shrink-0" />
                    </div>
                  ))}
                  <AnimatePresence initial={false}>
                    {items.map((i) => {
                      const amount = n(i.quantity) * n(i.rate)
                      return (
                        <motion.div
                          key={i.id}
                          layout
                          initial={{ opacity: 0, height: 0 }}
                          animate={{ opacity: 1, height: 'auto' }}
                          exit={{ opacity: 0, height: 0 }}
                          transition={{ duration: 0.25 }}
                          className="flex flex-wrap items-center gap-2 px-4 py-2.5 sm:flex-nowrap"
                        >
                          <input
                            className={twMerge(CELL, 'min-w-0 basis-full sm:basis-auto sm:flex-1')}
                            placeholder="Labor or item"
                            aria-label="Description"
                            disabled={!canEdit}
                            value={i.description}
                            onChange={(e) => setItem(i.id, { description: e.target.value })}
                          />
                          <input className={twMerge(CELL, 'w-20 text-right tabular-nums')} inputMode="decimal" aria-label="Quantity" disabled={!canEdit} value={i.quantity} onChange={(e) => setItem(i.id, { quantity: e.target.value })} />
                          <select className={twMerge(CELL, 'w-[4.6rem] px-1.5 [&>option]:text-gray-900')} aria-label="Unit" disabled={!canEdit} value={i.unit} onChange={(e) => setItem(i.id, { unit: e.target.value as ProposalUnit })}>
                            {PROPOSAL_UNITS.map((u) => (
                              <option key={u} value={u}>
                                {u}
                              </option>
                            ))}
                          </select>
                          <span className="relative">
                            <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-[var(--p-muted)]">$</span>
                            <input className={twMerge(CELL, 'w-24 pl-5 text-right tabular-nums')} inputMode="decimal" placeholder="0.00" aria-label={`Price per ${i.unit}`} disabled={!canEdit} value={i.rate} onChange={(e) => setItem(i.id, { rate: e.target.value })} />
                          </span>
                          <p className={twMerge('w-24 shrink-0 text-right text-sm font-semibold tabular-nums', amount ? 'text-[var(--p-ink)]' : 'text-[var(--p-muted)]')}>{amount ? usd(amount) : 'Included'}</p>
                          <button
                            type="button"
                            aria-label={`Remove ${i.description || 'line'}`}
                            disabled={!canEdit}
                            onClick={() => removeItem(i.id)}
                            className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-[var(--p-muted)] transition hover:bg-white/[0.06] hover:text-[var(--p-ink)] disabled:opacity-40"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </motion.div>
                      )
                    })}
                  </AnimatePresence>
                  {!materials.length && !items.length && <p className="px-4 py-3 text-xs text-[var(--p-muted)]">Nothing in this part of the job yet.</p>}
                </div>
                {canEdit && (
                  <button type="button" onClick={() => addItem(c.key)} className="flex w-full items-center gap-1.5 border-t border-[var(--p-line)] px-4 py-2.5 text-xs font-semibold text-[var(--p-primary)] transition hover:bg-white/[0.04]">
                    <Plus className="h-3.5 w-3.5" /> Add a line
                  </button>
                )}
              </div>
            )
          })}
          {b.freight > 0 && (
            <p className="px-1 text-xs text-[var(--p-muted)]">
              Freight on the Crazy Seal order ({usd(b.freight)}) is passed through to the customer as delivery.
            </p>
          )}
        </section>

        {/* The customer's price as it builds, and what the contractor makes */}
        <aside className="grid gap-3 2xl:sticky 2xl:top-24">
          <div className="relative overflow-hidden rounded-2xl border border-[var(--p-line)] bg-[linear-gradient(160deg,color-mix(in_oklab,var(--p-primary)_18%,transparent),transparent_70%)] p-4">
            <div aria-hidden="true" className="pointer-events-none absolute -right-6 -top-8 h-24 w-24 rounded-full bg-[var(--p-primary)] opacity-25 blur-2xl" />
            <p className="relative text-[11px] font-semibold uppercase tracking-[0.18em] text-[var(--p-muted)]">Customer price</p>
            <p className="relative mt-1 text-3xl font-black tabular-nums text-[var(--p-ink)]">
              <TweenMoney value={b.total} />
            </p>
            <dl className="relative mt-3 space-y-1 text-xs tabular-nums">
              <Row label="Materials" value={b.materials} />
              <Row label="Labor and other" value={b.work} />
              {b.freight > 0 && <Row label="Delivery" value={b.freight} />}
              {b.discount > 0 && <Row label="Discount" value={-b.discount} />}
              {b.tax > 0 && <Row label={`Sales tax (${n(d.taxPct)}%)`} value={b.tax} />}
              {b.deposit > 0 && (
                <div className="mt-2 flex justify-between border-t border-[var(--p-line)] pt-2 font-semibold text-[var(--p-ink)]">
                  <dt>Deposit ({n(d.depositPct)}%)</dt>
                  <dd>{usd(b.deposit)}</dd>
                </div>
              )}
            </dl>
          </div>
          <div className="rounded-2xl border border-dashed border-[var(--p-line)] p-4 text-xs">
            <p className="flex items-center gap-1.5 font-semibold uppercase tracking-[0.16em] text-[var(--p-muted)]">
              <Lock className="h-3 w-3" /> Only you see this
            </p>
            <dl className="mt-2 space-y-1 tabular-nums">
              <Row label="Crazy Seal materials cost you" value={b.materialsCost} />
              <Row label="Your markup on materials" value={b.materials - b.materialsCost} strong />
              <Row label="Your labor and other lines" value={b.work} strong />
            </dl>
          </div>
        </aside>
      </div>

      {/* Price terms */}
      <section>
        <p className={SECTION}>Pricing and terms</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Discount ($)" value={d.discount} onChange={(discount) => set({ discount })} placeholder="0" inputMode="decimal" disabled={!canEdit} />
          <div>
            <Field label="Sales tax (%)" value={d.taxPct} onChange={(taxPct) => set({ taxPct })} placeholder="0" inputMode="decimal" disabled={!canEdit} />
            <label className="mt-1.5 flex items-center gap-1.5 text-[11px] text-[var(--p-muted)]">
              <input type="checkbox" className="accent-[var(--p-primary)]" disabled={!canEdit} checked={d.taxMaterialsOnly} onChange={(e) => set({ taxMaterialsOnly: e.target.checked })} />
              On materials only
            </label>
          </div>
          <Field label="Deposit (%)" value={d.depositPct} onChange={(depositPct) => set({ depositPct })} placeholder="0" inputMode="decimal" disabled={!canEdit} />
          <Field label="Price good for (days)" value={d.validDays} onChange={(validDays) => set({ validDays })} placeholder="30" inputMode="numeric" disabled={!canEdit} />
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,220px)_minmax(0,1fr)]">
          <Field
            label="Your workmanship warranty (years)"
            value={d.workmanshipYears}
            onChange={(workmanshipYears) => set({ workmanshipYears })}
            placeholder="Leave empty to leave it off"
            inputMode="numeric"
            disabled={!canEdit}
          />
          <label className="block">
            <span className={LABEL}>Terms (one per line)</span>
            <textarea className={portalInput} rows={4} disabled={!canEdit} value={d.terms} onChange={(e) => set({ terms: e.target.value })} />
          </label>
        </div>
        <label className="mt-3 flex items-center gap-2 text-sm text-[var(--p-ink)]">
          <input type="checkbox" className="h-4 w-4 accent-[var(--p-primary)]" disabled={!canEdit} checked={d.showLinePrices} onChange={(e) => set({ showLinePrices: e.target.checked })} />
          Show the price of every line on the proposal
          <span className="text-xs text-[var(--p-muted)]">(off: each component’s total only)</span>
        </label>
      </section>

      <div className="flex flex-wrap items-center gap-2 border-t border-[var(--p-line)] pt-5">
        {canEdit ? (
          <>
            <button type="button" className={portalButton} disabled={pending} onClick={() => save(true)}>
              {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileDown className="h-4 w-4" />} Save and open PDF
            </button>
            <button type="button" className={portalGhostButton} disabled={pending || !dirty} onClick={() => save(false)}>
              <Save className="h-4 w-4" /> Save
            </button>
          </>
        ) : (
          saved && (
            <a href={pdfHref} target="_blank" rel="noopener noreferrer" className={portalGhostButton}>
              <FileDown className="h-4 w-4" /> Open the proposal PDF
            </a>
          )
        )}
        {result ? (
          <span className={twMerge('text-sm font-medium', result.ok ? 'text-[var(--p-primary)]' : 'text-red-300')}>{result.text}</span>
        ) : (
          canEdit && dirty && <span className="text-xs text-[var(--p-muted)]">Unsaved changes</span>
        )}
      </div>
    </div>
  )
}

function Field({
  label,
  value,
  onChange,
  placeholder,
  disabled,
  inputMode,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  placeholder?: string
  disabled?: boolean
  inputMode?: React.HTMLAttributes<HTMLInputElement>['inputMode']
}) {
  return (
    <label className="block">
      <span className={LABEL}>{label}</span>
      <input className={portalInput} value={value} placeholder={placeholder} disabled={disabled} inputMode={inputMode} onChange={(e) => onChange(e.target.value)} />
    </label>
  )
}

function Row({ label, value, strong = false }: { label: string; value: number; strong?: boolean }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-[var(--p-muted)]">{label}</dt>
      <dd className={strong ? 'font-semibold text-[var(--p-ink)]' : 'text-[var(--p-ink)]'}>{value < 0 ? `−${usd(-value)}` : usd(value)}</dd>
    </div>
  )
}
