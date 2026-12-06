'use client'

import React, { useCallback, useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState } from 'react'
import { CircleHelp } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { AdminPortal } from './modal'

/**
 * Plain-language help for one thing on an admin page: what it is, and what
 * you can do with it. Written for someone on their first day, who has never
 * used Shopify or a website admin: short sentences, everyday words, and any
 * unavoidable term explained the first time it appears.
 *
 * A string is one short note. The object form adds a few short points under it.
 */
export type Help = string | { what: string; points?: readonly string[] }

type Size = 'xs' | 'sm' | 'md'
/** `light`: on the blue sidebar or the green activity rail, where the usual grey wouldn't show. */
type Tone = 'default' | 'light'

const ICON: Record<Size, string> = { xs: 'h-3.5 w-3.5', sm: 'h-[15px] w-[15px]', md: 'h-[18px] w-[18px]' }
const HIT: Record<Size, string> = { xs: 'h-5 w-5', sm: 'h-6 w-6', md: 'h-7 w-7' }
const TONE: Record<Tone, string> = {
  default: 'text-adm-muted hover:text-adm-blue-bright aria-expanded:text-adm-blue-bright',
  light: 'text-white/60 hover:text-white aria-expanded:text-white',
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
export function InfoTip({
  label,
  help,
  size = 'sm',
  tone = 'default',
  className,
}: {
  /** What the "?" is about, e.g. "Orders". Read out as "About Orders". */
  label: string
  help: Help
  size?: Size
  tone?: Tone
  className?: string
}) {
  const id = useId()
  const button = useRef<HTMLSpanElement>(null)
  const note = useRef<HTMLDivElement>(null)
  // `pinned`: opened by a click or tap, so it stays while the pointer moves away.
  const [state, setState] = useState<{ open: boolean; pinned: boolean }>({ open: false, pinned: false })
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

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
    const below = r.bottom + GAP
    const top = below + h > vh - EDGE && r.top - GAP - h >= EDGE ? r.top - GAP - h : below
    setPos({ top, left })
  }, [])

  // Measure once the note is in the page (its height decides above or below), and keep it beside the "?" while open.
  useLayoutEffect(() => {
    if (!state.open) return
    place()
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => {
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  }, [state.open, place])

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
        aria-describedby={state.open ? id : undefined}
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
        className={twMerge(
          'inline-grid shrink-0 cursor-help select-none place-items-center rounded-full align-middle normal-case tracking-normal transition',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-adm-blue-bright/60',
          HIT[size],
          TONE[tone],
          className,
        )}
      >
        <CircleHelp aria-hidden="true" strokeWidth={2.2} className={ICON[size]} />
      </span>
      {state.open && (
        <AdminPortal>
          <div
            ref={note}
            id={id}
            role="tooltip"
            onPointerEnter={(e) => e.pointerType === 'mouse' && show(false)}
            onPointerLeave={(e) => e.pointerType === 'mouse' && hideSoon()}
            style={pos ?? { top: 0, left: 0, visibility: 'hidden' }}
            className="adm-glass fixed z-[70] w-[min(21rem,calc(100vw-1rem))] rounded-lg px-3.5 py-3 text-left text-[13px] font-normal normal-case leading-relaxed tracking-normal text-adm-text shadow-2xl"
          >
            <p className="mb-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-adm-muted">{label}</p>
            <p className="text-adm-ink">{what}</p>
            {points.length > 0 && (
              <ul className="mt-1.5 space-y-1">
                {points.map((p) => (
                  <li key={p} className="flex gap-2">
                    <span aria-hidden="true" className="mt-[9px] h-1 w-1 shrink-0 rounded-full bg-adm-blue-bright" />
                    <span>{p}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </AdminPortal>
      )}
    </>
  )
}
