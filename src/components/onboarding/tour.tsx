'use client'

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { createPortal } from 'react-dom'
import { usePathname, useRouter } from 'next/navigation'
import {
  AnimatePresence,
  motion,
  useAnimationControls,
  useReducedMotion,
  type TargetAndTransition,
  type Transition,
  type Variants,
} from 'framer-motion'
import { ArrowLeft, ArrowRight, Clock3, PartyPopper } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { MASCOT_HEAD, MASCOT_NAME, MASCOT_POSES, preloadMascot, type MascotPose } from './mascot'
import type { TourStep } from './types'

/*
 * A guided welcome tour with Crazy Curtis, the Crazy Seal mascot: the page
 * dims, a glowing spotlight glides from one part of the screen to the next,
 * and a card beside it says what that part is for. It opens by itself the
 * first time someone lands on the home page (remembered in this browser), and
 * the Tour button plays it again whenever they like.
 *
 * Steps point at elements marked `data-tour="…"`. A `display: contents`
 * wrapper works too: its children's boxes stand in for it.
 */

/* ───────────────────────── remembering who has seen it ───────────────────────── */

const STORE = 'cs_tour_v1'
/** Closed on this page already, for browsers that block localStorage. */
const closedHere = new Set<string>()

function hasSeen(key: string): boolean {
  if (closedHere.has(key)) return true
  try {
    return window.localStorage.getItem(key) !== null
  } catch {
    return false
  }
}

/**
 * Whether this person has closed the `id` tour in this browser. The home screen pop-up waits for it,
 * so a first visit is the tour's alone.
 */
export function tourSeen(id: string, userKey: string): boolean {
  return hasSeen(`${STORE}:${id}:${userKey}`)
}

function markSeen(key: string) {
  closedHere.add(key)
  try {
    window.localStorage.setItem(key, new Date().toISOString())
  } catch {
    // Private windows and blocked storage: it just won't be remembered after this page.
  }
}

const trimSlash = (path: string | null) => (path ?? '').replace(/\/+$/, '') || '/'

/* ───────────────────────── the tour's controls, for the Tour button ───────────────────────── */

interface TourApi {
  start: () => void
  open: boolean
}

const TourContext = createContext<TourApi | null>(null)

/** Start the tour from anywhere inside a TourProvider (null outside one). */
export function useTour(): TourApi | null {
  return useContext(TourContext)
}

const noSubscribe = () => () => {}

/**
 * Holds a tour and plays it. `home` is where it lives: it opens by itself only
 * there, and the Tour button goes there first so the home page's own steps
 * (the big numbers, the dashboard) have something to point at.
 */
export function TourProvider({
  id,
  userKey,
  steps,
  home,
  autoStart,
  onOpen,
  children,
}: {
  /** Which tour, like `admin` or `portal`: each is remembered on its own. */
  id: string
  /** Whose browser memory it is, so a shared computer shows it to each new person. */
  userKey: string
  steps: TourStep[]
  home: string | null
  /** False while something else has the screen (the portal's intro). */
  autoStart: boolean
  /**
   * When it opens: the shell puts away what would sit over the parts it points at (a phone's menu
   * drawer), so each step shows what it talks about.
   */
  onOpen?: () => void
  children: React.ReactNode
}) {
  const pathname = usePathname()
  const router = useRouter()
  const mounted = useSyncExternalStore(noSubscribe, () => true, () => false)
  const [open, setOpen] = useState(false)
  // Started from another page: open once the home page is showing.
  const [pending, setPending] = useState(false)
  const key = `${STORE}:${id}:${userKey}`
  const atHome = !home || trimSlash(pathname) === trimSlash(home)

  // Opening: the shell puts its drawers away in the same update, so their focus goes back first and
  // the card takes it after (the card's focus would otherwise go to a drawer's button behind the tour).
  const onOpenRef = useRef(onOpen)
  useEffect(() => {
    onOpenRef.current = onOpen
  })
  const show = useCallback(() => {
    onOpenRef.current?.()
    setOpen(true)
  }, [])

  // The first visit (or ?tour=1 in the address): open after the page has settled.
  useEffect(() => {
    if (open || !autoStart || !atHome) return
    const asked = new URLSearchParams(window.location.search).get('tour') === '1'
    if (closedHere.has(key) || (!asked && hasSeen(key))) return
    preloadMascot()
    const t = window.setTimeout(show, asked ? 300 : 1100)
    return () => window.clearTimeout(t)
  }, [open, autoStart, atHome, key, show])

  useEffect(() => {
    if (!pending || !atHome) return
    const t = window.setTimeout(() => {
      setPending(false)
      show()
    }, 450)
    return () => window.clearTimeout(t)
  }, [pending, atHome, show])

  const start = useCallback(() => {
    preloadMascot()
    if (atHome || !home) {
      show()
      return
    }
    setPending(true)
    router.push(home)
  }, [atHome, home, router, show])

  const close = useCallback(() => {
    setOpen(false)
    markSeen(key)
  }, [key])

  const api = useMemo(() => ({ start, open: open || pending }), [start, open, pending])

  return (
    <TourContext.Provider value={api}>
      {children}
      {mounted && createPortal(<AnimatePresence>{open && <TourOverlay key="tour" steps={steps} onClose={close} />}</AnimatePresence>, document.body)}
    </TourContext.Provider>
  )
}

/* ───────────────────────── finding and measuring what a step points at ───────────────────────── */

interface Box {
  x: number
  y: number
  w: number
  h: number
}

