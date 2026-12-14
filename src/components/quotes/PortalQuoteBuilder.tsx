'use client'

import React, { useEffect, useMemo, useState, useTransition } from 'react'
import Link from 'next/link'
import { AnimatePresence, motion } from 'framer-motion'
import { ArrowLeft, BadgePercent, Caravan, Check, Clock, Hammer, House, Info, MapPin, PackageX, SquareSplitHorizontal, SquareStack, Truck, Wallet, Warehouse, type LucideIcon } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { InfoTip, type Help } from '@/components/contractor/InfoTip'
import { EASE_OUT_EXPO } from '@/components/motion'
import { Panel, ViewHeader } from '@/components/portal/ui'
import { portalInput } from '@/components/portal/portal-styles'
import { DECK_TWO_GALLON_SQFT, FLAT_KIT_MAX_SQFT, hybridText, parseRoofInputs, roofSqft, roofSummary, RV_ROOF_WIDTH_FT, type PriceBasis } from '@/lib/pricing/engine'
import type { ClientPricing } from '@/lib/pricing/load'
import { APPLICATIONS, INSTALL_METHODS, ROOF_COLORS, stripCosts, usd, type Application, type InstallMethod, type RoofInputs, type ShipTo } from '@/lib/pricing/types'
import { createPortalQuote, updatePortalQuote, type SavedQuote } from '@/lib/quotes/portal-actions'
import { DeleteQuoteButton } from './DeleteQuote'
import { ProposalSheet, SheetNote } from './ProposalSheet'
import { portalDiscountName } from './portal-quote-rows'
import { QuoteSavePanel, type SaveState } from './QuoteSavePanel'
import { deckHelp, EMPTY_ROOF, usePricePreview, withMethod, type RoofDraft } from './RoofQuestions'

/**
 * The contractor portal's quote builder, for a new materials quote
 * (/portal/quotes/new/) or a saved one (/portal/quotes/<id>/edit/), laid out
 * like Thermo's quote builder: the roof questions on the left (project,
 * application and install method as toggle cards, size and (a flat roof's)
 * seams as sliders with a number, color swatches, ship-to; an RV isn't asked
 * for seams, and gets the engine's minimum of Crazy Patch), and on the right the live
 * "Material proposal" (the full price less the contractor's best discount:
 * the live offer, shown as "Sale", their order-count level or their tier)
 * with the save box (QuoteSavePanel). "Save quote" saves it and stays here,
 * now editing the saved quote; "Save changes" saves new answers as the next
 * revision. Each save holds the price for offer_hours. Pick a project (or
 * open it from one: ?project=<id>) to prefill a new quote's roof and ship-to
 * from it; a roof with no project opens it with just its size (?sqft=<n>).
 * The server prices the quote again whenever it's saved. Leaving with
 * unsaved work asks first. With `practice` (getting started's practice kit,
 * /portal/get-started/quote/) Save hands the answers to practice.save
 * instead: nothing goes into Quotes.
 */

/** A saved quote the builder opens on ("Edit quote"). */
export interface EditingQuote extends SavedQuote {
  projectId: string | null
  inputs: RoofInputs
  shipTo: ShipTo | null
  notes: string | null
  /** It has a Shopify checkout open; saving changes closes it. */
  checkoutOpen: boolean
}

export interface QuoteProjectOption {
  id: string
  name: string
  stage: string
  roof_type: string | null
  sqft: number | null
  seams: number | null
  color: string | null
  site: ShipTo | null
}

/** The roof a project describes (also used by the admin's new quote). */
export function draftFromProject(p: QuoteProjectOption | null): RoofDraft {
  if (!p) return EMPTY_ROOF
  const rt = (p.roof_type ?? '').toLowerCase()
  const application = rt.includes('rv') ? 'rv' : rt.includes('shingle') || rt.includes('residential') ? 'residential' : p.roof_type || p.sqft ? 'commercial' : ''
  const color = ROOF_COLORS.find((c) => c.toLowerCase() === (p.color ?? '').toLowerCase()) ?? 'White'
  return {
    application,
    installMethod: 'over-existing',
    // An RV project's size is its roof area; the builder asks for the length, so work it back.
    sqft: application !== 'rv' && p.sqft ? String(p.sqft) : '',
    rvLengthFt: application === 'rv' && p.sqft ? String(Math.round(p.sqft / RV_ROOF_WIDTH_FT)) : '',
    deckLengthFt: '',
    deckSqft: '',
    seamsFt: p.seams ? String(p.seams) : '',
    color,
    roofType: p.roof_type,
  }
}

/** A project's roof for this builder: it doesn't ask an RV for seams (the minimum sets its Crazy Patch), so an RV project's seams stay on the project. The admin's builder, which asks any roof, uses draftFromProject. */
export function portalDraftFromProject(p: QuoteProjectOption | null): RoofDraft {
  const d = draftFromProject(p)
  return d.application === 'rv' ? { ...d, seamsFt: '' } : d
}

