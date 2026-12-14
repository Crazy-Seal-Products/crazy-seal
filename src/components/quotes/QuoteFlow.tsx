'use client'

import React, { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { animate, AnimatePresence, motion, useReducedMotion, type Variants } from 'framer-motion'
import { ArrowRight, Caravan, Check, CornerDownLeft, Hammer, House, Layers, SquareSplitHorizontal, Warehouse } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { EASE_OUT_EXPO } from '@/components/motion'
import { REP_GOLD } from '@/components/store/SpeakToRep'
import { FLAT_KIT_MAX_SQFT, hybridText, parseRoofInputs, roofSqft, RV_ROOF_WIDTH_FT } from '@/lib/pricing/engine'
import { ROOF_COLORS, usd, type Application, type InstallMethod, type RoofColor } from '@/lib/pricing/types'
import { withMethod, type RoofDraft } from './RoofQuestions'

/**
 * The step-by-step quote flow, shared by the public builder (/quote/,
 * PublicQuoteBuilder) and the staff builder (Admin > Quotes > New quote,
 * StaffQuoteBuilder): one roof question per screen, sliding from one to the
 * next, with the same tiles, number questions and motion. Each builder keeps
 * its own steps around these (the public one ends in "Lock your price"; the
 * staff one starts with the customer and ends in Send).
 *
 * A skin says where it is drawn: 'public' is the light card on the website
 * (its classes are the public builder's own, unchanged); 'admin' uses the
 * Crazy Seal Admin's adm-* colours, so it follows the admin's light or dark
 * theme. Staff screens also word the questions about the caller ("What are
 * they sealing?") and show a number key on each choice.
 */

export type FlowSkin = 'public' | 'admin'

const SkinContext = createContext<FlowSkin>('public')

export function FlowSkinProvider({ skin, children }: { skin: FlowSkin; children: React.ReactNode }) {
  return <SkinContext.Provider value={skin}>{children}</SkinContext.Provider>
}

export const useFlowSkin = () => useContext(SkinContext)

/**
 * The roof questions, in the order both builders ask them. 'deck' (how much
 * goes direct to deck) is asked only of a hybrid (wave2/7), right after the size.
 */
export const ROOF_STEPS = ['application', 'method', 'size', 'deck', 'seams', 'color'] as const
export type RoofStepKey = (typeof ROOF_STEPS)[number]

/** Whether this roof is asked the step at all: only a hybrid is asked how much goes direct to deck. */
export const roofStepApplies = (step: RoofStepKey, draft: Pick<RoofDraft, 'installMethod'>) => step !== 'deck' || draft.installMethod === 'hybrid'

/**
 * The roof questions the public builder asks for this roof. Seams are optional
 * (they size the Crazy Patch) and asked only of a flat roof, as the old website
 * did: an RV gets what Crazy Seal's RV kits ship (minPatchGallons). Until
 * something's picked, the longer list. The staff builder asks all of ROOF_STEPS,
 * seams of any roof, as the admin's builder always did, in case the customer
 * knows them.
 */
export function roofStepsFor(draft: RoofDraft): RoofStepKey[] {
  return ROOF_STEPS.filter((s) => roofStepApplies(s, draft) && !(s === 'seams' && draft.application === 'rv'))
}

export const APPLICATION_TILES: { key: Application; title: string; sub: string; icon: typeof Caravan }[] = [
  { key: 'rv', title: 'RV', sub: 'Motorhomes, campers and trailers', icon: Caravan },
  { key: 'commercial', title: 'Commercial flat roof', sub: 'Warehouses, offices and metal buildings', icon: Warehouse },
  { key: 'residential', title: 'Residential flat roof', sub: 'Flat and low-slope home roofs', icon: House },
]
export const METHOD_TILES: { key: InstallMethod; title: string; sub: string; icon: typeof Caravan }[] = [
  { key: 'over-existing', title: 'An existing roof', sub: 'Seal right over the roof you have', icon: Layers },
  { key: 'direct-to-deck', title: 'Bare wood decking', sub: 'New, or stripped down to the wood', icon: Hammer },
  { key: 'hybrid', title: 'Hybrid: part of each', sub: 'For a repair where only some of the roof comes off', icon: SquareSplitHorizontal },
]
export const SWATCH: Record<RoofColor, string> = { White: '#f8fafc', Gray: '#9ca3af', Tan: '#d6c3a0' }

export const GREEN_BTN =
  'inline-flex cursor-pointer items-center justify-center gap-2 rounded-full bg-gradient-to-b from-accent-light to-accent px-7 font-extrabold text-white shadow-[0_14px_30px_-12px_rgb(91_164_17/0.85),inset_0_1px_0_rgb(255_255_255/0.3)] transition duration-300 hover:-translate-y-0.5 hover:shadow-[0_20px_38px_-12px_rgb(91_164_17/0.95),inset_0_1px_0_rgb(255_255_255/0.3)] active:translate-y-0 disabled:pointer-events-none disabled:opacity-60'
export const GOLD_BTN = twMerge(
  REP_GOLD,
  'inline-flex cursor-pointer items-center justify-center gap-2 rounded-full px-7 font-extrabold transition duration-300 hover:-translate-y-0.5 active:translate-y-0 disabled:pointer-events-none disabled:opacity-60',
)

/** The size, direct-to-deck or seams question's error, checking only what's been asked so far. */
export function roofError(draft: RoofDraft, upTo: 'size' | 'deck' | 'seams'): string | null {
  // At the size question a hybrid's direct-to-deck part isn't asked yet: check the size alone.
  const asked = upTo === 'size' ? { ...draft, installMethod: 'over-existing' as const, seamsFt: '' } : upTo === 'deck' ? { ...draft, seamsFt: '' } : draft
  const parsed = parseRoofInputs(asked)
  return 'error' in parsed ? parsed.error : null
}

/** Whether a question has an answer yet (a staff builder can then jump past it). */
export function roofStepAnswered(step: RoofStepKey, draft: RoofDraft, colorChosen: boolean): boolean {
  switch (step) {
    case 'application':
      return Boolean(draft.application)
    case 'method':
      return Boolean(draft.installMethod)
    case 'size':
      return Boolean(draft.application) && !roofError(draft, 'size')
    case 'deck':
      return !roofStepApplies('deck', draft) || (Boolean(draft.application) && !roofError(draft, 'deck'))
    case 'seams':
      return Boolean(draft.application) && !roofError(draft, 'seams')
    case 'color':
      return colorChosen
  }
}

// ─── Skins ───────────────────────────────────────────────────────────────

const S = {
  public: {
    heading: 'text-balance text-[1.65rem] font-extrabold leading-tight tracking-tight text-primary outline-none sm:text-[2rem]',
    eyebrow: 'text-[11px] font-extrabold uppercase tracking-[0.22em] text-accent-dark',
    sub: 'mx-auto mt-2 max-w-md text-pretty text-[14.5px] leading-relaxed text-gray-500',
    tile: 'focus-visible:ring-secondary/30',
    tileOn: 'border-accent from-accent/[0.10] to-white shadow-[0_18px_40px_-18px_rgb(91_164_17/0.6)] ring-4 ring-accent/15',
    tileOff: 'border-gray-200 from-white to-slate-50 shadow-[0_1px_2px_rgb(0_32_67/0.06)] hover:border-secondary/40 hover:shadow-[0_24px_44px_-24px_rgb(0_32_67/0.45)]',
    tileTitle: 'text-[15px] font-extrabold leading-tight text-primary',
    tileSub: 'text-[12.5px] leading-snug text-gray-500',
    swatchRing: 'ring-white',
    numberInput: 'bg-slate-50/80 text-primary shadow-[inset_0_2px_6px_rgb(0_32_67/0.07)] placeholder:text-gray-300 focus:bg-white',
    numberOk: 'border-gray-200 focus:border-accent focus:ring-accent/15',
    numberBad: 'border-red-300 focus:border-red-400 focus:ring-red-100',
    unit: 'text-gray-400',
    hint: 'text-gray-500',
    error: 'font-medium text-red-600',
    skip: 'text-gray-500 hover:text-primary',
  },
  admin: {
    heading: 'text-balance text-[1.5rem] font-extrabold leading-tight tracking-tight text-adm-ink outline-none sm:text-[1.85rem]',
    eyebrow: 'text-[11px] font-extrabold uppercase tracking-[0.22em] text-adm-green',
    sub: 'mx-auto mt-2 max-w-md text-pretty text-[14px] leading-relaxed text-adm-muted',
    tile: 'focus-visible:ring-adm-blue-bright/40',
    tileOn: 'border-accent from-accent/[0.14] to-accent/[0.04] shadow-[0_18px_40px_-18px_rgb(91_164_17/0.6)] ring-4 ring-accent/20',
    tileOff: 'border-adm-line from-adm-input to-adm-head shadow-[0_1px_2px_rgb(0_0_0/0.08)] hover:border-adm-blue-bright/50 hover:shadow-[0_24px_44px_-24px_rgb(0_0_0/0.5)]',
    tileTitle: 'text-[15px] font-extrabold leading-tight text-adm-ink',
    tileSub: 'text-[12.5px] leading-snug text-adm-muted',
    swatchRing: 'ring-adm-line',
    numberInput: 'bg-adm-input text-adm-ink shadow-[inset_0_2px_6px_rgb(0_0_0/0.08)] placeholder:text-adm-faint',
    numberOk: 'border-adm-line focus:border-accent focus:ring-accent/20',
    numberBad: 'border-red-400/70 focus:border-red-400 focus:ring-red-400/20',
    unit: 'text-adm-faint',
    hint: 'text-adm-muted',
    error: 'font-medium text-adm-red',
    skip: 'text-adm-muted hover:text-adm-ink',
  },
} as const

// ─── Motion ──────────────────────────────────────────────────────────────

export const slide: Variants = {
  enter: (dir: number) => ({ opacity: 0, x: dir * 56, filter: 'blur(6px)' }),
  center: { opacity: 1, x: 0, filter: 'blur(0px)' },
  exit: (dir: number) => ({ opacity: 0, x: dir * -56, filter: 'blur(6px)', transition: { duration: 0.22, ease: [0.4, 0, 1, 1] } }),
}
export const fade: Variants = { enter: { opacity: 0 }, center: { opacity: 1 }, exit: { opacity: 0 } }

/** Grows and shrinks smoothly to fit whichever screen is showing. */
export function AutoHeight({ children }: { children: React.ReactNode }) {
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

/** One screen at a time, sliding in from the side it's coming from (dir 1: forward, -1: back). */
export function StepScreens({ screenKey, dir, children }: { screenKey: string; dir: 1 | -1; children: React.ReactNode }) {
  const reduce = useReducedMotion()
  return (
    <AutoHeight>
      <AnimatePresence mode="wait" custom={dir} initial={false}>
        <motion.div
          key={screenKey}
          custom={dir}
          variants={reduce ? fade : slide}
          initial="enter"
          animate="center"
          exit="exit"
          transition={{ duration: reduce ? 0.15 : 0.42, ease: EASE_OUT_EXPO }}
        >
          {children}
        </motion.div>
      </AnimatePresence>
    </AutoHeight>
  )
}

/** The green bar across the top of the card. */
export function FlowProgress({ progress, className }: { progress: number; className?: string }) {
  const reduce = useReducedMotion()
  const skin = useFlowSkin()
  return (
    <div className={twMerge('h-1.5 overflow-hidden rounded-full', skin === 'admin' ? 'bg-adm-line-soft' : 'bg-slate-100', className)}>
      <motion.div
        className="h-full rounded-full bg-gradient-to-r from-accent-light via-accent to-secondary shadow-[0_0_12px_rgb(109_192_21/0.6)]"
        initial={false}
        animate={{ width: `${progress}%` }}
        transition={reduce ? { duration: 0 } : { duration: 0.7, ease: EASE_OUT_EXPO }}
      />
    </div>
  )
}

/** Counts up to the kit's total. */
export function AnimatedUsd({ value, className }: { value: number; className?: string }) {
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
export function Heading({ focus, className, children }: { focus: boolean; className?: string; children: React.ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null)
  const skin = useFlowSkin()
  useEffect(() => {
    if (focus) ref.current?.focus({ preventScroll: true })
  }, [focus])
  return (
    // The site's *:focus-visible outline is outside Tailwind's layers, so outline-none alone can't
    // hide it on a title the screen focuses for screen readers; the admin skin says so inline.
    <h2 ref={ref} tabIndex={-1} className={twMerge(S[skin].heading, className)} style={skin === 'admin' ? { outline: 'none' } : undefined}>
      {children}
    </h2>
  )
}

export function Ask({ eyebrow, title, sub, focusTitle, children }: { eyebrow: string; title: React.ReactNode; sub?: React.ReactNode; focusTitle: boolean; children: React.ReactNode }) {
  const skin = useFlowSkin()
  return (
    <div className="text-center">
      <p className={S[skin].eyebrow}>{eyebrow}</p>
      <Heading focus={focusTitle} className="mt-2">
        {title}
      </Heading>
      {sub && <p className={S[skin].sub}>{sub}</p>}
      <div className="mt-6">{children}</div>
    </div>
  )
}

/** A small key cap: the number key that picks a choice, or Enter. Staff screens only, and only with a mouse (not on touch screens). */
export function KeyCap({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <kbd
      aria-hidden="true"
      className={twMerge(
        'pointer-coarse:hidden inline-grid h-5 min-w-5 place-items-center rounded border border-adm-line bg-adm-head px-1 font-sans text-[10.5px] font-bold leading-none text-adm-muted',
        className,
      )}
    >
      {children}
    </kbd>
  )
}

export function Tile({ selected, onClick, title, sub, art, hotkey }: { selected: boolean; onClick: () => void; title: string; sub?: string; art: React.ReactNode; hotkey?: string }) {
  const reduce = useReducedMotion()
  const skin = useFlowSkin()
  const s = S[skin]
  return (
    <motion.button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      whileHover={reduce ? undefined : { y: -4 }}
      whileTap={reduce ? undefined : { scale: 0.97 }}
      transition={{ type: 'spring', stiffness: 400, damping: 28 }}
      aria-keyshortcuts={skin === 'admin' && hotkey ? hotkey : undefined}
      className={twMerge(
        'group relative flex w-full cursor-pointer items-center rounded-2xl border bg-gradient-to-b transition-[box-shadow,border-color,background-color] duration-300 focus-visible:outline-none focus-visible:ring-4',
        s.tile,
        // With a line under the title: a row on phones (icon, then words), a card from sm up.
        sub ? 'flex-row gap-4 px-4 py-3.5 text-left sm:flex-col sm:gap-3 sm:py-5 sm:text-center' : 'flex-col gap-3 px-3 py-4 text-center sm:py-5',
        selected ? s.tileOn : s.tileOff,
      )}
    >
      {skin === 'admin' && hotkey && <KeyCap className="absolute left-3 top-3 hidden sm:inline-grid">{hotkey}</KeyCap>}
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
        <span className={s.tileTitle}>{title}</span>
        {sub && <span className={s.tileSub}>{sub}</span>}
      </span>
    </motion.button>
  )
}

export function TileIcon({ icon: Icon, on }: { icon: typeof Caravan; on: boolean }) {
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

export function Swatch({ color }: { color: RoofColor }) {
  const skin = useFlowSkin()
  return (
    <span
      aria-hidden="true"
      className={twMerge('h-14 w-14 rounded-full shadow-[0_12px_24px_-12px_rgb(0_32_67/0.6),inset_0_-4px_8px_rgb(0_0_0/0.12)] ring-4', S[skin].swatchRing)}
      style={{ background: `radial-gradient(circle at 32% 28%, #ffffff 0%, ${SWATCH[color]} 58%)`, outline: '1px solid rgb(0 0 0 / 0.08)' }}
    />
  )
}

export function NumberAsk({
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
  const skin = useFlowSkin()
  const s = S[skin]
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
            'h-[4.25rem] w-full rounded-2xl border px-20 text-center text-[2rem] font-extrabold tabular-nums outline-none transition focus-visible:outline-none placeholder:font-bold focus:ring-4',
            s.numberInput,
            error ? s.numberBad : s.numberOk,
          )}
        />
        <span className={twMerge('pointer-events-none absolute right-5 top-1/2 -translate-y-1/2 text-sm font-bold', s.unit)}>{unit}</span>
      </div>
      <p className={twMerge('mt-2.5 min-h-5 text-[13px]', error ? s.error : s.hint)} role={error ? 'alert' : undefined}>
        {error ?? hint}
      </p>
      <button type="submit" className={twMerge(GREEN_BTN, 'mt-5 h-[3.25rem] w-full text-[15px]')}>
        Continue <ArrowRight className="h-4 w-4" />
        {skin === 'admin' && (
          <KeyCap className="ml-1 border-white/30 bg-white/15 text-white">
            <CornerDownLeft className="h-3 w-3" />
          </KeyCap>
        )}
      </button>
      {skip && (
        <button type="button" onClick={skip.onClick} className={twMerge('mt-3 cursor-pointer text-[13px] font-semibold underline-offset-4 transition hover:underline', s.skip)}>
          {skip.label}
        </button>
      )}
    </form>
  )
}

// ─── The roof questions ──────────────────────────────────────────────────

/** The questions' words: to the buyer on the website, about the caller for staff. */
const VOICE = {
  buyer: {
    eyebrow: 'Build your kit',
    lastEyebrow: 'Last question',
    application: 'What are you sealing?',
    applicationSub: 'Pick one and we’ll build your kit around it.',
    methodSub: 'It changes what goes in your kit.',
    rvSize: 'How long is your RV?',
    color: 'Pick your color',
    colorSub: 'The finish coat on your roof.',
  },
  staff: {
    eyebrow: 'The roof',
    lastEyebrow: 'Last roof question',
    application: 'What are they sealing?',
    applicationSub: 'Pick one and the kit is built around it.',
    methodSub: 'It changes what goes in the kit.',
    rvSize: 'How long is the RV?',
    color: 'Pick the color',
    colorSub: 'The finish coat on the roof.',
  },
} as const

/**
 * One roof question's screen. A choice answers it (`onChoose`, and the
 * builder slides on); a number is checked first, then `onAdvance`. Staff
 * screens number the choices so a key picks one (see useChoiceKeys).
 */
export function RoofQuestionScreen({
  step,
  draft,
  setDraft,
  onChoose,
  onAdvance,
  stepError,
  setStepError,
  focusTitle,
  colorChosen,
  onColorChosen,
  voice = 'buyer',
}: {
  step: RoofStepKey
  draft: RoofDraft
  setDraft: React.Dispatch<React.SetStateAction<RoofDraft>>
  onChoose: (patch: Partial<RoofDraft>) => void
  onAdvance: () => void
  stepError: string | null
  setStepError: (error: string | null) => void
  focusTitle: boolean
  colorChosen: boolean
  onColorChosen: () => void
  voice?: keyof typeof VOICE
}) {
  const v = VOICE[voice]
  const keys = voice === 'staff'
  const isRv = draft.application === 'rv'
  const rvSqft = isRv && Number(draft.rvLengthFt) > 0 ? roofSqft({ application: 'rv', installMethod: 'over-existing', sqft: null, rvLengthFt: Number(draft.rvLengthFt), seamsFt: 0, color: 'White' }) : null
  // A hybrid's split in words once both numbers check out: "8 ft direct to deck, 30 ft over the existing roof".
  const deckChecked = draft.installMethod === 'hybrid' && draft.application ? parseRoofInputs({ ...draft, seamsFt: '' }) : null
  const split = deckChecked && !('error' in deckChecked) ? hybridText(deckChecked) : null

  switch (step) {
    case 'application':
      return (
        <Ask eyebrow={v.eyebrow} title={v.application} sub={v.applicationSub} focusTitle={focusTitle}>
          <div className="grid gap-3 sm:grid-cols-3">
            {APPLICATION_TILES.map((t, i) => (
              <Tile
                key={t.key}
                selected={draft.application === t.key}
                // The public builder asks an RV no seams question, so an RV carries no seams from a flat roof picked before it.
                onClick={() => onChoose(t.key === 'rv' && voice === 'buyer' ? { application: t.key, seamsFt: '' } : { application: t.key })}
                title={t.title}
                sub={t.sub}
                hotkey={keys ? String(i + 1) : undefined}
                art={<TileIcon icon={t.icon} on={draft.application === t.key} />}
              />
            ))}
          </div>
        </Ask>
      )
    case 'method':
      return (
        <Ask eyebrow={v.eyebrow} title="What does it go over?" sub={v.methodSub} focusTitle={focusTitle}>
          <div className="grid gap-3 sm:grid-cols-3">
            {METHOD_TILES.map((t, i) => (
              <Tile
                key={t.key}
                selected={draft.installMethod === t.key}
                // Moving off a hybrid clears its direct-to-deck part (withMethod).
                onClick={() => onChoose(methodPatch(draft, t.key))}
                title={t.title}
                sub={t.sub}
                hotkey={keys ? String(i + 1) : undefined}
                art={<TileIcon icon={t.icon} on={draft.installMethod === t.key} />}
              />
            ))}
          </div>
        </Ask>
      )
    case 'size':
      return (
        <Ask
          eyebrow={v.eyebrow}
          title={isRv ? v.rvSize : 'How big is the roof?'}
          sub={isRv ? `Bumper to bumper, in feet. We figure the roof at ${RV_ROOF_WIDTH_FT} ft wide.` : 'Length × width of the area to coat, in square feet.'}
          focusTitle={false}
        >
          <NumberAsk
            label={isRv ? 'RV length in feet' : 'Roof size in square feet'}
            value={isRv ? draft.rvLengthFt : draft.sqft}
            onChange={(val) => {
              setStepError(null)
              setDraft((d) => (isRv ? { ...d, rvLengthFt: val.replace(/[^\d.]/g, '') } : { ...d, sqft: val.replace(/[^\d,]/g, '') }))
            }}
            unit={isRv ? 'ft' : 'sq ft'}
            placeholder={isRv ? '32' : '2,400'}
            hint={rvSqft ? `About ${rvSqft.toLocaleString('en-US')} sq ft of roof` : isRv ? 'Most RVs are 20 to 40 ft.' : 'Not sure? A close guess is fine.'}
            error={stepError}
            onNext={() => {
              const err = roofError(draft, 'size')
              if (err) setStepError(err)
              else onAdvance()
            }}
          />
        </Ask>
      )
    case 'deck':
      return (
        <Ask
          eyebrow={v.eyebrow}
          title="How much goes direct to deck?"
          sub={
            isRv
              ? `The feet of ${draft.rvLengthFt ? `${keys ? 'the' : 'your'} ${draft.rvLengthFt} ft RV` : keys ? 'the RV' : 'your RV'} where the old roof comes off down to the wood. The rest goes over the existing roof.`
              : 'The square feet where the old roof comes off down to the wood. The rest goes over the existing roof.'
          }
          focusTitle={false}
        >
          <NumberAsk
            label={isRv ? 'Feet of the RV direct to deck' : 'Square feet direct to deck'}
            value={(isRv ? draft.deckLengthFt : draft.deckSqft) ?? ''}
            onChange={(val) => {
              setStepError(null)
              setDraft((d) => (isRv ? { ...d, deckLengthFt: val.replace(/[^\d.]/g, '') } : { ...d, deckSqft: val.replace(/[^\d,]/g, '') }))
            }}
            unit={isRv ? 'ft' : 'sq ft'}
            placeholder={isRv ? '8' : '400'}
            hint={split ? `${split[0].toUpperCase()}${split.slice(1)}.` : 'Bare wood takes more Crazy Seal, so we work out each part on its own.'}
            error={stepError}
            onNext={() => {
              const err = roofError(draft, 'deck')
              if (err) setStepError(err)
              else onAdvance()
            }}
          />
        </Ask>
      )
    case 'seams':
      return (
        <Ask
          eyebrow={v.eyebrow}
          title="How many feet of seams?"
          sub={
            keys
              ? `${isRv ? 'Front, back and side seams' : 'Seams and flashing to patch first'}, in linear feet. Optional: only if they know them.`
              : 'Seams and flashing to patch first, in linear feet. They size your Crazy Patch.'
          }
          focusTitle={false}
        >
          <NumberAsk
            label="Seams in linear feet"
            value={draft.seamsFt}
            onChange={(val) => {
              setStepError(null)
              setDraft((d) => ({ ...d, seamsFt: val.replace(/[^\d,]/g, '') }))
            }}
            unit="ft"
            placeholder={keys ? 'Optional' : '0'}
            hint={
              keys
                ? `Left blank, an RV or a flat roof up to ${FLAT_KIT_MAX_SQFT} sq ft gets its kit’s Crazy Patch, and a bigger flat roof gets none.`
                : Number(draft.sqft.replace(/,/g, '')) > FLAT_KIT_MAX_SQFT
                  ? 'Not sure? Skip it. Your Crazy Patch comes from the seams, so a sales rep can add it.'
                  : 'Not sure? Skip it: your kit includes Crazy Patch either way.'
            }
            error={stepError}
            onNext={() => {
              const err = roofError(draft, 'seams')
              if (err) setStepError(err)
              else onAdvance()
            }}
            skip={{
              label: 'Not sure? Skip this one',
              onClick: () => {
                setDraft((d) => ({ ...d, seamsFt: '' }))
                onAdvance()
              },
            }}
          />
        </Ask>
      )
    case 'color':
      return (
        <Ask eyebrow={v.lastEyebrow} title={v.color} sub={v.colorSub} focusTitle={focusTitle}>
          <div className="mx-auto grid max-w-lg grid-cols-3 gap-3">
            {ROOF_COLORS.map((c, i) => (
              <Tile
                key={c}
                selected={colorChosen && draft.color === c}
                onClick={() => {
                  onColorChosen()
                  onChoose({ color: c })
                }}
                title={c}
                hotkey={keys ? String(i + 1) : undefined}
                art={<Swatch color={c} />}
              />
            ))}
          </div>
        </Ask>
      )
  }
}

/** The answer a method tile gives: the method, and off a hybrid, no direct-to-deck part (withMethod). */
function methodPatch(draft: RoofDraft, installMethod: InstallMethod): Partial<RoofDraft> {
  const next = withMethod(draft, installMethod)
  return { installMethod: next.installMethod, deckLengthFt: next.deckLengthFt, deckSqft: next.deckSqft }
}

/**
 * Number keys pick a choice on a roof question's screen (1, 2, 3, in the
 * order shown), unless someone is typing in a field. Staff builder only.
 */
export function useChoiceKeys(step: string, choose: (index: number) => void, enabled = true) {
  const latest = useRef(choose)
  useEffect(() => {
    latest.current = choose
  })
  useEffect(() => {
    if (!enabled) return
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return
      const t = e.target as HTMLElement | null
      if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))) return
      const n = Number(e.key)
      if (!Number.isInteger(n) || n < 1 || n > 9) return
      e.preventDefault()
      latest.current(n - 1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [step, enabled])
}

/** The choices on a roof question's screen, in the order shown (for useChoiceKeys). */
export function roofChoices(step: string): Partial<RoofDraft>[] {
  if (step === 'application') return APPLICATION_TILES.map((t) => ({ application: t.key }))
  if (step === 'method') return METHOD_TILES.map((t) => (t.key === 'hybrid' ? { installMethod: t.key } : { installMethod: t.key, deckLengthFt: '', deckSqft: '' }))
  if (step === 'color') return ROOF_COLORS.map((c) => ({ color: c }))
  return []
}