/** Room around the lit-up part, the card's gap from it, and the closest anything gets to the window's edge. */
const PAD = 8
const GAP = 14
const EDGE = 12
const CARD_W = 384
const WELCOME_W = 452
/** Narrower than this, the card is a sheet across the screen (a phone, a folded Galaxy Z Fold). */
const PHONE = 640
/** The card's parts around its scrolling words: the progress bar, the buttons, the border. */
const CARD_CHROME = 68
/** The least a sheet is given, even when that means it covers part of what's lit (never more than the window). */
const MIN_SHEET = 260
/** The narrowest the card gets beside a part on a short, wide screen, rather than covering it. */
const NARROW_W = 260
/** How much of the part's width the card must cover before the spotlight is cut at the card's edge. */
const CUT_SHARE = 0.6
/** Room around the spotlight for its ring's glow and pulse (the layer that fades a cut edge reaches this far). */
const RING_ROOM = 32
const DIM = 'rgba(3, 14, 30, 0.74)'
const YELLOW = '#F9EA1C'

function boxOf(el: Element): Box | null {
  const r = el.getBoundingClientRect()
  if (r.width > 0 && r.height > 0) return { x: r.left, y: r.top, w: r.width, h: r.height }
  // A `display: contents` wrapper has no box of its own: its children's, together, stand in for it.
  let l = Infinity
  let t = Infinity
  let rr = -Infinity
  let b = -Infinity
  for (const child of Array.from(el.children)) {
    const c = boxOf(child)
    if (!c) continue
    l = Math.min(l, c.x)
    t = Math.min(t, c.y)
    rr = Math.max(rr, c.x + c.w)
    b = Math.max(b, c.y + c.h)
  }
  return l < rr && t < b ? { x: l, y: t, w: rr - l, h: b - t } : null
}

function isShown(el: Element): boolean {
  if (!el.isConnected) return false
  if (getComputedStyle(el).visibility === 'hidden') return false
  return boxOf(el) !== null
}

function findTarget(selectors: string[]): Element | null {
  for (const sel of selectors) {
    for (const el of Array.from(document.querySelectorAll(sel))) if (isShown(el)) return el
  }
  return null
}

function isAvailable(step: TourStep): boolean {
  return !step.optional || !step.target || findTarget(step.target) !== null
}

/** The element that actually has a box (a `contents` wrapper's first child). */
function solid(el: Element): Element {
  return el.getBoundingClientRect().height > 0 ? el : (el.firstElementChild ?? el)
}

/** The part of `box` not cut off by a scrolling or clipped parent (a sidebar that scrolls, a folded panel). */
function visiblePart(el: Element, box: Box): Box | null {
  if (getComputedStyle(solid(el)).position === 'fixed') return box
  let l = box.x
  let t = box.y
  let r = box.x + box.w
  let b = box.y + box.h
  for (let p = el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
    const s = getComputedStyle(p)
    if (s.overflowX !== 'visible' || s.overflowY !== 'visible') {
      const pr = p.getBoundingClientRect()
      if (pr.width > 0 && pr.height > 0) {
        l = Math.max(l, pr.left)
        t = Math.max(t, pr.top)
        r = Math.min(r, pr.right)
        b = Math.min(b, pr.bottom)
      }
    }
    if (s.position === 'fixed') break
  }
  return r - l > 1 && b - t > 1 ? { x: l, y: t, w: r - l, h: b - t } : null
}

/** Whether the part stays put when the page scrolls (in a sticky top bar, a fixed button). */
function pinned(el: Element): boolean {
  for (let p: Element | null = solid(el); p && p !== document.body; p = p.parentElement) {
    const pos = getComputedStyle(p).position
    if (pos === 'fixed' || pos === 'sticky') return true
  }
  return false
}

/**
 * How far the page's own bars reach down from the top of the window once the page has scrolled (a
 * sticky top bar, where it sticks; not the tour). Looked for a little way down, since a bar that only
 * sticks once the page scrolls (below View as's banner, say) may not be at the very top yet.
 */
function barsAtTop(): number {
  const vh = window.innerHeight
  let bottom = 0
  const seen = new Set<Element>()
  for (let y = 2; y < Math.min(160, vh / 3); y += 24) {
    for (const el of document.elementsFromPoint(window.innerWidth / 2, y)) {
      if (el.closest('[data-tour-overlay]')) continue
      for (let p: Element | null = el; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
        const style = getComputedStyle(p)
        if (style.position !== 'fixed' && style.position !== 'sticky') continue
        if (!seen.has(p)) {
          seen.add(p)
          const r = p.getBoundingClientRect()
          if (r.height < vh / 3) {
            // A sticky bar ends up at its `top` once stuck; a fixed one stays where it is.
            const stuck = style.position === 'sticky' ? (parseFloat(style.top) || 0) + r.height : r.bottom
            if (style.position === 'fixed' ? r.top <= 2 : true) bottom = Math.max(bottom, stuck)
          }
        }
        break
      }
    }
  }
  return bottom
}

/** A screen too short for a card above or below most parts (a phone on its side). */
const SHORT = 500

/** On a phone or a short screen, and for a tall part on any screen: a part in the page goes up under the top bars. */
function goesUnderBars(el: Element, box: Box): boolean {
  return !pinned(el) && (window.innerWidth < PHONE || window.innerHeight < SHORT || box.h > window.innerHeight * 0.4)
}

