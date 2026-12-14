'use client'

import React, { useCallback, useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState } from 'react'
import { CircleHelp } from 'lucide-react'
import { twMerge } from 'tailwind-merge'

/**
 * Plain-language help for one thing on a screen: what it is, and what you can
 * do with it. Written for the most basic user: short sentences, everyday
 * words, and any unavoidable term explained the first time it appears.
 *
 * A string is one short note. The object form adds a few short points under it.
 */
export type Help = string | { what: string; points?: readonly string[] }

/** How one place draws the "?" and its note. The admin and the contractor portal each have one. */
export interface HelpSkin {
  /** The "?": size, colour and focus ring. */
  trigger: string
  icon: string
  /** The note's box, heading, first line and bullet dots. */
  note: string
  heading: string
  lead: string
  bullet: string
  /** Puts the note into <body>, with whatever wrapper the place needs for its colours. */
  mount: (note: React.ReactNode) => React.ReactNode
  /**
   * CSS variables copied from the "?" onto the note when it opens, so a note
   * in <body> keeps the colours of the part of the page it was opened from.
   */
  carry?: readonly string[]
}

/** Gap between the "?" and its note, and the closest the note gets to the window's edge. */
const GAP = 6
const EDGE = 8

/**
 * A small "?" that explains the thing next to it. Hover or keyboard focus
 * shows the note; a click or tap keeps it open until you click elsewhere or
 * press Escape. The note renders into <body> so a panel's rounded, clipped
 * corners never cut it off, and it flips above the "?" near the bottom of the
 * window.
 */
