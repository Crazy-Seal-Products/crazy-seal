'use client'

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { animate, AnimatePresence, motion, useReducedMotion, type Variants } from 'framer-motion'
import { type TurnstileInstance } from '@marsidev/react-turnstile'
import { ArrowLeft, ArrowRight, Caravan, Check, Hammer, Headset, House, Layers, Loader2, Mail, Phone, ShieldCheck, Sparkles, SquareSplitHorizontal, Truck, UserRound, Warehouse } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { FormTurnstile, ensureTurnstileToken, TURNSTILE_RETRY_MESSAGE } from '@/components/forms/FormTurnstile'
import { EASE_OUT_EXPO } from '@/components/motion'
import { REP_GOLD, REP_HOURS, REP_PHONE, REP_TEL } from '@/components/store/SpeakToRep'
import { useTracking } from '@/components/tracking'
import { useQuoteModal } from '@/contexts/QuoteModalContext'
import { FLAT_KIT_MAX_SQFT, hybridText, parseRoofInputs, roofSqft, roofSummary, RV_ROOF_WIDTH_FT } from '@/lib/pricing/engine'
import type { ClientPricing } from '@/lib/pricing/load'
import { discountLabel, ROOF_COLORS, stripCosts, usd, type Application, type InstallMethod, type RoofColor, type ShipTo } from '@/lib/pricing/types'
import { BUYER_ROLES, TIMELINES } from '@/lib/quotes/types'
import { HoursSeal, PriceLockBanner } from './PriceLock'
import { QuoteLines } from './QuoteLines'
import { EMPTY_ROOF, usePricePreview, withMethod, type RoofDraft } from './RoofQuestions'

/**
 * The public builder (/quote/): build your kit, get your quote, one question
 * at a time. Each roof question has its own screen in a centered card and
 * slides to the next once it's answered; then the visitor sees their kit
 * (the materials, priced live in the browser with the live offer taken
 * off) and the offer to lock that price for offer_hours (72). There is no
 * checkout: they save the quote one of two ways, both of which save it
 * (every quote is also a lead) and email it to them:
 *   - "Email me my quote": name and email.
 *   - "Speak to a sales rep": the same plus a phone number; the quote is
 *     also handed to a rep, who calls (POST /api/quotes/ with rep: true).
 * A phone number is asked for once the total reaches capture_phone_at and a
 * ship-to address from capture_address_at, either way. A visitor signed in
 * to their Crazy Seal account has their details filled in and the quote
 * saved to the account. /quote/#rep starts on "Speak to a sales rep".
 * A flat roof is asked for its seams (optional); an RV isn't (see
 * questionsFor). A hybrid also gets how much goes direct to deck, after the
 * size.
 */

export interface QuoteAccount {
  name: string
  email: string
  phone: string
  company: string
}

type Path = 'email' | 'rep'
type StepKey = 'application' | 'method' | 'size' | 'deck' | 'seams' | 'color' | 'kit' | 'save'

// A flat roof is asked for its seams (optional): they size its Crazy Patch, as the old website's calculator did for
// custom kits (over 500 sq ft, Crazy Patch comes from the seams alone). An RV isn't, as the old site never asked (its
// kits went by length): it gets what Crazy Seal's RV kits ship (minPatchGallons). Until something's picked, the longer list.
// A hybrid has one more question after the size: how much of the roof goes direct to deck.
const questionsFor = (draft: RoofDraft): StepKey[] => [
  'application',
  'method',
  'size',
  ...(draft.installMethod === 'hybrid' ? (['deck'] as const) : []),
  ...(draft.application === 'rv' ? [] : (['seams'] as const)),
  'color',
]
const orderFor = (draft: RoofDraft): StepKey[] => [...questionsFor(draft), 'kit', 'save']

const APPLICATION_TILES: { key: Application; title: string; sub: string; icon: typeof Caravan }[] = [
  { key: 'rv', title: 'RV', sub: 'Motorhomes, campers and trailers', icon: Caravan },
  { key: 'commercial', title: 'Commercial flat roof', sub: 'Warehouses, offices and metal buildings', icon: Warehouse },
  { key: 'residential', title: 'Residential flat roof', sub: 'Flat and low-slope home roofs', icon: House },
]
const METHOD_TILES: { key: InstallMethod; title: string; sub: string; icon: typeof Caravan }[] = [
  { key: 'over-existing', title: 'An existing roof', sub: 'Seal right over the roof you have', icon: Layers },
  { key: 'direct-to-deck', title: 'Bare wood decking', sub: 'New, or stripped down to the wood', icon: Hammer },
  { key: 'hybrid', title: 'Hybrid: part of each', sub: 'For a repair where only some of the roof comes off', icon: SquareSplitHorizontal },
]
const SWATCH: Record<RoofColor, string> = { White: '#f8fafc', Gray: '#9ca3af', Tan: '#d6c3a0' }

const INPUT =
  'h-12 w-full rounded-xl border border-gray-200 bg-slate-50/80 px-3.5 text-base text-gray-900 shadow-[inset_0_1px_2px_rgb(0_32_67/0.06)] outline-none transition placeholder:text-gray-400 focus-visible:outline-none focus:border-accent focus:bg-white focus:ring-4 focus:ring-accent/15 sm:text-sm'
const LABEL = 'block space-y-1.5 text-left text-[13px] font-semibold text-gray-800'
const GREEN_BTN =
  'inline-flex cursor-pointer items-center justify-center gap-2 rounded-full bg-gradient-to-b from-accent-light to-accent px-7 font-extrabold text-white shadow-[0_14px_30px_-12px_rgb(91_164_17/0.85),inset_0_1px_0_rgb(255_255_255/0.3)] transition duration-300 hover:-translate-y-0.5 hover:shadow-[0_20px_38px_-12px_rgb(91_164_17/0.95),inset_0_1px_0_rgb(255_255_255/0.3)] active:translate-y-0 disabled:pointer-events-none disabled:opacity-60'