/** Scrolls the page to put the part just under the top bars; whether it had to move. */
function underBars(el: Element, box: Box, behavior: ScrollBehavior): boolean {
  const top = barsAtTop() + PAD + 4
  const to = Math.max(0, Math.min(window.scrollY + box.y - top, document.documentElement.scrollHeight - window.innerHeight))
  if (Math.abs(to - window.scrollY) <= 2) return false
  window.scrollTo({ top: to, behavior })
  return true
}

/**
 * Once the first scroll has settled, the same again: a top bar that only sticks once the page scrolls
 * (below View as's banner, say) wasn't at the top to be measured the first time.
 */
function settleUnderBars(el: Element, smooth: boolean): boolean {
  const box = boxOf(el)
  return Boolean(box && goesUnderBars(el, box) && underBars(el, box, smooth ? 'smooth' : 'auto'))
}

/**
 * Scrolls the page (or a sidebar) just enough to show the part, unless it's already all on screen.
 * On a phone, and for a tall part on any screen, a part in the page goes up under the top bars, so the
 * card has the rest of the screen below it instead of covering it.
 */
function bringIntoView(el: Element, smooth: boolean) {
  const box = boxOf(el)
  if (!box) return
  const vw = window.innerWidth
  const vh = window.innerHeight
  const behavior: ScrollBehavior = smooth ? 'smooth' : 'auto'
  if (goesUnderBars(el, box)) {
    // Along a row that scrolls sideways first (the portal's sections on a phone), then the page. Centred
    // on a phone (the card goes below it); wider, only as far as needed, leaving room beside it for the card.
    const seen = visiblePart(el, box)
    if (!seen || seen.w < box.w - 2) solid(el).scrollIntoView({ block: 'nearest', inline: vw < PHONE ? 'center' : 'nearest', behavior })
    underBars(el, box, behavior)
    return
  }
  const stays = pinned(el)
  const seen = visiblePart(el, box)
  // Behind the page's own top bar (the page was scrolled, or Back from a step that scrolled it) isn't on screen.
  const top = stays ? 0 : barsAtTop()
  const whole =
    seen && Math.abs(seen.w - box.w) < 2 && Math.abs(seen.h - box.h) < 2 && box.y >= top && box.y + box.h <= vh && box.x >= 0 && box.x + box.w <= vw
  if (whole) return
  // In a bar or sidebar that stays put (the top bar, a computer's sidebar): within it, without moving the page.
  // Sideways only as far as needed (the portal's row of sections on a tablet), so the part ends near an
  // edge and the card has room beside it.
  if (stays) {
    solid(el).scrollIntoView({ block: 'nearest', inline: 'nearest', behavior })
    return
  }
  solid(el).scrollIntoView({ block: 'center', inline: 'nearest', behavior })
}

/** Where the spotlight goes: the part with a little room around it, kept inside the window. */
function spotFor(el: Element): Box | null {
  const box = boxOf(el)
  if (!box) return null
  const seen = visiblePart(el, box)
  if (!seen) return null
  const vw = window.innerWidth
  const vh = window.innerHeight
  const x1 = Math.max(4, seen.x - PAD)
  const y1 = Math.max(4, seen.y - PAD)
  const x2 = Math.min(vw - 4, seen.x + seen.w + PAD)
  const y2 = Math.min(vh - 4, seen.y + seen.h + PAD)
  return x2 - x1 > 2 && y2 - y1 > 2 ? { x: x1, y: y1, w: x2 - x1, h: y2 - y1 } : null
}

type Side = 'right' | 'left' | 'bottom' | 'top' | 'center' | 'sheet'

interface Placement {
  x: number
  y: number
  /** The card's width, when narrower than usual to fit beside the part. */
  w?: number
  side: Side
  /** The tallest the card may be here; its words scroll inside past that. */
  maxH: number
  /** Where the spotlight stops short of the card, when what's lit runs under it. */
  hole: Box | null
  /** Which edge of the spotlight was cut by the card (its ring fades there: the part goes on). */
  cut: 'top' | 'bottom' | null
}

/**
 * A sheet above or below the spotlight, whichever has more room, never over it: across the screen on a
 * phone, centred on the spotlight on a tablet that had no room beside it. With no room either way (a
 * short screen, or a part taller than it), the card covers what it must: where it spans most of the
 * part, the spotlight is cut at its edge; otherwise it sits on the side that covers least.
 */
function placeSheet(spot: Box, view: { w: number; h: number }, fullW: number, cardH: number, lift: number): Placement {
  const below = view.h - EDGE - (spot.y + spot.h + GAP + lift)
  const above = spot.y - GAP - EDGE - lift
  const cramped = Math.max(below, above) < MIN_SHEET
  // Wider than a phone with no room above or below: the narrow card, so it covers as little as it can.
  const cardW = cramped && view.w >= PHONE ? Math.min(fullW, NARROW_W) : fullW
  // Room on neither side (a part taller than the screen, scrolled up under the top bars): below, so its top stays lit.
  const under = below >= above || cramped
  const maxH = Math.min(Math.max(MIN_SHEET, under ? below : above), view.h - EDGE * 2 - lift)
  const h = Math.min(cardH, maxH)
  const covers = (x: number) => Math.max(0, Math.min(spot.x + spot.w, x + cardW) - Math.max(spot.x, x))
  const leftX = EDGE
  const rightX = view.w - cardW - EDGE
  const x =
    view.w < PHONE
      ? EDGE
      : cramped
        ? covers(rightX) < covers(leftX)
          ? rightX
          : leftX
        : Math.min(Math.max(EDGE, spot.x + spot.w / 2 - cardW / 2), rightX)
  const y = under ? view.h - EDGE - h : EDGE + lift
  const w = cardW === fullW ? undefined : cardW
  // Lit only to the card's edge, where the card spans most of the part (else the rest of it stays lit).
  if (covers(x) >= spot.w * CUT_SHARE) {
    if (under && spot.y + spot.h > y - 6 && y - 6 - spot.y >= 24) return { x, y, w, side: 'sheet', maxH, hole: { ...spot, h: y - 6 - spot.y }, cut: 'bottom' }
    if (!under && spot.y < y + h + 6 && spot.y + spot.h - (y + h + 6) >= 24)
      return { x, y, w, side: 'sheet', maxH, hole: { ...spot, y: y + h + 6, h: spot.y + spot.h - (y + h + 6) }, cut: 'top' }
  }
  return { x, y, w, side: 'sheet', maxH, hole: null, cut: null }
}