/** A saved quote's answers, as the builder's fields hold them. */
export function draftFromInputs(i: RoofInputs): RoofDraft {
  const rv = i.application === 'rv'
  return {
    application: i.application,
    installMethod: i.installMethod,
    sqft: !rv && i.sqft ? String(i.sqft) : '',
    rvLengthFt: rv && i.rvLengthFt ? String(i.rvLengthFt) : '',
    // A hybrid's direct-to-deck part; empty for the other methods, as a new answer would be.
    deckLengthFt: i.installMethod === 'hybrid' && rv && i.deckLengthFt ? String(i.deckLengthFt) : '',
    deckSqft: i.installMethod === 'hybrid' && !rv && i.deckSqft ? String(i.deckSqft) : '',
    seamsFt: i.seamsFt ? String(i.seamsFt) : '',
    color: i.color,
    roofType: i.roofType ?? null,
  }
}

const EMPTY_SHIP: ShipTo = { street: '', city: '', state: '', zip: '' }

/** Getting started's practice kit: where Save goes instead, and the last practice kit's answers to start from. */
export interface PracticeBuilder {
  save: (answers: { inputs: RoofInputs; projectId: null; shipTo: ShipTo | null; notes: string }) => Promise<{ ok: true } | { ok: false; error: string }>
  initial?: { inputs: RoofInputs; shipTo: ShipTo | null } | null
}

interface Form {
  projectId: string
  draft: RoofDraft
  ship: ShipTo
  notes: string
}

const snap = (f: Form) => JSON.stringify([f.projectId, f.draft, f.ship, f.notes])

const LEAVE = 'Leave without saving? Your changes to this quote will be lost.'

const APPLICATION_CARD: Record<Application, { icon: LucideIcon; sub: string }> = {
  rv: { icon: Caravan, sub: 'Motorhomes, campers and trailers' },
  commercial: { icon: Warehouse, sub: 'Flat and low-slope buildings' },
  residential: { icon: House, sub: 'Flat and low-slope homes' },
}

const METHOD_CARD: Record<InstallMethod, { icon: LucideIcon; title: string; sub: string }> = {
  'over-existing': { icon: SquareStack, title: 'An existing roof', sub: 'Restore over the roof that’s there' },
  'direct-to-deck': { icon: Hammer, title: 'Bare wood decking', sub: 'Seal new decking directly' },
  hybrid: { icon: SquareSplitHorizontal, title: 'Hybrid', sub: 'Part bare deck, part existing roof, for repairs' },
}

const SWATCH: Record<(typeof ROOF_COLORS)[number], string> = {
  White: 'linear-gradient(145deg, #FFFFFF 0%, #E2E8F0 100%)',
  Gray: 'linear-gradient(145deg, #B8BEC7 0%, #6B7280 100%)',
  Tan: 'linear-gradient(145deg, #E8D8B8 0%, #B89A6A 100%)',
}

/** Slider ranges per application; the number box takes any size the engine allows. */
const SIZE_RANGE: Record<Application, { min: number; max: number; step: number }> = {
  rv: { min: 5, max: 60, step: 1 },
  residential: { min: 100, max: 8000, step: 50 },
  commercial: { min: 500, max: 100000, step: 500 },
}
const SEAM_RANGE: Record<Application, { min: number; max: number; step: number }> = {
  rv: { min: 0, max: 200, step: 5 },
  residential: { min: 0, max: 1500, step: 10 },
  commercial: { min: 0, max: 6000, step: 25 },
}

const toNum = (s: string) => {
  const n = Number(s.replace(/,/g, ''))
  return s.trim() && Number.isFinite(n) ? n : null
}

const selectCls = twMerge(portalInput, '[&>option]:text-gray-900')

/**
 * The engine's "Retail pricing (…)" reads as the customer's price to a
 * contractor; it's Crazy Seal's price for RV and small roofs, so the portal
 * calls it the small-roof price (as the catalog and systems pages do).
 */
function basisLabel(basis: PriceBasis): string {
  return basis.kind === 'retail' ? basis.label.replace('Retail pricing', 'Small-roof price') : basis.label
}

function Step({ n, title, hint, help, children }: { n: number; title: string; hint?: React.ReactNode; help?: Help; children: React.ReactNode }) {
  return (
    <section className="border-t border-[var(--p-line)] pt-5 first:border-t-0 first:pt-0">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-2.5 text-[11px] font-semibold uppercase tracking-[0.2em] text-[var(--p-muted)]">
          <span className="grid h-6 w-6 place-items-center rounded-full bg-[var(--p-primary)] bg-[image:var(--p-primary-grad)] text-[11px] font-bold tracking-normal text-[var(--p-primary-ink,#fff)] shadow-[var(--p-glow)]">
            {n}
          </span>
          {title}
          {help && <InfoTip label={title} help={help} size="xs" className="-my-1.5 -ml-1.5" />}
        </h2>
        {hint}
      </div>
      {children}
    </section>
  )
}

