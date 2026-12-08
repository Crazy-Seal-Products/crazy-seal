'use client'

import React, { useCallback, useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import {
  daysBetween,
  daysInMonth,
  monthDay,
  parseTypedDate,
  shiftDay,
  shiftMonth,
  typedDate,
  weekdayOf,
  MIN_DAY,
} from '@/lib/portal/admin/ranges'
import { InfoTip } from './InfoTip'
import { AdminPortal, useEscape } from './modal'
import { BORDER } from './ui'

/**
 * The Custom dates picker. On a computer it opens under the Custom button with
 * two months side by side; on a phone it slides up from the bottom with one
 * month. Click (or tap) the first day, then the last day: until the second
 * click the range follows the pointer. Or type the dates in the Start and End
 * boxes. Apply hands the dates back; Cancel, Escape or a click elsewhere
 * closes it with nothing changed.
 *
 * The calendar is a grid you can use with the keyboard: arrows move a day or a
 * week, Home and End go to the start or end of the week, Page Up and Page Down
 * change the month (with Shift, the year), Enter or Space picks the day.
 *
 * Days are store-time days (YYYY-MM-DD). Days after `today`, or before `min`
 * (the first day with data), can't be picked.
 */
export function DateRangePicker({
  anchor,
  from,
  to,
  today,
  min,
  onApply,
  onCancel,
}: {
  /** The button that opened it: the popover sits by it, and focus goes back to it. */
  anchor: React.RefObject<HTMLElement | null>
  /** The dates it opens on (the dates on screen now). */
  from: string
  to: string
  today: string
  min?: string | null
  onApply: (from: string, to: string) => void
  onCancel: () => void
}) {
  const wide = useWide()
  const lo = min && min > MIN_DAY ? min : MIN_DAY
  const clamp = useCallback((d: string) => (d < lo ? lo : d > today ? today : d), [lo, today])

  const [draft, setDraft] = useState(() => {
    const start = clamp(from)
    const end = clamp(to < start ? start : to)
    return { start: start as string | null, end: end as string | null, startText: typedDate(start), endText: typedDate(end) }
  })
  const [errors, setErrors] = useState<{ start?: string; end?: string }>({})
  const [hover, setHover] = useState<string | null>(null)
  // The last month on screen; a computer shows the month before it too.
  const [view, setView] = useState(() => ({ last: clamp(to).slice(0, 7), dir: null as 'next' | 'prev' | null }))
  const [focusDay, setFocusDay] = useState(() => clamp(to))
  // Set only by the arrow keys: the day real focus should move to (a new object each time).
  const [focusAsk, setFocusAsk] = useState<{ day: string } | null>(null)

  const dialog = useRef<HTMLDivElement>(null)
  const ids = useId()
  const titleId = `${ids}-title`
  const statusId = `${ids}-status`

  const months = wide ? [shiftMonth(view.last, -1), view.last] : [view.last]
  const firstMonth = months[0]
  const canPrev = firstMonth > lo.slice(0, 7)
  const canNext = view.last < today.slice(0, 7)

  function showMonth(ym: string) {
    // Keep `ym` on screen, moving as little as possible.
    setView((v) => {
      const first = shiftMonth(v.last, -(months.length - 1))
      if (ym < first) return { last: shiftMonth(ym, months.length - 1), dir: 'prev' }
      if (ym > v.last) return { last: ym, dir: 'next' }
      return v
    })
  }

  function moveMonths(n: number) {
    const last = shiftMonth(view.last, n)
    const capped = last > today.slice(0, 7) ? today.slice(0, 7) : last
    setView({ last: capped, dir: n > 0 ? 'next' : 'prev' })
    // Keep keyboard focus on the same day of the month, in the months now shown.
    const target = clamp(`${shiftMonth(focusDay.slice(0, 7), n)}-${String(Math.min(Number(focusDay.slice(8)), daysInMonth(shiftMonth(focusDay.slice(0, 7), n)))).padStart(2, '0')}`)
    setFocusDay(target)
  }

  // Picking: the first click starts a range, the second ends it (either way round), the next starts over.
  function pick(day: string) {
    if (day < lo || day > today) return
    setErrors({})
    setDraft((d) => {
      if (!d.start || d.end) return { start: day, end: null, startText: typedDate(day), endText: '' }
      const [a, b] = day < d.start ? [day, d.start] : [d.start, day]
      return { start: a, end: b, startText: typedDate(a), endText: typedDate(b) }
    })
    setHover(null)
    setFocusDay(day)
  }

  /** Reads a typed box. Returns the day, or null and shows what's wrong. */
  function readBox(which: 'start' | 'end', text: string): string | null | undefined {
    if (!text.trim()) return undefined
    const day = parseTypedDate(text, today)
    const problem = !day
      ? 'Type a date like 12/31/2026.'
      : day > today
        ? 'Pick today or an earlier day.'
        : day < lo
          ? `The saved history starts on ${monthDay(lo)}, ${lo.slice(0, 4)}.`
          : null
    setErrors((e) => ({ ...e, [which]: problem ?? undefined }))
    return problem ? null : day
  }

  /** Puts a typed date into the range (on Enter or leaving the box). */
  function commit(which: 'start' | 'end') {
    const text = which === 'start' ? draft.startText : draft.endText
    const day = readBox(which, text)
    // Nothing new (or a mistake, now shown under the box): leave the calendar where it is.
    if (!day || day === (which === 'start' ? draft.start : draft.end)) return
    setDraft((d) => {
      let start = which === 'start' ? day : d.start
      let end = which === 'end' ? day : d.end
      if (start && end && start > end) [start, end] = [end, start]
      return { start, end, startText: start ? typedDate(start) : '', endText: end ? typedDate(end) : '' }
    })
    showMonth(day.slice(0, 7))
    setFocusDay(day)
  }

  function apply(e?: React.FormEvent) {
    e?.preventDefault()
    // Read whatever is typed in the boxes, in case it wasn't committed yet; an empty box keeps the calendar's day.
    const read = (which: 'start' | 'end', text: string, current: string | null) => (text.trim() ? readBox(which, text) : (current ?? undefined))
    const s = read('start', draft.startText, draft.start)
    const t = read('end', draft.endText, draft.end)
    // null: a box has a mistake, now shown under it.
    if (s === null || t === null) return
    const a = s ?? t
    const b = t ?? s
    if (!a || !b) {
      setErrors({ start: 'Pick a first day, or type one.' })
      return
    }
    onApply(a < b ? a : b, a < b ? b : a)
  }

  // Keyboard on the calendar.
  function onDayKey(e: React.KeyboardEvent, day: string) {
    const dow = weekdayOf(day)
    const month = (n: number) => {
      const ym = shiftMonth(day.slice(0, 7), n)
      return `${ym}-${String(Math.min(Number(day.slice(8)), daysInMonth(ym))).padStart(2, '0')}`
    }
    let next: string | null = null
    switch (e.key) {
      case 'ArrowLeft':
        next = shiftDay(day, -1)
        break
      case 'ArrowRight':
        next = shiftDay(day, 1)
        break
      case 'ArrowUp':
        next = shiftDay(day, -7)
        break
      case 'ArrowDown':
        next = shiftDay(day, 7)
        break
      case 'Home':
        next = shiftDay(day, -dow)
        break
      case 'End':
        next = shiftDay(day, 6 - dow)
        break
      case 'PageUp':
        next = month(e.shiftKey ? -12 : -1)
        break
      case 'PageDown':
        next = month(e.shiftKey ? 12 : 1)
        break
      // Enter and Space press the day's button, whose click picks it (handling them here too would pick twice).
      default:
        return
    }
    e.preventDefault()
    const target = clamp(next)
    setFocusDay(target)
    // While a range is half picked, the keyboard previews it just as the pointer does.
    if (draft.start && !draft.end) setHover(target)
    showMonth(target.slice(0, 7))
    setFocusAsk({ day: target })
  }

  // Move real focus to the day the arrow keys picked (after the months it's in render). Clicks, typing and the
  // month buttons leave focus where it is.
  useLayoutEffect(() => {
    if (focusAsk) dialog.current?.querySelector<HTMLElement>(`[data-day="${focusAsk.day}"]`)?.focus()
  }, [focusAsk])

  // On close, focus goes back to the button that opened it.
  useEffect(() => {
    const opener = anchor.current
    return () => opener?.focus({ preventScroll: true })
  }, [anchor])

  useEscape(onCancel)

  // A click outside (not on the button, not on a help note) closes it, as Cancel does.
  const onOutside = useEffectEvent((e: PointerEvent) => {
    const t = e.target as Element | null
    if (!t || dialog.current?.contains(t) || anchor.current?.contains(t)) return
    if (t.closest?.('[data-adm-portal]') && !t.closest('[data-range-sheet]')) return
    onCancel()
  })
  useEffect(() => {
    if (!wide) return
    const down = (e: PointerEvent) => onOutside(e)
    document.addEventListener('pointerdown', down, true)
    return () => document.removeEventListener('pointerdown', down, true)
  }, [wide])

  // Tab stays inside the picker.
  function trapTab(e: React.KeyboardEvent) {
    if (e.key !== 'Tab' || !dialog.current) return
    const all = [...dialog.current.querySelectorAll<HTMLElement>('button:not([disabled]):not([tabindex="-1"]), input, [tabindex="0"]')].filter(
      (el) => el.offsetParent !== null,
    )
    if (!all.length) return
    const first = all[0]
    const last = all[all.length - 1]
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault()
      first.focus()
    }
  }

  // Where the popover sits: under the button, lined up with its right edge, kept on screen.
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)
  useLayoutEffect(() => {
    if (!wide) return
    const place = () => {
      const a = anchor.current
      const d = dialog.current
      if (!a || !d) return
      const r = a.getBoundingClientRect()
      const vw = document.documentElement.clientWidth
      const vh = window.innerHeight
      const { offsetWidth: w, offsetHeight: h } = d
      // Lined up with the button's right edge, or with its left edge when there isn't room to the left.
      const left = Math.max(EDGE, Math.min(r.right - w >= EDGE ? r.right - w : r.left, vw - EDGE - w))
      const below = r.bottom + GAP
      const above = r.top - GAP - h
      const top = below + h <= vh - EDGE ? below : above >= EDGE ? above : Math.max(EDGE, vh - EDGE - h)
      // Unchanged (the calendar scrolling inside, say): no re-render.
      setPos((p) => (p && p.top === top && p.left === left ? p : { top, left }))
    }
    place()
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    // Placed again when it changes size, e.g. an error line appears under a date box.
    const grows = new ResizeObserver(place)
    if (dialog.current) grows.observe(dialog.current)
    return () => {
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
      grows.disconnect()
    }
  }, [anchor, wide])

  // Once it's on screen (the popover is hidden until placed), focus the day Tab lands on: the last day
  // picked, so the arrow keys work straight away.
  // (Safe to run twice: React's development mode does, after the cleanup above has focused the button.)
  const shown = !wide || pos != null
  useEffect(() => {
    if (!shown) return
    const day = dialog.current?.querySelector<HTMLElement>('[data-day][tabindex="0"]')
    day?.focus({ preventScroll: true })
    // On a short screen the calendar scrolls: bring the day into view inside it (not the page behind).
    const box = day?.closest<HTMLElement>('[data-calendar-scroll]')
    if (day && box) {
      const d = day.getBoundingClientRect()
      const b = box.getBoundingClientRect()
      if (d.bottom > b.bottom) box.scrollTop += d.bottom - b.bottom + 8
      else if (d.top < b.top) box.scrollTop -= b.top - d.top + 8
    }
  }, [shown])

  // The range to draw: the picked one, or while half picked, from the first day to the one under the pointer.
  const previewing = Boolean(draft.start && !draft.end && hover)
  const [lowDay, highDay] = draft.start
    ? previewing
      ? hover! < draft.start
        ? [hover!, draft.start]
        : [draft.start, hover!]
      : [draft.start, draft.end ?? draft.start]
    : [null, null]
  const count = draft.start && draft.end ? daysBetween(draft.start, draft.end) + 1 : null
  const status = !draft.start
    ? 'Pick the first day.'
    : !draft.end
      ? `First day ${longDay(draft.start)}. Now pick the last day, or press Apply for just that day.`
      : `${longDay(draft.start)} to ${longDay(draft.end)}, ${count} day${count === 1 ? '' : 's'}.`
  const summary = !draft.start ? 'Pick the first day' : !draft.end ? 'Now pick the last day' : `${rangeText(draft.start, draft.end, today)} · ${count} day${count === 1 ? '' : 's'}`
  const tabbable = months.some((m) => focusDay.startsWith(m)) ? focusDay : clamp(`${firstMonth}-01`)

  const body = (
    <form
      onSubmit={apply}
      onKeyDown={trapTab}
      className="flex min-h-0 flex-col"
      noValidate
    >
      <header className={twMerge('flex items-center gap-1 border-b px-4 py-2.5', BORDER)}>
        <h2 id={titleId} className="text-[13.5px] font-semibold text-adm-ink">
          Custom dates
        </h2>
        <InfoTip
          label="Custom dates"
          help={{
            what: 'Pick any dates to see their numbers.',
            points: [
              'Click the first day, then the last day. Until you click again, the dates follow your pointer.',
              'For one day, click it and press Apply.',
              'Or type the dates in the Start and End boxes, like 12/31/2026 or Dec 31.',
              'Use the arrows by the month to see other months.',
              'Press Apply to show the dates, or Cancel to keep what you had.',
            ],
          }}
          className="-my-1"
        />
        {!wide && (
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close"
            className="-mr-1.5 ml-auto grid h-9 w-9 place-items-center rounded-md text-adm-muted transition hover:bg-adm-ink/[0.06] hover:text-adm-ink"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </header>

      <div data-calendar-scroll="" className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="grid grid-cols-2 gap-2 px-4 pt-3">
          <DateBox
            label="Start"
            value={draft.startText}
            error={errors.start}
            onChange={(v) => {
              setDraft((d) => ({ ...d, startText: v }))
              if (errors.start) setErrors((e) => ({ ...e, start: undefined }))
            }}
            onCommit={() => commit('start')}
            active={!draft.start || Boolean(draft.end)}
          />
          <DateBox
            label="End"
            value={draft.endText}
            error={errors.end}
            onChange={(v) => {
              setDraft((d) => ({ ...d, endText: v }))
              if (errors.end) setErrors((e) => ({ ...e, end: undefined }))
            }}
            onCommit={() => commit('end')}
            active={Boolean(draft.start && !draft.end)}
          />
        </div>

        <div className={twMerge('relative px-3 pb-2 pt-2', wide && 'flex gap-6 px-4')} onPointerLeave={() => setHover(null)}>
          {/* The month arrows sit over the captions, outside the months, which are replaced (and slide in) as
              they change: a button inside one would vanish, and take keyboard focus with it, on every press. */}
          <div className={twMerge('pointer-events-none absolute inset-x-3 top-2 z-10 flex h-9 items-center justify-between', wide && 'inset-x-4')}>
            <NavButton label="Previous month" disabled={!canPrev} onClick={() => moveMonths(-1)}>
              <ChevronLeft className="h-4 w-4" />
            </NavButton>
            <NavButton label="Next month" disabled={!canNext} onClick={() => moveMonths(1)}>
              <ChevronRight className="h-4 w-4" />
            </NavButton>
          </div>
          {months.map((ym) => (
            <Month
              key={`${ym}:${view.dir ?? ''}`}
              ym={ym}
              dir={view.dir}
              today={today}
              lo={lo}
              lowDay={lowDay}
              highDay={highDay}
              start={draft.start}
              end={previewing ? hover : draft.end}
              previewing={previewing}
              tabbable={tabbable}
              wide={wide}
              onPick={pick}
              onHover={(d) => draft.start && !draft.end && setHover(d)}
              onKey={onDayKey}
            />
          ))}
        </div>
      </div>

      <footer
        className={twMerge(
          'flex items-center gap-2 border-t px-4 py-2.5',
          BORDER,
          !wide && 'flex-wrap pb-[max(0.625rem,env(safe-area-inset-bottom))]',
        )}
      >
        <p aria-hidden="true" className={twMerge('min-w-0 flex-1 truncate text-[12px] text-adm-muted', !wide && 'basis-full pb-1 text-center')}>
          {summary}
        </p>
        <p id={statusId} role="status" className="sr-only">
          {status}
        </p>
        {/* The months on screen, announced when the arrows or keys change them (the captions are replaced, so they can't be). */}
        <p aria-live="polite" className="sr-only">
          {months.map((m) => `${MONTH_NAMES[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}`).join(' and ')}
        </p>
        <button
          type="button"
          onClick={onCancel}
          className={twMerge(
            'inline-flex h-8 items-center justify-center rounded-md border px-3 text-[12.5px] font-medium text-adm-soft transition hover:bg-adm-ink/[0.05] hover:text-adm-ink',
            BORDER,
            !wide && 'h-11 flex-1 text-[14px]',
          )}
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={!draft.start}
          className={twMerge(
            'inline-flex h-8 items-center justify-center rounded-md bg-adm-blue px-4 text-[12.5px] font-semibold text-white shadow-sm transition hover:brightness-110 disabled:cursor-default disabled:opacity-40',
            !wide && 'h-11 flex-1 text-[14px]',
          )}
        >
          Apply
        </button>
      </footer>
    </form>
  )

  return (
    <AdminPortal>
      {wide ? (
        <div
          ref={dialog}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          aria-describedby={statusId}
          data-range-sheet=""
          style={pos ?? { top: 0, left: 0, visibility: 'hidden' }}
          // Never taller than the window (a phone held sideways, a zoomed-in laptop): the calendar scrolls, and
          // the dates, Cancel and Apply stay in view.
          className="adm-glass adm-pop-in fixed z-[65] flex max-h-[calc(100dvh-1rem)] w-[min(37rem,calc(100vw-1rem))] flex-col overflow-hidden rounded-xl shadow-2xl"
        >
          {body}
        </div>
      ) : (
        <div data-range-sheet="" className="fixed inset-0 z-[65] flex flex-col justify-end">
          <div aria-hidden="true" className="adm-fade-in absolute inset-0 bg-black/50 backdrop-blur-[2px]" onClick={onCancel} />
          <div
            ref={dialog}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={statusId}
            className="adm-glass adm-sheet-up relative flex max-h-[92dvh] flex-col overflow-hidden rounded-t-2xl shadow-2xl"
          >
            <span aria-hidden="true" className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-adm-ink/20" />
            {body}
          </div>
        </div>
      )}
    </AdminPortal>
  )
}

const GAP = 6
const EDGE = 8

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/** "Tuesday, December 8, 2026": how a screen reader names a day. */
function longDay(day: string): string {
  return `${WEEKDAY_NAMES[weekdayOf(day)]}, ${MONTH_NAMES[Number(day.slice(5, 7)) - 1]} ${Number(day.slice(8))}, ${day.slice(0, 4)}`
}

/** What a screen reader adds to a day's name: whether it starts, ends or is inside the range picked. */
function pickedWord(day: string, start: string | null, end: string | null, low: string | null, high: string | null, previewing: boolean): string {
  if (!start || previewing) return day === start ? ', first day picked' : ''
  if (!end) return day === start ? ', first day picked' : ''
  if (start === end) return day === start ? ', picked' : ''
  if (day === low) return ', first day picked'
  if (day === high) return ', last day picked'
  return low && high && day > low && day < high ? ', in the dates picked' : ''
}

/** "Dec 1 – Dec 8", with the year when it isn't this one. */
function rangeText(a: string, b: string, today: string): string {
  const year = today.slice(0, 4)
  const one = (k: string) => (k.slice(0, 4) === year ? monthDay(k) : `${monthDay(k)}, ${k.slice(0, 4)}`)
  return a === b ? one(a) : `${one(a)} – ${one(b)}`
}

/** Two months side by side from 640px wide; one, in a sheet from the bottom, below that. */
const WIDE = '(min-width: 640px)'
function subscribeWide(onChange: () => void) {
  const mq = window.matchMedia(WIDE)
  mq.addEventListener('change', onChange)
  return () => mq.removeEventListener('change', onChange)
}
function useWide() {
  return useSyncExternalStore(
    subscribeWide,
    () => window.matchMedia(WIDE).matches,
    () => true,
  )
}

/** A month arrow. At the end of the months it can show it's dimmed but keeps keyboard focus (aria-disabled, not disabled). */
function NavButton({ label, disabled, onClick, children }: { label: string; disabled: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-disabled={disabled || undefined}
      onClick={() => !disabled && onClick()}
      className="pointer-events-auto grid h-8 w-8 place-items-center rounded-md text-adm-soft transition hover:bg-adm-ink/[0.06] hover:text-adm-ink aria-disabled:cursor-default aria-disabled:opacity-30 aria-disabled:hover:bg-transparent pointer-coarse:h-10 pointer-coarse:w-10"
    >
      {children}
    </button>
  )
}

function DateBox({
  label,
  value,
  error,
  active,
  onChange,
  onCommit,
}: {
  label: string
  value: string
  error?: string
  /** The box the next click on the calendar fills. */
  active: boolean
  onChange: (v: string) => void
  onCommit: () => void
}) {
  const id = useId()
  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-[11px] font-medium text-adm-muted">{label}</span>
      <input
        type="text"
        inputMode="text"
        autoComplete="off"
        spellCheck={false}
        placeholder="MM/DD/YYYY"
        value={value}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onCommit}
        onKeyDown={(e) => {
          // Enter reads the box; the form's own submit (Apply) follows only if the box is fine.
          if (e.key === 'Enter') onCommit()
        }}
        className={twMerge(
          'h-9 w-full rounded-md border bg-adm-input px-2.5 text-base tabular-nums text-adm-ink placeholder:text-adm-faint focus:border-adm-blue-bright focus:outline-none focus:ring-2 focus:ring-adm-blue-bright/25 sm:h-8 sm:text-[12.5px]',
          BORDER,
          active && !error && 'border-adm-blue-bright/60',
          error && 'border-adm-red focus:border-adm-red focus:ring-adm-red/25',
        )}
      />
      {error && (
        <span id={`${id}-error`} className="mt-1 block text-[11px] leading-snug text-adm-red">
          {error}
        </span>
      )}
    </label>
  )
}

