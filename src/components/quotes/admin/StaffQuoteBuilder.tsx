'use client'

import React, { useEffect, useMemo, useRef, useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { motion, useReducedMotion } from 'framer-motion'
import { ArrowLeft, ArrowRight, BadgePercent, Check, ExternalLink, Info, Loader2, Mail, PackageX, PenLine, Plus, Save, Send, Truck, Wallet } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { dateTime, money } from '@/lib/portal/admin/format'
import { roofSummary, shippingCopy } from '@/lib/pricing/engine'
import type { ClientPricing } from '@/lib/pricing/load'
import { discountLabel, MISSING_LABEL, type RoofInputs, type ShipTo } from '@/lib/pricing/types'
import type { AdminQuoteContractorContext } from '@/lib/quotes/admin-builder'
import { createAdminQuote, loadAdminQuoteContractor, type AdminQuoteSent } from '@/lib/quotes/admin-create'
import type { QuoteCustomerHit } from '@/lib/quotes/customer-search'
import { editSaved } from '@/lib/quotes/send-state'
import { sendStaffQuote, updateStaffQuote } from '@/lib/quotes/staff-edit'
import { BackLink, Badge, InfoTip, PageHeader } from '@/components/portal/admin/ui'
import { BUTTON, inputCls, labelCls, textareaCls } from '@/components/portal/admin/styles'
import { PriceLockBanner } from '../PriceLock'
import { draftFromInputs, draftFromProject } from '../PortalQuoteBuilder'
import {
  AnimatedUsd,
  APPLICATION_TILES,
  Ask,
  FlowProgress,
  FlowSkinProvider,
  GREEN_BTN,
  Heading,
  KeyCap,
  METHOD_TILES,
  ROOF_STEPS,
  RoofQuestionScreen,
  roofChoices,
  roofStepAnswered,
  roofStepApplies,
  StepScreens,
  useChoiceKeys,
  type RoofStepKey,
} from '../QuoteFlow'
import { EMPTY_ROOF, usePricePreview, type RoofDraft } from '../RoofQuestions'
import { AdminQuoteLines } from './AdminQuoteLines'
import { CopyButton } from './CopyButton'
import { CustomerFinder, type NewCustomerSeed } from './CustomerFinder'
import { MobilePriceBar, PriceRail, type RailStep } from './PriceRail'

/**
 * Admin > Quotes > New quote (and a quote's Edit): the sales rep's phone
 * call, one question at a time like the website's Quote mode, in the
 * admin's colours. Who's calling (search Shopify customers, contractors and
 * past quotes, or add someone new), then the public builder's roof
 * questions (QuoteFlow), with seams asked of an RV too (optional), then the kit with the staff's extras (a staff
 * price, freight, ship-to, notes), then Send: the quote, its 72-hour price
 * lock and a pay link, by email; "Copy link" to text it. The live price is
 * always in view (a rail on wide screens, a bar along the bottom on phones),
 * and every step can be opened again from it.
 *
 * Keys: number keys pick a choice, Enter continues, and the search takes
 * arrow keys. Prices are worked out in the browser as the buyer will see
 * them; the server prices the quote again when it's saved.
 */

type Step = 'customer' | RoofStepKey | 'kit' | 'send' | 'sent'
type Audience = 'public' | 'contractor'
type Buyer = { name: string; email: string; phone: string; company: string }
type StaffPrice = { discountPct: string; freight: string; reason: string }

const ORDER: Step[] = ['customer', ...ROOF_STEPS, 'kit', 'send']
/** The steps for this roof: a hybrid is also asked how much goes direct to deck (wave2/7). */
const orderFor = (d: Pick<RoofDraft, 'installMethod'>): Step[] => ORDER.filter((s) => s === 'customer' || s === 'kit' || s === 'send' || roofStepApplies(s as RoofStepKey, d))
/** The answers that make a roof (and its price). */
const ROOF_KEYS = ['application', 'installMethod', 'sqft', 'rvLengthFt', 'deckLengthFt', 'deckSqft', 'seamsFt', 'color'] as const
const EMPTY_BUYER: Buyer = { name: '', email: '', phone: '', company: '' }
const EMPTY_SHIP: ShipTo = { street: '', city: '', state: '', zip: '' }
const NO_PRICE: StaffPrice = { discountPct: '', freight: '', reason: '' }
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const STEP_LABEL: Record<Exclude<Step, 'sent'>, string> = {
  customer: 'Customer',
  application: 'Sealing',
  method: 'Goes over',
  size: 'Size',
  deck: 'To deck',
  seams: 'Seams',
  color: 'Color',
  kit: 'The kit',
  send: 'Send',
}

/**
 * The developer preview (/print/staff-quote-preview/, `next dev` with QUOTE_MODE_PREVIEW=1 only):
 * made-up people to find, a made-up contractor to price, and a Send that saves and sends nothing.
 */
export interface StaffQuotePreview {
  hits: QuoteCustomerHit[]
  contractor: AdminQuoteContractorContext | null
  /** Where "Open" goes after the pretend send. */
  quoteHref: string
}

/** A saved quote, opened to change it before checkout. */
export interface StaffQuoteEditing {
  id: string
  number: string
  revision: number
  audience: Audience
  buyer: Buyer
  inputs: RoofInputs
  shipTo: ShipTo | null
  notes: string
  staffPrice: StaffPrice | null
  /** The buyer's quote page and the pay link they have now (it stops working once a change is saved). */
  link: string
  payUrl: string | null
  /** When its current price lock ends (a change to the roof, ship-to or staff price starts a new one). */
  expiresAt: string
}

function buyerFrom(ctx: AdminQuoteContractorContext | null): Buyer {
  if (!ctx) return EMPTY_BUYER
  const c = ctx.contractor
  return { name: c.contact || c.name, email: c.email ?? '', phone: c.phone ?? '', company: c.company ?? '' }
}

/** A staff price as the engine takes it, ignoring what isn't a number yet. */
function overrideFrom(p: StaffPrice): { discountPct: number | null; freight: number | null } | null {
  const n = (v: string, max: number) => {
    const s = v.replace(/[$,%\s]/g, '')
    if (!s) return null
    const x = Number(s)
    return Number.isFinite(x) && x >= 0 && x <= max ? x : null
  }
  const discountPct = n(p.discountPct, 99.99)
  const freight = n(p.freight, 1_000_000)
  return discountPct == null && freight == null ? null : { discountPct, freight }
}

/** When a price locked now ends, in the admin's store time like every other date here (dateTime). */
function lockedUntil(hours: number, from = Date.now()): string {
  return dateTime(new Date(from + hours * 3_600_000).toISOString())
}

const firstName = (name: string) => name.trim().split(/\s+/)[0] || 'them'

function Field({ label, hint, help, children, className }: { label: React.ReactNode; hint?: React.ReactNode; help?: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={twMerge(labelCls, 'text-[11.5px]', className)}>
      <span className="flex items-baseline justify-between gap-2">
        <span className="inline-flex items-center gap-0.5">
          {label}
          {help && <InfoTip label={typeof label === 'string' ? label : 'this field'} help={help} size="xs" className="-my-1" />}
        </span>
        {hint && <span className="text-[10.5px] font-normal text-adm-faint">{hint}</span>}
      </span>
      {children}
    </label>
  )
}

// 16px on phones (text-base from inputCls), or iPhones zoom in when a field is tapped.
const BIG_INPUT = twMerge(inputCls, 'h-10 rounded-lg sm:text-[13.5px]')

function Note({ icon, tone = 'info', children }: { icon: React.ReactNode; tone?: 'info' | 'warn'; children: React.ReactNode }) {
  return (
    <p className={twMerge('flex gap-2 rounded-lg px-3 py-2 text-left text-[12.5px] leading-snug ring-1 ring-inset', tone === 'warn' ? 'bg-amber-400/10 text-adm-warn ring-amber-400/30' : 'bg-adm-ink/[0.03] text-adm-text ring-adm-line')}>
      <span className="mt-px shrink-0 opacity-80">{icon}</span>
      <span>{children}</span>
    </p>
  )
}

export function StaffQuoteBuilder({
  publicPricing,
  showCost,
  hours,
  myRepName,
  blocked,
  canSearchCustomers,
  repMaxDiscountPct,
  initial,
  editing = null,
  demo = null,
}: {
  publicPricing: ClientPricing
  showCost: boolean
  hours: number
  /** The signed-in admin's sales rep name, when they're a rep (the quote is theirs). */
  myRepName: string | null
  /** Why this admin can't save a quote (a Sales rep whose login isn't linked to a rep). */
  blocked: string | null
  /** The admin's role can open Customers (the search includes Shopify customers). */
  canSearchCustomers: boolean
  /** How much a Sales rep may take off (Pricing → Rules); null for other roles. */
  repMaxDiscountPct: number | null
  /** The contractor from ?contractor= (or the edited quote's), already loaded. */
  initial: AdminQuoteContractorContext | null
  editing?: StaffQuoteEditing | null
  /** The developer preview: nothing is read from or written to the server (see StaffQuotePreview). */
  demo?: StaffQuotePreview | null
}) {
  const router = useRouter()
  const reduce = useReducedMotion()
  const isEdit = Boolean(editing)
  const [nav, setNav] = useState<{ step: Step; dir: 1 | -1; moved: boolean }>({ step: isEdit ? 'kit' : 'customer', dir: 1, moved: false })
  const [who, setWho] = useState<'search' | 'details'>(isEdit || initial ? 'details' : 'search')
  const [origin, setOrigin] = useState<QuoteCustomerHit | null>(null)
  const [audience, setAudience] = useState<Audience>(editing?.audience ?? (initial ? 'contractor' : 'public'))
  const [picked, setPicked] = useState<AdminQuoteContractorContext | null>(initial)
  const [buyer, setBuyer] = useState<Buyer>(editing?.buyer ?? buyerFrom(initial))
  const [projectId, setProjectId] = useState('')
  const [draft, setDraft] = useState<RoofDraft>(() => (editing ? draftFromInputs(editing.inputs) : EMPTY_ROOF))
  const [colorChosen, setColorChosen] = useState(isEdit)
  // The roof questions the rep has been shown: a new quote asks each one once (even one with a
  // default, like seams), then Continue skips what's answered. A saved quote has seen them all.
  const [seen, setSeen] = useState<ReadonlySet<Step>>(() => new Set<Step>(isEdit ? ORDER : []))
  const [ship, setShip] = useState<ShipTo>(editing?.shipTo ? { ...EMPTY_SHIP, ...editing.shipTo } : EMPTY_SHIP)
  const [notes, setNotes] = useState(editing?.notes ?? '')
  const [staffPrice, setStaffPrice] = useState<StaffPrice>(editing?.staffPrice ?? NO_PRICE)
  const [priceOpen, setPriceOpen] = useState(Boolean(editing?.staffPrice))
  const [stepError, setStepError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loadingKey, setLoadingKey] = useState<string | null>(null)
  const [sent, setSent] = useState<(AdminQuoteSent & { id: string; number: string; total: number; link: string; expiresAt: string }) | null>(null)
  const [savingAs, setSavingAs] = useState<'send' | 'save' | null>(null)
  const [, startLoading] = useTransition()
  const [saving, startSaving] = useTransition()
  const timer = useRef<number | undefined>(undefined)
  // When the builder was opened: whether an edited quote's lock had already ended.
  const [openedAt] = useState(() => Date.now())
  const cardRef = useRef<HTMLDivElement>(null)

  const step = nav.step
  const isCustomer = audience === 'public'
  const c = picked?.contractor ?? null
  const pricing = audience === 'contractor' && picked ? picked.pricing : publicPricing
  const previewBuyer = useMemo(() => ({ phone: buyer.phone, shipTo: ship }), [buyer.phone, ship])
  const override = useMemo(() => overrideFrom(staffPrice), [staffPrice])
  const preview = usePricePreview(pricing, draft, previewBuyer, override)
  const result = preview.result
  const priced = Boolean(result && result.lines.length)
  const settings = pricing.settings
  const onTerms = audience === 'contractor' && c?.paymentTerms === 'terms'
  // What a pay link needs: a phone from capture_phone_at, a full ship-to from capture_address_at (the public builder's rules).
  const missing = priced && !onTerms ? result!.missing : []
  const freightNeeded = priced && result!.shipping === 'freight' && result!.shipping_total == null
  const discountTyped = overrideFrom({ ...staffPrice, freight: '' })?.discountPct ?? null
  // The price an Admin set on a saved quote (discount and freight), kept as it is on the same roof,
  // isn't the rep's to justify (the server checks the same; a changed roof or new freight beside that
  // discount needs an Admin, as Price override always did).
  const keptPrice = editing?.staffPrice ? overrideFrom(editing.staffPrice) : null
  const keptDiscount = keptPrice?.discountPct ?? null
  const sameFreight = (overrideFrom(staffPrice)?.freight ?? null) === (keptPrice?.freight ?? null)
  const sameRoof = Boolean(editing && preview.inputs && ROOF_KEYS.every((k) => (preview.inputs![k] ?? null) === (editing.inputs[k] ?? null)))
  const overLimit = repMaxDiscountPct != null && discountTyped != null && discountTyped > repMaxDiscountPct && !(sameRoof && sameFreight && discountTyped === keptDiscount)
  const pctInvalid = staffPrice.discountPct.trim() !== '' && discountTyped == null
  const reasonNeeded = discountTyped != null && !staffPrice.reason.trim()

  // Edit: whether saving makes a new price (and a new lock), or keeps the lock the buyer has. Only
  // the roof, the ship-to address and the staff price change the price; an ended lock is priced
  // again when it's sent.
  const priceWillChange = Boolean(
    editing &&
      (!preview.inputs ||
        ROOF_KEYS.some((k) => (preview.inputs![k] ?? null) !== (editing.inputs[k] ?? null)) ||
        (['street', 'city', 'state', 'zip'] as const).some((k) => ((ship[k] ?? '') || null) !== ((editing.shipTo?.[k] ?? '') || null)) ||
        JSON.stringify(overrideFrom(staffPrice)) !== JSON.stringify(overrideFrom(editing.staffPrice ?? NO_PRICE))),
  )
  const lockEnded = Boolean(editing) && Date.parse(editing!.expiresAt) <= openedAt
  const keepsLock = Boolean(editing) && !priceWillChange && !lockEnded
  // Edit: the buyer's details (in the pay link's draft) or a new price close the pay link they have.
  // Compared as the server does (updateStaffQuote): the email ignoring case, the rest exactly.
  const detailsWillChange = Boolean(
    editing &&
      (buyer.email.trim().toLowerCase() !== editing.buyer.email.trim().toLowerCase() ||
        (['name', 'phone', 'company'] as const).some((k) => buyer[k].trim() !== editing.buyer[k].trim())),
  )
  const closesPayLink = Boolean(editing) && (priceWillChange || detailsWillChange || lockEnded)

  const customerReady = who === 'details' && Boolean(buyer.name.trim()) && EMAIL_RE.test(buyer.email.trim()) && (isCustomer || Boolean(picked))
  // A step this roof isn't asked (a non-hybrid's direct-to-deck) counts as answered.
  const answered = (s: RoofStepKey, d = draft, chosen = colorChosen, seenNow = seen) => !roofStepApplies(s, d) || (seenNow.has(s) && roofStepAnswered(s, d, chosen))
  const roofReady = ROOF_STEPS.every((s) => answered(s))
  const order = orderFor(draft)
  const pricingLabel = isCustomer ? 'Customer price · our website’s' : c ? `Contractor · ${c.priceLabel}` : 'Contractor price'

  // Keep the card in view as it changes: a long kit can leave its top above the screen.
  useEffect(() => {
    if (!nav.moved) return
    const el = cardRef.current
    if (!el) return
    const top = el.getBoundingClientRect().top
    if (top < 60) window.scrollTo({ top: window.scrollY + top - 72, behavior: reduce ? 'auto' : 'smooth' })
  }, [nav.step, nav.moved, reduce])
  useEffect(() => () => window.clearTimeout(timer.current), [])

  function go(target: Step) {
    window.clearTimeout(timer.current)
    setStepError(null)
    setError(null)
    setSeen((prev) => (prev.has(target) ? prev : new Set([...prev, target])))
    setNav((prev) => ({ step: target, dir: ORDER.indexOf(target) >= ORDER.indexOf(prev.step) || target === 'sent' ? 1 : -1, moved: true }))
  }

  /** After a step: the next one still to answer, or the kit when the roof is done. */
  function nextAfter(from: Step, d = draft, chosen = colorChosen, seenNow = seen): Step {
    const steps = orderFor(d)
    const i = steps.indexOf(from)
    for (const s of steps.slice(i + 1)) {
      if (s === 'kit' || s === 'send') return 'kit'
      if (s === 'customer') continue
      if (!answered(s as RoofStepKey, d, chosen, seenNow)) return s
    }
    return 'kit'
  }

  function back() {
    if (step === 'customer' && who === 'details' && !isEdit) return setWho('search')
    const i = order.indexOf(step)
    if (i > 0) go(order[i - 1])
  }

  /** A choice answers its question: show it picked, then slide on. */
  function choose(patch: Partial<RoofDraft>) {
    const nextDraft = { ...draft, ...patch }
    const chosen = colorChosen || 'color' in patch
    // Seams given for a flat roof don't fit an RV, or the other way round: switching asks them again.
    const switched = Boolean(patch.application && draft.application) && (patch.application === 'rv') !== (draft.application === 'rv')
    const nextSeen = switched ? new Set([...seen].filter((s) => s !== 'seams')) : seen
    if (switched) setSeen(nextSeen)
    setDraft(nextDraft)
    window.clearTimeout(timer.current)
    const target = nextAfter(step, nextDraft, chosen, nextSeen)
    timer.current = window.setTimeout(() => go(target), reduce ? 0 : 320)
  }

  useChoiceKeys(
    step,
    (i) => {
      const choice = roofChoices(step)[i]
      if (!choice) return
      if ('color' in choice) setColorChosen(true)
      choose(choice)
    },
    ['application', 'method', 'color'].includes(step),
  )

  // ─── The customer ────────────────────────────────────────────────────

  function pickHit(hit: QuoteCustomerHit) {
    setError(null)
    const base: Buyer = { name: hit.name, email: hit.email ?? '', phone: hit.phone ?? '', company: hit.company ?? '' }
    if (hit.contractor) {
      setLoadingKey(hit.key)
      startLoading(async () => {
        const r = demo ? (demo.contractor ? { ok: true as const, data: demo.contractor } : { ok: false as const, error: 'No contractor in the preview.' }) : await loadAdminQuoteContractor(hit.contractor!.id)
        setLoadingKey(null)
        if (!r.ok) return setError(r.error)
        const own = buyerFrom(r.data)
        setPicked(r.data)
        setAudience('contractor')
        setBuyer({ name: base.name || own.name, email: base.email || own.email, phone: base.phone || own.phone, company: base.company || own.company })
        setShip(hit.shipTo ? { ...EMPTY_SHIP, ...hit.shipTo } : EMPTY_SHIP)
        setProjectId('')
        setOrigin(hit)
        setWho('details')
      })
      return
    }
    setPicked(null)
    setAudience('public')
    setBuyer(base)
    setShip(hit.shipTo ? { ...EMPTY_SHIP, ...hit.shipTo } : EMPTY_SHIP)
    setProjectId('')
    setOrigin(hit)
    setWho('details')
  }

  function addNew(seed: NewCustomerSeed) {
    setError(null)
    setPicked(null)
    setAudience('public')
    setBuyer({ ...EMPTY_BUYER, ...seed })
    setShip(EMPTY_SHIP)
    setProjectId('')
    setOrigin(null)
    setWho('details')
  }

  function pickProject(id: string) {
    setProjectId(id)
    const p = c?.projects.find((x) => x.id === id)
    if (p) {
      setDraft(draftFromProject(p))
      setColorChosen(Boolean(p.color))
      if (p.site) setShip({ ...EMPTY_SHIP, ...p.site })
    }
  }

  function customerContinue(e?: React.FormEvent) {
    e?.preventDefault()
    if (!buyer.name.trim()) return setStepError('Add their name.')
    if (!EMAIL_RE.test(buyer.email.trim())) return setStepError('Add an email the quote can go to.')
    if (buyer.phone.trim() && buyer.phone.replace(/\D/g, '').length < 10) return setStepError('Check the phone number: it needs 10 digits.')
    go(nextAfter('customer'))
  }

  // ─── Saving and sending ──────────────────────────────────────────────

  /** What stops the kit being sent, as the kit screen checks it (the customer is checked on Send). */
  function kitProblem(): string | null {
    if (!preview.inputs || !result) return preview.error ?? 'Answer the roof questions first.'
    if (!priced) return 'Nothing on this roof can be priced. Quote it by hand.'
    if (pctInvalid) return 'The staff discount is a percent from 0 to 99.'
    if (overLimit)
      return discountTyped === keptDiscount
        ? sameRoof
          ? `Sales reps can discount up to ${repMaxDiscountPct}%. To change the freight on a quote with a ${keptDiscount}% discount, ask an Admin.`
          : `Sales reps can discount up to ${repMaxDiscountPct}%. The ${keptDiscount}% discount was for the roof as it was: ask an Admin to approve it again.`
        : keptDiscount != null && discountTyped! < keptDiscount
          ? `Sales reps can discount up to ${repMaxDiscountPct}%. To change this quote’s ${keptDiscount}% discount, ask an Admin, or set ${repMaxDiscountPct}% or less.`
          : `Sales reps can discount up to ${repMaxDiscountPct}%. Ask an Admin for a bigger discount.`
    if (reasonNeeded) return 'Say why you set a staff discount (the buyer won’t see it).'
    // Missing details don't stop it: it's sent without a pay link (the Send screen says so), so
    // a caller who won't give an address yet still gets their quote.
    return null
  }

  function problems(): string | null {
    if (blocked) return blocked
    if (!customerReady) return 'Add who the quote is for first (Customer).'
    return kitProblem()
  }

  function submit(send: boolean) {
    const problem = problems()
    if (problem) return setError(problem)
    setError(null)
    setSavingAs(send ? 'send' : 'save')
    const hasShip = Boolean(ship.street || ship.city || ship.state || ship.zip)
    const priceInput = overrideFrom(staffPrice) ? staffPrice : null
    if (demo) {
      // The developer preview: what a send shows, with nothing saved, emailed or made in Shopify.
      const noPay = onTerms ? 'They’re on payment terms, so Crazy Seal invoices them. No pay link is sent.' : freightNeeded ? 'It ships freight: add the freight amount (Staff price) to send a pay link.' : null
      setSavingAs(null)
      if (!send) return setError('Preview: “Save without sending” would open the saved quote’s page.')
      setSent({
        to: buyer.email.trim(),
        at: new Date().toISOString(),
        emailed: true,
        payUrl: noPay ? null : 'https://crazy-seal.myshopify.com/00000/invoices/preview',
        noPayLink: noPay,
        id: 'preview',
        number: editing?.number ?? 'Q-1042',
        total: result?.total ?? 0,
        link: '/quote/sample/?state=open',
        expiresAt: new Date(Date.now() + hours * 3_600_000).toISOString(),
      })
      go('sent')
      return
    }
    startSaving(async () => {
      if (editing) {
        const r = await updateStaffQuote(editing.id, {
          fromRevision: editing.revision,
          name: buyer.name,
          email: buyer.email,
          phone: buyer.phone,
          company: buyer.company,
          inputs: preview.inputs,
          shipTo: hasShip ? ship : null,
          notes,
          staffPrice: priceInput,
          send,
        })
        if (!r.ok) {
          setSavingAs(null)
          return setError(r.error)
        }
        // What the quote page says about it (editSavedNote): sent; a new price; new details; or staff words only.
        router.push(`/portal/admin/quotes/${editing.id}/?saved=${editSaved(r, send)}`)
        return
      }
      const r = await createAdminQuote({
        audience,
        contractorId: isCustomer ? null : (picked?.contractor.id ?? null),
        projectId: isCustomer ? null : projectId || null,
        inputs: preview.inputs,
        name: buyer.name,
        email: buyer.email,
        phone: buyer.phone,
        company: buyer.company,
        shipTo: hasShip ? ship : null,
        notes,
        staffPrice: priceInput,
        send,
      })
      setSavingAs(null)
      if (!r.ok) return setError(r.error)
      if (!send || !r.sent) {
        router.push(`/portal/admin/quotes/${r.id}/?created=1`)
        return
      }
      setSent({ ...r.sent, id: r.id, number: r.number, total: r.total, link: r.link, expiresAt: r.expiresAt })
      go('sent')
    })
  }

  function resend() {
    if (!sent) return
    setError(null)
    if (demo) return setSent({ ...sent, emailed: true, at: new Date().toISOString() })
    startSaving(async () => {
      const r = await sendStaffQuote(sent.id)
      if (!r.ok) {
        setSent({ ...sent, payUrl: r.payUrl ?? sent.payUrl, noPayLink: r.noPayLink ?? sent.noPayLink })
        return setError(r.error)
      }
      setSent({ ...sent, emailed: true, at: r.at, payUrl: r.payUrl, noPayLink: r.noPayLink, expiresAt: r.expiresAt, total: r.total })
    })
  }

  function startOver() {
    setSent(null)
    setWho('search')
    setOrigin(null)
    setAudience('public')
    setPicked(null)
    setBuyer(EMPTY_BUYER)
    setProjectId('')
    setDraft(EMPTY_ROOF)
    setColorChosen(false)
    setShip(EMPTY_SHIP)
    setNotes('')
    setStaffPrice(NO_PRICE)
    setPriceOpen(false)
    setSeen(new Set<Step>())
    go('customer')
  }

  // ─── The steps, for the rail ─────────────────────────────────────────

  const roofValue: Record<RoofStepKey, string | null> = {
    application: APPLICATION_TILES.find((t) => t.key === draft.application)?.title ?? null,
    method: METHOD_TILES.find((t) => t.key === draft.installMethod)?.title ?? null,
    size: answered('size') ? (draft.application === 'rv' ? `${draft.rvLengthFt} ft` : `${draft.sqft} sq ft`) : null,
    deck: draft.installMethod === 'hybrid' && answered('deck') && answered('size') ? (draft.application === 'rv' ? `${draft.deckLengthFt} ft` : `${draft.deckSqft} sq ft`) : null,
    seams: answered('seams') && answered('size') ? (draft.seamsFt ? `${draft.seamsFt} ft` : 'Not given') : null,
    color: colorChosen ? draft.color : null,
  }
  const railSteps: RailStep[] = order.map((s) => {
    const i = ORDER.indexOf(s)
    const roofBefore = ROOF_STEPS.filter((r) => ORDER.indexOf(r) < i)
    if (s === 'customer') return { key: s, label: STEP_LABEL[s], value: buyer.name.trim() || null, done: customerReady, reachable: true }
    if (s === 'kit') return { key: s, label: STEP_LABEL[s], value: priced ? money(result!.total) : null, done: false, reachable: roofReady }
    if (s === 'send') return { key: s, label: STEP_LABEL[s], value: null, done: false, reachable: roofReady && customerReady && priced }
    const r = s as RoofStepKey
    return { key: s, label: STEP_LABEL[r], value: roofValue[r], done: answered(r), reachable: roofBefore.every((b) => answered(b)) }
  })
  const jump = (key: string) => {
    const target = railSteps.find((s) => s.key === key)
    if (target?.reachable && step !== 'sent') go(key as Step)
  }

  const stepNo = step === 'sent' ? order.length : order.indexOf(step) + 1
  const progress = step === 'sent' ? 100 : (stepNo / (order.length + 1)) * 100
  const focusTitle = nav.moved

  // ─── Screens ─────────────────────────────────────────────────────────

  function customerScreen() {
    if (who === 'search') {
      return (
        <Ask eyebrow="Step 1 · The customer" title="Who’s calling?" sub="Find them, or add someone new. Their details fill in for you." focusTitle={false}>
          <CustomerFinder onPick={pickHit} onNew={addNew} canSearchCustomers={canSearchCustomers} loadingKey={loadingKey} localHits={demo?.hits ?? null} />
          {error && (
            <p role="alert" className="mt-3 text-[12.5px] font-medium text-adm-red">
              {error}
            </p>
          )}
          <button type="button" onClick={() => go(nextAfter('customer'))} className="mt-5 cursor-pointer text-[12.5px] font-semibold text-adm-muted underline-offset-4 hover:text-adm-ink hover:underline">
            Just pricing it? Skip to the roof and add them later
          </button>
        </Ask>
      )
    }
    return (
      <form noValidate onSubmit={customerContinue}>
        <Ask
          eyebrow={isEdit ? 'The customer' : 'Step 1 · The customer'}
          title={isEdit ? `Quote ${editing!.number} for ${firstName(buyer.name)}` : origin || c ? `Quoting ${firstName(buyer.name)}` : 'A new customer'}
          sub={isEdit ? 'Fix their details here. To quote someone else, start a new quote.' : 'Check their details. The quote and its pay link go to this email.'}
          focusTitle={isEdit && focusTitle}
        >
          <div className="mx-auto max-w-xl text-left">
            {(origin || c) && (
              <div className="mb-3 flex flex-wrap items-center gap-1.5">
                {c && <Badge tone="gold">Contractor · {c.name}</Badge>}
                {c && <Badge tone={c.paymentTerms === 'terms' ? 'warn' : 'neutral'}>{c.paymentTerms === 'terms' ? 'Payment terms' : 'Card at checkout'}</Badge>}
                {c && <Badge tone="info">Rep: {c.repName ?? 'none'}</Badge>}
                {origin?.customer && <Badge tone="info">Shopify customer · {origin.customer.orders} orders</Badge>}
                {origin?.quotes && <Badge tone="neutral">Last quote {origin.quotes.lastNumber}</Badge>}
              </div>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Name *">
                <input autoFocus={!isEdit} className={BIG_INPUT} autoComplete="off" value={buyer.name} onChange={(e) => setBuyer({ ...buyer, name: e.target.value })} />
              </Field>
              <Field label="Email *" help="The quote, its price lock and the pay link are emailed here. Read it back to them to be sure.">
                <input className={BIG_INPUT} type="email" inputMode="email" autoComplete="off" value={buyer.email} onChange={(e) => setBuyer({ ...buyer, email: e.target.value })} />
              </Field>
              <Field label="Phone" hint={isCustomer ? `needed from ${money(settings.capture_phone_at)}` : undefined}>
                <input className={BIG_INPUT} type="tel" inputMode="tel" autoComplete="off" value={buyer.phone} onChange={(e) => setBuyer({ ...buyer, phone: e.target.value })} />
              </Field>
              <Field label="Company">
                <input className={BIG_INPUT} autoComplete="off" value={buyer.company} onChange={(e) => setBuyer({ ...buyer, company: e.target.value })} />
              </Field>
            </div>

            {c && !isEdit && (
              <fieldset className="mt-4">
                <legend className="mb-1.5 flex items-center gap-0.5 text-[11.5px] font-medium text-adm-muted">
                  Price it as
                  <InfoTip
                    label="Price it as"
                    size="xs"
                    help={{
                      what: 'Which prices this quote uses.',
                      points: ['Their contractor price: their best contractor discount (their tier, how many orders they’ve placed, or the live offer).', 'Customer price: the same prices as our website, for when they’re buying for themselves.'],
                    }}
                  />
                </legend>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      ['contractor', 'Their contractor price', c.priceLabel],
                      ['public', 'Customer price', 'Our website’s prices'],
                    ] as const
                  ).map(([key, title, sub]) => (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={audience === key}
                      onClick={() => setAudience(key)}
                      className={twMerge('rounded-lg border px-3 py-2 text-left transition', audience === key ? 'border-accent bg-accent/10 ring-2 ring-accent/20' : 'border-adm-line bg-adm-input hover:border-adm-blue-bright/60')}
                    >
                      <span className="block text-[12.5px] font-semibold text-adm-ink">{title}</span>
                      <span className="block text-[11px] text-adm-muted">{sub}</span>
                    </button>
                  ))}
                </div>
              </fieldset>
            )}

            {c && !isEdit && audience === 'contractor' && c.projects.length > 0 && (
              <Field className="mt-3" label="Their project" hint="optional" help="Pick one of the contractor’s jobs to fill in its roof and address. A job still in Lead moves to Quoted.">
                <select className={BIG_INPUT} value={projectId} onChange={(e) => pickProject(e.target.value)}>
                  <option value="">No project</option>
                  {c.projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.stage.replace(/_/g, ' ')})
                    </option>
                  ))}
                </select>
              </Field>
            )}

            <p className="mt-3 min-h-5 text-[12.5px] font-medium text-adm-red" role={stepError ? 'alert' : undefined}>
              {stepError}
            </p>
            <button type="submit" className={twMerge(GREEN_BTN, 'mt-1 h-12 w-full text-[15px]')}>
              Continue to the roof <ArrowRight className="h-4 w-4" />
              <KeyCap className="ml-1 border-white/30 bg-white/15 text-white">Enter</KeyCap>
            </button>
            {!isEdit && (
              <button type="button" onClick={() => setWho('search')} className="mt-3 block w-full cursor-pointer text-center text-[12.5px] font-semibold text-adm-muted underline-offset-4 hover:text-adm-ink hover:underline">
                Not them? Find someone else
              </button>
            )}
          </div>
        </Ask>
      </form>
    )
  }

  function kitScreen() {
    if (!result || !preview.inputs) {
      return (
        <div className="py-6 text-center">
          <Heading focus={focusTitle}>Answer the roof questions first</Heading>
          <button type="button" onClick={() => go(nextAfter('customer'))} className={twMerge(GREEN_BTN, 'mt-5 h-11 text-sm')}>
            Back to the roof <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      )
    }
    if (!priced) {
      return (
        <div className="py-6 text-center">
          <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-amber-400/15 text-adm-warn">
            <PackageX className="h-6 w-6" />
          </span>
          <Heading focus={focusTitle} className="mt-3 text-xl sm:text-2xl">
            Nothing to price for this roof
          </Heading>
          <p className="mx-auto mt-2 max-w-sm text-[13.5px] text-adm-muted">The store has no product for what this roof needs. Quote it by hand in Shopify, or change the roof.</p>
          <button type="button" onClick={() => go('application')} className={twMerge(BUTTON.default, 'mt-5')}>
            Change the roof
          </button>
        </div>
      )
    }
    return (
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          const problem = kitProblem()
          if (problem) return setError(problem)
          go('send')
        }}
      >
        <div className="text-center">
          <p className="text-[11px] font-extrabold uppercase tracking-[0.22em] text-adm-green">The kit</p>
          <Heading focus={focusTitle} className="mt-2">
            Everything for the roof
          </Heading>
          <p className="mt-1.5 text-[13px] text-adm-muted">
            {roofSummary(preview.inputs)} ·{' '}
            <button type="button" onClick={() => go('application')} className="cursor-pointer font-semibold text-adm-blue-bright underline-offset-4 hover:underline">
              Change
            </button>
          </p>
          {/* A big total and a long tier name don't fit side by side on a phone: the discount goes under it. */}
          <div className="mt-4 flex flex-wrap items-end justify-center gap-x-3 gap-y-1">
            <AnimatedUsd value={result.total} className="text-5xl font-black tracking-tight text-adm-ink sm:text-[3.4rem]" />
            {result.discount_total > 0 && (
              <span className="max-w-full pb-1.5 text-left">
                <span className="block text-sm font-semibold text-adm-faint line-through tabular-nums">{money(result.subtotal_full)}</span>
                <span className="mt-0.5 inline-block rounded-full bg-accent/15 px-2 py-0.5 text-[11px] font-extrabold text-adm-green">{discountLabel(result.tier_name, result.discount_pct)}</span>
              </span>
            )}
          </div>
          <p className="mt-1 text-[12px] text-adm-muted">
            {pricingLabel}
            {result.basis ? ` · ${result.basis.label}` : ''}
          </p>
        </div>

        {/* Phones: one line per material; wider screens: the admin's table (with cost and margin for Pricing roles). */}
        <div className="mt-5 rounded-xl border border-adm-line sm:hidden">
          <ul className="divide-y divide-adm-line-soft">
            {result.lines.map((l, i) => (
              <li key={`${l.variant_id}-${i}`} className="flex items-start gap-3 px-3 py-2.5 text-left">
                <span className="min-w-0 flex-1">
                  <span className="block text-[13.5px] font-semibold text-adm-ink">{l.product_title}</span>
                  <span className="block text-[11.5px] leading-snug text-adm-muted">
                    {l.variant_title} · {l.detail}
                  </span>
                </span>
                <span className="shrink-0 text-right tabular-nums">
                  <span className="block text-[13.5px] font-semibold text-adm-ink">{money(l.line_total)}</span>
                  <span className="block text-[11.5px] text-adm-muted">
                    {l.quantity} × {money(l.unit_price)}
                  </span>
                </span>
              </li>
            ))}
          </ul>
          <dl className="grid gap-1 border-t border-adm-line px-3 py-2.5 text-[12.5px] tabular-nums">
            <div className="flex justify-between gap-3">
              <dt className="text-adm-muted">Full price</dt>
              <dd className="text-adm-ink">{money(result.subtotal_full)}</dd>
            </div>
            {result.discount_total > 0 && (
              <div className="flex justify-between gap-3">
                <dt className="text-adm-green">{discountLabel(result.tier_name, result.discount_pct)}</dt>
                <dd className="text-adm-green">−{money(result.discount_total)}</dd>
              </div>
            )}
            <div className="flex justify-between gap-3">
              <dt className="text-adm-muted">Shipping</dt>
              <dd className="text-right text-adm-ink">{result.shipping_total != null && result.shipping_total > 0 ? money(result.shipping_total) : shippingCopy(result)}</dd>
            </div>
            <div className="flex justify-between gap-3 pt-1 text-[14px] font-extrabold">
              <dt className="text-adm-ink">Total</dt>
              <dd className="text-adm-ink">{money(result.total)}</dd>
            </div>
          </dl>
        </div>
        <div className="mt-5 hidden overflow-x-auto rounded-xl border border-adm-line sm:block">
          <AdminQuoteLines lines={result.lines} totals={result} showCost={showCost} />
        </div>

        <div className="mt-3 grid gap-2">
          {freightNeeded && (
            <Note tone="warn" icon={<Truck className="h-4 w-4" />}>
              It ships freight. Add the freight below to send a pay link; without it the quote goes out with no pay link.
            </Note>
          )}
          {result.shipping === 'free' && result.shipping_total == null && (
            <Note icon={<Truck className="h-4 w-4" />}>
              Shipping is worked out at checkout. Free from {money(settings.free_shipping_over)} ({money(Math.max(0, settings.free_shipping_over - result.total))} more).
            </Note>
          )}
          {result.unavailable.length > 0 && (
            <Note tone="warn" icon={<PackageX className="h-4 w-4" />}>
              The store has no price for {result.unavailable.join(', ')}. The quote goes to staff to add it.
            </Note>
          )}
          {onTerms && <Note icon={<Wallet className="h-4 w-4" />}>They’re on payment terms: Crazy Seal invoices them, so the quote goes out without a pay link.</Note>}
        </div>

        <div className="mt-5 grid gap-4 text-left">
          <section className="rounded-xl border border-adm-line p-3.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="flex items-center gap-1 text-[13px] font-semibold text-adm-ink">
                <BadgePercent className="h-4 w-4 text-adm-gold-text" /> Staff price
                <InfoTip
                  label="Staff price"
                  size="xs"
                  help={{
                    what: 'Set your own discount, or the freight, for this quote only.',
                    points: [
                      'Your discount replaces every other discount. It isn’t added on top.',
                      repMaxDiscountPct != null ? `Sales reps can take off up to ${repMaxDiscountPct}% (set in Pricing).` : 'Sales reps have a limit, set in Pricing.',
                      'Give a reason for a discount. Only staff see it.',
                      'Freight is the truck shipping price for big orders.',
                    ],
                  }}
                />
              </h3>
              {!priceOpen && !freightNeeded && (
                <button type="button" onClick={() => setPriceOpen(true)} className={twMerge(BUTTON.default, 'h-7 px-2 text-[11.5px]')}>
                  <Plus className="h-3.5 w-3.5" /> Add
                </button>
              )}
            </div>
            {(priceOpen || freightNeeded) && (
              <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_1fr_2fr]">
                <Field label="Discount %" hint={repMaxDiscountPct != null ? `up to ${repMaxDiscountPct}%` : undefined}>
                  <input
                    className={twMerge(BIG_INPUT, (overLimit || pctInvalid) && 'border-red-400/70')}
                    inputMode="decimal"
                    placeholder="Best discount"
                    value={staffPrice.discountPct}
                    onChange={(e) => setStaffPrice({ ...staffPrice, discountPct: e.target.value })}
                  />
                </Field>
                <Field label={freightNeeded ? 'Freight $ *' : 'Freight $'}>
                  <input className={BIG_INPUT} inputMode="decimal" placeholder="None" value={staffPrice.freight} onChange={(e) => setStaffPrice({ ...staffPrice, freight: e.target.value })} />
                </Field>
                <Field label={discountTyped != null ? 'Reason *' : 'Reason'} hint="staff only">
                  <input className={BIG_INPUT} placeholder="e.g. matched a competitor’s price" value={staffPrice.reason} onChange={(e) => setStaffPrice({ ...staffPrice, reason: e.target.value })} />
                </Field>
              </div>
            )}
          </section>

          {missing.includes('phone') && (
            <Field label="Phone *" hint="needed for a pay link" help={`A quote of ${money(settings.capture_phone_at)} or more needs their phone number before they can pay, as on our website. Without it the quote is still sent, with no pay link.`}>
              <input className={BIG_INPUT} type="tel" inputMode="tel" value={buyer.phone} onChange={(e) => setBuyer({ ...buyer, phone: e.target.value })} />
            </Field>
          )}

          <fieldset className="grid gap-2">
            <legend className="mb-1.5 flex w-full items-center justify-between gap-2 text-[11.5px] font-medium text-adm-muted">
              <span className="inline-flex items-center gap-0.5">
                Ship to{missing.includes('ship_to') ? ' *' : ''}
                <InfoTip label="Ship to" size="xs" help={`Where the materials go. A quote of ${money(settings.capture_address_at)} or more needs the full address before they can pay, as on our website.`} />
              </span>
              <span className="text-[10.5px] font-normal text-adm-faint">{missing.includes('ship_to') ? 'needed for a pay link at this size' : 'optional'}</span>
            </legend>
            <div className="grid grid-cols-6 gap-2">
              <input className={twMerge(BIG_INPUT, 'col-span-6')} aria-label="Street address" placeholder="Street address" autoComplete="off" value={ship.street ?? ''} onChange={(e) => setShip({ ...ship, street: e.target.value })} />
              <input className={twMerge(BIG_INPUT, 'col-span-6 sm:col-span-3')} aria-label="City" placeholder="City" autoComplete="off" value={ship.city ?? ''} onChange={(e) => setShip({ ...ship, city: e.target.value })} />
              <input
                className={twMerge(BIG_INPUT, 'col-span-2 px-1.5 text-center sm:col-span-1')}
                aria-label="State"
                placeholder="ST"
                maxLength={2}
                autoComplete="off"
                value={ship.state ?? ''}
                onChange={(e) => setShip({ ...ship, state: e.target.value.toUpperCase() })}
              />
              <input className={twMerge(BIG_INPUT, 'col-span-4 sm:col-span-2')} aria-label="ZIP" placeholder="ZIP" inputMode="numeric" autoComplete="off" value={ship.zip ?? ''} onChange={(e) => setShip({ ...ship, zip: e.target.value })} />
            </div>
          </fieldset>

          <Field label="Notes" hint="staff only" help="Anything other staff should know about this quote. The customer never sees it.">
            <textarea className={twMerge(textareaCls, 'rounded-lg sm:text-[13.5px]')} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Call before delivery, gate code…" />
          </Field>
        </div>

        {error && (
          <p role="alert" className="mt-3 text-[12.5px] font-medium text-adm-red">
            {error}
          </p>
        )}
        <button type="submit" className={twMerge(GREEN_BTN, 'mt-5 h-[3.25rem] w-full text-[15px]')}>
          {customerReady ? `Review and send to ${firstName(buyer.name)}` : 'Continue'} <ArrowRight className="h-4 w-4" />
        </button>
      </form>
    )
  }

  function sendScreen() {
    if (!customerReady) {
      return (
        <div className="py-4 text-center">
          <Heading focus={focusTitle}>Who’s it for?</Heading>
          <p className="mx-auto mt-2 max-w-sm text-[13.5px] text-adm-muted">Add the customer before you send it. Their name and email are enough.</p>
          <button type="button" onClick={() => go('customer')} className={twMerge(GREEN_BTN, 'mt-5 h-11 text-sm')}>
            Add the customer <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      )
    }
    const noPayLink = onTerms
      ? 'They’re on payment terms, so Crazy Seal invoices them.'
      : freightNeeded
        ? 'It ships freight and has no freight price yet.'
        : priced && result!.unavailable.length
          ? `The store has no price for ${result!.unavailable.join(', ')}; add it before they pay.`
          : missing.length
            ? `a quote this size needs their ${missing.map((m) => MISSING_LABEL[m].toLowerCase()).join(' and ')} first (add it on The kit).`
            : null
    const busy = saving || Boolean(blocked)
    return (
      <div>
        <div className="text-center">
          <p className="text-[11px] font-extrabold uppercase tracking-[0.22em] text-adm-green">{isEdit ? 'Save your changes' : 'Send'}</p>
          <Heading focus={focusTitle} className="mt-2">
            {isEdit ? `Send ${firstName(buyer.name)} the new quote?` : `Send it to ${firstName(buyer.name)}`}
          </Heading>
          <p className="mt-1.5 text-[13px] text-adm-muted [overflow-wrap:anywhere]">
            To <strong className="text-adm-ink">{buyer.email.trim()}</strong> ·{' '}
            <button type="button" onClick={() => go('customer')} className="cursor-pointer font-semibold text-adm-blue-bright underline-offset-4 hover:underline">
              Change
            </button>
          </p>
        </div>

        {priced &&
          (keepsLock ? (
            <PriceLockBanner hours={hours} title={<>{money(result!.total)} is still locked</>} className="mt-5 text-left shadow-[0_18px_36px_-24px_rgb(138_90_0/0.6)]">
              Until <strong>{dateTime(editing!.expiresAt)}</strong>, as before: nothing you changed affects the price.
            </PriceLockBanner>
          ) : (
            <PriceLockBanner hours={hours} title={<>{money(result!.total)} is locked for {hours} hours</>} className="mt-5 text-left shadow-[0_18px_36px_-24px_rgb(138_90_0/0.6)]">
              {isEdit ? (lockEnded && !priceWillChange ? 'Its lock had ended, so sending prices it again' : 'Your changes price it again') : 'From when you send it'}: until about <strong>{lockedUntil(hours)}</strong>.
            </PriceLockBanner>
          ))}

        <ul className="mt-4 grid gap-2 text-left text-[13px] text-adm-text">
          <li className="flex gap-2">
            <Mail className="mt-0.5 h-4 w-4 shrink-0 text-adm-green" />
            <span>An email with the quote, its materials and the {hours}-hour price lock.</span>
          </li>
          <li className="flex gap-2">
            {noPayLink ? <Info className="mt-0.5 h-4 w-4 shrink-0 text-adm-warn" /> : <Wallet className="mt-0.5 h-4 w-4 shrink-0 text-adm-green" />}
            <span>{noPayLink ? `No pay link: ${noPayLink}` : 'A Pay now link: a Shopify checkout at this price. Once they pay, the order shows up here by itself.'}</span>
          </li>
          <li className="flex gap-2">
            <Check className="mt-0.5 h-4 w-4 shrink-0 text-adm-green" />
            <span>{isEdit ? (!editing!.payUrl ? 'They don’t have a pay link yet: this email brings one when it can.' : closesPayLink ? 'The pay link they already have stops working: this one replaces it.' : 'The pay link they already have keeps working: this email carries it again.') : `A link to the quote you can copy and text them${myRepName ? `. It’s your quote, ${firstName(myRepName)}` : ''}.`}</span>
          </li>
        </ul>

        {error && (
          <p role="alert" className="mt-4 rounded-lg bg-red-500/10 px-3 py-2 text-[12.5px] font-medium text-adm-red ring-1 ring-red-400/30">
            {error}
          </p>
        )}
        <button type="button" disabled={busy} onClick={() => submit(true)} className={twMerge(GREEN_BTN, 'mt-5 h-14 w-full text-[15px]')}>
          {saving && savingAs === 'send' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          {saving && savingAs === 'send' ? 'Sending…' : `${isEdit ? 'Save and send' : 'Send quote'} · ${priced ? money(result!.total) : ''}`}
        </button>
        <div className="mt-3 flex flex-wrap items-center justify-center gap-x-4 gap-y-2">
          <button type="button" disabled={busy} onClick={() => submit(false)} className="inline-flex cursor-pointer items-center gap-1.5 text-[12.5px] font-semibold text-adm-muted underline-offset-4 hover:text-adm-ink hover:underline disabled:opacity-60">
            {saving && savingAs === 'save' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            {isEdit ? 'Save without sending' : 'Save without sending'}
          </button>
          <InfoTip
            label="Save without sending"
            size="xs"
            help={
              isEdit
                ? 'Saves your changes but emails nothing. If they changed the price, the pay link the customer has stops working: send the new one from the quote’s page.'
                : 'Saves the quote but emails nothing. Its 72-hour price lock starts now, not when you send it. Send it later from the quote’s page, or copy its link from there.'
            }
          />
        </div>
      </div>
    )
  }

  function sentScreen() {
    if (!sent) return null
    return (
      <div className="text-center">
        <motion.span
          initial={reduce ? false : { scale: 0.6, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ type: 'spring', stiffness: 380, damping: 20 }}
          className={twMerge('mx-auto grid h-16 w-16 place-items-center rounded-full text-white shadow-[0_16px_36px_-14px_rgb(91_164_17/0.9)]', sent.emailed ? 'bg-gradient-to-b from-accent-light to-accent' : 'bg-gradient-to-b from-amber-400 to-amber-500')}
        >
          {sent.emailed ? <Check className="h-8 w-8" strokeWidth={3} /> : <Mail className="h-7 w-7" />}
        </motion.span>
        <Heading focus={focusTitle} className="mt-4">
          {sent.emailed ? `Sent to ${firstName(buyer.name)}` : 'Saved, but the email didn’t go'}
        </Heading>
        <p className="mt-1.5 text-[13px] text-adm-muted [overflow-wrap:anywhere]">
          {sent.number} · {money(sent.total)} · {sent.emailed ? `emailed to ${sent.to}, ${dateTime(sent.at)}` : `to ${sent.to}`}
        </p>

        <ul className="mx-auto mt-5 grid max-w-md gap-2 text-left text-[13px] text-adm-text">
          <li className="flex gap-2">
            <Check className="mt-0.5 h-4 w-4 shrink-0 text-adm-green" />
            <span>
              Price locked until <strong className="text-adm-ink">{dateTime(sent.expiresAt)}</strong>.
            </span>
          </li>
          <li className="flex gap-2">
            {sent.payUrl ? <Check className="mt-0.5 h-4 w-4 shrink-0 text-adm-green" /> : <Info className="mt-0.5 h-4 w-4 shrink-0 text-adm-warn" />}
            <span>{sent.payUrl ? 'With a Pay now link. When they pay, the quote turns Ordered and the order shows in Orders.' : `No pay link. ${sent.noPayLink ?? ''}`}</span>
          </li>
        </ul>

        {error && (
          <p role="alert" className="mt-4 text-[12.5px] font-medium text-adm-red">
            {error}
          </p>
        )}

        <div className="mx-auto mt-6 grid max-w-md gap-2 sm:grid-cols-2">
          <CopyButton text={sent.link} label="Copy link" className={twMerge(GREEN_BTN, 'h-12 w-full text-[14px]')} />
          {sent.payUrl ? (
            <CopyButton text={sent.payUrl} label="Copy pay link" className={twMerge(BUTTON.default, 'h-12 w-full justify-center rounded-full text-[13px]')} />
          ) : (
            <a href={sent.link} target="_blank" rel="noopener noreferrer" className={twMerge(BUTTON.default, 'h-12 w-full justify-center rounded-full text-[13px]')}>
              <ExternalLink className="h-4 w-4" /> Their quote page
            </a>
          )}
        </div>
        <p className="mx-auto mt-2 max-w-md text-[11.5px] text-adm-muted">“Copy link” copies their quote page (the price lock and a Pay button) to text them. “Copy pay link” goes straight to checkout.</p>
        {!sent.emailed && (
          <button type="button" disabled={saving} onClick={resend} className={twMerge(BUTTON.gold, 'mt-4 h-10 px-4 text-[13px]')}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Try the email again
          </button>
        )}
        <div className="mt-6 flex flex-wrap items-center justify-center gap-2 border-t border-adm-line-soft pt-5">
          <Link href={demo ? demo.quoteHref : `/portal/admin/quotes/${sent.id}/`} className={twMerge(BUTTON.default, 'h-10 px-4 text-[13px]')}>
            Open {sent.number}
          </Link>
          <button type="button" onClick={startOver} className={twMerge(BUTTON.default, 'h-10 px-4 text-[13px]')}>
            <Plus className="h-4 w-4" /> New quote
          </button>
        </div>
      </div>
    )
  }

  function screen(): React.ReactNode {
    switch (step) {
      case 'customer':
        return customerScreen()
      case 'application':
      case 'method':
      case 'size':
      case 'deck':
      case 'seams':
      case 'color':
        return (
          <RoofQuestionScreen
            step={step}
            draft={draft}
            setDraft={setDraft}
            onChoose={choose}
            onAdvance={() => go(nextAfter(step))}
            stepError={stepError}
            setStepError={setStepError}
            focusTitle={focusTitle}
            colorChosen={colorChosen}
            onColorChosen={() => setColorChosen(true)}
            voice="staff"
          />
        )
      case 'kit':
        return kitScreen()
      case 'send':
        return sendScreen()
      case 'sent':
        return sentScreen()
    }
  }

  const railProps = {
    lockNote: keepsLock
      ? `Still locked until ${dateTime(editing!.expiresAt)}`
      : lockEnded && !priceWillChange
        ? 'Lock ended: Save and send prices it again'
        : `Locked for ${hours} hours once saved`,
    customer: buyer.name.trim() || buyer.email.trim() ? { name: buyer.name.trim(), email: buyer.email.trim(), company: buyer.company.trim() } : null,
    pricingLabel,
    result,
    hours,
    showCost,
    steps: railSteps,
    current: step,
    onJump: jump,
  }
  const stepLabel = step === 'sent' ? 'Done' : `Step ${stepNo} of ${order.length} · ${STEP_LABEL[step]}`
  const shortLabel = step === 'sent' ? 'Done' : `${stepNo}/${order.length} · ${STEP_LABEL[step]}`
  const showBack = step !== 'sent' && !(step === 'customer' && (who === 'search' || isEdit))

  return (
    <FlowSkinProvider skin="admin">
      <BackLink href={editing ? `/portal/admin/quotes/${editing.id}/` : '/portal/admin/quotes/'}>{editing ? editing.number : 'Quotes'}</BackLink>
      <PageHeader
        title={editing ? `Edit ${editing.number}` : 'New quote'}
        help={{
          what: editing
            ? 'Change this quote before the customer pays: their details, the roof, the ship-to address, notes or a staff price.'
            : 'Build a quote while you’re on the phone, one question at a time, and send it straight to the customer.',
          points: editing
            ? [
                'Changing the roof, ship-to or staff price prices it again, with a new price lock.',
                'Changing their details, the roof, the ship-to or the staff price closes the pay link they have. “Save and send” emails them the new one. Notes alone change nothing they see.',
                'Jump to any step from the list on the right (on a phone, tap the price bar at the bottom).',
              ]
            : [
                'Who’s calling: search our customers, contractors and past quotes, or add someone new.',
                'Then the roof questions from our website, plus seams for an RV (optional: only if they know them). The price on the right updates as you go.',
                'The kit: check the materials, and add a staff price, freight, the ship-to address or notes.',
                `Send: they get an email with the quote, the ${hours}-hour price lock and a Pay now link. Copy the link to text it too.`,
                'When they pay, the quote turns Ordered and the order shows in Orders by itself.',
                'Keys: number keys pick a choice, Enter continues, arrow keys move through the search.',
              ],
        }}
        description={
          editing
            ? `Editing ${editing.number}. Changing their details or the price closes the pay link they have; send them the new one.`
            : `Take the call, build the kit, send it. The price holds ${hours} hours from when you save or send it.`
        }
      />
      {blocked && (
        <p role="alert" className="mb-2 rounded-md border border-amber-400/40 bg-amber-400/10 px-3 py-2 text-[12.5px] text-adm-warn">
          {blocked}
        </p>
      )}

      <div className="grid items-start gap-3 pb-24 lg:grid-cols-[minmax(0,1fr)_320px] lg:pb-0 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="relative min-w-0">
          {/* The card's glow, as on the website's builder. */}
          <div aria-hidden="true" className="pointer-events-none absolute -inset-3 rounded-[36px] bg-gradient-to-br from-accent/25 via-adm-blue/20 to-adm-gold/25 opacity-60 blur-2xl" />
          <section ref={cardRef} aria-label="Quote builder" className="adm-glass relative scroll-mt-20 rounded-[24px]">
            <div className="px-4 pt-4 sm:px-7 sm:pt-5">
              <div className="flex h-8 items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={back}
                  className={twMerge('inline-flex h-8 cursor-pointer items-center gap-1 rounded-full pl-1.5 pr-3 text-[13px] font-bold text-adm-muted transition hover:bg-adm-ink/[0.06] hover:text-adm-ink', !showBack && 'invisible')}
                >
                  <ArrowLeft className="h-4 w-4" /> Back
                </button>
                <span className="truncate text-[11px] font-extrabold uppercase tracking-[0.16em] text-adm-faint" aria-live="polite">
                  <span className="sm:hidden" aria-hidden="true">
                    {shortLabel}
                  </span>
                  <span className="max-sm:sr-only">{stepLabel}</span>
                </span>
                {isEdit ? (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-adm-gold/15 px-2 py-0.5 text-[11px] font-semibold text-adm-gold-text">
                    <PenLine className="h-3 w-3" /> Editing
                  </span>
                ) : (
                  <span className="w-8 shrink-0 sm:w-[4.5rem]" aria-hidden="true" />
                )}
              </div>
              <FlowProgress progress={progress} className="mt-3" />
            </div>
            <div className="px-4 pb-6 pt-6 sm:px-9 sm:pb-8 sm:pt-7">
              <StepScreens screenKey={step === 'customer' ? `customer-${who}` : step} dir={nav.dir}>
                {screen()}
              </StepScreens>
            </div>
          </section>
        </div>
        <PriceRail {...railProps} />
      </div>
      {step !== 'sent' && <MobilePriceBar {...railProps} />}
    </FlowSkinProvider>
  )
}
