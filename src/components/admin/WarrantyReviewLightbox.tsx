'use client'

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, ArrowRight, Ban, Check, ChevronLeft, ChevronRight, Loader2, Maximize2, Quote, ShieldAlert, Star, X } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { jobTypeOf, REGISTRATION_STATUSES } from '@/lib/warranty/classification'
import { ANYWAY, type ChangedSince, type SeenCheck } from '@/lib/warranty/review-shared'

export interface ReviewRegistration {
  id: string
  name: string
  email: string
  phone: string | null
  order_number: string | null
  customer_details: string | null
  photo_urls: string[] | null
  before_photo_urls: string[] | null
  after_photo_urls: string[] | null
  photo_display_consent: boolean | null
  status: string
  image_type: string | null
  install_type?: string | null
  installer_name?: string | null
  experience_notes: string | null
  rating: number | null
  /** Filed under the review (060): approving it emails the certificate, so it asks first. Before: approving emails nobody. */
  review_required?: boolean | null
}

/** Someone else changed it since the viewer showed it: the sentence that says who, and what changed. */
export interface DecisionChanged {
  message: string
  changed: ChangedSince
}

/**
 * Approve, or Doesn't qualify with the reason, sent with the status the viewer showed (`check`).
 * Resolves to an error to show, what changed since it was shown (nothing was saved), or null once saved.
 */
export type ReviewDecision = (id: string, decision: 'approve' | 'deny', reason?: string, check?: SeenCheck) => Promise<string | DecisionChanged | null>

interface Slide {
  url: string
  label: 'Before' | 'After' | 'Photo'
}

const LABEL_CHIP: Record<string, string> = {
  Before: 'text-amber-200 ring-amber-300/30 [&>i]:bg-amber-300',
  After: 'text-emerald-200 ring-emerald-300/30 [&>i]:bg-emerald-300',
  Photo: 'text-zinc-200 ring-white/15 [&>i]:bg-zinc-400',
}

/** Round glass button used for every icon control on the photos. */
const GLASS_ICON =
  'inline-flex items-center justify-center rounded-full bg-black/45 text-white/85 ring-1 ring-inset ring-white/15 backdrop-blur-md transition hover:bg-black/65 hover:text-white disabled:pointer-events-none disabled:opacity-0'

/** A filled square button in the top bar, so it plainly reads as something to press. */
const BAR_BUTTON =
  'inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/[0.09] text-white ring-1 ring-inset ring-white/[0.14] transition hover:bg-white/[0.18] hover:ring-white/25 active:scale-95 disabled:pointer-events-none disabled:opacity-30'

/** Each photo group's colour: Before amber, After green, unlabeled grey. */
const GROUP_TONE: Record<Slide['label'], { dot: string; text: string; bar: string; ring: string }> = {
  Before: { dot: 'bg-amber-300', text: 'text-amber-200', bar: 'bg-amber-300', ring: 'ring-amber-300' },
  After: { dot: 'bg-emerald-300', text: 'text-emerald-200', bar: 'bg-emerald-300', ring: 'ring-emerald-300' },
  Photo: { dot: 'bg-zinc-400', text: 'text-zinc-200', bar: 'bg-zinc-400', ring: 'ring-white' },
}

const STATUS_PILL: Record<string, string> = {
  submitted: 'bg-sky-400/15 text-sky-200 ring-sky-300/25',
  resubmitted: 'bg-sky-400/15 text-sky-200 ring-sky-300/25',
  flagged: 'bg-amber-400/15 text-amber-200 ring-amber-300/25',
  approved: 'bg-emerald-400/15 text-emerald-200 ring-emerald-300/25',
  not_approved: 'bg-rose-400/15 text-rose-200 ring-rose-300/25',
}

const statusLabel = (status: string) => REGISTRATION_STATUSES.find((s) => s.key === status)?.label ?? status

/** Typing in the reason box mustn't trigger the viewer's keys. */
const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT' || target.isContentEditable)

function initials(name: string): string {
  const words = name.replace(/@.*/, '').split(/[\s._-]+/).filter(Boolean)
  return ((words[0]?.[0] ?? '') + (words.length > 1 ? words[words.length - 1][0] : '')).toUpperCase() || '?'
}

function slidesFor(reg: ReviewRegistration): Slide[] {
  const before = (reg.before_photo_urls || []).filter(Boolean)
  const after = (reg.after_photo_urls || []).filter(Boolean)
  const labeled = new Set([...before, ...after])
  const unlabeled = (reg.photo_urls || []).filter((url) => url && !labeled.has(url))
  return [
    ...before.map((url) => ({ url, label: 'Before' as const })),
    ...after.map((url) => ({ url, label: 'After' as const })),
    ...unlabeled.map((url) => ({ url, label: 'Photo' as const })),
  ]
}

function assignPhotoKind(
  reg: ReviewRegistration,
  url: string,
  kind: 'Before' | 'After' | null,
): Pick<ReviewRegistration, 'before_photo_urls' | 'after_photo_urls'> {
  return {
    before_photo_urls: [
      ...(reg.before_photo_urls || []).filter((item) => item !== url),
      ...(kind === 'Before' ? [url] : []),
    ],
    after_photo_urls: [
      ...(reg.after_photo_urls || []).filter((item) => item !== url),
      ...(kind === 'After' ? [url] : []),
    ],
  }
}

function LabelChip({ label, text }: { label: Slide['label']; text?: string }) {
  return (
    <span
      className={twMerge(
        'inline-flex items-center gap-1.5 rounded-full bg-black/45 px-2.5 py-1 text-[11px] font-semibold tracking-wide ring-1 ring-inset backdrop-blur-md',
        LABEL_CHIP[label],
      )}
    >
      <i aria-hidden="true" className="h-1.5 w-1.5 rounded-full" />
      {text ?? label}
    </span>
  )
}