const GOLD_BTN = twMerge(
  REP_GOLD,
  'inline-flex cursor-pointer items-center justify-center gap-2 rounded-full px-7 font-extrabold transition duration-300 hover:-translate-y-0.5 active:translate-y-0 disabled:pointer-events-none disabled:opacity-60',
)

/** "Thursday, Dec 10 at 9:41 PM": when a quote saved now stops holding its price, in the visitor's own time. */
function lockedUntil(hours: number): string {
  const end = new Date(Date.now() + hours * 3_600_000)
  const day = end.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' })
  const time = end.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  return `${day} at ${time}`
}

/** The size, direct-to-deck or seams question's error, checking only what's been asked so far. */
function roofError(draft: RoofDraft, upTo: 'size' | 'deck' | 'seams'): string | null {
  // At the size question a hybrid's direct-to-deck part isn't asked yet: check the size alone.
  const asked = upTo === 'size' ? { ...draft, installMethod: 'over-existing', seamsFt: '' } : upTo === 'deck' ? { ...draft, seamsFt: '' } : draft
  const parsed = parseRoofInputs(asked)
  return 'error' in parsed ? parsed.error : null
}

// ─── Motion ──────────────────────────────────────────────────────────────

const slide: Variants = {
  enter: (dir: number) => ({ opacity: 0, x: dir * 56, filter: 'blur(6px)' }),
  center: { opacity: 1, x: 0, filter: 'blur(0px)' },
  exit: (dir: number) => ({ opacity: 0, x: dir * -56, filter: 'blur(6px)', transition: { duration: 0.22, ease: [0.4, 0, 1, 1] } }),
}
const fade: Variants = { enter: { opacity: 0 }, center: { opacity: 1 }, exit: { opacity: 0 } }

/** Grows and shrinks smoothly to fit whichever screen is showing. */
function AutoHeight({ children }: { children: React.ReactNode }) {
  const inner = useRef<HTMLDivElement>(null)
  const [height, setHeight] = useState<number | 'auto'>('auto')
  const [moving, setMoving] = useState(false)
  const reduce = useReducedMotion()
  useLayoutEffect(() => {
    const el = inner.current
    if (!el) return
    const ro = new ResizeObserver(() => setHeight(el.offsetHeight))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return (
    <motion.div
      initial={false}
      animate={{ height }}
      transition={reduce ? { duration: 0 } : { duration: 0.5, ease: EASE_OUT_EXPO }}
      onAnimationStart={() => setMoving(true)}
      onAnimationComplete={() => setMoving(false)}
      style={{ overflow: moving ? 'hidden' : 'visible' }}
    >
      <div ref={inner}>{children}</div>
    </motion.div>
  )
}

/** Counts up to the kit's total. */
function AnimatedUsd({ value, className }: { value: number; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  const from = useRef(0)
  const [first] = useState(value)
  const reduce = useReducedMotion()
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    if (reduce) {
      el.textContent = usd(value)
      from.current = value
      return
    }
    el.textContent = usd(from.current)
    const run = animate(from.current, value, { duration: 1.2, ease: EASE_OUT_EXPO, onUpdate: (v) => (el.textContent = usd(v)) })
    from.current = value
    return () => run.stop()
  }, [value, reduce])
  return (
    <span ref={ref} className={twMerge('tabular-nums', className)}>
      {usd(first)}
    </span>
  )
}

// ─── Pieces ──────────────────────────────────────────────────────────────

/** A screen's title. Screen readers and keyboards land on it when the screen changes (focus). */
function Heading({ focus, className, children }: { focus: boolean; className?: string; children: React.ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (focus) ref.current?.focus({ preventScroll: true })
  }, [focus])
  return (
    <h2 ref={ref} tabIndex={-1} className={twMerge('text-balance text-[1.65rem] font-extrabold leading-tight tracking-tight text-primary outline-none sm:text-[2rem]', className)}>
      {children}
    </h2>
  )
}

function Ask({ eyebrow, title, sub, focusTitle, children }: { eyebrow: string; title: React.ReactNode; sub?: React.ReactNode; focusTitle: boolean; children: React.ReactNode }) {
  return (
    <div className="text-center">
      <p className="text-[11px] font-extrabold uppercase tracking-[0.22em] text-accent-dark">{eyebrow}</p>
      <Heading focus={focusTitle} className="mt-2">
        {title}
      </Heading>
      {sub && <p className="mx-auto mt-2 max-w-md text-pretty text-[14.5px] leading-relaxed text-gray-500">{sub}</p>}
      <div className="mt-6">{children}</div>
    </div>
  )
}