/**
 * Where the card goes: beside the spotlight where it fits (the side with room first), otherwise as a
 * sheet above or below it (always, on a phone), in the middle with no spotlight. `lift` is how far the
 * seal stands up above the card.
 */
function placeCard(spot: Box | null, view: { w: number; h: number }, cardW: number, cardH: number, lift: number): Placement {
  const maxH = view.h - EDGE * 2 - lift
  const clampX = (x: number) => Math.min(Math.max(EDGE, x), view.w - cardW - EDGE)
  const clampY = (y: number) => Math.max(EDGE + lift, Math.min(y, view.h - Math.min(cardH, maxH) - EDGE))
  if (!spot) return { x: (view.w - cardW) / 2, y: clampY((view.h - cardH - lift) / 2 + lift), side: 'center', maxH, hole: null, cut: null }
  if (view.w < PHONE) return placeSheet(spot, view, cardW, cardH, lift)
  const besideY = clampY(spot.y + spot.h / 2 - cardH / 2 + lift / 2)
  const underX = clampX(spot.x + spot.w / 2 - cardW / 2)
  const tries: Record<'right' | 'left' | 'bottom' | 'top', () => { x: number; y: number } | null> = {
    right: () => (spot.x + spot.w + GAP + cardW <= view.w - EDGE ? { x: spot.x + spot.w + GAP, y: besideY } : null),
    left: () => (spot.x - GAP - cardW >= EDGE ? { x: spot.x - GAP - cardW, y: besideY } : null),
    bottom: () => (spot.y + spot.h + GAP + lift + cardH <= view.h - EDGE ? { x: underX, y: spot.y + spot.h + GAP + lift } : null),
    top: () => (spot.y - GAP - cardH - lift >= EDGE ? { x: underX, y: spot.y - GAP - cardH } : null),
  }
  // The top bar's buttons: below. A sidebar or the Activity column (or a group inside one): beside it,
  // never on top of the rest of the menu. Anything else: below a wide part, beside a tall one.
  const nearTop = spot.y < 140 && spot.h < 140
  const sideColumn = spot.w < view.w * 0.3 && (spot.x < view.w * 0.25 || spot.x + spot.w > view.w * 0.75)
  const below = ['bottom', 'top', 'right', 'left'] as const
  const beside = ['right', 'left', 'bottom', 'top'] as const
  const order = nearTop ? below : sideColumn ? beside : spot.w > spot.h * 1.6 ? below : beside
  for (const side of order) {
    const p = tries[side]()
    if (p) return { ...p, side, maxH, hole: null, cut: null }
  }
  // Nowhere beside it (a tablet, or a whole page lit up): above or below it, as on a phone, where there's
  // room. Where there isn't (a phone on its side), a narrower card beside it, if that fits, before one over it.
  const sheet = placeSheet(spot, view, cardW, cardH, lift)
  const roomLeft = spot.x - GAP - EDGE
  const roomRight = view.w - EDGE - (spot.x + spot.w + GAP)
  if (sheet.hole === null && sheet.y >= spot.y + spot.h + GAP) return sheet
  if (sheet.hole === null && sheet.y + Math.min(cardH, sheet.maxH) + GAP <= spot.y) return sheet
  if (Math.max(roomLeft, roomRight) >= NARROW_W) {
    const right = roomRight >= roomLeft
    const w = Math.min(cardW, right ? roomRight : roomLeft)
    return { x: right ? spot.x + spot.w + GAP : spot.x - GAP - w, y: besideY, w, side: right ? 'right' : 'left', maxH, hole: null, cut: null }
  }
  return sheet
}

/* ───────────────────────── the overlay ───────────────────────── */