const WEEKDAY_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S']

function Month({
  ym,
  dir,
  today,
  lo,
  lowDay,
  highDay,
  start,
  end,
  previewing,
  tabbable,
  wide,
  onPick,
  onHover,
  onKey,
}: {
  ym: string
  dir: 'next' | 'prev' | null
  today: string
  lo: string
  /** The range drawn: first and last day (picked, or previewed under the pointer). */
  lowDay: string | null
  highDay: string | null
  /** The picked first day, and the last day (or the day under the pointer while previewing). */
  start: string | null
  end: string | null
  previewing: boolean
  /** The one day the Tab key lands on. */
  tabbable: string
  wide: boolean
  onPick: (day: string) => void
  onHover: (day: string) => void
  onKey: (e: React.KeyboardEvent, day: string) => void
}) {
  const captionId = useId()
  const lead = weekdayOf(`${ym}-01`)
  const total = daysInMonth(ym)
  // Always six weeks, so the picker keeps its height from month to month.
  const cells: (string | null)[] = Array.from({ length: 42 }, (_, i) => {
    const d = i - lead + 1
    return d >= 1 && d <= total ? `${ym}-${String(d).padStart(2, '0')}` : null
  })
  const weeks = Array.from({ length: 6 }, (_, w) => cells.slice(w * 7, w * 7 + 7))
  const label = `${MONTH_NAMES[Number(ym.slice(5)) - 1]} ${ym.slice(0, 4)}`
  const size = wide ? 'h-9 w-9 text-[12.5px]' : 'h-10 w-10 text-[14px]'

  return (
    <div className={twMerge('min-w-0 flex-1', dir === 'next' ? 'adm-month-next' : dir === 'prev' ? 'adm-month-prev' : undefined)}>
      <div className="mb-1 flex h-9 items-center px-10">
        <p id={captionId} className="flex-1 text-center text-[13px] font-semibold text-adm-ink">
          {label}
        </p>
      </div>
      <table role="grid" aria-labelledby={captionId} className="w-full border-collapse">
        <thead>
          <tr>
            {WEEKDAY_LETTERS.map((l, i) => (
              <th key={i} scope="col" abbr={WEEKDAY_NAMES[i]} className="pb-1 text-center text-[10.5px] font-medium text-adm-faint">
                <span aria-hidden="true">{l}</span>
                <span className="sr-only">{WEEKDAY_NAMES[i]}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map((week, w) => (
            <tr key={w}>
              {week.map((day, col) => {
                if (!day) return <td key={col} />
                const off = day > today || day < lo
                const inRange = lowDay != null && highDay != null && day >= lowDay && day <= highDay
                const isLow = day === lowDay
                const isHigh = day === highDay
                const ends = start != null && (day === start || day === end)
                const dom = Number(day.slice(8))
                // The band behind a range runs edge to edge between its days, rounded where a week or the month breaks it.
                const band =
                  inRange && lowDay !== highDay
                    ? twMerge(
                        'absolute inset-y-[3px]',
                        isLow ? 'left-1/2 right-0' : isHigh ? 'left-0 right-1/2' : 'inset-x-0',
                        !isLow && (col === 0 || dom === 1) && 'left-[3px] rounded-l-full',
                        !isHigh && (col === 6 || dom === total) && 'right-[3px] rounded-r-full',
                        previewing ? 'bg-adm-blue-bright/[0.09]' : 'bg-adm-blue-bright/[0.16]',
                      )
                    : null
                return (
                  <td key={col} role="gridcell" aria-selected={inRange && !previewing} className="relative p-0 text-center">
                    {band && <span aria-hidden="true" className={band} />}
                    <button
                      type="button"
                      data-day={day}
                      tabIndex={day === tabbable ? 0 : -1}
                      aria-label={`${longDay(day)}${day === today ? ', today' : ''}${off ? ', not available' : ''}${pickedWord(day, start, end, lowDay, highDay, previewing)}`}
                      aria-disabled={off || undefined}
                      aria-current={day === today ? 'date' : undefined}
                      onClick={() => onPick(day)}
                      onPointerEnter={(e) => e.pointerType === 'mouse' && !off && onHover(day)}
                      onKeyDown={(e) => onKey(e, day)}
                      className={twMerge(
                        'relative mx-auto my-px grid place-items-center rounded-full tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-adm-blue-bright/70 focus-visible:ring-offset-1 focus-visible:ring-offset-transparent',
                        size,
                        off
                          ? 'cursor-default text-adm-faint/45'
                          : ends
                            ? previewing && day !== start
                              ? 'bg-adm-blue/80 font-semibold text-white'
                              : 'bg-adm-blue font-semibold text-white shadow-[0_2px_10px_-3px_rgb(47_128_216/0.7)]'
                            : inRange
                              ? 'text-adm-ink hover:bg-adm-ink/[0.07]'
                              : 'text-adm-text hover:bg-adm-ink/[0.07]',
                        day === today && !ends && 'font-semibold text-adm-blue-bright',
                      )}
                    >
                      {dom}
                      {day === today && (
                        <span aria-hidden="true" className={twMerge('absolute bottom-1 h-1 w-1 rounded-full', ends ? 'bg-white' : 'bg-adm-gold')} />
                      )}
                    </button>
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
