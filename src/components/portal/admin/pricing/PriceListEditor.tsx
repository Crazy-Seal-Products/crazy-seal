'use client'

import React, { useEffect, useMemo, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2, Plus, Trash2, TriangleAlert } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { savePriceList, type PriceListInput } from '@/lib/pricing/pricing-actions'
import { bandLabel, PRODUCT_INFO, PRODUCT_KEYS, type JobDiscount, type PriceList, type ProductKey } from '@/lib/pricing/price-list-2027'
import { usd } from '@/lib/pricing/types'
import { ViewPane, usePricingView } from './PricingTabs'
import { SaveBar, Section, UnitField, fieldLabel, pricingInput, saveButton, secondaryButton, sectionGrid, tableClass, tableHead } from './ui'

/**
 * Admin > Pricing > Price list: the 2027 sheet as quotes use it
 * (pricing_settings.price_list and job_discounts, from 036): retail prices,
 * project bands by roof size, totes, project prices for Caulk/Clean/Tape,
 * Crazy Seal's costs and the contractor order-count discounts. The margin
 * preview under it recomputes as you type: each price against its cost, at
 * full price, the live offer and each order-count level.
 */

const str = (n: number | null | undefined) => (n == null ? '' : String(n))
const num = (s: string): number | null => {
  const t = s.replace(/[$,%\s]/g, '')
  if (!t) return null
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}

function toInput(list: PriceList, jobs: JobDiscount[]): PriceListInput {
  return {
    retail: { seal: str(list.retail.seal), patch: str(list.retail.patch), caulk: str(list.retail.caulk), clean: str(list.retail.clean), tape: str(list.retail.tape) },
    bands: list.bands.map((b) => ({ minSqft: str(b.minSqft), maxSqft: str(b.maxSqft), perGallon: str(b.perGallon) })),
    tote: { gallons: str(list.tote.gallons), perGallon: str(list.tote.perGallon) },
    project: { caulk: str(list.project.caulk), clean: str(list.project.clean), tape: str(list.project.tape) },
    costs: Object.fromEntries(PRODUCT_KEYS.map((k) => [k, str(list.costs[k])])) as Record<ProductKey, string>,
    jobDiscounts: jobs.map((j) => ({ minOrders: str(j.minOrders), pct: str(j.pct) })),
  }
}

function Money({ label, value, onChange, unit, placeholder, hint }: { label: string; value: string; onChange: (v: string) => void; unit: string; placeholder?: string; hint?: string }) {
  return <UnitField label={label} currency unit={`/ ${unit}`} inputMode="decimal" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} hint={hint} />
}

const productGrid = 'grid gap-x-3 gap-y-4 @min-[19rem]:grid-cols-2 @min-[25rem]:grid-cols-3 @min-[30rem]:gap-x-4'
const pairedProductGrid = twMerge(productGrid, '@min-[25rem]:auto-rows-fr')
const bandGrid = 'grid grid-cols-[repeat(3,minmax(0,1fr))_2.5rem] items-end gap-1.5 @xs:gap-3 @max-xs:[&>input]:px-1'
const discountGrid = 'grid grid-cols-[repeat(2,minmax(0,1fr))_2.5rem] gap-3'
const cell = 'px-3 py-2.5 text-right tabular-nums'
const amountCell = twMerge(cell, '@max-3xl:px-1 @max-3xl:pt-1 @max-3xl:text-center')
const compactLabel = 'mb-1 block text-xs font-medium text-adm-muted @3xl:hidden'

const marginBands = {
  standard: { label: '30% and above', color: 'bg-adm-green/12 text-adm-green' },
  low: { label: '0% to under 30%', color: 'bg-adm-gold/25 text-adm-warn' },
  loss: { label: 'Loss', color: 'bg-adm-red/15 text-adm-red' },
}

function MarginValue({ margin }: { margin: number | null }) {
  if (margin == null) return <span className="text-adm-muted">—</span>
  const band = margin < 0 ? marginBands.loss : margin < 0.3 ? marginBands.low : marginBands.standard
  return (
    <span className={twMerge('inline-block min-w-16 rounded-md px-2 py-0.5 text-center font-semibold transition-colors', band.color)}>
      {Math.round(margin * 1000) / 10}%
    </span>
  )
}