/** "Mark as Before / After" control for a photo that has no label yet. */
function AssignToggle({ onAssign, size = 'sm' }: { onAssign: (kind: 'Before' | 'After') => void; size?: 'sm' | 'md' }) {
  return (
    <div className="flex items-center rounded-full bg-black/45 p-0.5 ring-1 ring-inset ring-white/15 backdrop-blur-md">
      <span className={twMerge('pl-2 pr-1 text-white/55', size === 'md' ? 'text-[12px]' : 'text-[11px]')}>Mark as</span>
      {(['Before', 'After'] as const).map((option) => (
        <button
          key={option}
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            onAssign(option)
          }}
          className={twMerge(
            'rounded-full font-semibold text-white/85 transition',
            size === 'md' ? 'px-3 py-1.5 text-[12px]' : 'px-2.5 py-1 text-[11px]',
            option === 'Before' ? 'hover:bg-amber-300 hover:text-amber-950' : 'hover:bg-emerald-300 hover:text-emerald-950',
          )}
        >
          {option}
        </button>
      ))}
    </div>
  )
}

function PhotoStage({
  label,
  slides,
  index,
  onIndex,
  onZoom,
  onAssign,
}: {
  label: string
  slides: Slide[]
  index: number
  onIndex: (next: number) => void
  onZoom: () => void
  onAssign?: (kind: 'Before' | 'After' | null) => void
}) {
  const slide = slides[index]
  const unlabeled = slide?.label === 'Photo'
  const shown = unlabeled ? label : slide?.label || label
  const tone = GROUP_TONE[shown === 'Before' || shown === 'After' ? shown : 'Photo']
  return (
    <div className="group relative flex h-[340px] min-h-0 flex-col overflow-hidden rounded-xl bg-white/[0.025] ring-1 ring-inset ring-white/[0.07] sm:h-[420px] lg:h-full lg:flex-1">
      {/* Which photos these are, which one of how many, and the photo's own buttons. */}
      <div className="relative flex h-10 shrink-0 items-center gap-2 border-b border-white/[0.06] bg-white/[0.02] pl-3 pr-1.5">
        <span aria-hidden="true" className={twMerge('absolute inset-x-0 top-0 h-0.5', tone.bar)} />
        <span aria-hidden="true" className={twMerge('h-2 w-2 shrink-0 rounded-full', tone.dot)} />
        <span className={twMerge('text-[12px] font-semibold uppercase tracking-[0.1em]', tone.text)}>{shown}</span>
        {slides.length > 0 && (
          <span className="text-[12px] tabular-nums text-zinc-500">
            {index + 1} of {slides.length}
          </span>
        )}
        <span className="flex-1" />
        {slide && onAssign && unlabeled && <AssignToggle onAssign={onAssign} />}
      </div>
      <button
        type="button"
        onClick={onZoom}
        className="flex min-h-0 flex-1 cursor-zoom-in items-center justify-center p-2"
        aria-label={`Zoom ${label} photo`}
      >
        {slide ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={slide.url} alt={`${label} photo`} className="h-full w-full max-h-full max-w-full rounded-lg object-contain" />
        ) : (
          <span className="text-[13px] text-white/35">No {label.toLowerCase()} photos</span>
        )}
      </button>
      {slide && (
        <span className={twMerge(GLASS_ICON, 'pointer-events-none absolute bottom-3 right-3 h-7 w-7 opacity-0 group-hover:opacity-100')}>
          <Maximize2 className="h-3.5 w-3.5" />
        </span>
      )}
      {/* Under the header bar, so they sit in the middle of the photo. Not shown at either end. */}
      {index > 0 && (
        <button
          type="button"
          onClick={() => onIndex(index - 1)}
          className={twMerge(GLASS_ICON, 'absolute left-2.5 top-[calc(50%+1.25rem)] h-11 w-11 -translate-y-1/2 lg:opacity-60 lg:group-hover:opacity-100')}
          aria-label={`Previous ${label} photo`}
        >
          <ChevronLeft className="h-5 w-5" />
        </button>
      )}
      {index < slides.length - 1 && (
        <button
          type="button"
          onClick={() => onIndex(index + 1)}
          className={twMerge(GLASS_ICON, 'absolute right-2.5 top-[calc(50%+1.25rem)] h-11 w-11 -translate-y-1/2 lg:opacity-60 lg:group-hover:opacity-100')}
          aria-label={`Next ${label} photo`}
        >
          <ChevronRight className="h-5 w-5" />
        </button>
      )}
    </div>
  )
}

function SectionLabel({ children, aside }: { children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <div className="mb-1.5 flex items-baseline justify-between gap-2">
      <h3 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-zinc-500">{children}</h3>
      {aside && <span className="text-[11px] text-zinc-500">{aside}</span>}
    </div>
  )
}

/** One fact about the job in the review panel: a label and its value on a line. */
function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5 text-[12.5px]">
      <dt className="shrink-0 text-zinc-500">{label}</dt>
      <dd className="min-w-0 truncate text-right text-zinc-200">{children}</dd>
    </div>
  )
}

function Kbd({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <kbd
      className={twMerge(
        'inline-flex h-5 min-w-5 items-center justify-center rounded-md bg-white/[0.06] px-1 font-mono text-[10.5px] font-medium text-zinc-400 ring-1 ring-inset ring-white/[0.08]',
        className,
      )}
    >
      {children}
    </kbd>
  )
}

function Stars({ rating }: { rating: number }) {
  return (
    <span className="inline-flex items-center gap-px" aria-label={`${rating} out of 5`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star key={n} className={twMerge('h-3.5 w-3.5', n <= rating ? 'fill-amber-300 text-amber-300' : 'text-white/15')} />
      ))}
    </span>
  )
}

/**
 * One photo in the strip under the photos. The one showing is lit, ringed in
 * its group's colour and marked with a dot; the rest are dimmed. When it
 * becomes the one showing (arrows, keys), the strip scrolls it into view.
 */