function ToggleCard({ on, onClick, icon: Icon, title, sub, stacked = false }: { on: boolean; onClick: () => void; icon: LucideIcon; title: string; sub?: string; stacked?: boolean }) {
  return (
    <motion.button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      whileTap={{ scale: 0.97 }}
      className={twMerge(
        'group relative overflow-hidden rounded-2xl border px-3.5 py-3.5 text-left transition-[background-color,border-color,box-shadow,translate] duration-300',
        on
          ? 'border-[var(--p-primary)] bg-[color-mix(in_oklab,var(--p-primary)_14%,transparent)] shadow-[0_14px_34px_-18px_var(--p-primary),inset_0_1px_0_rgba(255,255,255,0.08)]'
          : 'border-[var(--p-line)] bg-white/[0.03] hover:-translate-y-0.5 hover:border-white/25 hover:bg-white/[0.06]',
      )}
    >
      {on && <span aria-hidden="true" className="pointer-events-none absolute -right-8 -top-10 h-24 w-24 rounded-full bg-[var(--p-primary)] opacity-25 blur-2xl" />}
      <span className={twMerge('relative flex items-start gap-3', stacked && 'flex-col gap-2.5')}>
        <span
          className={twMerge(
            'grid h-10 w-10 shrink-0 place-items-center rounded-xl ring-1 transition duration-300',
            on ? 'bg-[var(--p-primary)] bg-[image:var(--p-primary-grad)] text-[var(--p-primary-ink)] shadow-[var(--p-glow)] ring-white/20' : 'bg-white/[0.05] text-[var(--p-accent)] ring-white/10 group-hover:scale-105',
          )}
        >
          <Icon className="h-[18px] w-[18px]" />
        </span>
        <span className={twMerge('min-w-0', !stacked && 'pr-5')}>
          <span className="block text-sm font-semibold leading-snug text-[var(--p-ink)]">{title}</span>
          {sub && <span className="mt-0.5 block text-[11px] leading-snug text-[var(--p-muted)]">{sub}</span>}
        </span>
      </span>
      <AnimatePresence>
        {on && (
          <motion.span
            initial={{ scale: 0, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 500, damping: 28 }}
            className="absolute right-2.5 top-2.5 grid h-5 w-5 place-items-center rounded-full bg-[var(--p-primary)] text-[var(--p-primary-ink)] shadow-[0_0_12px_-2px_var(--p-primary)]"
          >
            <Check className="h-3 w-3" strokeWidth={3} />
          </motion.span>
        )}
      </AnimatePresence>
    </motion.button>
  )
}

const RANGE_CLS = [
  'h-2 w-full cursor-pointer appearance-none rounded-full outline-none',
  '[&::-webkit-slider-thumb]:h-5 [&::-webkit-slider-thumb]:w-5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full',
  '[&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-white [&::-webkit-slider-thumb]:bg-[var(--p-primary)]',
  '[&::-webkit-slider-thumb]:shadow-[0_0_0_5px_color-mix(in_oklab,var(--p-primary)_28%,transparent),0_4px_12px_rgba(0,0,0,0.45)]',
  '[&::-webkit-slider-thumb]:transition-transform [&::-webkit-slider-thumb]:duration-200 active:[&::-webkit-slider-thumb]:scale-125',
  '[&::-moz-range-thumb]:h-5 [&::-moz-range-thumb]:w-5 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-white',
  '[&::-moz-range-thumb]:bg-[var(--p-primary)] [&::-moz-range-thumb]:shadow-[0_0_0_5px_color-mix(in_oklab,var(--p-primary)_28%,transparent),0_4px_12px_rgba(0,0,0,0.45)]',
  'focus-visible:[&::-webkit-slider-thumb]:ring-4 focus-visible:[&::-webkit-slider-thumb]:ring-white/40',
].join(' ')