export function PriceListEditor({ priceList, jobDiscounts, offerPct, saved }: { priceList: PriceList; jobDiscounts: JobDiscount[]; offerPct: number; saved: boolean }) {
  const router = useRouter()
  const initial = useMemo(() => toInput(priceList, jobDiscounts), [priceList, jobDiscounts])
  const [v, setV] = useState<PriceListInput>(initial)
  const [pending, start] = useTransition()
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null)
  const dirty = JSON.stringify(v) !== JSON.stringify(initial)
  const set = (fn: (x: PriceListInput) => PriceListInput) => {
    setV(fn)
    setStatus(null)
  }

  // “Saved” shows for a few seconds, then the Save row lets go of the bottom of the screen. Errors stay.
  useEffect(() => {
    if (!status?.ok) return
    const t = setTimeout(() => setStatus((s) => (s === status ? null : s)), 4000)
    return () => clearTimeout(t)
  }, [status])

  // The margin preview: per unit, at full price and each discount quotes can get.
  const discounts = [
    { label: 'Full', pct: 0 },
    ...(offerPct > 0 ? [{ label: `Offer ${offerPct}%`, pct: offerPct }] : []),
    ...v.jobDiscounts.map((j) => ({ minOrders: num(j.minOrders), pct: num(j.pct) })).filter((j): j is { minOrders: number; pct: number } => j.minOrders != null && j.pct != null).map((j) => ({ label: `${j.minOrders}+ orders ${j.pct}%`, pct: j.pct })),
  ]
  const cost = (k: ProductKey) => num(v.costs[k])
  const rows: Array<{ name: string; basis: string; price: number | null; cost: number | null; unit: string }> = []
  rows.push({ name: 'Crazy Seal', basis: 'Retail', price: num(v.retail.seal), cost: cost('seal'), unit: 'gal' })
  rows.push({ name: 'Crazy Patch', basis: 'Retail', price: num(v.retail.patch), cost: cost('patch'), unit: 'gal' })
  for (const b of v.bands) {
    const min = num(b.minSqft)
    const label = min != null ? bandLabel({ minSqft: min, maxSqft: num(b.maxSqft) }) : 'Band'
    rows.push({ name: 'Seal / Patch', basis: label, price: num(b.perGallon), cost: cost('seal'), unit: 'gal' })
  }
  rows.push({ name: 'Crazy Seal tote', basis: `${v.tote.gallons || '?'} gal tote`, price: num(v.tote.perGallon), cost: cost('tote'), unit: 'gal' })
  rows.push({ name: 'Crazy Caulk', basis: 'Retail', price: num(v.retail.caulk), cost: cost('caulk'), unit: 'tube' })
  rows.push({ name: 'Crazy Caulk', basis: 'Project', price: num(v.project.caulk), cost: cost('caulk'), unit: 'tube' })
  rows.push({ name: 'Crazy Clean', basis: num(v.retail.clean) != null ? 'Retail' : 'Retail and project', price: num(v.retail.clean) ?? num(v.project.clean), cost: cost('clean'), unit: 'gal' })
  if (num(v.retail.clean) != null) rows.push({ name: 'Crazy Clean', basis: 'Project', price: num(v.project.clean), cost: cost('clean'), unit: 'gal' })
  rows.push({ name: 'Crazy Tape', basis: num(v.retail.tape) != null ? 'Retail' : 'Retail and project', price: num(v.retail.tape) ?? num(v.project.tape), cost: cost('tape'), unit: 'roll' })
  if (num(v.retail.tape) != null) rows.push({ name: 'Crazy Tape', basis: 'Project', price: num(v.project.tape), cost: cost('tape'), unit: 'roll' })
  const toteGal = num(v.tote.gallons)
  const totePrice = num(v.tote.perGallon)
  // The Margins tab shows this editor's table, so it reflects prices you haven't saved yet.
  const margins = usePricingView() === 'margins'

  return (
    <>
      <ViewPane show={!margins}>
        {!saved && (
          <p className="m-4 flex gap-2 rounded-md border border-adm-warn/40 bg-adm-warn/10 px-3 py-2 text-sm [overflow-wrap:anywhere] text-adm-text">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-adm-warn" />
            <span>
              Quotes use the built-in 2027 price list shown here. It can’t be saved until our database gets an update, so ask a developer. (For the developer: apply{' '}
              <code className="text-adm-ink">supabase/migrations/036_price_list.sql</code>.)
            </span>
          </p>
        )}

        <div className={twMerge(sectionGrid, '@3xl:grid-cols-2')}>
          <Section
            title="Retail"
            hint="RV roofs and roofs under the first band"
            help="The full price before any discount, for RV roofs and small roofs. Bigger roofs use the project prices instead."
          >
            <div className={pairedProductGrid}>
              <Money label="Crazy Seal" unit="gal" value={v.retail.seal} onChange={(seal) => set((x) => ({ ...x, retail: { ...x.retail, seal } }))} hint="1, 3 and 5 gal pails" />
              <Money label="Crazy Patch" unit="gal" value={v.retail.patch} onChange={(patch) => set((x) => ({ ...x, retail: { ...x.retail, patch } }))} />
              <Money label="Crazy Caulk" unit="tube" value={v.retail.caulk} onChange={(caulk) => set((x) => ({ ...x, retail: { ...x.retail, caulk } }))} />
              <Money label="Crazy Clean" unit="gal" value={v.retail.clean} placeholder="Project" onChange={(clean) => set((x) => ({ ...x, retail: { ...x.retail, clean } }))} hint="If blank, use project" />
              <Money label="Crazy Tape" unit="roll" value={v.retail.tape} placeholder="Project" onChange={(tape) => set((x) => ({ ...x, retail: { ...x.retail, tape } }))} hint="If blank, use project" />
            </div>
          </Section>

          <Section
            title="Crazy Seal’s cost"
            hint="Thermo’s price, per unit. Staff only"
            help="What we pay for one unit of each product. It is used for margins, and for any fixed markup in the Price book. Buyers never see it."
          >
            <div className={pairedProductGrid}>
              {PRODUCT_KEYS.map((k) => (
                <Money
                  key={k}
                  label={PRODUCT_INFO[k].name}
                  unit={k === 'tape' ? 'roll' : k === 'caulk' ? 'tube' : 'gal'}
                  value={v.costs[k]}
                  onChange={(c) => set((x) => ({ ...x, costs: { ...x.costs, [k]: c } }))}
                  hint={k === 'tote' && toteGal && cost('tote') != null ? `${usd(toteGal * (cost('tote') ?? 0), false)} a tote` : undefined}
                />
              ))}
            </div>
          </Section>

          <Section
            title="Project prices"
            hint="Caulk, Clean and Tape on project-priced quotes"
            help="Lower prices for Crazy Caulk, Clean and Tape on bigger roofs: roofs big enough for a project band."
          >
            <div className={productGrid}>
              <Money label="Crazy Caulk" unit="tube" value={v.project.caulk} onChange={(caulk) => set((x) => ({ ...x, project: { ...x.project, caulk } }))} />
              <Money label="Crazy Clean" unit="gal" value={v.project.clean} onChange={(clean) => set((x) => ({ ...x, project: { ...x.project, clean } }))} />
              <Money label="Crazy Tape" unit="25 ft roll" value={v.project.tape} onChange={(tape) => set((x) => ({ ...x, project: { ...x.project, tape } }))} />
            </div>
          </Section>

          <Section
            title="Totes"
            hint="Whole totes for large jobs, with pails for the rest"
            help="A tote is one very big container of Crazy Seal. When a job needs a full tote or more, we quote whole totes, and pails for the rest."
          >
            <div className="grid gap-4 @min-[19rem]:grid-cols-2">
              <UnitField label="Tote size" unit="gal" inputMode="numeric" value={v.tote.gallons} onChange={(e) => set((x) => ({ ...x, tote: { ...x.tote, gallons: e.target.value } }))} />
              <Money label="Tote price" unit="gal" value={v.tote.perGallon} onChange={(perGallon) => set((x) => ({ ...x, tote: { ...x.tote, perGallon } }))} hint={toteGal && totePrice != null ? `${usd(toteGal * totePrice, false)} a tote` : undefined} />
            </div>
          </Section>

          <Section
            title="Project bands"
            hint="Crazy Seal and Crazy Patch per gallon, by roof size"
            help="Lower prices per gallon of Crazy Seal and Crazy Patch for bigger roofs, by roof size in square feet. A roof smaller than the first band pays retail. A size between two bands uses the lower one."
          >
            <div className="space-y-2.5">
              {v.bands.length > 0 && (
                <div className={twMerge(bandGrid, fieldLabel)} aria-hidden="true">
                  <span>From (sq ft)</span>
                  <span>To (sq ft)</span>
                  <span>$/gal</span>
                </div>
              )}
              {v.bands.map((b, i) => (
                <div key={i} className={bandGrid}>
                  <input className={pricingInput} aria-label={`Band ${i + 1} from sq ft`} inputMode="numeric" value={b.minSqft} onChange={(e) => set((x) => ({ ...x, bands: x.bands.map((y, j) => (j === i ? { ...y, minSqft: e.target.value } : y)) }))} />
                  <input className={pricingInput} aria-label={`Band ${i + 1} to sq ft`} inputMode="numeric" placeholder="No top" value={b.maxSqft} onChange={(e) => set((x) => ({ ...x, bands: x.bands.map((y, j) => (j === i ? { ...y, maxSqft: e.target.value } : y)) }))} />
                  <input className={pricingInput} aria-label={`Band ${i + 1} price per gallon`} inputMode="decimal" value={b.perGallon} onChange={(e) => set((x) => ({ ...x, bands: x.bands.map((y, j) => (j === i ? { ...y, perGallon: e.target.value } : y)) }))} />
                  <button type="button" className={twMerge(secondaryButton, 'justify-center hover:text-adm-red')} aria-label={`Remove band ${i + 1}`} onClick={() => set((x) => ({ ...x, bands: x.bands.filter((_, j) => j !== i) }))}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
              <button
                type="button"
                className={secondaryButton}
                onClick={() =>
                  set((x) => {
                    const last = x.bands[x.bands.length - 1]
                    const from = last ? (num(last.maxSqft) ?? num(last.minSqft) ?? 0) + 1 : 1500
                    return { ...x, bands: [...x.bands, { minSqft: String(from), maxSqft: '', perGallon: '' }] }
                  })
                }
              >
                <Plus className="h-3.5 w-3.5" /> Add band
              </button>
            </div>
          </Section>

          <Section
            title="Contractor order discounts"
            hint="The higher of the order discount and the live offer applies"
            help="Contractors get a bigger discount once they have placed enough orders with us. Each row is one level: how many orders, and the % off. Cancelled and test orders don’t count."
          >
            <div className="space-y-2.5">
              {v.jobDiscounts.length > 0 && (
                <div className={twMerge(discountGrid, fieldLabel)} aria-hidden="true">
                  <span>Min. orders</span>
                  <span>Discount (%)</span>
                </div>
              )}
              {v.jobDiscounts.map((j, i) => (
                <div key={i} className={discountGrid}>
                  <input className={pricingInput} aria-label={`Level ${i + 1} orders`} inputMode="numeric" value={j.minOrders} onChange={(e) => set((x) => ({ ...x, jobDiscounts: x.jobDiscounts.map((y, k) => (k === i ? { ...y, minOrders: e.target.value } : y)) }))} />
                  <input className={pricingInput} aria-label={`Level ${i + 1} percent`} inputMode="decimal" value={j.pct} onChange={(e) => set((x) => ({ ...x, jobDiscounts: x.jobDiscounts.map((y, k) => (k === i ? { ...y, pct: e.target.value } : y)) }))} />
                  <button type="button" className={twMerge(secondaryButton, 'justify-center hover:text-adm-red')} aria-label={`Remove level ${i + 1}`} onClick={() => set((x) => ({ ...x, jobDiscounts: x.jobDiscounts.filter((_, k) => k !== i) }))}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
              <button type="button" className={secondaryButton} onClick={() => set((x) => ({ ...x, jobDiscounts: [...x.jobDiscounts, { minOrders: '', pct: '' }] }))}>
                <Plus className="h-3.5 w-3.5" /> Add level
              </button>
              <p className="text-[13px] text-adm-muted">Counts the contractor’s Crazy Seal orders (its linked Shopify customers and active team members), not cancelled.</p>
            </div>
          </Section>
        </div>
      </ViewPane>

      <ViewPane show={margins} className="p-3 @lg:p-5">
        <ul aria-label="Margin colors" className="mb-4 flex flex-wrap items-center gap-2 text-[13px] font-medium">
          {Object.values(marginBands).map(({ label, color }) => (
            <li key={label} className={twMerge('flex items-center gap-2 rounded-md px-2.5 py-1', color)}>
              <span className="size-2 rounded-full bg-current" aria-hidden />
              {label}
            </li>
          ))}
        </ul>
        <div className="overflow-x-auto rounded-lg border border-adm-line">
          <table className={twMerge(tableClass, '@3xl:whitespace-nowrap @max-3xl:block @max-3xl:[&_tr]:divide-x-0')}>
            <thead className="@max-3xl:sr-only">
              <tr className={tableHead}>
                <th className="px-3 py-2.5 text-left font-semibold">Product</th>
                <th className="px-3 py-2.5 text-left font-semibold">Pricing</th>
                <th className={twMerge(cell, 'font-semibold')}>Price</th>
                <th className={twMerge(cell, 'font-semibold')}>Cost</th>
                {discounts.map((d) => (
                  <th key={d.label} className={twMerge(cell, 'font-semibold')}>
                    {d.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="@max-3xl:block">
              {rows.map((r, i) => (
                <tr key={i} className="border-t border-adm-line @max-3xl:grid @max-3xl:grid-cols-2 @max-3xl:pb-2 @max-3xl:first:border-t-0">
                  <td className="px-3 py-2.5 font-medium text-adm-ink @max-3xl:mb-2 @max-3xl:bg-adm-head @max-3xl:font-semibold">{r.name}</td>
                  <td className="px-3 py-2.5 text-adm-muted @max-3xl:mb-2 @max-3xl:bg-adm-head @max-3xl:text-right">{r.basis}</td>
                  <td className={amountCell}>
                    <span aria-hidden className={compactLabel}>Price</span>
                    {r.price != null ? `${usd(r.price)}/${r.unit}` : '—'}
                  </td>
                  <td className={twMerge(amountCell, 'text-adm-muted')}>
                    <span aria-hidden className={compactLabel}>Cost</span>
                    {r.cost != null ? usd(r.cost) : '—'}
                  </td>
                  {discounts.map((d) => {
                    const net = r.price != null ? r.price * (1 - d.pct / 100) : null
                    const m = net != null && r.cost != null && net > 0 ? (net - r.cost) / net : null
                    return (
                      <td key={d.label} className="px-2 py-2 text-center tabular-nums">
                        <span aria-hidden className={compactLabel}>{d.label}</span>
                        <MarginValue margin={m} />
                        {net != null && d.pct > 0 && <span className="mt-0.5 block text-xs text-adm-muted">{usd(net)}</span>}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-[13px] text-adm-muted">The amount under each discount is the price per unit after it.</p>
      </ViewPane>

      {/* On Margins the Save row only shows when there's something to save, so you can save after checking. */}
      {(!margins || dirty || pending || status) && (
        <SaveBar unsaved={dirty && !pending} sticky={dirty || pending || status != null}>
          <button
            type="button"
            disabled={pending || !dirty}
            className={saveButton}
            onClick={() =>
              start(async () => {
                const r = await savePriceList(v)
                setStatus(r.ok ? { ok: true, text: r.message ?? 'Saved' } : { ok: false, text: r.error })
                if (r.ok) router.refresh()
              })
            }
          >
            {pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Save price list
          </button>
          {dirty && (
            <button type="button" className={secondaryButton} disabled={pending} onClick={() => set(() => initial)}>
              Undo changes
            </button>
          )}
          {status && <span className={twMerge('text-sm', status.ok ? 'text-adm-green' : 'text-adm-red')}>{status.text}</span>}
        </SaveBar>
      )}
    </>
  )
}