function Tile({ selected, onClick, title, sub, art }: { selected: boolean; onClick: () => void; title: string; sub?: string; art: React.ReactNode }) {
  const reduce = useReducedMotion()
  return (
    <motion.button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      whileHover={reduce ? undefined : { y: -4 }}
      whileTap={reduce ? undefined : { scale: 0.97 }}
      transition={{ type: 'spring', stiffness: 400, damping: 28 }}
      className={twMerge(
        'group relative flex w-full cursor-pointer items-center rounded-2xl border bg-gradient-to-b transition-[box-shadow,border-color,background-color] duration-300 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-secondary/30',
        // With a line under the title: a row on phones (icon, then words), a card from sm up.
        sub ? 'flex-row gap-4 px-4 py-3.5 text-left sm:flex-col sm:gap-3 sm:py-5 sm:text-center' : 'flex-col gap-3 px-3 py-4 text-center sm:py-5',
        selected
          ? 'border-accent from-accent/[0.10] to-white shadow-[0_18px_40px_-18px_rgb(91_164_17/0.6)] ring-4 ring-accent/15'
          : 'border-gray-200 from-white to-slate-50 shadow-[0_1px_2px_rgb(0_32_67/0.06)] hover:border-secondary/40 hover:shadow-[0_24px_44px_-24px_rgb(0_32_67/0.45)]',
      )}
    >
      <AnimatePresence>
        {selected && (
          <motion.span
            initial={{ scale: 0, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0, opacity: 0 }}
            className="absolute right-3 top-3 grid h-6 w-6 place-items-center rounded-full bg-accent text-white shadow-[0_6px_14px_-6px_rgb(91_164_17/0.9)]"
          >
            <Check className="h-3.5 w-3.5" strokeWidth={3} />
          </motion.span>
        )}
      </AnimatePresence>
      {art}
      <span className={twMerge('flex min-w-0 flex-col gap-1 pr-6 sm:pr-0', !sub && 'pr-0')}>
        <span className="text-[15px] font-extrabold leading-tight text-primary">{title}</span>
        {sub && <span className="text-[12.5px] leading-snug text-gray-500">{sub}</span>}
      </span>
    </motion.button>
  )
}

function TileIcon({ icon: Icon, on }: { icon: typeof Caravan; on: boolean }) {
  return (
    <span
      className={twMerge(
        'grid h-12 w-12 shrink-0 place-items-center rounded-2xl text-white sm:h-14 sm:w-14 shadow-[0_12px_24px_-12px_rgb(0_32_67/0.7),inset_0_1px_0_rgb(255_255_255/0.2)] transition-colors duration-300',
        on ? 'bg-gradient-to-br from-accent-light to-accent-dark' : 'bg-gradient-to-br from-secondary to-primary',
      )}
    >
      <Icon className="h-7 w-7" strokeWidth={1.75} />
    </span>
  )
}

function NumberAsk({
  label,
  value,
  onChange,
  unit,
  placeholder,
  hint,
  error,
  onNext,
  skip,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  unit: string
  placeholder: string
  hint: React.ReactNode
  error: string | null
  onNext: () => void
  skip?: { label: string; onClick: () => void }
}) {
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        onNext()
      }}
      className="mx-auto max-w-sm"
    >
      <div className="relative">
        <input
          // A one-question screen: the visitor came here to type this number.
          autoFocus
          inputMode="numeric"
          aria-label={label}
          aria-invalid={Boolean(error)}
          placeholder={placeholder}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className={twMerge(
            'h-[4.25rem] w-full rounded-2xl border bg-slate-50/80 px-20 text-center text-[2rem] font-extrabold tabular-nums text-primary shadow-[inset_0_2px_6px_rgb(0_32_67/0.07)] outline-none transition focus-visible:outline-none placeholder:font-bold placeholder:text-gray-300 focus:bg-white focus:ring-4',
            error ? 'border-red-300 focus:border-red-400 focus:ring-red-100' : 'border-gray-200 focus:border-accent focus:ring-accent/15',
          )}
        />
        <span className="pointer-events-none absolute right-5 top-1/2 -translate-y-1/2 text-sm font-bold text-gray-400">{unit}</span>
      </div>
      <p className={twMerge('mt-2.5 min-h-5 text-[13px]', error ? 'font-medium text-red-600' : 'text-gray-500')} role={error ? 'alert' : undefined}>
        {error ?? hint}
      </p>
      <button type="submit" className={twMerge(GREEN_BTN, 'mt-5 h-[3.25rem] w-full text-[15px]')}>
        Continue <ArrowRight className="h-4 w-4" />
      </button>
      {skip && (
        <button type="button" onClick={skip.onClick} className="mt-3 cursor-pointer text-[13px] font-semibold text-gray-500 underline-offset-4 transition hover:text-primary hover:underline">
          {skip.label}
        </button>
      )}
    </form>
  )
}

// ─── The builder ─────────────────────────────────────────────────────────