function TourOverlay({ steps, onClose }: { steps: TourStep[]; onClose: () => void }) {
  const reduce = useReducedMotion() ?? false
  const titleId = useId()
  const bodyId = useId()
  const [index, setIndex] = useState(0)
  const [dir, setDir] = useState<1 | -1>(1)
  const [view, setView] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }))
  const [spot, setSpot] = useState<Box | null>(null)
  const [cardH, setCardH] = useState(320)
  const [avail, setAvail] = useState<boolean[]>(() => steps.map(isAvailable))
  const card = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const words = useRef<HTMLDivElement>(null)
  const primary = useRef<HTMLButtonElement>(null)
  const shake = useAnimationControls()
  const step = steps[index]

  const nextIndex = useCallback(
    (from: number, d: 1 | -1): number | null => {
      for (let j = from + d; j >= 0 && j < steps.length; j += d) if (isAvailable(steps[j])) return j
      return null
    },
    [steps],
  )

  const go = useCallback(
    (d: 1 | -1) => {
      const j = nextIndex(index, d)
      if (j === null) {
        if (d === 1) onClose()
        return
      }
      setDir(d)
      setIndex(j)
    },
    [index, nextIndex, onClose],
  )

  // Follow the lit-up part every frame: it may scroll, fold open, or arrive as the page loads.
  useEffect(() => {
    const s = steps[index]
    const since = performance.now()
    let raf = 0
    let el: Element | null = null
    let brought = false
    let settles = 0
    let movedAt = 0
    let stillFrames = 0
    let lastY = NaN
    let last = ''
    let frame = 0
    const loop = () => {
      if (s.target && (!el || !isShown(el))) el = findTarget(s.target)
      if (s.target && !el && s.optional && performance.now() - since > 1500) {
        // What it points at isn't on this screen after all: move on.
        const j = nextIndex(index, dir) ?? nextIndex(index, dir === 1 ? -1 : 1)
        if (j === null) onClose()
        else setIndex(j)
        return
      }
      if (el && !brought) {
        bringIntoView(el, !reduce)
        brought = true
        movedAt = performance.now()
      } else if (el && settles < 2) {
        // Once the scroll has finished (still for a few frames, and given time to start), line it up again
        // (see settleUnderBars); twice at most.
        const y = boxOf(el)?.y ?? NaN
        stillFrames = Math.abs(y - lastY) < 0.5 ? stillFrames + 1 : 0
        lastY = y
        if (stillFrames >= 8 && performance.now() - movedAt > 350) {
          stillFrames = 0
          movedAt = performance.now()
          settles = settleUnderBars(el, !reduce) ? settles + 1 : 2
        }
      }
      const next = el ? spotFor(el) : null
      const sig = next ? `${Math.round(next.x)},${Math.round(next.y)},${Math.round(next.w)},${Math.round(next.h)}` : '-'
      // Still being scrolled into view (along the portal's row of sections, say): the spotlight waits where
      // it was rather than shrinking away and back.
      const arriving = el && !next && performance.now() - since < 900
      if (sig !== last && !arriving) {
        last = sig
        setSpot(next)
      }
      if (++frame % 20 === 0) {
        const a = steps.map(isAvailable)
        setAvail((prev) => (prev.length === a.length && prev.every((v, i) => v === a[i]) ? prev : a))
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [index, dir, steps, reduce, nextIndex, onClose])

  useEffect(() => {
    const onResize = () => setView({ w: window.innerWidth, h: window.innerHeight })
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  // The card's height decides where it fits: its whole height, with the words it would scroll, so a
  // card squeezed to fit doesn't then seem to fit somewhere else, and back again, every frame.
  useEffect(() => {
    const node = card.current
    if (!node) return
    const measure = () => {
      const sc = scroller.current
      setCardH(Math.round(node.offsetHeight + (sc ? sc.scrollHeight - sc.clientHeight : 0)))
    }
    const ro = new ResizeObserver(measure)
    ro.observe(node)
    if (words.current) ro.observe(words.current)
    return () => ro.disconnect()
  }, [])

  // Focus moves into the card, and back to where it was when the tour closes.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    primary.current?.focus({ preventScroll: true })
    return () => before?.focus?.({ preventScroll: true })
  }, [])

  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
    } else if (e.key === 'ArrowRight') {
      e.preventDefault()
      go(1)
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault()
      go(-1)
    } else if (e.key === 'Tab' && card.current) {
      // Keep the keyboard inside the card while the tour is open.
      const stops = Array.from(card.current.querySelectorAll<HTMLElement>('button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'))
      if (!stops.length) return
      const first = stops[0]
      const lastStop = stops[stops.length - 1]
      const inside = card.current.contains(document.activeElement)
      if (e.shiftKey && (document.activeElement === first || !inside)) {
        e.preventDefault()
        lastStop.focus()
      } else if (!e.shiftKey && (document.activeElement === lastStop || !inside)) {
        e.preventDefault()
        first.focus()
      }
    }
  })

  useEffect(() => {
    const handler = (e: KeyboardEvent) => onKey(e)
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])

  const welcome = step.kind === 'welcome'
  const finish = step.kind === 'finish'
  const mobile = view.w < PHONE
  const cardW = Math.min(welcome ? WELCOME_W : CARD_W, view.w - EDGE * 2)
  const mascotH = welcome ? (mobile ? 118 : 150) : mobile ? 66 : 84
  const lift = welcome ? (mobile ? 76 : 94) : mobile ? 40 : 50
  const pos = placeCard(welcome ? null : spot, view, cardW, cardH, lift)
  const width = pos.w ?? cardW
  // The seal sits on the corner nearest the lit-up part and leans towards it.
  const mascotLeft = pos.side === 'right'
  const toward: Toward = pos.side === 'right' ? 'left' : pos.side === 'left' ? 'right' : pos.side === 'bottom' ? 'up' : pos.side === 'top' ? 'down' : null

  // "Step 3 of 9", counting only the steps this screen has.
  const counted = steps.map((_, i) => i === index || avail[i])
  const total = counted.filter(Boolean).length
  const number = counted.slice(0, index + 1).filter(Boolean).length
  const firstShown = counted.indexOf(true) === index

  const move: Transition = reduce ? { duration: 0 } : { type: 'spring', stiffness: 230, damping: 30, mass: 0.9 }
  const hole = welcome || !spot ? { x: view.w / 2, y: view.h / 2, w: 0, h: 0 } : (pos.hole ?? spot)
  const radius = hole.w > 0 && hole.w < 96 && Math.abs(hole.w - hole.h) < 10 ? hole.w / 2 : 16
  const lit = hole.w > 0
  // Cut short by the card: the ring fades out on that edge, since the part carries on under the card.
  const cut = welcome || !spot ? null : pos.cut
  // The mask is on a layer reaching RING_ROOM past the ring, so the ring's glow isn't clipped with it.
  const fadeLength = Math.round(Math.min(40, hole.h / 3))
  const fadeMask = cut ? `linear-gradient(to ${cut}, #000 calc(100% - ${RING_ROOM - 4 + fadeLength}px), transparent calc(100% - ${RING_ROOM - 4}px))` : undefined
  const fade: React.CSSProperties = fadeMask ? { maskImage: fadeMask, WebkitMaskImage: fadeMask } : {}

  return (
    <motion.div
      data-tour-overlay
      className="fixed inset-0 z-[200] font-sans antialiased print:hidden"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: reduce ? 0 : 0.3 } }}
    >
      {/* Clicks outside the card don't fall through to the page; the card wiggles to say "use my buttons". */}
      <div
        aria-hidden="true"
        className="absolute inset-0"
        onClick={() => {
          if (!reduce) void shake.start({ x: [0, -7, 7, -4, 4, 0], transition: { duration: 0.4 } })
        }}
      />

      {/* The spotlight: a rounded window in the dim layer, with a glowing yellow ring that pulses. */}
      <motion.div
        aria-hidden="true"
        className="pointer-events-none fixed left-0 top-0"
        initial={false}
        animate={{ x: hole.x, y: hole.y, width: hole.w, height: hole.h, borderRadius: radius }}
        transition={move}
        style={{ boxShadow: `0 0 0 200vmax ${DIM}` }}
      >
        <span className="absolute rounded-[inherit]" style={{ inset: -RING_ROOM, ...fade }}>
          <motion.span
            className="absolute rounded-[inherit]"
            style={{ inset: RING_ROOM - 3, border: `2px solid ${YELLOW}`, boxShadow: `0 0 26px 2px rgba(249,234,28,0.42), inset 0 0 18px rgba(249,234,28,0.16)` }}
            initial={false}
            animate={{ opacity: lit ? 1 : 0 }}
            transition={{ duration: 0.25 }}
          />
          {lit && !reduce && (
            <motion.span
              key={step.id}
              className="absolute rounded-[inherit]"
              style={{ border: `2px solid ${YELLOW}` }}
              initial={{ top: RING_ROOM - 3, left: RING_ROOM - 3, right: RING_ROOM - 3, bottom: RING_ROOM - 3, opacity: 0.75 }}
              animate={{ top: RING_ROOM - 16, left: RING_ROOM - 16, right: RING_ROOM - 16, bottom: RING_ROOM - 16, opacity: 0 }}
              transition={{ duration: 1.6, ease: 'easeOut', repeat: Infinity, repeatDelay: 0.3, delay: 0.5 }}
            />
          )}
        </span>
      </motion.div>

      <p className="sr-only" aria-live="polite">
        {welcome ? step.title : `Step ${number} of ${total}: ${step.title}`}
      </p>

      {/* The card, gliding to sit beside whatever is lit up. */}
      <motion.div
        ref={card}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        className="fixed left-0 top-0"
        initial={reduce ? { opacity: 0, x: pos.x, y: pos.y, width } : { opacity: 0, scale: 0.9, x: pos.x, y: pos.y + 24, width }}
        animate={{ opacity: 1, scale: 1, x: pos.x, y: pos.y, width }}
        exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.94, y: pos.y + 14, transition: { duration: 0.22 } }}
        transition={move}
      >
        <motion.div animate={shake} className="relative">
          <div
            className={twMerge(
              'pointer-events-none absolute z-10',
              welcome ? 'left-1/2 -translate-x-1/2' : mascotLeft ? '-left-3' : '-right-3',
            )}
            style={{ top: -lift }}
          >
            <Mascot pose={step.pose ?? (welcome ? 'wave' : finish ? 'celebrate' : 'point')} stepKey={step.id} height={mascotH} toward={toward} reduce={reduce} />
            {finish && !reduce && <Confetti />}
          </div>

          <div
            className="relative overflow-hidden rounded-[22px] border border-white/[0.12] text-white shadow-[0_32px_80px_-24px_rgba(0,0,0,0.8),0_0_0_1px_rgba(255,255,255,0.03)_inset]"
            style={{ background: 'linear-gradient(160deg, #15508c 0%, #0b315b 46%, #061e39 100%)' }}
          >
            <div aria-hidden="true" className="pointer-events-none absolute -right-20 -top-28 h-56 w-56 rounded-full bg-[#2f80d8]/30 blur-3xl" />
            <div aria-hidden="true" className="pointer-events-none absolute -bottom-24 -left-16 h-44 w-44 rounded-full bg-[#F9EA1C]/[0.07] blur-3xl" />

            {!welcome && (
              <div className="relative h-1 w-full bg-white/10">
                <motion.div
                  className="h-full rounded-r-full bg-gradient-to-r from-[#F9EA1C] to-[#F5C542] shadow-[0_0_12px_rgba(249,234,28,0.6)]"
                  initial={false}
                  animate={{ width: `${(number / Math.max(total, 1)) * 100}%` }}
                  transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 140, damping: 22 }}
                />
              </div>
            )}

            <div ref={scroller} className="relative overflow-y-auto px-5 pb-4 pt-4" style={{ maxHeight: Math.max(120, pos.maxH - CARD_CHROME) }}>
              <div ref={words}>
              <AnimatePresence mode="wait" initial={false} custom={dir}>
                <motion.div
                  key={step.id}
                  custom={dir}
                  variants={reduce ? undefined : SLIDE}
                  initial="enter"
                  animate="center"
                  exit="exit"
                >
                  {welcome ? (
                    <div className="pt-12 text-center">
                      <p className="text-[11px] font-semibold uppercase tracking-[0.28em] text-[#F9EA1C]">{step.kicker ?? 'Welcome aboard'}</p>
                      <h2 id={titleId} className="mt-2 text-[23px] font-extrabold leading-tight tracking-[-0.02em] sm:text-[25px]">
                        {step.title}
                      </h2>
                      <p id={bodyId} className="mx-auto mt-2.5 max-w-[38ch] text-[14.5px] leading-relaxed text-[#cddcee]">
                        {step.body}
                      </p>
                      {step.items && <Items items={step.items} reduce={reduce} />}
                      {step.duration && (
                        <p className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-white/[0.07] px-3 py-1 text-[11.5px] font-medium text-[#cddcee] ring-1 ring-white/10">
                          <Clock3 className="h-3.5 w-3.5 text-[#F9EA1C]" aria-hidden="true" /> {step.duration}
                        </p>
                      )}
                    </div>
                  ) : (
                    <div>
                      <p
                        className={twMerge(
                          'flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.22em] text-[#F9EA1C]',
                          mascotLeft ? 'justify-end pl-28' : 'pr-28',
                        )}
                      >
                        {finish ? (
                          <>
                            <PartyPopper className="h-3.5 w-3.5" aria-hidden="true" /> All done
                          </>
                        ) : (
                          `Step ${number} of ${total}`
                        )}
                      </p>
                      <h2 id={titleId} className="mt-2.5 text-[19px] font-bold leading-snug tracking-[-0.01em]">
                        {step.title}
                      </h2>
                      <p id={bodyId} className="mt-1.5 text-[14px] leading-relaxed text-[#cddcee]">
                        {step.body}
                      </p>
                      {step.items && <Items items={step.items} reduce={reduce} />}
                    </div>
                  )}
                </motion.div>
              </AnimatePresence>
              </div>
            </div>

            <div className={twMerge('relative flex items-center gap-2 border-t border-white/10 px-4 py-3', welcome && 'justify-center')}>
              {!finish && (
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-full px-2.5 py-1.5 text-[12.5px] font-medium text-[#a9bfd9] transition hover:bg-white/[0.06] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F9EA1C]"
                >
                  {welcome ? 'Not now' : 'Skip tour'}
                </button>
              )}
              <div className={twMerge('flex items-center gap-2', !welcome && 'ml-auto')}>
                {!welcome && !firstShown && (
                  <button
                    type="button"
                    onClick={() => go(-1)}
                    aria-label="Back"
                    title="Back"
                    className="grid h-9 w-9 place-items-center rounded-full border border-white/15 text-white/85 transition hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F9EA1C]"
                  >
                    <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                  </button>
                )}
                <motion.button
                  ref={primary}
                  type="button"
                  onClick={() => (finish ? onClose() : go(1))}
                  whileHover={reduce ? undefined : { y: -1 }}
                  whileTap={reduce ? undefined : { scale: 0.96 }}
                  className="group inline-flex h-9 items-center gap-1.5 rounded-full bg-gradient-to-b from-[#FFE45C] to-[#F5C542] px-4 text-[13.5px] font-bold text-[#2A2100] shadow-[0_10px_24px_-10px_rgba(245,197,66,0.95),inset_0_1px_0_rgba(255,255,255,0.5)] transition-[filter] hover:brightness-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#0b315b]"
                >
                  {welcome ? 'Show me around' : finish ? 'Let’s go!' : 'Next'}
                  {!finish && <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />}
                </motion.button>
              </div>
            </div>
          </div>
        </motion.div>
      </motion.div>
    </motion.div>
  )
}