function Thumb({
  slide,
  active,
  label,
  onPick,
}: {
  slide: Slide
  active: boolean
  label: string
  onPick: () => void
}) {
  const ref = useRef<HTMLButtonElement>(null)
  const wasActive = useRef(active)
  useEffect(() => {
    const el = ref.current
    const strip = el?.closest<HTMLElement>('[data-photo-strip]')
    if (active && !wasActive.current && el && strip) {
      const left = el.offsetLeft
      const right = left + el.offsetWidth
      if (left < strip.scrollLeft + 16) strip.scrollTo({ left: Math.max(0, left - 40), behavior: 'smooth' })
      else if (right > strip.scrollLeft + strip.clientWidth - 16) strip.scrollTo({ left: right - strip.clientWidth + 40, behavior: 'smooth' })
    }
    wasActive.current = active
  }, [active])
  const tone = GROUP_TONE[slide.label]
  return (
    <button
      ref={ref}
      type="button"
      onClick={onPick}
      aria-label={label}
      aria-current={active ? 'true' : undefined}
      className={twMerge(
        'relative h-14 w-14 shrink-0 overflow-hidden rounded-lg transition duration-200',
        active
          ? twMerge('ring-2 ring-offset-2 ring-offset-[#10141b]', tone.ring)
          : 'opacity-45 ring-1 ring-inset ring-white/10 grayscale-[35%] hover:opacity-100 hover:grayscale-0',
      )}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={slide.url} alt="" className="h-full w-full object-cover" />
      {active && (
        <span aria-hidden="true" className={twMerge('absolute bottom-1 left-1/2 h-1.5 w-1.5 -translate-x-1/2 rounded-full ring-2 ring-black/50', tone.dot)} />
      )}
    </button>
  )
}