export function PublicQuoteBuilder({ pricing, preview, account = null }: { pricing: ClientPricing; preview: boolean; account?: QuoteAccount | null }) {
  const { visitorId, sessionId, trackEvent } = useTracking()
  const { openQuoteModal } = useQuoteModal()
  const reduce = useReducedMotion()
  const hours = pricing.settings.offer_hours
  const [nav, setNav] = useState<{ step: StepKey; dir: 1 | -1; moved: boolean }>({ step: 'application', dir: 1, moved: false })
  const [draft, setDraft] = useState<RoofDraft>(EMPTY_ROOF)
  const [stepError, setStepError] = useState<string | null>(null)
  const [path, setPath] = useState<Path>('email')
  const [repIntent, setRepIntent] = useState(false)
  const [colorChosen, setColorChosen] = useState(false)
  const [contact, setContact] = useState({
    name: account?.name ?? '',
    email: account?.email ?? '',
    phone: account?.phone ?? '',
    buyerRole: '',
    timeline: '',
    notes: '',
  })
  const [ship, setShip] = useState<ShipTo>({ street: '', city: '', state: '', zip: '' })
  const turnstileRef = useRef<TurnstileInstance>(null)
  const [token, setToken] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const cardRef = useRef<HTMLDivElement>(null)
  const timer = useRef<number | undefined>(undefined)

  // /quote/#rep (the "Speak to a sales rep" links) starts on the sales rep choice.
  useEffect(() => {
    const apply = () => {
      if (window.location.hash === '#rep') {
        setPath('rep')
        setRepIntent(true)
      }
    }
    const frame = requestAnimationFrame(apply)
    window.addEventListener('hashchange', apply)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('hashchange', apply)
      window.clearTimeout(timer.current)
    }
  }, [])

  const buyer = useMemo(() => ({ phone: contact.phone, shipTo: ship }), [contact.phone, ship])
  const { inputs, result } = usePricePreview(pricing, draft, buyer)
  const total = result?.total ?? 0
  const rep = path === 'rep'
  const needsPhone = rep || total >= pricing.settings.capture_phone_at
  const needsAddress = total >= pricing.settings.capture_address_at
  const priced = Boolean(result && result.lines.length)
  const step = nav.step
  const QUESTIONS = questionsFor(draft)
  const ORDER = orderFor(draft)
  const qIndex = QUESTIONS.indexOf(step)
  const isRv = draft.application === 'rv'

  // Keep the card in view as it changes: a long kit can leave its top above the screen.
  useEffect(() => {
    if (!nav.moved) return
    const el = cardRef.current
    if (!el) return
    const top = el.getBoundingClientRect().top
    if (top < 72) window.scrollTo({ top: window.scrollY + top - 96, behavior: reduce ? 'auto' : 'smooth' })
  }, [nav.step, nav.moved, reduce])

  function go(target: StepKey) {
    window.clearTimeout(timer.current)
    setStepError(null)
    setError(null)
    if (target !== 'save') setToken(null)
    setNav((prev) => ({ step: target, dir: ORDER.indexOf(target) >= ORDER.indexOf(prev.step) ? 1 : -1, moved: true }))
  }

  function back() {
    const i = ORDER.indexOf(step)
    if (i > 0) go(ORDER[i - 1])
  }

  /** A choice answers its question: show it picked, then slide on. */
  function pick(patch: Partial<RoofDraft>, next: StepKey) {
    setDraft((d) => ({ ...d, ...patch }))
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => go(next), reduce ? 0 : 320)
  }

  function choosePath(p: Path) {
    setPath(p)
    go('save')
  }

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!inputs || !priced) return setError('Build your kit first: answer the roof questions.')
    setSaving(true)
    setError(null)
    const form = new FormData(e.currentTarget)
    try {
      const t = await ensureTurnstileToken(turnstileRef, token)
      if (!t && process.env.NODE_ENV === 'production') throw new Error(TURNSTILE_RETRY_MESSAGE)
      const res = await fetch('/api/quotes/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          inputs,
          ...contact,
          phone: needsPhone || contact.phone ? contact.phone : '',
          shipTo: needsAddress || ship.street ? ship : null,
          rep,
          website: form.get('website'),
          turnstile_token: t,
          visitor_id: visitorId,
          session_id: sessionId,
        }),
      })
      const json = (await res.json().catch(() => ({}))) as { error?: string; url?: string }
      if (!res.ok) throw new Error(json.error || 'Something went wrong. Please try again.')
      void trackEvent('form_submitted', { source_page: '/quote/', total, rep })
      // A whole new page, not a move inside the app: the quote's address carries its key, and the
      // tag scripts loaded on this page must not see it (needsFullLoad in lib/tracking/private-paths).
      if (json.url) window.location.assign(json.url)
      else setError('Thanks! Check your email for your quote.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.')
      turnstileRef.current?.reset()
      setToken(null)
      setSaving(false)
    }
  }

  const repLead = () =>
    openQuoteModal({
      sourcePage: '/quote/:rep',
      initialMessage: inputs ? `I'd like a sales rep to help me with my kit: ${roofSummary(inputs)}.` : "I'd like a sales rep to help me build a Crazy Seal kit for my roof.",
    })

  const rvSqft = isRv && Number(draft.rvLengthFt) > 0 ? roofSqft({ application: 'rv', installMethod: 'over-existing', sqft: null, rvLengthFt: Number(draft.rvLengthFt), seamsFt: 0, color: 'White' }) : null
  const stepLabel = qIndex >= 0 ? `Question ${qIndex + 1} of ${QUESTIONS.length}` : step === 'kit' ? 'Your kit' : 'Lock your price'
  const progress = ((ORDER.indexOf(step) + 1) / ORDER.length) * 100
  // A hybrid's split in words once both numbers check out: "8 ft direct to deck, 30 ft over the existing roof".
  const deckChecked = draft.installMethod === 'hybrid' && draft.application ? parseRoofInputs({ ...draft, seamsFt: '' }) : null
  const split = deckChecked && !('error' in deckChecked) ? hybridText(deckChecked) : null
  const focusTitle = nav.moved

  function screen(): React.ReactNode {
    switch (step) {
      case 'application':
        return (
          <Ask eyebrow="Build your kit" title="What are you sealing?" sub="Pick one and we’ll build your kit around it." focusTitle={focusTitle}>
            <div className="grid gap-3 sm:grid-cols-3">
              {APPLICATION_TILES.map((t) => (
                <Tile
                  key={t.key}
                  selected={draft.application === t.key}
                  // An RV has no seams question, so it carries no seams from a flat roof picked before it.
                  onClick={() => pick(t.key === 'rv' ? { application: t.key, seamsFt: '' } : { application: t.key }, 'method')}
                  title={t.title}
                  sub={t.sub}
                  art={<TileIcon icon={t.icon} on={draft.application === t.key} />}
                />
              ))}
            </div>
          </Ask>
        )
      case 'method':
        return (
          <Ask eyebrow="Build your kit" title="What does it go over?" sub="It changes what goes in your kit." focusTitle={focusTitle}>
            <div className="grid gap-3 sm:grid-cols-3">
              {METHOD_TILES.map((t) => (
                <Tile
                  key={t.key}
                  selected={draft.installMethod === t.key}
                  onClick={() => pick(withMethod(draft, t.key), 'size')}
                  title={t.title}
                  sub={t.sub}
                  art={<TileIcon icon={t.icon} on={draft.installMethod === t.key} />}
                />
              ))}
            </div>
          </Ask>
        )
      case 'size':
        return (
          <Ask
            eyebrow="Build your kit"
            title={isRv ? 'How long is your RV?' : 'How big is the roof?'}
            sub={isRv ? `Bumper to bumper, in feet. We figure the roof at ${RV_ROOF_WIDTH_FT} ft wide.` : 'Length × width of the area to coat, in square feet.'}
            focusTitle={false}
          >
            <NumberAsk
              label={isRv ? 'RV length in feet' : 'Roof size in square feet'}
              value={isRv ? draft.rvLengthFt : draft.sqft}
              onChange={(v) => {
                setStepError(null)
                setDraft((d) => (isRv ? { ...d, rvLengthFt: v.replace(/[^\d.]/g, '') } : { ...d, sqft: v.replace(/[^\d,]/g, '') }))
              }}
              unit={isRv ? 'ft' : 'sq ft'}
              placeholder={isRv ? '32' : '2,400'}
              hint={rvSqft ? `About ${rvSqft.toLocaleString('en-US')} sq ft of roof` : isRv ? 'Most RVs are 20 to 40 ft.' : 'Not sure? A close guess is fine.'}
              error={stepError}
              onNext={() => {
                const err = roofError(draft, 'size')
                if (err) setStepError(err)
                else go(draft.installMethod === 'hybrid' ? 'deck' : isRv ? 'color' : 'seams')
              }}
            />
          </Ask>
        )
      case 'deck':
        return (
          <Ask
            eyebrow="Build your kit"
            title="How much goes direct to deck?"
            sub={
              isRv
                ? `The feet of ${draft.rvLengthFt ? `your ${draft.rvLengthFt} ft RV` : 'your RV'} where the old roof comes off down to the wood. The rest goes over the existing roof.`
                : 'The square feet where the old roof comes off down to the wood. The rest goes over the existing roof.'
            }
            focusTitle={false}
          >
            <NumberAsk
              label={isRv ? 'Feet of the RV direct to deck' : 'Square feet direct to deck'}
              value={(isRv ? draft.deckLengthFt : draft.deckSqft) ?? ''}
              onChange={(v) => {
                setStepError(null)
                setDraft((d) => (isRv ? { ...d, deckLengthFt: v.replace(/[^\d.]/g, '') } : { ...d, deckSqft: v.replace(/[^\d,]/g, '') }))
              }}
              unit={isRv ? 'ft' : 'sq ft'}
              placeholder={isRv ? '8' : '400'}
              hint={split ? `${split[0].toUpperCase()}${split.slice(1)}.` : 'Bare wood takes more Crazy Seal, so we work out each part on its own.'}
              error={stepError}
              onNext={() => {
                const err = roofError(draft, 'deck')
                if (err) setStepError(err)
                else go(isRv ? 'color' : 'seams')
              }}
            />
          </Ask>
        )
      case 'seams':
        return (
          <Ask
            eyebrow="Build your kit"
            title="How many feet of seams?"
            sub="Seams and flashing to patch first, in linear feet. They size your Crazy Patch."
            focusTitle={false}
          >
            <NumberAsk
              label="Seams in linear feet"
              value={draft.seamsFt}
              onChange={(v) => {
                setStepError(null)
                setDraft((d) => ({ ...d, seamsFt: v.replace(/[^\d,]/g, '') }))
              }}
              unit="ft"
              placeholder="0"
              hint={
                Number(draft.sqft.replace(/,/g, '')) > FLAT_KIT_MAX_SQFT
                  ? 'Not sure? Skip it. Your Crazy Patch comes from the seams, so a sales rep can add it.'
                  : 'Not sure? Skip it: your kit includes Crazy Patch either way.'
              }
              error={stepError}
              onNext={() => {
                const err = roofError(draft, 'seams')
                if (err) setStepError(err)
                else go('color')
              }}
              skip={{
                label: 'Not sure? Skip this one',
                onClick: () => {
                  setDraft((d) => ({ ...d, seamsFt: '' }))
                  go('color')
                },
              }}
            />
          </Ask>
        )
      case 'color':
        return (
          <Ask eyebrow="Last question" title="Pick your color" sub="The finish coat on your roof." focusTitle={focusTitle}>
            <div className="mx-auto grid max-w-lg grid-cols-3 gap-3">
              {ROOF_COLORS.map((c) => (
                <Tile
                  key={c}
                  selected={colorChosen && draft.color === c}
                  onClick={() => {
                    setColorChosen(true)
                    pick({ color: c }, 'kit')
                  }}
                  title={c}
                  art={
                    <span
                      aria-hidden="true"
                      className="h-14 w-14 rounded-full shadow-[0_12px_24px_-12px_rgb(0_32_67/0.6),inset_0_-4px_8px_rgb(0_0_0/0.12)] ring-4 ring-white"
                      style={{ background: `radial-gradient(circle at 32% 28%, #ffffff 0%, ${SWATCH[c]} 58%)`, outline: '1px solid rgb(0 0 0 / 0.08)' }}
                    />
                  }
                />
              ))}
            </div>
          </Ask>
        )
      case 'kit':
        return result && inputs && priced ? (
          <div>
            <div className="text-center">
              <motion.span
                initial={reduce ? false : { opacity: 0, scale: 0.8 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ type: 'spring', stiffness: 380, damping: 22, delay: 0.1 }}
                className="inline-flex items-center gap-1.5 rounded-full bg-accent/10 px-3 py-1 text-[11px] font-extrabold uppercase tracking-[0.18em] text-accent-dark ring-1 ring-accent/20"
              >
                <Sparkles className="h-3.5 w-3.5" /> Your kit is ready
              </motion.span>
              <Heading focus={focusTitle} className="mt-3">
                Everything for your roof
              </Heading>
              <p className="mt-1.5 text-[13.5px] text-gray-500">
                {roofSummary(inputs)} ·{' '}
                <button type="button" onClick={() => go('application')} className="cursor-pointer font-semibold text-secondary underline-offset-4 hover:underline">
                  Change
                </button>
              </p>
              <div className="mt-5 flex items-end justify-center gap-3">
                <AnimatedUsd value={total} className="bg-gradient-to-b from-primary to-secondary bg-clip-text text-5xl font-black tracking-tight text-transparent sm:text-6xl" />
                {result.discount_total > 0 && (
                  <span className="pb-1.5 text-left sm:pb-2.5">
                    <span className="block text-sm font-semibold text-gray-400 line-through tabular-nums">{usd(result.subtotal_full)}</span>
                    <span className="mt-0.5 inline-block rounded-full bg-accent/10 px-2 py-0.5 text-[11px] font-extrabold text-accent-dark">{discountLabel(result.tier_name, result.discount_pct)}</span>
                  </span>
                )}
              </div>
            </div>

            <div className="qb-stagger mt-6 rounded-2xl bg-gradient-to-b from-slate-50 to-white p-3 ring-1 ring-black/[0.06] sm:p-4">
              <QuoteLines lines={stripCosts(result.lines)} totals={result} theme="light" noCheckout />
              {result.shipping === 'free' && result.shipping_total == null && (
                <p className="mt-3 flex gap-2 rounded-lg bg-white px-3 py-2 text-[12.5px] text-gray-600 ring-1 ring-black/5">
                  <Truck className="mt-0.5 h-4 w-4 shrink-0 text-secondary" /> Add {usd(pricing.settings.free_shipping_over - result.total)} more for free shipping.
                </p>
              )}
              {result.unavailable.length > 0 && (
                <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-[12.5px] text-amber-900">
                  {result.unavailable.join(', ')} can’t be priced online right now; a sales rep will add it to your quote.
                </p>
              )}
              {result.shipping === 'freight' && (
                <p className="mt-3 flex gap-2 rounded-lg bg-white px-3 py-2 text-[12.5px] text-gray-600 ring-1 ring-black/5">
                  <Truck className="mt-0.5 h-4 w-4 shrink-0 text-secondary" /> An order this size ships freight. Your sales rep adds the freight when you order.
                </p>
              )}
            </div>

            <motion.div
              initial={reduce ? false : { opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.7, delay: 0.45, ease: EASE_OUT_EXPO }}
              className="relative mt-6 overflow-hidden rounded-3xl bg-gradient-to-br from-primary-light via-primary to-primary-dark p-5 text-white shadow-[0_30px_60px_-28px_rgb(0_32_67/0.9)] ring-1 ring-white/10 sm:p-7"
            >
              <span aria-hidden="true" className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full bg-[#f5c542]/25 blur-3xl" />
              <span aria-hidden="true" className="pointer-events-none absolute -bottom-24 -left-10 h-56 w-56 rounded-full bg-accent/25 blur-3xl" />
              <div className="relative flex flex-col items-center gap-4 text-center sm:flex-row sm:text-left">
                <HoursSeal hours={hours} className="animate-float-slow" />
                <div className="min-w-0">
                  <p className="text-[11px] font-extrabold uppercase tracking-[0.2em] text-[#ffd95a]">{hours}-hour price lock</p>
                  <p className="mt-1 text-xl font-extrabold leading-snug sm:text-[1.4rem]">
                    Lock in <span className="tabular-nums text-[#ffd95a]">{usd(total)}</span> for {hours} hours
                  </p>
                  <p className="mt-1 text-[13.5px] leading-relaxed text-white/70">
                    Save your quote now and this price holds until <strong className="whitespace-nowrap text-white">{lockedUntil(hours)}</strong>. No payment, no obligation.
                  </p>
                </div>
              </div>
              <div className={twMerge('relative mt-5 grid gap-3 sm:grid-cols-2', repIntent && 'sm:[&>*:first-child]:order-2')}>
                <button type="button" onClick={() => choosePath('email')} className={twMerge(GREEN_BTN, 'h-14 text-[15px]')}>
                  <Mail className="h-[18px] w-[18px]" /> Email me my quote
                </button>
                <button type="button" onClick={() => choosePath('rep')} className={twMerge(GOLD_BTN, 'h-14 text-[15px]')}>
                  <Headset className="h-[18px] w-[18px]" /> Speak to a sales rep
                </button>
              </div>
              <p className="relative mt-3 text-center text-[12px] text-white/55">A sales rep call comes with your quote emailed too.</p>
            </motion.div>
          </div>
        ) : (
          <div className="py-4 text-center">
            <span className={twMerge('mx-auto grid h-14 w-14 place-items-center rounded-2xl', REP_GOLD)}>
              <Headset className="h-6 w-6" />
            </span>
            <Heading focus={focusTitle} className="mt-4 text-2xl sm:text-2xl">
              Let a sales rep price this one
            </Heading>
            <p className="mx-auto mt-2 max-w-sm text-[14.5px] text-gray-500">We can’t price this roof online, but a sales rep can quote it for you, free.</p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <button type="button" onClick={repLead} className={twMerge(GOLD_BTN, 'h-12 text-sm')}>
                <Headset className="h-4 w-4" /> Speak to a sales rep
              </button>
              <a href={REP_TEL} className="inline-flex h-12 items-center gap-1.5 rounded-full px-4 text-sm font-bold text-primary hover:text-secondary">
                <Phone className="h-4 w-4" /> {REP_PHONE}
              </a>
            </div>
          </div>
        )
      case 'save':
        return (
          <form onSubmit={save}>
            <div className="text-center">
              <p className={twMerge('text-[11px] font-extrabold uppercase tracking-[0.22em]', rep ? 'text-[#a26b00]' : 'text-accent-dark')}>{rep ? 'Speak to a sales rep' : 'Email my quote'}</p>
              <Heading focus={focusTitle} className="mt-2">
                {rep ? 'Get your quote and a call from a rep' : 'Where should we send your quote?'}
              </Heading>
            </div>

            <div role="tablist" aria-label="How do you want your quote?" className="relative mx-auto mt-5 grid max-w-sm grid-cols-2 rounded-full bg-slate-100 p-1 shadow-[inset_0_1px_3px_rgb(0_32_67/0.08)]">
              {(['email', 'rep'] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  role="tab"
                  aria-selected={path === p}
                  onClick={() => setPath(p)}
                  className={twMerge('relative cursor-pointer rounded-full px-3 py-2 text-[13px] font-extrabold transition-colors', path === p ? 'text-primary-dark' : 'text-gray-500 hover:text-primary')}
                >
                  {path === p && (
                    <motion.span
                      layoutId="qb-path"
                      transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                      className={twMerge('absolute inset-0 rounded-full shadow-[0_6px_16px_-8px_rgb(0_32_67/0.5)]', p === 'rep' ? 'bg-gradient-to-b from-[#ffe27a] to-[#f5c542]' : 'bg-white ring-1 ring-black/5')}
                    />
                  )}
                  <span className="relative inline-flex items-center gap-1.5">
                    {p === 'rep' ? <Headset className="h-4 w-4" /> : <Mail className="h-4 w-4" />}
                    {p === 'rep' ? 'Sales rep' : 'Email'}
                  </span>
                </button>
              ))}
            </div>

            <PriceLockBanner hours={hours} title={<>Your price is locked for {hours} hours</>} className="mt-5 shadow-[0_18px_36px_-24px_rgb(138_90_0/0.6)]">
              <strong className="tabular-nums">{usd(total)}</strong> is held until <strong>{lockedUntil(hours)}</strong>.
            </PriceLockBanner>

            {account && (
              <p className="mt-4 flex items-start gap-2 rounded-xl bg-primary/[0.05] px-3 py-2 text-left text-[12.5px] text-primary">
                <UserRound className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  Signed in as <strong className="[overflow-wrap:anywhere]">{account.email}</strong>. This quote is saved to your account.
                </span>
              </p>
            )}

            <div className="mt-5 grid gap-3 sm:grid-cols-2">
              <label className={LABEL}>
                <span>Name</span>
                <input required autoComplete="name" className={INPUT} value={contact.name} onChange={(e) => setContact({ ...contact, name: e.target.value })} />
              </label>
              <label className={LABEL}>
                <span>Email</span>
                <input required type="email" autoComplete="email" placeholder="you@example.com" className={INPUT} value={contact.email} onChange={(e) => setContact({ ...contact, email: e.target.value })} />
              </label>
              <AnimatePresence initial={false}>
                {needsPhone && (
                  <motion.label
                    key="phone"
                    initial={reduce ? false : { opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={reduce ? undefined : { opacity: 0, y: -6 }}
                    transition={{ duration: 0.3, ease: EASE_OUT_EXPO }}
                    className={twMerge(LABEL, 'sm:col-span-2')}
                  >
                    <span>{rep ? 'Phone (your rep calls this number)' : 'Phone'}</span>
                    <input required type="tel" autoComplete="tel" className={INPUT} value={contact.phone} onChange={(e) => setContact({ ...contact, phone: e.target.value })} />
                  </motion.label>
                )}
              </AnimatePresence>
              <label className={LABEL}>
                <span>You are a… <span className="font-normal text-gray-400">(optional)</span></span>
                <select className={INPUT} value={contact.buyerRole} onChange={(e) => setContact({ ...contact, buyerRole: e.target.value })}>
                  <option value="">Choose</option>
                  {BUYER_ROLES.map((r) => (
                    <option key={r}>{r}</option>
                  ))}
                </select>
              </label>
              <label className={LABEL}>
                <span>When are you starting? <span className="font-normal text-gray-400">(optional)</span></span>
                <select className={INPUT} value={contact.timeline} onChange={(e) => setContact({ ...contact, timeline: e.target.value })}>
                  <option value="">Choose</option>
                  {TIMELINES.map((r) => (
                    <option key={r}>{r}</option>
                  ))}
                </select>
              </label>
            </div>
            {needsAddress && (
              <fieldset className="mt-3 grid gap-3 sm:grid-cols-6">
                <legend className="mb-1.5 text-left text-[13px] font-semibold text-gray-800">Ship to</legend>
                <label className={`${LABEL} sm:col-span-6`}>
                  <span className="sr-only">Street</span>
                  <input required placeholder="Street address" autoComplete="shipping street-address" className={INPUT} value={ship.street ?? ''} onChange={(e) => setShip({ ...ship, street: e.target.value })} />
                </label>
                <label className={`${LABEL} sm:col-span-3`}>
                  <span className="sr-only">City</span>
                  <input required placeholder="City" autoComplete="shipping address-level2" className={INPUT} value={ship.city ?? ''} onChange={(e) => setShip({ ...ship, city: e.target.value })} />
                </label>
                <label className={`${LABEL} sm:col-span-1`}>
                  <span className="sr-only">State</span>
                  <input required placeholder="ST" maxLength={2} autoComplete="shipping address-level1" className={INPUT} value={ship.state ?? ''} onChange={(e) => setShip({ ...ship, state: e.target.value.toUpperCase() })} />
                </label>
                <label className={`${LABEL} sm:col-span-2`}>
                  <span className="sr-only">ZIP</span>
                  <input required placeholder="ZIP" inputMode="numeric" autoComplete="shipping postal-code" className={INPUT} value={ship.zip ?? ''} onChange={(e) => setShip({ ...ship, zip: e.target.value })} />
                </label>
              </fieldset>
            )}
            <label className={`${LABEL} mt-3`}>
              <span>
                {rep ? 'What should your rep know?' : 'Anything we should know?'} <span className="font-normal text-gray-400">(optional)</span>
              </span>
              <textarea
                rows={2}
                className={twMerge(INPUT, 'h-auto py-2.5')}
                placeholder={rep ? 'Best time to call, questions about your roof…' : undefined}
                value={contact.notes}
                onChange={(e) => setContact({ ...contact, notes: e.target.value })}
              />
            </label>
            {/* Honeypot: people never see this field. */}
            <input type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" className="absolute left-[-9999px] h-0 w-0 opacity-0" />
            <div className="mt-3">
              <FormTurnstile id="quote-builder-turnstile" turnstileRef={turnstileRef} onToken={setToken} />
            </div>
            {error && (
              <p role="alert" className="mt-2 text-[13px] font-medium text-red-600">
                {error}
              </p>
            )}
            <button type="submit" disabled={saving} className={twMerge(rep ? GOLD_BTN : GREEN_BTN, 'mt-4 h-14 w-full text-[15px]')}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : rep ? <Headset className="h-4 w-4" /> : <Mail className="h-4 w-4" />}
              {rep ? 'Get my quote + a call from a rep' : `Email me my quote · ${usd(total)}`}
              {!saving && <ArrowRight className="h-4 w-4" />}
            </button>
            <ul className="mt-4 space-y-1.5 text-left text-[12.5px] text-gray-600">
              <li className="flex gap-2">
                <Mail className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" />
                <span>We email your quote{contact.email.trim() ? ` to ${contact.email.trim()}` : ''} right away, with a link back to it.</span>
              </li>
              {rep && (
                <li className="flex gap-2">
                  <Headset className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#c99a1a]" />
                  <span>A Crazy Seal sales rep calls you to go over your kit and help you order ({REP_HOURS}).</span>
                </li>
              )}
              <li className="flex gap-2">
                <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" />
                <span>Your price is held for {hours} hours. {account ? 'We only use your details for this quote.' : 'No account needed. We only use your details for this quote.'}</span>
              </li>
            </ul>
          </form>
        )
    }
  }

  return (
    <div className="mx-auto w-full max-w-2xl">
      <div className="relative">
        {/* The card's glow: a soft gradient halo behind it. */}
        <div aria-hidden="true" className="pointer-events-none absolute -inset-4 rounded-[40px] bg-gradient-to-br from-accent/45 via-secondary/35 to-[#f5c542]/40 opacity-60 blur-2xl" />
        <div ref={cardRef} className="relative scroll-mt-24 rounded-[28px] bg-white shadow-[0_50px_100px_-40px_rgb(0_0_0/0.75),0_0_0_1px_rgb(255_255_255/0.5)]">
          <div className="px-5 pt-5 sm:px-8 sm:pt-6">
            <div className="flex h-8 items-center justify-between gap-3">
              <button
                type="button"
                onClick={back}
                className={twMerge(
                  'inline-flex h-8 cursor-pointer items-center gap-1 rounded-full pl-1.5 pr-3 text-[13px] font-bold text-gray-500 transition hover:bg-slate-100 hover:text-primary',
                  step === 'application' && 'invisible',
                )}
              >
                <ArrowLeft className="h-4 w-4" /> Back
              </button>
              <span className="text-[11px] font-extrabold uppercase tracking-[0.18em] text-gray-400" aria-live="polite">
                {stepLabel}
              </span>
              <span className="w-[4.5rem]" aria-hidden="true" />
            </div>
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-slate-100">
              <motion.div
                className="h-full rounded-full bg-gradient-to-r from-accent-light via-accent to-secondary shadow-[0_0_12px_rgb(109_192_21/0.6)]"
                initial={false}
                animate={{ width: `${progress}%` }}
                transition={reduce ? { duration: 0 } : { duration: 0.7, ease: EASE_OUT_EXPO }}
              />
            </div>
            {preview && (
              <p className="mt-4 rounded-xl bg-amber-100 px-3 py-2 text-center text-[12.5px] font-semibold text-amber-900">
                Preview: not live yet. Quotes saved here are real (they email the address you enter).
              </p>
            )}
            {repIntent && qIndex >= 0 && (
              <p className="mt-4 flex items-center justify-center gap-2 rounded-xl bg-[#fff8dc] px-3 py-2 text-center text-[12.5px] font-semibold text-[#7a5200] ring-1 ring-[#f5c542]/60">
                <Headset className="h-4 w-4 shrink-0" /> Answer a few questions, then a sales rep calls you with your quote.
              </p>
            )}
          </div>
          <div className="px-5 pb-7 pt-6 sm:px-10 sm:pb-9 sm:pt-7">
            <AutoHeight>
              <AnimatePresence mode="wait" custom={nav.dir} initial={false}>
                <motion.div
                  key={step}
                  custom={nav.dir}
                  variants={reduce ? fade : slide}
                  initial="enter"
                  animate="center"
                  exit="exit"
                  transition={{ duration: reduce ? 0.15 : 0.42, ease: EASE_OUT_EXPO }}
                >
                  {screen()}
                </motion.div>
              </AnimatePresence>
            </AutoHeight>
          </div>
        </div>
      </div>

      {step !== 'save' && !(step === 'kit' && priced) && (
        <p className="mt-8 text-center text-sm text-white/70">
          Rather talk it through?{' '}
          <button type="button" onClick={repLead} className="cursor-pointer font-bold text-[#ffd95a] underline-offset-4 hover:underline">
            Speak to a sales rep
          </button>{' '}
          or call{' '}
          <a href={REP_TEL} className="whitespace-nowrap font-bold text-white hover:text-[#ffd95a]">
            {REP_PHONE}
          </a>
        </p>
      )}
    </div>
  )
}