/** A slider with the live number in mono beside the label, and a box to type an exact value. */
function RangeField({
  label,
  unit,
  value,
  onChange,
  range,
  hint,
  placeholder,
  help,
  closed = false,
}: {
  label: string
  unit: string
  value: string
  onChange: (v: string) => void
  range: { min: number; max: number; step: number }
  hint?: React.ReactNode
  placeholder: string
  /** A "?" beside the label. */
  help?: Help
  /** The slider's top is the most allowed (a part of the roof), so no "+" after it. */
  closed?: boolean
}) {
  const n = toNum(value)
  const slider = n == null ? range.min : Math.min(range.max, Math.max(range.min, n))
  const pct = ((slider - range.min) / (range.max - range.min)) * 100
  const id = React.useId()
  return (
    <div>
      <div className="mb-2.5 flex items-center justify-between gap-3">
        <span className="inline-flex items-center gap-0.5">
          <label htmlFor={id} className="text-xs font-medium text-[var(--p-muted)]">
            {label}
          </label>
          {help && <InfoTip label={label} help={help} size="xs" className="-my-1.5" />}
        </span>
        <span className="flex items-center gap-1.5 rounded-xl border border-[var(--p-line)] bg-black/25 py-1 pl-2.5 pr-2.5 shadow-[inset_0_1px_3px_rgba(0,0,0,0.35)] transition focus-within:border-[var(--p-primary)] focus-within:ring-4 focus-within:ring-[color-mix(in_oklab,var(--p-primary)_20%,transparent)]">
          <input
            id={id}
            inputMode="numeric"
            placeholder={placeholder}
            value={value}
            onChange={(e) => onChange(e.target.value.replace(/[^\d,.]/g, ''))}
            className="w-20 bg-transparent text-right font-mono text-base font-semibold tabular-nums sm:text-sm text-[var(--p-ink)] outline-none placeholder:text-white/25"
          />
          <span className="font-mono text-[11px] text-[var(--p-muted)]">{unit}</span>
        </span>
      </div>
      <input
        type="range"
        aria-label={`${label} slider`}
        min={range.min}
        max={range.max}
        step={range.step}
        value={slider}
        onChange={(e) => onChange(e.target.value)}
        className={RANGE_CLS}
        style={{
          background: `linear-gradient(90deg, var(--p-primary) 0%, var(--p-accent) ${pct}%, rgba(255,255,255,0.1) ${pct}%, rgba(255,255,255,0.1) 100%)`,
        }}
      />
      <div className="mt-1.5 flex justify-between font-mono text-[10px] text-[var(--p-muted)] opacity-70">
        <span>{range.min.toLocaleString('en-US')}</span>
        {hint && <span className="text-center font-sans opacity-100">{hint}</span>}
        <span>
          {range.max.toLocaleString('en-US')}
          {closed ? '' : '+'}
        </span>
      </div>
    </div>
  )
}