const SLIDE: Variants = {
  enter: (d: 1 | -1) => ({ opacity: 0, x: 22 * d, filter: 'blur(3px)' }),
  center: { opacity: 1, x: 0, filter: 'blur(0px)', transition: { duration: 0.28, ease: [0.16, 1, 0.3, 1] } },
  exit: (d: 1 | -1) => ({ opacity: 0, x: -16 * d, filter: 'blur(2px)', transition: { duration: 0.14, ease: 'easeIn' } }),
}

function Items({ items, reduce }: { items: NonNullable<TourStep['items']>; reduce: boolean }) {
  return (
    <ul className="mt-3 space-y-1.5 text-left">
      {items.map((item, i) => {
        const Icon = item.icon
        return (
          <motion.li
            key={item.label}
            initial={reduce ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.12 + i * 0.045, duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
            className="flex items-start gap-2.5 rounded-xl bg-white/[0.05] px-2.5 py-2 ring-1 ring-white/[0.07]"
          >
            {Icon && (
              <span className="mt-px grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-[#F9EA1C]/[0.13] text-[#F9EA1C]">
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
            )}
            <span className="min-w-0 leading-snug">
              <span className="block text-[13px] font-semibold text-white">{item.label}</span>
              {item.text && <span className="block text-[12px] text-[#b4c8df]">{item.text}</span>}
            </span>
          </motion.li>
        )
      })}
    </ul>
  )
}

/* ───────────────────────── Crazy Curtis ───────────────────────── */

type Toward = 'left' | 'right' | 'up' | 'down' | null

function idleFor(pose: MascotPose, toward: Toward): TargetAndTransition {
  switch (pose) {
    case 'wave':
      return { rotate: [0, -7, 6, -5, 3, 0], transition: { duration: 1.8, repeat: Infinity, repeatDelay: 1.1, ease: 'easeInOut' } }
    case 'point':
      return {
        rotate: toward === 'left' ? -5 : toward === 'right' ? 5 : 0,
        x: toward === 'left' ? [0, -6, 0] : toward === 'right' ? [0, 6, 0] : 0,
        y: toward === 'up' ? [0, -7, 0] : toward === 'down' ? [0, 5, 0] : [0, -3, 0],
        transition: { duration: 1.4, repeat: Infinity, ease: 'easeInOut' },
      }
    case 'thumbs':
      return { y: [0, -8, 0], rotate: [0, -3, 0], transition: { duration: 2.2, repeat: Infinity, ease: 'easeInOut' } }
    case 'celebrate':
      return { y: [0, -18, 0, -9, 0], rotate: [0, -6, 6, -3, 0], transition: { duration: 1.1, repeat: Infinity, repeatDelay: 0.5, ease: 'easeOut' } }
  }
}

function Mascot({ pose, stepKey, height, toward, reduce }: { pose: MascotPose; stepKey: string; height: number; toward: Toward; reduce: boolean }) {
  return (
    <AnimatePresence mode="popLayout" initial>
      <motion.div
        key={stepKey}
        initial={reduce ? false : { opacity: 0, y: 28, scale: 0.55, rotate: -10 }}
        animate={{ opacity: 1, y: 0, scale: 1, rotate: 0 }}
        exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.8, y: 10, transition: { duration: 0.14 } }}
        transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 460, damping: 19 }}
        style={{ height, transformOrigin: '50% 100%' }}
      >
        <motion.img
          src={MASCOT_POSES[pose]}
          alt={`${MASCOT_NAME}, the Crazy Seal mascot`}
          draggable={false}
          animate={reduce ? undefined : idleFor(pose, toward)}
          style={{ transformOrigin: '50% 90%', scaleX: toward === 'right' ? -1 : 1 }}
          className="h-full w-auto max-w-none select-none drop-shadow-[0_16px_18px_rgba(0,0,0,0.45)]"
        />
      </motion.div>
    </AnimatePresence>
  )
}