export function HelpTip({ label, help, skin, className }: { label: string; help: Help; skin: HelpSkin; className?: string }) {
  const id = useId()
  const descId = `${id}-text`
  const button = useRef<HTMLSpanElement>(null)
  const note = useRef<HTMLDivElement>(null)
  // `pinned`: opened by a click or tap, so it stays while the pointer moves away.
  const [state, setState] = useState<{ open: boolean; pinned: boolean }>({ open: false, pinned: false })
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)
  const [vars, setVars] = useState<Record<string, string>>({})
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const carry = skin.carry

  const clearTimer = () => {
    if (hoverTimer.current) clearTimeout(hoverTimer.current)
    hoverTimer.current = null
  }
  const show = (pinned: boolean) => {
    clearTimer()
    setState((s) => ({ open: true, pinned: s.pinned || pinned }))
  }
  const hideSoon = () => {
    clearTimer()
    hoverTimer.current = setTimeout(() => setState((s) => (s.pinned ? s : { open: false, pinned: false })), 140)
  }
  const close = useCallback(() => {
    clearTimer()
    setState({ open: false, pinned: false })
  }, [])

  const place = useCallback(() => {
    const b = button.current
    const n = note.current
    if (!b || !n) return
    const r = b.getBoundingClientRect()
    const vw = document.documentElement.clientWidth
    const vh = window.innerHeight
    // The note's width is fixed in CSS, so its height is already final here.
    const { offsetWidth: w, offsetHeight: h } = n
    const left = Math.min(Math.max(EDGE, r.left + r.width / 2 - 24), vw - EDGE - w)
    // Below the "?" if it fits, else above it; if neither fits (a phone held sideways), as low as it can sit
    // while staying on screen. A note taller than the screen scrolls inside itself (see max-h below).
    const below = r.bottom + GAP
    const above = r.top - GAP - h
    const top = below + h <= vh - EDGE ? below : above >= EDGE ? above : Math.max(EDGE, vh - EDGE - h)
    setPos({ top, left })
  }, [])

  // Take the colours of where the "?" sits, measure once the note is in the page (its height decides
  // above or below), and keep it beside the "?" while open.
  useLayoutEffect(() => {
    if (!state.open) return
    if (carry?.length && button.current) {
      const cs = getComputedStyle(button.current)
      setVars(Object.fromEntries(carry.map((v) => [v, cs.getPropertyValue(v).trim()]).filter(([, value]) => value)))
    }
    place()
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => {
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  }, [state.open, place, carry])

  // Escape closes only the note, not a dialog it sits in (dialogs listen on window, after this capture listener).
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.key !== 'Escape') return
    e.stopPropagation()
    close()
  })
  const onOutside = useEffectEvent((e: PointerEvent) => {
    const t = e.target as Node
    if (button.current?.contains(t) || note.current?.contains(t)) return
    close()
  })
  useEffect(() => {
    if (!state.open) return
    const key = (e: KeyboardEvent) => onKey(e)
    const down = (e: PointerEvent) => onOutside(e)
    document.addEventListener('keydown', key, true)
    document.addEventListener('pointerdown', down, true)
    return () => {
      document.removeEventListener('keydown', key, true)
      document.removeEventListener('pointerdown', down, true)
    }
  }, [state.open])

  useEffect(() => clearTimer, [])

  const what = typeof help === 'string' ? help : help.what
  const points = typeof help === 'string' ? [] : (help.points ?? [])

  const toggle = () => (state.pinned ? close() : show(true))

  return (
    <>
      {/* A span acting as a button, not a <button>: a <label> takes its first <button> as the
          thing it labels, so clicking a field's name would open this note instead of the field. */}
      <span
        ref={button}
        role="button"
        tabIndex={0}
        aria-label={`About ${label}`}
        aria-expanded={state.open}
        aria-describedby={descId}
        onClick={(e) => {
          // Inside a label, a clickable heading or a card, the "?" only explains.
          e.preventDefault()
          e.stopPropagation()
          toggle()
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' && e.key !== ' ') return
          e.preventDefault()
          e.stopPropagation()
          toggle()
        }}
        onPointerEnter={(e) => e.pointerType === 'mouse' && show(false)}
        onPointerLeave={(e) => e.pointerType === 'mouse' && hideSoon()}
        onFocus={(e) => e.currentTarget.matches(':focus-visible') && show(false)}
        onBlur={() => !state.pinned && hideSoon()}
        // tap-target: on a touch screen, an invisible 40px square to tap, kept clear of a control just
        // before it by help-tip (globals.css).
        className={twMerge(
          'tap-target help-tip inline-grid [--tap:40px] shrink-0 cursor-help select-none place-items-center rounded-full align-middle normal-case tracking-normal transition',
          skin.trigger,
          className,
        )}
      >
        <CircleHelp aria-hidden="true" strokeWidth={2.2} className={skin.icon} />
      </span>
      {/* The note's words for screen readers, always in the page so they're read with the "?". A hidden
          element still describes the "?", and it isn't added to the name of a form field the "?" sits in. */}
      <span id={descId} hidden>
        {[what, ...points].join(' ')}
      </span>
      {state.open &&
        skin.mount(
          <div
            ref={note}
            id={id}
            // Screen readers already hear these words with the "?" (descId), so the pop-up isn't read twice.
            aria-hidden="true"
            onPointerEnter={(e) => e.pointerType === 'mouse' && show(false)}
            onPointerLeave={(e) => e.pointerType === 'mouse' && hideSoon()}
            style={{ ...vars, ...(pos ?? { top: 0, left: 0, visibility: 'hidden' }) }}
            className={twMerge('fixed max-h-[calc(100dvh-1rem)] overflow-y-auto overscroll-contain text-left font-normal normal-case tracking-normal', skin.note)}
          >
            <p className={skin.heading}>{label}</p>
            <p className={skin.lead}>{what}</p>
            {points.length > 0 && (
              <ul className="mt-1.5 space-y-1">
                {points.map((p) => (
                  <li key={p} className="flex gap-2">
                    <span aria-hidden="true" className={twMerge('h-1 w-1 shrink-0 rounded-full', skin.bullet)} />
                    <span>{p}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>,
        )}
    </>
  )
}