export function PortalQuoteBuilder({
  pricing,
  projects,
  initialProjectId,
  initialSqft = null,
  tierLabel,
  terms,
  contractorName,
  recent,
  editing = null,
  practice = null,
}: {
  pricing: ClientPricing
  projects: QuoteProjectOption[]
  initialProjectId: string | null
  /** A new quote with no project: the roof size to start from (a roof record's area). */
  initialSqft?: number | null
  tierLabel: string
  terms: boolean
  /** The contractor's name, the brand on the proposal. */
  contractorName: string
  /** The recent quotes panel under the builder. */
  recent?: React.ReactNode
  /** Editing this saved quote rather than making a new one. */
  editing?: EditingQuote | null
  /** Getting started's practice kit (not saved as a quote). */
  practice?: PracticeBuilder | null
}) {
  const [first] = useState<Form>(() => {
    if (practice?.initial) return { projectId: '', draft: draftFromInputs(practice.initial.inputs), ship: { ...EMPTY_SHIP, ...(practice.initial.shipTo ?? {}) }, notes: '' }
    if (editing) return { projectId: editing.projectId ?? '', draft: draftFromInputs(editing.inputs), ship: { ...EMPTY_SHIP, ...(editing.shipTo ?? {}) }, notes: editing.notes ?? '' }
    const p = projects.find((x) => x.id === initialProjectId) ?? null
    const draft = !p && initialSqft ? { ...EMPTY_ROOF, sqft: String(initialSqft) } : portalDraftFromProject(p)
    return { projectId: p?.id ?? '', draft, ship: { ...EMPTY_SHIP, ...(p?.site ?? {}) }, notes: '' }
  })
  const [projectId, setProjectId] = useState<string>(first.projectId)
  const [draft, setDraft] = useState<RoofDraft>(first.draft)
  const [ship, setShip] = useState<ShipTo>(first.ship)
  const [notes, setNotes] = useState(first.notes)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [pending, start] = useTransition()
  // The quote as last saved (null until it is), and the answers it was saved with.
  const [saved, setSaved] = useState<SavedQuote | null>(editing ? { id: editing.id, number: editing.number, revision: editing.revision, total: editing.total, expiresAt: editing.expiresAt } : null)
  const [savedForm, setSavedForm] = useState<Form | null>(editing ? first : null)
  const [checkoutOpen, setCheckoutOpen] = useState(Boolean(editing?.checkoutOpen))
  const form: Form = { projectId, draft, ship, notes }
  const changed = savedForm ? snap(form) !== snap(savedForm) : false
  const saveState: SaveState = !saved ? 'new' : changed ? 'changed' : 'saved'
  // Worth a warning before leaving: answers given on a new quote, or changes to a saved one.
  const unsaved = saved ? changed : snap(form) !== snap(first)

  useEffect(() => {
    if (!unsaved) return
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [unsaved])

  function confirmLeave(e: React.MouseEvent) {
    if (unsaved && !window.confirm(LEAVE)) e.preventDefault()
  }

  const buyer = useMemo(() => ({ phone: 'on file', shipTo: ship }), [ship])
  const { inputs, error: inputError, result } = usePricePreview(pricing, draft, buyer)
  const project = projects.find((p) => p.id === projectId) ?? null
  const set = (patch: Partial<RoofDraft>) => setDraft((d) => ({ ...d, ...patch }))
  const app = draft.application
  const isRv = app === 'rv'
  const rvLen = toNum(draft.rvLengthFt)
  const rvSqft = isRv && rvLen && rvLen > 0 ? roofSqft({ application: 'rv', installMethod: 'over-existing', sqft: null, rvLengthFt: rvLen, seamsFt: 0, color: 'White' }) : null
  const hybrid = draft.installMethod === 'hybrid'
  // A hybrid's direct-to-deck part runs from 0 to the whole roof (less 1); the split in words once it checks out.
  const whole = isRv ? rvLen : toNum(draft.sqft)
  // Under 2 (still typing, or too small to split) there's no whole yet: the slider keeps its usual range.
  const wholeN = whole != null && Math.round(whole) >= 2 ? Math.round(whole) : null
  const deckRange = app ? { min: 0, max: wholeN ? wholeN - 1 : SIZE_RANGE[app].max, step: isRv ? 1 : SEAM_RANGE[app].step } : null
  const parsedSplit = hybrid && app ? parseRoofInputs({ ...draft, seamsFt: '' }) : null
  const split = parsedSplit && !('error' in parsedSplit) ? hybridText(parsedSplit) : null

  function pickProject(id: string) {
    setProjectId(id)
    const p = projects.find((x) => x.id === id) ?? null
    // A new quote takes the project's roof and site; a saved one keeps its own answers.
    if (p && !saved) {
      setDraft(portalDraftFromProject(p))
      setShip({ ...EMPTY_SHIP, ...(p.site ?? {}) })
    }
  }

  function save() {
    if (!inputs) return setError(inputError ?? 'Answer the roof questions first.')
    setError(null)
    setNotice(null)
    const at = form
    const answers = { inputs, projectId: projectId || null, shipTo: ship.street || ship.city || ship.zip ? ship : null, notes }
    start(async () => {
      if (practice) {
        // Practice: practice.save checks it and moves on; nothing is saved as a quote.
        const p = await practice.save({ ...answers, projectId: null })
        if (!p.ok) setError(p.error)
        return
      }
      const r = saved ? await updatePortalQuote(saved.id, { ...answers, revision: saved.revision }) : await createPortalQuote(answers)
      if (!r.ok) return setError(r.error)
      if (r.quote) setSaved(r.quote)
      setSavedForm(at)
      setCheckoutOpen(false)
      setNotice(r.message ?? 'Saved')
      // Now editing the saved quote: a reload (or Back from the quote) opens it again here.
      if (!saved && r.quote) window.history.replaceState(null, '', `/portal/quotes/${r.quote.id}/edit/`)
    })
  }

  function discard() {
    if (!savedForm) return
    setProjectId(savedForm.projectId)
    setDraft(savedForm.draft)
    setShip(savedForm.ship)
    setNotes(savedForm.notes)
    setError(null)
    setNotice(null)
  }

  const lines = result && inputs ? stripCosts(result.lines) : null
  // The discount everyone gets reads "Sale" here, not "Live offer" (that's not how long the price is held).
  const totals = result && inputs ? { ...result, tier_name: portalDiscountName(result.tier_name) } : null
  const place = [ship.city, ship.state].filter(Boolean).join(', ')
  const coats = Math.max(1, Math.round(pricing.settings.coverage.coats || 2))
  const hours = pricing.settings.offer_hours
  const firstBand = (pricing.priceList.bands[0]?.minSqft ?? 1500).toLocaleString('en-US')

  return (
    <>
      <Link
        href={practice ? '/portal/get-started/' : saved ? `/portal/quotes/${saved.id}/` : project ? `/portal/projects/${project.id}/` : '/portal/quotes/'}
        onClick={confirmLeave}
        className="group mb-4 inline-flex items-center gap-1.5 text-sm text-[var(--p-muted)] transition hover:text-[var(--p-ink)]"
      >
        <ArrowLeft className="h-4 w-4 transition group-hover:-translate-x-0.5" /> {practice ? 'All steps' : saved ? `Quote ${saved.number}` : project ? project.name : 'All quotes'}
      </Link>
      <ViewHeader
        kicker={saved ? `Quote builder · ${saved.number}` : 'Quote builder'}
        title={saved ? 'Change this quote' : 'Price a roof in minutes'}
        help={
          saved
            ? {
                what: 'Change this saved quote: its project, roof, color, ship-to or notes. The price on the right changes as you go.',
                points: [
                  `Save changes prices it again at today’s prices, as the next revision, held for ${hours} hours.`,
                  'If checkout is open for this quote, saving closes it and its payment link stops working.',
                  'Your customer proposal keeps its saved prices until you save the proposal again.',
                ],
              }
            : {
                what: 'Price the Crazy Seal materials for one roof. Answer the questions on the left; the price on the right changes as you go.',
                points: [
                  'It’s your price from Crazy Seal, with your discount. It’s not your customer’s price.',
                  `Save the quote to keep it. The price is then held for ${hours} hours.`,
                  'Then open the quote to order the materials, or to build a proposal for your customer.',
                ],
              }
        }
        description={
          saved
            ? `Change the roof, ship-to or project, then save. Each save prices it again at today’s prices, at your price: ${tierLabel}.`
            : `Every gallon and tube priced live: the small-roof price under ${(pricing.priceList.bands[0]?.minSqft ?? 1500).toLocaleString('en-US')} sq ft, project pricing by roof size above, at your price: ${tierLabel}.`
        }
      />

      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 xl:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
        <Panel className="min-w-0">
          <div className="space-y-6">
            <Step
              n={1}
              title="Project"
              help={
                saved
                  ? 'The job this quote is for. Picking another job here doesn’t change your answers below.'
                  : 'The job this quote is for. Pick one and its roof size, seams, color and address fill in. Pick “No project” to just check a price.'
              }
            >
              <select className={selectCls} value={projectId} onChange={(e) => pickProject(e.target.value)} aria-label="Project">
                <option value="">No project (just pricing)</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <p className="mt-2 text-[11px] leading-relaxed text-[var(--p-muted)]">
                {saved ? 'Quoting a project in Lead moves it to Quoted. Your answers below stay as they are.' : 'Quoting a project in Lead moves it to Quoted. Its size, seams, color and site fill in below.'}
              </p>
            </Step>

            <Step
              n={2}
              title="The roof"
              help={{
                what: 'What kind of roof it is, and what the coating goes over. This changes how much Crazy Seal you need, and an RV roof is always at the small-roof price.',
                points: ['Hybrid: part of the roof comes off down to the wood for a repair, and the rest gets coated over the existing roof. You say how much goes direct to deck in the next step.'],
              }}
            >
              <fieldset>
                <legend className="mb-2 text-xs font-medium text-[var(--p-muted)]">What are you sealing?</legend>
                <div className="grid gap-2 sm:grid-cols-3">
                  {APPLICATIONS.map((a) => (
                    <ToggleCard key={a.key} stacked on={app === a.key} onClick={() => set(a.key === 'rv' && app !== 'rv' ? { application: a.key, seamsFt: '' } : { application: a.key })} icon={APPLICATION_CARD[a.key].icon} title={a.label} sub={APPLICATION_CARD[a.key].sub} />
                  ))}
                </div>
              </fieldset>
              <fieldset className="mt-4">
                <legend className="mb-2 text-xs font-medium text-[var(--p-muted)]">What does it go over?</legend>
                <div className="grid gap-2 sm:grid-cols-3">
                  {INSTALL_METHODS.map((m) => (
                    <ToggleCard
                      key={m.key}
                      stacked
                      on={draft.installMethod === m.key}
                      onClick={() => setDraft((d) => withMethod(d, m.key))}
                      icon={METHOD_CARD[m.key].icon}
                      title={METHOD_CARD[m.key].title}
                      sub={METHOD_CARD[m.key].sub}
                    />
                  ))}
                </div>
              </fieldset>
            </Step>

            <AnimatePresence initial={false}>
              {app && (
                <motion.div
                  key="size"
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={{ duration: 0.45, ease: EASE_OUT_EXPO }}
                  className="space-y-6 overflow-hidden"
                >
                  <Step
                    n={3}
                    title={isRv ? 'Size' : 'Size and seams'}
                    help={{
                      what: isRv ? `The RV’s length in feet. We figure the roof at ${RV_ROOF_WIDTH_FT} ft wide.` : 'The roof area to coat, in square feet (length × width).',
                      points: [
                        ...(hybrid ? [`Direct to deck: ${isRv ? 'the feet of the RV’s length' : 'the square feet'} where the old roof comes off down to the wood. The rest is coated over the existing roof.`] : []),
                        isRv
                          ? `No seams for an RV: it gets Crazy Patch the way Crazy Seal’s RV kits do, a gallon (two on bare decking from ${DECK_TWO_GALLON_SQFT / RV_ROOF_WIDTH_FT} ft${hybrid ? ', counting only the direct-to-deck part' : ''}).`
                          : `Seams and flashing: the feet of seams to patch first. They set how much Crazy Patch you need. Left empty, a roof up to ${FLAT_KIT_MAX_SQFT} sq ft still gets its kit’s Crazy Patch, and a bigger one gets none.`,
                        'Drag the slider, or type the exact number in the box.',
                      ],
                    }}
                  >
                    <div className="space-y-5">
                      {isRv ? (
                        <RangeField
                          label="RV length"
                          unit="ft"
                          placeholder="32"
                          value={draft.rvLengthFt}
                          onChange={(rvLengthFt) => set({ rvLengthFt })}
                          range={SIZE_RANGE.rv}
                          hint={rvSqft ? `≈ ${rvSqft.toLocaleString('en-US')} sq ft at ${RV_ROOF_WIDTH_FT} ft wide` : `Figured at ${RV_ROOF_WIDTH_FT} ft wide`}
                        />
                      ) : (
                        <RangeField label="Roof area" unit="sq ft" placeholder="2,400" value={draft.sqft} onChange={(sqft) => set({ sqft })} range={SIZE_RANGE[app]} hint="Length × width to coat" />
                      )}
                      {hybrid && deckRange && (
                        <RangeField
                          label={isRv ? 'Direct to deck (of the length)' : 'Direct to deck'}
                          unit={isRv ? 'ft' : 'sq ft'}
                          placeholder={isRv ? '8' : '400'}
                          value={(isRv ? draft.deckLengthFt : draft.deckSqft) ?? ''}
                          onChange={(v) => set(isRv ? { deckLengthFt: v } : { deckSqft: v })}
                          range={deckRange}
                          closed={wholeN != null}
                          help={deckHelp(isRv)}
                          hint={split ?? 'The rest goes over the existing roof'}
                        />
                      )}
                      {!isRv ? (
                        <RangeField
                          label="Seams and flashing"
                          unit="ft"
                          placeholder="0"
                          value={draft.seamsFt}
                          onChange={(seamsFt) => set({ seamsFt })}
                          range={SEAM_RANGE[app]}
                          hint="To patch first · optional"
                        />
                      ) : (
                        draft.seamsFt.trim() !== '' && (
                          // Only a saved RV quote can still have seams (a rep's, typed in the admin): show them, and let them go.
                          <p className="flex flex-wrap items-center gap-x-2 text-[11px] leading-relaxed text-[var(--p-muted)]">
                            <span>
                              This quote has {(toNum(draft.seamsFt) ?? 0).toLocaleString('en-US')} ft of seams, which can raise its Crazy Patch. RV quotes don’t ask for seams, so once removed they can’t be added back here.
                            </span>
                            <button type="button" onClick={() => set({ seamsFt: '' })} className="font-semibold text-[var(--p-ink)] underline underline-offset-2 hover:no-underline">
                              Remove
                            </button>
                          </p>
                        )
                      )}
                    </div>
                  </Step>

                  <Step n={4} title="Color">
                    <div className="grid grid-cols-3 gap-2">
                      {ROOF_COLORS.map((c) => {
                        const on = draft.color === c
                        return (
                          <motion.button
                            key={c}
                            type="button"
                            aria-pressed={on}
                            whileTap={{ scale: 0.96 }}
                            onClick={() => set({ color: c })}
                            className={twMerge(
                              'flex min-w-0 flex-col items-center gap-1.5 rounded-2xl border px-2 py-2.5 text-center text-sm font-semibold text-[var(--p-ink)] transition duration-300 min-[480px]:flex-row min-[480px]:gap-3 min-[480px]:px-3 min-[480px]:text-left',
                              on
                                ? 'border-[var(--p-primary)] bg-[color-mix(in_oklab,var(--p-primary)_12%,transparent)] shadow-[0_12px_28px_-18px_var(--p-primary)]'
                                : 'border-[var(--p-line)] bg-white/[0.03] hover:-translate-y-0.5 hover:border-white/25',
                            )}
                          >
                            <motion.span
                              aria-hidden="true"
                              animate={{ scale: on ? 1.08 : 1 }}
                              transition={{ type: 'spring', stiffness: 400, damping: 20 }}
                              className={twMerge('h-8 w-8 shrink-0 rounded-full shadow-[inset_0_-3px_6px_rgba(0,0,0,0.18),0_4px_10px_-4px_rgba(0,0,0,0.6)] ring-2', on ? 'ring-[var(--p-primary)]' : 'ring-white/15')}
                              style={{ background: SWATCH[c] }}
                            />
                            {c}
                          </motion.button>
                        )
                      })}
                    </div>
                  </Step>
                </motion.div>
              )}
            </AnimatePresence>

            <Step
              n={app ? 5 : 3}
              title="Ship to"
              hint={<MapPin className="h-4 w-4 text-[var(--p-accent)]" />}
              help={{
                what: 'Where Crazy Seal sends the materials. A bigger order needs the full address before you can order.',
                points: [
                  `Under ${usd(pricing.settings.free_shipping_over, false)} of materials, you pay shipping at checkout. From ${usd(pricing.settings.free_shipping_over, false)}, shipping is free.`,
                  `From ${usd(pricing.settings.free_shipping_under, false)}, it goes by freight truck, and Crazy Seal works out the freight cost.`,
                  'Notes are for Crazy Seal’s team. Your customer doesn’t see them.',
                ],
              }}
            >
              <div className="grid grid-cols-6 gap-2">
                <input className={`${portalInput} col-span-6`} placeholder="Street address" value={ship.street ?? ''} onChange={(e) => setShip({ ...ship, street: e.target.value })} />
                <input className={`${portalInput} col-span-6 sm:col-span-3`} placeholder="City" value={ship.city ?? ''} onChange={(e) => setShip({ ...ship, city: e.target.value })} />
                <input className={`${portalInput} col-span-2 px-2 text-center sm:col-span-1`} placeholder="ST" maxLength={2} value={ship.state ?? ''} onChange={(e) => setShip({ ...ship, state: e.target.value.toUpperCase() })} />
                <input className={`${portalInput} col-span-4 sm:col-span-2`} placeholder="ZIP" inputMode="numeric" value={ship.zip ?? ''} onChange={(e) => setShip({ ...ship, zip: e.target.value })} />
              </div>
              <textarea className={`${portalInput} mt-2`} rows={2} placeholder="Notes for Crazy Seal (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} />
            </Step>

            <AnimatePresence initial={false}>
              {inputError && app && (
                <motion.p
                  key="err"
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  className="rounded-xl bg-[color-mix(in_oklab,var(--p-accent)_12%,transparent)] px-3 py-2 text-xs font-medium text-[var(--p-accent)] ring-1 ring-[color-mix(in_oklab,var(--p-accent)_30%,transparent)]"
                >
                  {inputError}
                </motion.p>
              )}
            </AnimatePresence>

            <p className="flex gap-2 rounded-xl bg-white/[0.04] p-3 text-[11px] leading-relaxed text-[var(--p-muted)] ring-1 ring-white/[0.06]">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--p-accent)]" />
              Quantities use Crazy Seal’s coverage rates ({coats} coat{coats === 1 ? '' : 's'}). Crazy Seal prices the quote again each time you save it and holds the price for {pricing.settings.offer_hours} hours; after that you can refresh it at the day’s prices.
            </p>
          </div>
        </Panel>

        <div className="min-w-0 xl:sticky xl:top-24">
          <ProposalSheet
            brandName={contractorName}
            preparedFor={project?.name ?? 'Price check (no project)'}
            subtitle={inputs ? roofSummary(inputs) + (place ? ` · ships to ${place}` : '') : null}
            meta={[tierLabel]}
            live
            lines={lines}
            totals={totals}
            offer={result?.lines.length ? <span className="inline-flex items-center gap-1.5"><Clock className="h-3.5 w-3.5" /> Price held {pricing.settings.offer_hours} hours once saved</span> : null}
            notices={
              result && inputs ? (
                <>
                  <SheetNote icon={<BadgePercent className="h-3.5 w-3.5" />}>
                    <span className="inline-flex items-center gap-0.5">
                      {basisLabel(result.basis)}
                      <InfoTip
                        label="Small-roof or project price"
                        size="xs"
                        className="-my-1.5 text-slate-400 hover:text-[#3F7F0C] aria-expanded:text-[#3F7F0C]"
                        help={{
                          what: 'How Crazy Seal’s full price is set for this roof.',
                          points: [
                            `Every RV roof, and any roof under ${firstBand} sq ft, is at the small-roof price. It’s Crazy Seal’s price to you, not your customer’s.`,
                            'Bigger roofs get project prices, set by the roof’s size.',
                            'Then your best discount, if you have one, comes off the full price.',
                          ],
                        }}
                      />
                    </span>
                  </SheetNote>
                  {result.shipping === 'free' && result.shipping_total == null && (
                    <SheetNote icon={<Truck className="h-3.5 w-3.5" />}>
                      Shipping is calculated at checkout. Free from {usd(pricing.settings.free_shipping_over, false)} ({usd(pricing.settings.free_shipping_over - result.total)} more).
                    </SheetNote>
                  )}
                  {result.unavailable.length > 0 && (
                    <SheetNote tone="warn" icon={<PackageX className="h-3.5 w-3.5" />}>
                      {result.unavailable.join(', ')} can’t be priced online; Crazy Seal will add it.
                    </SheetNote>
                  )}
                  {result.shipping === 'freight' && <SheetNote icon={<Truck className="h-3.5 w-3.5" />}>Ships freight: Crazy Seal quotes the freight before you order.</SheetNote>}
                  {terms && <SheetNote icon={<Wallet className="h-3.5 w-3.5" />}>You’re on payment terms: Crazy Seal will invoice you when you order.</SheetNote>}
                </>
              ) : null
            }
            footer={
              <QuoteSavePanel
                state={saveState}
                saved={saved}
                canSave={Boolean(result?.lines.length)}
                pending={pending}
                checkoutOpen={checkoutOpen}
                offerHours={pricing.settings.offer_hours}
                error={error}
                notice={saveState === 'saved' ? notice : null}
                cancelHref={practice ? '/portal/get-started/' : project ? `/portal/projects/${project.id}/` : '/portal/quotes/'}
                onSave={save}
                onDiscard={discard}
                onLeave={confirmLeave}
                practice={Boolean(practice)}
              />
            }
          />
          {saved && (
            <div className="mt-3 flex items-center justify-center gap-0.5">
              <DeleteQuoteButton quoteId={saved.id} number={saved.number} summary={!changed && inputs ? roofSummary(inputs) : undefined} total={saved.total} />
              <InfoTip
                label="Delete quote"
                size="xs"
                help="Removes this saved quote for your whole team, with its customer proposal and history. It asks you first, and it can’t be undone."
              />
            </div>
          )}
        </div>
      </div>

      {recent && <div className="mt-5">{recent}</div>}
    </>
  )
}