const CONFETTI_COLORS = ['#F9EA1C', '#F5C542', '#6CB6FF', '#FFFFFF', '#2f80d8', '#c4f58a']
/** Fixed, so every finish bursts the same way (no randomness while rendering). */
const CONFETTI = Array.from({ length: 30 }, (_, i) => {
  const angle = (i * 137.5 * Math.PI) / 180
  const reach = 70 + ((i * 53) % 95)
  return {
    x: Math.cos(angle) * reach * 1.5,
    y: Math.sin(angle) * reach - 50,
    spin: ((i * 47) % 360) * 2 - 360,
    color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
    size: 6 + (i % 3) * 2,
    delay: (i % 6) * 0.025,
    round: i % 4 === 0,
  }
})

function Confetti() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute left-1/2 top-1/2">
      {CONFETTI.map((p, i) => (
        <motion.span
          key={i}
          className="absolute block"
          style={{ width: p.size, height: p.round ? p.size : p.size * 0.55, background: p.color, borderRadius: p.round ? 999 : 2 }}
          initial={{ x: 0, y: 0, opacity: 1, rotate: 0, scale: 0.4 }}
          animate={{ x: p.x, y: [0, p.y, p.y + 140], opacity: [1, 1, 0], rotate: p.spin, scale: 1 }}
          transition={{ duration: 1.7, ease: 'easeOut', delay: 0.15 + p.delay, times: [0, 0.45, 1] }}
        />
      ))}
    </div>
  )
}