export function WarrantyReviewLightbox({
  registrations,
  startId,
  onClose,
  onDecide,
  onUpdatePhotos,
}: {
  registrations: ReviewRegistration[]
  startId: string
  onClose: () => void
  onDecide: ReviewDecision
  onUpdatePhotos: (id: string, patch: Partial<Pick<ReviewRegistration, 'before_photo_urls' | 'after_photo_urls'>>) => Promise<void>
}) {
  const startIndex = Math.max(0, registrations.findIndex((r) => r.id === startId))
  const [index, setIndex] = useState(startIndex)
  const [beforeIndex, setBeforeIndex] = useState(0)
  const [afterIndex, setAfterIndex] = useState(0)
  const [photoIndex, setPhotoIndex] = useState(0)
  const [unlabeledIndex, setUnlabeledIndex] = useState(0)
  const [zoom, setZoom] = useState<Slide | null>(null)
  const [saving, setSaving] = useState(false)
  // What was decided in this viewer (or found changed by someone else), so it shows before the page reloads.
  const [decided, setDecided] = useState<Record<string, string>>({})
  // Someone else changed the one showing since the viewer opened: nothing was saved. Says who, with
  // "Approve anyway" (or "Doesn’t qualify anyway") and Cancel; the keys never press it.
  const [changed, setChanged] = useState<{ id: string; decision: 'approve' | 'deny'; reason?: string; message: string; info: ChangedSince } | null>(null)
  // Doesn't qualify asks for the reason before it saves.
  const [denying, setDenying] = useState(false)
  // An approval that emails the certificate (a registration under the review) takes a second press, as the
  // registration page asks first: a sent email can't be taken back. Holds the id it was pressed for.
  const [approving, setApproving] = useState<string | null>(null)
  // When it was armed: a double-click (or a quick double A) is one press, not "ask, then send".
  const armedAtRef = useRef(0)
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const reasonRef = useRef<HTMLTextAreaElement>(null)
  const current = registrations[index]
  const savingRef = useRef(false)
  const indexRef = useRef(index)
  const currentRef = useRef(current)
  const keysRef = useRef<{ approve: () => void; deny: () => void }>({ approve: () => {}, deny: () => {} })

  // Opening another registration goes back to its first photos and an empty
  // reason. Done while rendering, so the old one's never shows for a frame.
  const [shownRegistration, setShownRegistration] = useState<ReviewRegistration | undefined | null>(null)
  if (current !== shownRegistration) {
    setShownRegistration(current)
    if (current) {
      setBeforeIndex(0)
      setAfterIndex(0)
      setPhotoIndex(0)
      setUnlabeledIndex(0)
      setZoom(null)
      setDenying(false)
      setReason('')
      setError(null)
      setChanged(null)
    }
  }

  const asking = changed && current && changed.id === current.id ? changed : null
  const slides = useMemo(() => (current ? slidesFor(current) : []), [current])
  const beforeSlides = slides.filter((s) => s.label === 'Before')
  const afterSlides = slides.filter((s) => s.label === 'After')
  const unlabeledSlides = slides.filter((s) => s.label === 'Photo')
  const compare = beforeSlides.length > 0 || afterSlides.length > 0
  const safeUnlabeledIndex = Math.min(unlabeledIndex, Math.max(0, unlabeledSlides.length - 1))
  const progress = registrations.length ? ((index + 1) / registrations.length) * 100 : 0

  useEffect(() => {
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = prev }
  }, [])

  useEffect(() => {
    if (denying) reasonRef.current?.focus()
  }, [denying])

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault()
        if (zoom) setZoom(null)
        else if (asking) {
          // Cancel the "changed since" question: nothing is saved.
          setChanged(null)
          setDenying(false)
          setError(null)
        } else if (denying) {
          setDenying(false)
          setError(null)
        } else onClose()
        return
      }
      if (isTyping(e.target) || savingRef.current) return
      if (!zoom && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const key = e.key.toLowerCase()
        if (key === 'a' || key === 'd') {
          e.preventDefault()
          // A held key repeats: only the press itself counts, or holding A would ask and then send.
          if (e.repeat) return
          if (key === 'a') keysRef.current.approve()
          else keysRef.current.deny()
          return
        }
      }
      if (e.key === 'ArrowRight') {
        e.preventDefault()
        if (zoom) {
          const list = zoom.label === 'Before' ? beforeSlides : zoom.label === 'After' ? afterSlides : slides
          const at = list.findIndex((s) => s.url === zoom.url)
          if (list[at + 1]) setZoom(list[at + 1])
          return
        }
        if (compare) setAfterIndex((i) => Math.min(Math.max(afterSlides.length - 1, 0), i + 1))
        else setPhotoIndex((i) => Math.min(slides.length - 1, i + 1))
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        if (zoom) {
          const list = zoom.label === 'Before' ? beforeSlides : zoom.label === 'After' ? afterSlides : slides
          const at = list.findIndex((s) => s.url === zoom.url)
          if (list[at - 1]) setZoom(list[at - 1])
          return
        }
        if (compare) setAfterIndex((i) => Math.max(0, i - 1))
        else setPhotoIndex((i) => Math.max(0, i - 1))
      } else if (e.key === 'ArrowDown' || e.key === ']') {
        e.preventDefault()
        setIndex((i) => Math.min(registrations.length - 1, i + 1))
      } else if (e.key === 'ArrowUp' || e.key === '[') {
        e.preventDefault()
        setIndex((i) => Math.max(0, i - 1))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [afterSlides, beforeSlides, compare, denying, asking, onClose, registrations.length, slides, zoom])

  /** Approve, or for one whose approval emails the certificate, the first press asks and the second sends. */
  function approve() {
    const entry = currentRef.current
    if (!entry || savingRef.current) return
    if (entry.review_required && approving !== entry.id) {
      setError(null)
      setApproving(entry.id)
      armedAtRef.current = Date.now()
      return
    }
    if (entry.review_required && Date.now() - armedAtRef.current < 600) return
    setApproving(null)
    void decide('approve')
  }

  /**
   * Saves the decision, sent with the status the viewer shows, then moves to the next registration
   * (or closes after the last). Changed since by someone else: nothing is saved; it shows the status
   * as it is now, and asks.
   */
  async function decide(decision: 'approve' | 'deny', why?: string, check?: SeenCheck) {
    const entry = currentRef.current
    const i = indexRef.current
    if (!entry || savingRef.current) return
    savingRef.current = true
    setSaving(true)
    setError(null)
    try {
      const failed = await onDecide(entry.id, decision, why, check ?? { seen: decided[entry.id] ?? entry.status })
      if (typeof failed === 'string') {
        setError(failed)
        return
      }
      if (failed) {
        const info = failed.changed
        setDecided((d) => ({ ...d, [entry.id]: info.status }))
        if (info.canGoAhead) setChanged({ id: entry.id, decision, reason: why, message: failed.message, info })
        else setError(`Changed since you opened it: ${failed.message}`)
        return
      }
      setDecided((d) => ({ ...d, [entry.id]: decision === 'approve' ? 'approved' : 'not_approved' }))
      if (i < registrations.length - 1) setIndex(i + 1)
      else onClose()
    } catch {
      setError('It didn’t save. Check your connection and try again.')
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  /** "Approve anyway" (or "Doesn’t qualify anyway"): the same decision, from the status they were just told about. */
  function goAhead() {
    const entry = currentRef.current
    if (!asking || !entry || asking.id !== entry.id || savingRef.current) return
    setChanged(null)
    void decide(asking.decision, asking.reason, { seen: asking.info.status, anyway: true })
  }

  /** Cancel: nothing is saved. The status shown is the one it has now. */
  function cancelChanged() {
    setChanged(null)
    setDenying(false)
    setError(null)
  }

  function confirmDeny() {
    const why = reason.trim()
    if (!why) {
      setError('Say why it doesn’t qualify.')
      reasonRef.current?.focus()
      return
    }
    void decide('deny', why)
  }

  // The keys read the latest registration through refs. Refresh them after
  // each render, before any other effect or event runs.
  useLayoutEffect(() => {
    indexRef.current = index
    currentRef.current = current
    keysRef.current = {
      // While it asks about a change since, only its buttons go ahead: A and D do nothing.
      approve: () => {
        if (!denying && !asking) approve()
      },
      deny: () => {
        if (asking) return
        setError(null)
        setApproving(null)
        setDenying(true)
      },
    }
  })

  if (!current) return null

  const status = decided[current.id] ?? current.status
  const jobType = jobTypeOf(current)
  const installedBy =
    current.install_type === 'contractor'
      ? `Pro${current.installer_name ? ` · ${current.installer_name}` : ''}`
      : current.install_type === 'diy'
        ? 'The customer (DIY)'
        : null
  // What they wrote about the job, without the project type line (it's the job type above).
  const details = (current.customer_details ?? '')
    .split('\n')
    .filter((line) => line.trim() && !/^project type:/i.test(line.trim()))
    .join('\n')
  const zoomedList = zoom
    ? (compare
      ? (zoom.label === 'Before' ? beforeSlides : afterSlides)
      : slides)
    : []
  const zoomedAt = zoom ? zoomedList.findIndex((s) => s.url === zoom.url) : -1
  const showStrip = slides.length > 2 || (compare && unlabeledSlides.length > 0)
  type StripGroup = { kind: Slide['label']; title: string; slides: Slide[]; at: number; pick: (i: number) => void }
  const stripGroups: StripGroup[] = compare
    ? ([
        { kind: 'Before', title: 'Before', slides: beforeSlides, at: Math.min(beforeIndex, Math.max(0, beforeSlides.length - 1)), pick: setBeforeIndex },
        { kind: 'After', title: 'After', slides: afterSlides, at: Math.min(afterIndex, Math.max(0, afterSlides.length - 1)), pick: setAfterIndex },
        { kind: 'Photo', title: 'Unlabeled', slides: unlabeledSlides, at: safeUnlabeledIndex, pick: setUnlabeledIndex },
      ] satisfies StripGroup[]).filter((g) => g.kind !== 'Photo' || g.slides.length > 0)
    : [{ kind: 'Photo', title: 'Photos', slides, at: photoIndex, pick: setPhotoIndex }]

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Review warranty photos"
      className="fixed inset-0 z-50 flex flex-col bg-[#0b0e13] text-zinc-100 antialiased [font-feature-settings:'cv11']"
    >
      {/* Top bar: where you are in the queue, whose registration this is, close. */}
      <header className="relative flex shrink-0 items-center gap-2.5 border-b border-white/[0.07] bg-[#10141b] px-2.5 py-2.5 sm:gap-4 sm:px-4">
        <nav aria-label="Registrations" className="flex shrink-0 items-center gap-1 rounded-2xl bg-black/30 p-1 ring-1 ring-inset ring-white/[0.08]">
          <button
            type="button"
            onClick={() => setIndex((i) => Math.max(0, i - 1))}
            disabled={index === 0}
            className={BAR_BUTTON}
            aria-label="Previous registration"
            title="Previous registration ( [ )"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
          <span className="min-w-[3.5rem] px-1 text-center leading-none">
            <span className="block text-[15px] font-semibold tabular-nums text-white">
              {index + 1}
              <span className="font-medium text-zinc-500"> / {registrations.length}</span>
            </span>
            <span className="mt-1 hidden text-[9.5px] font-semibold uppercase tracking-[0.12em] text-zinc-500 sm:block">Registration</span>
          </span>
          <button
            type="button"
            onClick={() => setIndex((i) => Math.min(registrations.length - 1, i + 1))}
            disabled={index === registrations.length - 1}
            className={BAR_BUTTON}
            aria-label="Next registration"
            title="Next registration ( ] )"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        </nav>

        {/* Who you're looking at. */}
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <span
            aria-hidden="true"
            className="hidden h-11 w-11 shrink-0 place-items-center rounded-full bg-gradient-to-br from-amber-200 to-amber-400 text-[15px] font-bold text-amber-950 ring-2 ring-amber-200/25 sm:grid"
          >
            {initials(current.name || current.email)}
          </span>
          <div className="min-w-0">
            <div className="flex min-w-0 items-center gap-2">
              <h2 className="truncate text-[15px] font-semibold leading-tight tracking-tight text-white sm:text-[17px]">{current.name || current.email}</h2>
              {current.rating != null && <span className="hidden sm:inline-flex"><Stars rating={current.rating} /></span>}
              <span
                className={twMerge(
                  'hidden shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset sm:inline-block',
                  STATUS_PILL[status] ?? 'bg-white/10 text-zinc-200 ring-white/15',
                )}
              >
                {statusLabel(status)}
              </span>
              {jobType && (
                <span className="hidden shrink-0 rounded-full bg-white/[0.07] px-2 py-0.5 text-[11px] font-semibold text-zinc-200 ring-1 ring-inset ring-white/15 md:inline-block">
                  {jobType}
                </span>
              )}
            </div>
            <p className="mt-0.5 truncate text-[12.5px] leading-tight text-zinc-400">
              <span className="hidden sm:inline">{current.email}</span>
              {current.order_number && (
                <>
                  <span className="hidden text-zinc-600 sm:inline"> · </span>
                  Order #{current.order_number.replace(/^#/, '')}
                </>
              )}
              {slides.length > 0 && (
                <>
                  <span className="text-zinc-600"> · </span>
                  {slides.length} photo{slides.length === 1 ? '' : 's'}
                </>
              )}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-rose-500/15 px-2.5 text-[13px] font-semibold text-rose-100 ring-1 ring-inset ring-rose-400/35 transition hover:bg-rose-500 hover:text-white hover:ring-rose-400 active:scale-95 sm:px-3"
          aria-label="Close"
          title="Close (Esc)"
        >
          <X className="h-5 w-5" />
          <span className="hidden sm:inline">Close</span>
        </button>

        <div className="absolute inset-x-0 -bottom-px h-[2px] bg-transparent">
          <div className="h-full bg-gradient-to-r from-amber-300 to-amber-400 transition-[width] duration-300" style={{ width: `${progress}%` }} />
        </div>
      </header>

      {/* On a phone or tablet the photos and the job scroll together and the decision stays pinned at the bottom of the screen; on a computer the photos sit beside the job, with the decision under it. So does a phone held sideways, where a pinned decision would leave the photos a sliver. */}
      <div className="flex min-h-0 flex-1 flex-col lg:grid lg:grid-cols-[minmax(0,1fr)_356px] lg:grid-rows-[minmax(0,1fr)_auto] lg:overflow-hidden [@media(min-width:40rem)_and_(max-height:500px)]:grid [@media(min-width:40rem)_and_(max-height:500px)]:grid-cols-[minmax(0,1fr)_356px] [@media(min-width:40rem)_and_(max-height:500px)]:grid-rows-[minmax(0,1fr)_minmax(0,auto)] [@media(min-width:40rem)_and_(max-height:500px)]:overflow-hidden">
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain lg:contents [@media(min-width:40rem)_and_(max-height:500px)]:contents">
          {/* Photos */}
          <section className="flex min-w-0 flex-col gap-2.5 p-2.5 sm:p-3 lg:col-start-1 lg:row-span-2 lg:row-start-1 lg:min-h-0 [@media(min-width:40rem)_and_(max-height:500px)]:col-start-1 [@media(min-width:40rem)_and_(max-height:500px)]:row-span-2 [@media(min-width:40rem)_and_(max-height:500px)]:row-start-1 [@media(min-width:40rem)_and_(max-height:500px)]:min-h-0 [@media(min-width:40rem)_and_(max-height:500px)]:overflow-y-auto [@media(min-width:40rem)_and_(max-height:500px)]:overscroll-contain">
            {compare ? (
              <div
                className={twMerge(
                  'grid gap-2.5 lg:min-h-0 lg:flex-1 lg:overflow-y-auto',
                  unlabeledSlides.length > 0 ? 'grid-cols-1 lg:grid-cols-3' : 'grid-cols-1 sm:grid-cols-2',
                )}
              >
                <PhotoStage
                  label="Before"
                  slides={beforeSlides}
                  index={Math.min(beforeIndex, Math.max(0, beforeSlides.length - 1))}
                  onIndex={setBeforeIndex}
                  onZoom={() => beforeSlides[beforeIndex] && setZoom(beforeSlides[beforeIndex])}
                />
                <PhotoStage
                  label="After"
                  slides={afterSlides}
                  index={Math.min(afterIndex, Math.max(0, afterSlides.length - 1))}
                  onIndex={setAfterIndex}
                  onZoom={() => afterSlides[afterIndex] && setZoom(afterSlides[afterIndex])}
                />
                {unlabeledSlides.length > 0 && (
                  <PhotoStage
                    label="Unlabeled"
                    slides={unlabeledSlides}
                    index={safeUnlabeledIndex}
                    onIndex={setUnlabeledIndex}
                    onZoom={() => unlabeledSlides[safeUnlabeledIndex] && setZoom(unlabeledSlides[safeUnlabeledIndex])}
                    onAssign={(kind) => unlabeledSlides[safeUnlabeledIndex] && onUpdatePhotos(current.id, assignPhotoKind(current, unlabeledSlides[safeUnlabeledIndex].url, kind))}
                  />
                )}
              </div>
            ) : (
              <PhotoStage
                label="Photos"
                slides={slides}
                index={photoIndex}
                onIndex={setPhotoIndex}
                onZoom={() => slides[photoIndex] && setZoom(slides[photoIndex])}
                onAssign={(kind) => slides[photoIndex] && onUpdatePhotos(current.id, assignPhotoKind(current, slides[photoIndex].url, kind))}
              />
            )}

            {showStrip && (
              // Every photo, in groups under their photos: Before, After, then any not labeled yet,
              // with a line between groups; each group scrolls on its own. Keyed on the registration
              // so each one starts at its first photos.
              <div
                key={current.id}
                className={twMerge(
                  'grid shrink-0 grid-cols-1 divide-y-2 divide-white/20 overflow-hidden rounded-xl bg-[#10141b] ring-1 ring-inset ring-white/[0.07]',
                  compare && (unlabeledSlides.length > 0 ? 'lg:grid-cols-3 lg:divide-x-2 lg:divide-y-0' : 'sm:grid-cols-2 sm:divide-x-2 sm:divide-y-0'),
                )}
              >
                {stripGroups.map((group) => {
                  const tone = GROUP_TONE[group.kind]
                  return (
                    <div key={group.kind} role="group" aria-label={`${group.title} photos`} className="min-w-0 pt-2">
                      <span className={twMerge('flex items-center gap-1.5 px-3.5 text-[10.5px] font-semibold uppercase tracking-[0.12em]', tone.text)}>
                        <i aria-hidden="true" className={twMerge('h-1.5 w-1.5 rounded-full', tone.dot)} />
                        {group.title}
                        <span className="font-medium tabular-nums text-zinc-500">{group.slides.length}</span>
                      </span>
                      <div data-photo-strip="" className="relative flex gap-2 overflow-x-auto px-3.5 pb-2.5 pt-2 [scrollbar-width:thin]">
                        {group.slides.length === 0 ? (
                          <span className="flex h-14 items-center text-[12px] text-zinc-500">No {group.title.toLowerCase()} photos</span>
                        ) : (
                          group.slides.map((slide, i) => (
                            <Thumb
                              key={`${slide.url}-${i}`}
                              slide={slide}
                              active={i === group.at}
                              label={`${group.title} photo ${i + 1} of ${group.slides.length}`}
                              onPick={() => group.pick(i)}
                            />
                          ))
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </section>

          {/* The job and what they said. */}
          <aside className="space-y-4 border-t border-white/[0.06] bg-white/[0.015] p-3.5 lg:col-start-2 lg:row-start-1 lg:min-h-0 lg:overflow-y-auto lg:border-l lg:border-t-0 [@media(min-width:40rem)_and_(max-height:500px)]:col-start-2 [@media(min-width:40rem)_and_(max-height:500px)]:row-start-1 [@media(min-width:40rem)_and_(max-height:500px)]:min-h-0 [@media(min-width:40rem)_and_(max-height:500px)]:overflow-y-auto [@media(min-width:40rem)_and_(max-height:500px)]:border-l [@media(min-width:40rem)_and_(max-height:500px)]:border-t-0">
            {current.photo_display_consent === false && (
              <p className="flex items-start gap-2 rounded-xl bg-amber-400/[0.08] px-3 py-2 text-[12px] leading-snug text-amber-200 ring-1 ring-inset ring-amber-300/20">
                <ShieldAlert className="mt-px h-3.5 w-3.5 shrink-0" />
                Customer did not consent to showing these photos.
              </p>
            )}

            <div>
              <SectionLabel aside="from the form">The job</SectionLabel>
              <dl className="divide-y divide-white/[0.06] rounded-xl bg-white/[0.03] px-3 ring-1 ring-inset ring-white/[0.06]">
                <Fact label="Job type">{jobType ?? <span className="text-zinc-500">Not given</span>}</Fact>
                <Fact label="Installed by">{installedBy ?? <span className="text-zinc-500">Not given</span>}</Fact>
                {current.order_number && <Fact label="Order">#{current.order_number.replace(/^#/, '')}</Fact>}
                {current.rating != null && (
                  <Fact label="Rating">
                    <Stars rating={current.rating} />
                  </Fact>
                )}
              </dl>
              {details && <p className="mt-2 whitespace-pre-line px-0.5 text-[12px] leading-snug text-zinc-400">{details}</p>}
            </div>

            {current.experience_notes && (
              <div>
                <SectionLabel>What they said</SectionLabel>
                <figure className="rounded-xl bg-white/[0.03] p-3 ring-1 ring-inset ring-white/[0.06]">
                  <Quote className="mb-1.5 h-3.5 w-3.5 text-zinc-500" />
                  <blockquote className="max-h-40 overflow-y-auto whitespace-pre-wrap text-[13px] leading-relaxed text-zinc-300">
                    {current.experience_notes}
                  </blockquote>
                </figure>
              </div>
            )}
          </aside>
        </div>

        {/* The decision: always on screen. */}
        <div className="shrink-0 space-y-2.5 border-t border-white/[0.08] bg-[#0d1016] p-3 lg:col-start-2 lg:row-start-2 lg:border-l lg:border-l-white/[0.06] [@media(min-width:40rem)_and_(max-height:500px)]:col-start-2 [@media(min-width:40rem)_and_(max-height:500px)]:row-start-2 [@media(min-width:40rem)_and_(max-height:500px)]:min-h-0 [@media(min-width:40rem)_and_(max-height:500px)]:overflow-y-auto [@media(min-width:40rem)_and_(max-height:500px)]:border-l [@media(min-width:40rem)_and_(max-height:500px)]:border-l-white/[0.06]">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-zinc-400">Warranty review</h3>
            <span
              className={twMerge(
                'shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset',
                STATUS_PILL[status] ?? 'bg-white/10 text-zinc-200 ring-white/15',
              )}
            >
              {saving ? (
                <span className="inline-flex items-center gap-1">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  Saving
                </span>
              ) : (
                statusLabel(status)
              )}
            </span>
          </div>

          {asking ? (
            <div role="alertdialog" aria-labelledby="changed-title" aria-describedby="changed-text" className="space-y-2 rounded-xl bg-amber-400/[0.08] p-2.5 ring-1 ring-inset ring-amber-300/30">
              <p id="changed-title" className="flex items-center gap-1.5 text-[13px] font-semibold text-amber-50">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-300" />
                Changed since you opened it
              </p>
              <p id="changed-text" className="text-[12.5px] leading-snug text-amber-100/90 [overflow-wrap:anywhere]">
                {asking.message} <strong className="font-semibold text-white">{ANYWAY[asking.decision].question}</strong>
              </p>
              {asking.decision === 'approve' && current.review_required && (
                <p className="text-[11px] leading-snug text-amber-100/60">Approving emails the customer their certificate, and an email can’t be taken back.</p>
              )}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={cancelChanged}
                  disabled={saving}
                  autoFocus
                  className="inline-flex h-10 flex-1 items-center justify-center rounded-lg bg-white/[0.06] text-[13px] font-medium text-zinc-200 ring-1 ring-inset ring-white/[0.1] transition hover:bg-white/[0.12] disabled:opacity-40"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={goAhead}
                  disabled={saving}
                  className={twMerge(
                    'inline-flex h-10 min-w-0 flex-[2] items-center justify-center gap-1.5 rounded-lg px-2 text-center text-[13px] font-semibold leading-tight shadow-sm transition active:scale-[0.98] disabled:opacity-50',
                    asking.decision === 'approve' ? 'bg-emerald-500 text-emerald-950 shadow-emerald-950/40 hover:bg-emerald-400' : 'bg-rose-500 text-white shadow-rose-950/40 hover:bg-rose-400',
                  )}
                >
                  {saving ? <Loader2 className="h-4 w-4 shrink-0 animate-spin" /> : asking.decision === 'approve' ? <Check className="h-4 w-4 shrink-0" /> : <Ban className="h-4 w-4 shrink-0" />}
                  {ANYWAY[asking.decision].button}
                </button>
              </div>
            </div>
          ) : denying ? (
            <div className="space-y-2 rounded-xl bg-rose-500/[0.07] p-2.5 ring-1 ring-inset ring-rose-400/30">
              <label htmlFor="deny-reason" className="block text-[13px] font-semibold text-rose-50">
                Why doesn’t it qualify?
              </label>
              <textarea
                id="deny-reason"
                ref={reasonRef}
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value)
                  if (error) setError(null)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault()
                    confirmDeny()
                  }
                }}
                rows={3}
                maxLength={1000}
                disabled={saving}
                placeholder="For example: it was a repair, not a full coating."
                // 16px on phones, or iPhones zoom in when it's tapped.
                className="block w-full resize-none rounded-lg bg-black/40 px-2.5 py-2 text-base leading-snug sm:text-[13px] pointer-coarse:text-base text-white placeholder:text-zinc-500 ring-1 ring-inset ring-white/15 focus:outline-none focus:ring-2 focus:ring-rose-300/70"
              />
              <p className="text-[11px] leading-snug text-rose-100/60">Saved as a staff note on this registration. Nothing is emailed.</p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setDenying(false)
                    setError(null)
                  }}
                  disabled={saving}
                  className="inline-flex h-10 flex-1 items-center justify-center rounded-lg bg-white/[0.06] text-[13px] font-medium text-zinc-200 ring-1 ring-inset ring-white/[0.1] transition hover:bg-white/[0.12] disabled:opacity-40"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={confirmDeny}
                  disabled={saving}
                  className="inline-flex h-10 flex-[2] items-center justify-center gap-1.5 rounded-lg bg-rose-500 text-[13px] font-semibold text-white shadow-sm shadow-rose-950/40 transition hover:bg-rose-400 active:scale-[0.98] disabled:opacity-50"
                >
                  {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Ban className="h-4 w-4" />}
                  Confirm: doesn’t qualify
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={approve}
                aria-pressed={status === 'approved'}
                className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-emerald-500 px-3 text-[14px] font-semibold text-emerald-950 shadow-sm shadow-emerald-950/40 ring-1 ring-inset ring-emerald-300/50 transition hover:bg-emerald-400 active:scale-[0.98] disabled:opacity-50"
              >
                <Check className="h-4.5 w-4.5" />
                {approving === current.id ? 'Send certificate' : 'Approve'}
                <Kbd className="hidden bg-emerald-950/15 text-emerald-950 ring-emerald-950/15 lg:inline-flex">A</Kbd>
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  setError(null)
                  setDenying(true)
                }}
                aria-pressed={status === 'not_approved'}
                className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-rose-500/[0.1] px-3 text-[14px] font-semibold text-rose-100 ring-1 ring-inset ring-rose-400/45 transition hover:bg-rose-500/20 hover:ring-rose-300/70 active:scale-[0.98] disabled:opacity-50"
              >
                <Ban className="h-4 w-4" />
                <span className="whitespace-nowrap">Doesn’t qualify</span>
                <Kbd className="hidden bg-rose-950/30 text-rose-100 ring-rose-300/20 lg:inline-flex">D</Kbd>
              </button>
              {/* Asking for more needs a list of what's missing and a note: on the registration's own page. */}
              <a
                href={`/portal/admin/warranties/${current.id}/?ask=1`}
                title="Opens this registration’s page with Ask for more ready: tick what’s missing, add a note, and the customer gets an email with a link to add it."
                className="col-span-2 inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-white/[0.06] text-[12.5px] font-medium text-zinc-200 ring-1 ring-inset ring-white/[0.1] transition hover:bg-white/[0.12]"
              >
                Ask for more on its page
                <ArrowRight className="h-4 w-4" />
              </a>
              <p className="col-span-2 text-[11px] leading-snug text-zinc-500">
                Approve emails the customer their certificate, unless it came in before the review began (its certificate went out then).
              </p>
            </div>
          )}

          {approving === current.id && !error && (
            <p role="status" className="mt-2 rounded-lg bg-emerald-500/15 px-3 py-2 text-[12.5px] text-emerald-100 ring-1 ring-inset ring-emerald-400/30">
              Approving emails the warranty certificate to the customer and the installer, and an email can’t be taken back. Press Send certificate (or A) to send it.
            </p>
          )}
          {error && (
            <p role="alert" className="rounded-lg bg-rose-500/10 px-2.5 py-1.5 text-[12px] leading-snug text-rose-200 ring-1 ring-inset ring-rose-400/25">
              {error}
            </p>
          )}

          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setIndex((i) => Math.max(0, i - 1))}
              disabled={index === 0}
              className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg text-[12.5px] font-medium text-zinc-400 transition hover:bg-white/[0.06] hover:text-zinc-100 disabled:opacity-30"
            >
              <ChevronLeft className="h-4 w-4" />
              Previous
            </button>
            <button
              type="button"
              onClick={() => {
                if (index < registrations.length - 1) setIndex((i) => i + 1)
                else onClose()
              }}
              className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg text-[12.5px] font-medium text-zinc-400 transition hover:bg-white/[0.06] hover:text-zinc-100"
            >
              Skip
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
          <p className="hidden flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-500 lg:flex">
            <span className="inline-flex items-center gap-1"><Kbd>←</Kbd><Kbd>→</Kbd> photos</span>
            <span className="inline-flex items-center gap-1"><Kbd>A</Kbd> approve</span>
            <span className="inline-flex items-center gap-1"><Kbd>D</Kbd> doesn’t qualify</span>
            <span className="inline-flex items-center gap-1"><Kbd>[</Kbd><Kbd>]</Kbd> skip</span>
            <span className="inline-flex items-center gap-1"><Kbd>Esc</Kbd> close</span>
          </p>
        </div>
      </div>

      {zoom && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/95 backdrop-blur-sm">
          <div className="absolute left-4 top-4 z-10 flex items-center gap-2">
            <LabelChip label={zoom.label} />
            {zoom.label === 'Photo' && <AssignToggle size="md" onAssign={(option) => onUpdatePhotos(current.id, assignPhotoKind(current, zoom.url, option))} />}
          </div>
          <div className="absolute right-4 top-4 z-10 flex items-center gap-2">
            <button
              type="button"
              onClick={() => setZoom(null)}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-rose-500/20 px-3 text-[13px] font-semibold text-rose-50 ring-1 ring-inset ring-rose-400/40 backdrop-blur-md transition hover:bg-rose-500 hover:text-white active:scale-95"
              aria-label="Close zoom"
              title="Close zoom (Esc)"
            >
              <X className="h-5 w-5" />
              <span className="hidden sm:inline">Close</span>
            </button>
          </div>
          {zoomedAt > 0 && (
            <button
              type="button"
              onClick={() => setZoom(zoomedList[zoomedAt - 1])}
              className={twMerge(GLASS_ICON, 'absolute left-4 z-10 h-12 w-12')}
              aria-label="Previous zoomed photo"
            >
              <ChevronLeft className="h-6 w-6" />
            </button>
          )}
          {zoomedAt >= 0 && zoomedAt < zoomedList.length - 1 && (
            <button
              type="button"
              onClick={() => setZoom(zoomedList[zoomedAt + 1])}
              className={twMerge(GLASS_ICON, 'absolute right-4 z-10 h-12 w-12')}
              aria-label="Next zoomed photo"
            >
              <ChevronRight className="h-6 w-6" />
            </button>
          )}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={zoom.url}
            alt={`${zoom.label} full size`}
            className="max-h-[90vh] max-w-[90vw] cursor-zoom-out rounded-lg object-contain"
            onClick={() => setZoom(null)}
          />
          {zoomedList.length > 1 && zoomedAt >= 0 && (
            <span className="absolute bottom-5 left-1/2 -translate-x-1/2 rounded-full bg-white/10 px-3 py-1 text-[12px] tabular-nums text-white/75 backdrop-blur-md">
              {zoomedAt + 1} / {zoomedList.length}
            </span>
          )}
        </div>
      )}
    </div>
  )
}