/* ───────────────────────── the Tour button ───────────────────────── */

/**
 * Plays the tour again: Crazy Curtis's head and "Tour". The admin and the
 * portal each style it to match their top bar.
 */
export function TourButton({ className, style, label = 'Tour' }: { className?: string; style?: React.CSSProperties; label?: string }) {
  const tour = useTour()
  const reduce = useReducedMotion() ?? false
  if (!tour) return null
  return (
    <motion.button
      type="button"
      data-tour="tour-replay"
      // Said outright: framer-motion puts tabindex="0" on a server-rendered button with whileTap but not on
      // the browser's, and React warns about the difference when the page loads.
      tabIndex={0}
      onClick={tour.start}
      onPointerEnter={preloadMascot}
      onFocus={preloadMascot}
      whileHover="hover"
      whileTap={reduce ? undefined : { scale: 0.95 }}
      title="Replay the welcome tour"
      aria-label="Replay the welcome tour"
      className={twMerge('inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap', className)}
      style={style}
    >
      <motion.span
        variants={reduce ? undefined : { hover: { rotate: [0, -16, 12, -6, 0], transition: { duration: 0.6 } } }}
        className="relative block h-6 w-6 shrink-0 overflow-hidden rounded-full bg-gradient-to-b from-[#e3f1ff] to-[#9cc8f2] ring-1 ring-black/10"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={MASCOT_HEAD} alt="" className="h-full w-full object-cover" draggable={false} />
      </motion.span>
      <span className="hidden sm:inline">{label}</span>
    </motion.button>
  )
}
