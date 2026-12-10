'use client'

import React, { useEffect, useEffectEvent, useRef, useState, useTransition } from 'react'
import { createPortal } from 'react-dom'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Ban, Check, ChevronLeft, ChevronRight, ExternalLink, Loader2, MailQuestion, Maximize2, RotateCcw, Send, ShieldCheck, Star, X, ZoomIn, ZoomOut } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { IMAGE_TYPES, REVIEW_CLASSIFICATIONS } from '@/lib/warranty/classification'
import { DEFAULT_INFO_ITEMS, INFO_ITEMS, INFO_NOTE_MAX, NOT_APPROVED_REASONS, STAFF_NOTE_MAX, type InfoItem, type NotApprovedReason } from '@/lib/warranty/review-shared'
import {
  addInternalNote,
  approveRegistration,
  classifyRegistration,
  markNotApproved,
  reopenRegistration,
  requestMoreInfo,
  resendCertificate,
  resendInfoRequest,
  undoApproval,
} from '@/lib/portal/admin/warranty-actions'
import type { ActionResult } from './controls'
import { Modal } from './modal'
import { BUTTON, inputCls, labelCls, textareaCls } from './styles'
import { HelpLabel, InfoTip } from './ui'

/** Typing in a field never triggers a shortcut. */
function typing(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  return !!el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))
}

// ─── Photos ───────────────────────────────────────────────────────────────

export interface Slide {
  url: string
  label: 'Before' | 'After' | 'Photo' | 'Added'
}

/**
 * Full-screen photo viewer: one photo at a time, as large as the screen allows. Click or tap the
 * photo (or press Z) to zoom in where you clicked; move the pointer, or drag a finger, to look
 * around while zoomed. Arrow keys or the side buttons go through the photos; Esc closes.
 */
export function PhotoLightbox({ slides, start, onClose }: { slides: Slide[]; start: number; onClose: () => void }) {
  const [index, setIndex] = useState(start)
  const [zoom, setZoom] = useState(1)
  const [origin, setOrigin] = useState({ x: 50, y: 50 })
  const slide = slides[index]
  const go = (step: number) => {
    setIndex((i) => Math.min(slides.length - 1, Math.max(0, i + step)))
    setZoom(1)
  }
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      if (zoom > 1) setZoom(1)
      else onClose()
    } else if (e.key === 'ArrowRight') {
      e.preventDefault()
      go(1)
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault()
      go(-1)
    } else if (e.key === 'z' || e.key === '+' || e.key === '=') {
      setZoom((z) => (e.key === 'z' && z > 1 ? 1 : Math.min(4, z === 1 ? 2.5 : z + 0.75)))
    } else if (e.key === '-') {
      setZoom((z) => Math.max(1, z - 0.75))
    }
  })
  useEffect(() => {
    const listener = (e: KeyboardEvent) => onKey(e)
    window.addEventListener('keydown', listener)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', listener)
      document.body.style.overflow = prev
    }
  }, [])
  if (!slide) return null
  const sameLabel = slides.filter((s) => s.label === slide.label)
  const nth = sameLabel.indexOf(slide) + 1
  const aim = (clientX: number, clientY: number, el: HTMLElement) => {
    const box = el.getBoundingClientRect()
    setOrigin({ x: ((clientX - box.left) / box.width) * 100, y: ((clientY - box.top) / box.height) * 100 })
  }

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="Photo viewer" className="fixed inset-0 z-[80] flex flex-col bg-[#07090d] text-zinc-100">
      <header className="flex h-12 shrink-0 items-center gap-2 px-3 sm:px-4">
        <span className="rounded-full bg-white/[0.08] px-2.5 py-1 text-[12px] font-semibold">
          {slide.label === 'Photo' ? 'Photo' : slide.label} {nth} of {sameLabel.length}
        </span>
        <span className="hidden text-[12px] text-zinc-500 sm:inline">
          {index + 1} of {slides.length} in all · tap the photo to zoom
        </span>
        <span className="flex-1" />
        <button type="button" onClick={() => setZoom((z) => Math.max(1, z - 0.75))} disabled={zoom <= 1} className="grid h-9 w-9 place-items-center rounded-full text-zinc-300 hover:bg-white/10 disabled:opacity-30" aria-label="Zoom out">
          <ZoomOut className="h-4 w-4" />
        </button>
        <button type="button" onClick={() => setZoom((z) => Math.min(4, z === 1 ? 2.5 : z + 0.75))} disabled={zoom >= 4} className="grid h-9 w-9 place-items-center rounded-full text-zinc-300 hover:bg-white/10 disabled:opacity-30" aria-label="Zoom in">
          <ZoomIn className="h-4 w-4" />
        </button>
        <a href={slide.url} target="_blank" rel="noopener noreferrer" className="grid h-9 w-9 place-items-center rounded-full text-zinc-300 hover:bg-white/10" aria-label="Open the original in a new tab">
          <ExternalLink className="h-4 w-4" />
        </a>
        <button type="button" onClick={onClose} className="grid h-9 w-9 place-items-center rounded-full text-zinc-300 hover:bg-white/10" aria-label="Close">
          <X className="h-5 w-5" />
        </button>
      </header>
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          key={slide.url}
          src={slide.url}
          alt={`${slide.label} photo ${nth}`}
          draggable={false}
          onClick={(e) => {
            aim(e.clientX, e.clientY, e.currentTarget)
            setZoom((z) => (z > 1 ? 1 : 2.5))
          }}
          onMouseMove={(e) => zoom > 1 && aim(e.clientX, e.clientY, e.currentTarget)}
          onTouchMove={(e) => {
            if (zoom > 1 && e.touches[0]) aim(e.touches[0].clientX, e.touches[0].clientY, e.currentTarget)
          }}
          style={{ transform: `scale(${zoom})`, transformOrigin: `${origin.x}% ${origin.y}%` }}
          className={twMerge('h-full w-full select-none object-contain transition-transform duration-200', zoom > 1 ? 'cursor-zoom-out touch-none' : 'cursor-zoom-in')}
        />
        {index > 0 && (
          <button type="button" onClick={() => go(-1)} className="absolute left-2 top-1/2 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-full bg-black/50 text-white ring-1 ring-white/15 hover:bg-black/70" aria-label="Previous photo">
            <ChevronLeft className="h-6 w-6" />
          </button>
        )}
        {index < slides.length - 1 && (
          <button type="button" onClick={() => go(1)} className="absolute right-2 top-1/2 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-full bg-black/50 text-white ring-1 ring-white/15 hover:bg-black/70" aria-label="Next photo">
            <ChevronRight className="h-6 w-6" />
          </button>
        )}
      </div>
      {slides.length > 1 && (
        <nav aria-label="All photos" className="flex shrink-0 gap-1.5 overflow-x-auto px-3 py-2">
          {slides.map((s, i) => (
            <button
              key={s.url}
              type="button"
              onClick={() => {
                setIndex(i)
                setZoom(1)
              }}
              aria-label={`${s.label} photo`}
              aria-current={i === index ? 'true' : undefined}
              className={twMerge('relative h-14 w-14 shrink-0 overflow-hidden rounded-md ring-2 transition', i === index ? 'ring-amber-300' : 'ring-transparent opacity-60 hover:opacity-100')}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={s.url} alt="" loading="lazy" className="h-full w-full object-cover" />
              <span className="absolute inset-x-0 bottom-0 bg-black/60 text-[9px] font-semibold uppercase leading-4 tracking-wide">{s.label}</span>
            </button>
          ))}
        </nav>
      )}
    </div>,
    document.body,
  )
}

/** One side of the comparison: a big photo and its thumbnails. */
function Stage({
  label,
  urls,
  added,
  favorites,
  onOpen,
}: {
  label: 'Before' | 'After'
  urls: string[]
  added: Set<string>
  favorites: Set<string>
  onOpen: (url: string) => void
}) {
  const [shown, setShown] = useState(0)
  const main = urls[Math.min(shown, urls.length - 1)]
  return (
    <div className="min-w-0">
      <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-adm-muted">
        <span className={twMerge('h-1.5 w-1.5 rounded-full', label === 'Before' ? 'bg-amber-400' : 'bg-emerald-400')} />
        {label} · {urls.length}
      </p>
      {main ? (
        <>
          <button
            type="button"
            onClick={() => onOpen(main)}
            className="group relative block aspect-[4/3] w-full overflow-hidden rounded-lg bg-adm-ink/[0.06] ring-1 ring-inset ring-adm-line focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-adm-blue-bright"
            aria-label={`Open the ${label.toLowerCase()} photo large`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={main} alt={`${label} photo ${shown + 1}`} className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.02]" />
            <span className="absolute right-2 top-2 grid h-8 w-8 place-items-center rounded-full bg-black/55 text-white opacity-90 ring-1 ring-white/20">
              <Maximize2 className="h-4 w-4" />
            </span>
            {added.has(main) && <span className="absolute left-2 top-2 rounded bg-adm-gold px-1.5 py-0.5 text-[10px] font-bold text-adm-gold-ink">Added</span>}
            {favorites.has(main) && (
              <span className="absolute bottom-2 right-2 grid h-6 w-6 place-items-center rounded-full bg-adm-gold text-adm-gold-ink" title="Favorite">
                <Star className="h-3.5 w-3.5 fill-current" />
              </span>
            )}
          </button>
          {urls.length > 1 && (
            <div className="mt-1.5 flex gap-1.5 overflow-x-auto pb-0.5">
              {urls.map((u, i) => (
                <button
                  key={u}
                  type="button"
                  onClick={() => setShown(i)}
                  onDoubleClick={() => onOpen(u)}
                  aria-label={`${label} photo ${i + 1}`}
                  aria-current={u === main ? 'true' : undefined}
                  className={twMerge('relative h-14 w-14 shrink-0 overflow-hidden rounded-md ring-2 transition', u === main ? 'ring-adm-blue-bright' : 'ring-transparent opacity-70 hover:opacity-100')}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={u} alt="" loading="lazy" className="h-full w-full object-cover" />
                  {added.has(u) && <span className="absolute inset-x-0 bottom-0 bg-adm-gold text-[8.5px] font-bold uppercase leading-[14px] text-adm-gold-ink">Added</span>}
                </button>
              ))}
            </div>
          )}
        </>
      ) : (
        <p className="grid aspect-[4/3] place-items-center rounded-lg border border-dashed border-adm-line px-4 text-center text-[12.5px] text-adm-muted">
          No {label.toLowerCase()} photos
        </p>
      )}
    </div>
  )
}

/**
 * Before and after side by side, as big as the column allows (stacked on a phone), with any other
 * photos under them. Photos the customer added after a request for more carry an "Added" tag.
 * Every photo opens in the viewer with zoom.
 */
export function ReviewPhotos({
  before,
  after,
  other,
  added,
  favorites,
}: {
  before: string[]
  after: string[]
  other: string[]
  added: string[]
  favorites: string[]
}) {
  const [open, setOpen] = useState<number | null>(null)
  const slides: Slide[] = [
    ...before.map((url) => ({ url, label: 'Before' as const })),
    ...after.map((url) => ({ url, label: 'After' as const })),
    ...other.map((url) => ({ url, label: added.includes(url) ? ('Added' as const) : ('Photo' as const) })),
  ]
  const openUrl = (url: string) => setOpen(Math.max(0, slides.findIndex((s) => s.url === url)))
  const addedSet = new Set(added)
  const favSet = new Set(favorites)
  if (!slides.length) return <p className="px-3 py-6 text-center text-[12.5px] text-adm-muted">No photos uploaded.</p>
  return (
    <div className="space-y-3 p-3">
      {before.length || after.length ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <Stage label="Before" urls={before} added={addedSet} favorites={favSet} onOpen={openUrl} />
          <Stage label="After" urls={after} added={addedSet} favorites={favSet} onOpen={openUrl} />
        </div>
      ) : null}
      {other.length > 0 && (
        <div>
          <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-adm-muted">
            {before.length || after.length ? 'More photos' : 'Photos'} · {other.length}
          </p>
          <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-5 lg:grid-cols-6">
            {other.map((u) => (
              <button key={u} type="button" onClick={() => openUrl(u)} className="relative block overflow-hidden rounded-md ring-1 ring-inset ring-adm-line" aria-label="Open this photo large">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={u} alt="" loading="lazy" className="aspect-square w-full object-cover" />
                {addedSet.has(u) && <span className="absolute left-1 top-1 rounded bg-adm-gold px-1 py-0.5 text-[9px] font-bold text-adm-gold-ink">Added</span>}
              </button>
            ))}
          </div>
        </div>
      )}
      {open != null && <PhotoLightbox slides={slides} start={open} onClose={() => setOpen(null)} />}
    </div>
  )
}

// ─── The decision ─────────────────────────────────────────────────────────

export interface DeskProps {
  id: string
  /** The registration's status (submitted, flagged, resubmitted, approved, not_approved). */
  status: string
  reviewOn: boolean
  /** Filed under the review (false: from before it began; its certificate went out then). */
  reviewRequired: boolean
  email: string
  /** Who else gets the certificate (the installer's copy, a portal contractor's too), if anyone. */
  installerCopyTo: string | null
  /** Who else gets a request for more (the installer), if anyone. */
  installerRequestTo: string | null
  classification: { image_type: string | null; reviews_for_marketing: string | null; lucid_link: string | null }
  /** The request for more that's out, if it's waiting on the customer. */
  request: { items: InfoItem[]; note: string | null } | null
  approvedLine: string | null
  /** While it's Not approved: when, who, why, and the queue it goes back to if that's taken back. */
  notApproved?: { line: string; reason: string | null; note: string | null; backTo: string } | null
  /** The approval can still be taken back (its certificate email hasn't gone). */
  canUndo: boolean
  /** Where an undone approval goes back to: where it was approved from (Needs review, Not approved…). */
  undoBackTo?: string
  nextHref: string | null
  /** When "next" crosses into another queue (Needs review into Resubmitted), what to call it. */
  nextLabel?: string | null
  prevHref: string | null
}

function Result({ result }: { result: ActionResult | null }) {
  if (!result) return null
  return (
    <p role="status" className={twMerge('text-[12px] leading-snug', result.ok ? 'text-adm-green' : 'text-adm-red')}>
      {result.ok ? result.message ?? 'Done' : result.error}
    </p>
  )
}

const KBD = 'inline-grid h-[18px] min-w-[18px] place-items-center rounded border border-adm-line bg-adm-input px-1 font-mono text-[10px] font-semibold text-adm-soft'

/**
 * The review's controls: the marketing classification (Amber's first steps: what kind of job, and
 * what we can use), then Approve or Ask for more, or, for one that won't be approved, Not approved
 * (no email: the sales rep tells the customer). Approving saves the classification too. Keyboard:
 * 1–6 pick the review type, A approves, R asks for more, S saves the classification, N and P (or
 * J and K) go to the next and previous registration in the queue.
 */
export function ReviewDesk(props: DeskProps) {
  const { id, status, reviewOn, reviewRequired, email, nextHref, prevHref } = props
  const router = useRouter()
  const [pending, start] = useTransition()
  const [result, setResult] = useState<ActionResult | null>(null)
  const [v, setV] = useState(props.classification)
  const [confirming, setConfirming] = useState(false)
  const [asking, setAsking] = useState(false)
  const [items, setItems] = useState<InfoItem[]>(props.request?.items.length ? props.request.items : DEFAULT_INFO_ITEMS)
  const [note, setNote] = useState(props.request?.note ?? '')
  const noteRef = useRef<HTMLTextAreaElement>(null)
  const [declining, setDeclining] = useState(false)
  const [reason, setReason] = useState<NotApprovedReason | null>(null)
  const [declineNote, setDeclineNote] = useState('')
  const reviewable = reviewOn && reviewRequired && status !== 'approved'
  const dirty = v.image_type !== props.classification.image_type || v.reviews_for_marketing !== props.classification.reviews_for_marketing || v.lucid_link !== props.classification.lucid_link

  // When the saved classification changes under us (the photo sorter saved one, say), take it,
  // unless the reviewer has edits of their own here that aren't saved yet.
  const savedKey = JSON.stringify(props.classification)
  const [syncedKey, setSyncedKey] = useState(savedKey)
  if (syncedKey !== savedKey) {
    const was = JSON.parse(syncedKey) as DeskProps['classification']
    setSyncedKey(savedKey)
    if (v.image_type === was.image_type && v.reviews_for_marketing === was.reviews_for_marketing && v.lucid_link === was.lucid_link) setV(props.classification)
  }

  // A fresh registration (next in the queue) starts from its own answers.
  const [shownId, setShownId] = useState(id)
  if (shownId !== id) {
    setShownId(id)
    setV(props.classification)
    setResult(null)
    setAsking(false)
    setConfirming(false)
    setItems(props.request?.items.length ? props.request.items : DEFAULT_INFO_ITEMS)
    setNote(props.request?.note ?? '')
    setDeclining(false)
    setReason(null)
    setDeclineNote('')
  }

  function run(action: () => Promise<ActionResult>, then?: (r: ActionResult) => void) {
    setResult(null)
    start(async () => {
      const r = await action()
      setResult(r)
      then?.(r)
      router.refresh()
    })
  }

  const saveClassification = () => run(() => classifyRegistration(id, v))
  const approve = (andNext: boolean) => {
    setConfirming(false)
    run(
      () => approveRegistration(id, dirty ? { image_type: v.image_type, reviews_for_marketing: v.reviews_for_marketing, lucid_link: v.lucid_link } : undefined),
      (r) => {
        if (r.ok && andNext && nextHref) router.push(nextHref)
      },
    )
  }
  const sendRequest = () =>
    run(
      () => requestMoreInfo(id, { items, note, ...(dirty ? { image_type: v.image_type, reviews_for_marketing: v.reviews_for_marketing, lucid_link: v.lucid_link } : {}) }),
      (r) => {
        if (r.ok) setAsking(false)
      },
    )
  const decline = () =>
    run(
      () => markNotApproved(id, { reason: reason ?? '', note: declineNote, ...(dirty ? { image_type: v.image_type, reviews_for_marketing: v.reviews_for_marketing, lucid_link: v.lucid_link } : {}) }),
      (r) => {
        if (r.ok) {
          setDeclining(false)
          setReason(null)
          setDeclineNote('')
        }
      },
    )

  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target) || pending || confirming || document.querySelector('[role="dialog"]')) return
    const key = e.key.toLowerCase()
    const pick = REVIEW_CLASSIFICATIONS.find((c) => c.shortcut === e.key)
    if (pick) {
      e.preventDefault()
      setV((x) => ({ ...x, reviews_for_marketing: pick.value }))
    } else if (key === 'a' && reviewable) {
      e.preventDefault()
      setConfirming(true)
    } else if (key === 'r' && reviewable) {
      e.preventDefault()
      setAsking(true)
      setDeclining(false)
      setTimeout(() => noteRef.current?.focus(), 50)
    } else if (key === 's' && dirty) {
      e.preventDefault()
      saveClassification()
    } else if ((key === 'n' || key === 'j') && nextHref) {
      e.preventDefault()
      router.push(nextHref)
    } else if ((key === 'p' || key === 'k') && prevHref) {
      e.preventDefault()
      router.push(prevHref)
    }
  })
  useEffect(() => {
    const listener = (e: KeyboardEvent) => onKey(e)
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [])

  return (
    <div className="grid gap-3 p-3">
      {/* Steps 1 and 2 of the meeting's review: what kind of job, and what we can use from it. */}
      <div className="grid gap-2">
        <label className={labelCls}>
          <HelpLabel help="The kind of job in the photos, like RV, Commercial or Residential.">Image type</HelpLabel>
          <select className={inputCls} value={v.image_type ?? ''} onChange={(e) => setV((x) => ({ ...x, image_type: e.target.value || null }))}>
            <option value="">Not set</option>
            {IMAGE_TYPES.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </label>
        <div className={labelCls}>
          <HelpLabel
            help={{
              what: 'What we can use from this registration, for marketing. Press 1 to 6 to pick one.',
              points: [
                'Use for marketing: great. Use it on our website, in ads and on social media.',
                'Good photos & review, Good photos, Good review: keep the good parts.',
                'Reviewed: we checked it, but won’t use it.',
                'Repairs / non-warranty: a repair, or not a warranty job.',
                'This never approves the warranty or emails anyone by itself.',
              ],
            }}
          >
            Review type
          </HelpLabel>
          <div className="grid grid-cols-2 gap-1" role="radiogroup" aria-label="Review type">
            {REVIEW_CLASSIFICATIONS.map((c) => {
              const on = v.reviews_for_marketing === c.value
              return (
                <button
                  key={c.value}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setV((x) => ({ ...x, reviews_for_marketing: on ? null : c.value }))}
                  className={twMerge(
                    'flex min-h-9 items-center gap-1.5 rounded-md border px-2 py-1 text-left text-[11.5px] font-medium leading-tight transition',
                    on ? 'border-adm-gold bg-adm-gold/15 text-adm-ink' : 'border-adm-line bg-adm-input text-adm-text hover:border-adm-blue-bright/50',
                  )}
                >
                  <span className={KBD}>{c.shortcut}</span>
                  <span className="min-w-0">{c.label}</span>
                </button>
              )
            })}
          </div>
        </div>
        <label className={labelCls}>
          <span>Lucid link (edited photos folder)</span>
          <input className={inputCls} type="url" placeholder="https://…" value={v.lucid_link ?? ''} onChange={(e) => setV((x) => ({ ...x, lucid_link: e.target.value || null }))} />
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={saveClassification} disabled={pending || !dirty} className={BUTTON.default}>
            Save review
          </button>
          <InfoTip label="Save review" size="xs" help="Saves the image type, review type and Lucid link only. It doesn’t approve the warranty or email anyone. Approve and Ask for more save these too." />
          {dirty && <span className="text-[11px] text-adm-warn">Not saved yet</span>}
        </div>
      </div>

      <div className="border-t border-adm-line-soft pt-3">
        {!reviewOn ? (
          <p className="text-[12.5px] leading-snug text-adm-muted">
            Warranty review isn’t switched on yet (migration 060). Until it is, customers get their certificate as soon as they register, so there’s nothing to approve.
          </p>
        ) : reviewable ? (
          <div className="grid gap-2">
            {status === 'not_approved' && props.notApproved ? (
              <div className="grid gap-1 rounded-lg border border-adm-line bg-adm-ink/[0.03] px-2.5 py-2 text-[12.5px] leading-snug text-adm-text">
                <p className="flex items-start gap-1.5">
                  <Ban className="mt-0.5 h-3.5 w-3.5 shrink-0 text-adm-soft" />
                  <span>
                    {props.notApproved.line}
                    {props.notApproved.reason ? (
                      <>
                        {' '}
                        Reason: <strong className="text-adm-ink">{props.notApproved.reason}</strong>.
                      </>
                    ) : null}
                  </span>
                </p>
                {props.notApproved.note && <p className="whitespace-pre-line rounded-md bg-adm-ink/[0.04] px-2 py-1.5 text-[12px]">{props.notApproved.note}</p>}
                <p className="text-[11.5px] text-adm-muted">No email went out: the sales rep tells the customer. You can still approve it or ask for more.</p>
              </div>
            ) : (
              <p className="text-[12px] leading-snug text-adm-muted">
                {status === 'flagged'
                  ? 'We asked the customer for more. You can still approve it, or send another request.'
                  : status === 'resubmitted'
                    ? 'The customer sent what we asked for. Check it, then approve it or ask again.'
                    : 'Nobody has approved this yet. The customer is waiting for their certificate.'}
              </p>
            )}
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setConfirming(true)} disabled={pending} className={twMerge(BUTTON.gold, 'h-10 justify-center text-[13px]')}>
                {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
                Approve
                <span className={twMerge(KBD, 'border-adm-gold-ink/20 bg-adm-gold-ink/10 text-adm-gold-ink')}>A</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setAsking((x) => !x)
                  setDeclining(false)
                  setTimeout(() => noteRef.current?.focus(), 50)
                }}
                disabled={pending}
                aria-expanded={asking}
                className={twMerge(BUTTON.default, 'h-10 justify-center text-[13px] font-semibold', asking && 'border-adm-blue-bright text-adm-ink')}
              >
                <MailQuestion className="h-4 w-4" />
                Ask for more
                <span className={KBD}>R</span>
              </button>
            </div>
            {status === 'flagged' && props.request && (
              <span className="inline-flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm(`Email the same request to ${email} again?`)) run(() => resendInfoRequest(id))
                  }}
                  disabled={pending}
                  className={twMerge(BUTTON.default, 'w-fit')}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Send the same request again
                </button>
                <InfoTip
                  label="Send the same request again"
                  size="xs"
                  help="Emails the same list and note again, with the same link to add photos. Use it when they lost the email or never got it. To ask for something different, use Ask for more instead."
                />
              </span>
            )}
            {status === 'not_approved' ? (
              <span className="inline-flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm(`Take back Not approved? It goes back to ${props.notApproved?.backTo ?? 'Needs review'}. Nobody is emailed.`)) run(() => reopenRegistration(id))
                  }}
                  disabled={pending}
                  className={twMerge(BUTTON.default, 'w-fit')}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Put back in {props.notApproved?.backTo ?? 'Needs review'}
                </button>
                <InfoTip
                  label="Put back"
                  size="xs"
                  help="Takes back Not approved: the registration goes back to where it was in the review queue, to decide again. Nobody is emailed. To approve it or ask for more straight away, use the buttons above instead."
                />
              </span>
            ) : (
              <span className="inline-flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setDeclining((x) => !x)
                    setAsking(false)
                  }}
                  disabled={pending}
                  aria-expanded={declining}
                  className={twMerge(BUTTON.default, 'w-fit', declining && 'border-adm-red/60 text-adm-ink')}
                >
                  <Ban className="h-3.5 w-3.5" />
                  Not approved
                </button>
                <InfoTip
                  label="Not approved"
                  size="xs"
                  help={{
                    what: 'For a registration we won’t approve: a repair, a duplicate, a test or junk.',
                    points: [
                      'It moves to the Not approved tab, out of the review queue.',
                      'No email goes out. Let the customer (and the contractor, if there is one) know yourself.',
                      'The reason and note are for staff only.',
                      'You can still approve it, ask for more, or put it back in the queue later.',
                      'While it’s Not approved, a contractor can’t file another registration for the same project. To let them send more, use Ask for more instead.',
                    ],
                  }}
                />
              </span>
            )}
            {declining && status !== 'not_approved' && (
              <div className="grid gap-2 rounded-lg border border-adm-line bg-adm-input/60 p-2.5">
                <p className="text-[12px] font-semibold text-adm-ink">Why isn’t it approved?</p>
                <div className="grid gap-1 sm:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2" role="radiogroup" aria-label="Why it isn’t approved">
                  {NOT_APPROVED_REASONS.map((r) => (
                    <label key={r.key} className="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-[12.5px] text-adm-text hover:bg-adm-ink/[0.04]">
                      <input type="radio" name={`not-approved-${id}`} checked={reason === r.key} onChange={() => setReason(r.key)} className="h-4 w-4 accent-adm-blue-bright" />
                      {r.label}
                    </label>
                  ))}
                </div>
                <label className={labelCls}>
                  <HelpLabel help="Optional, unless you picked Other. For staff only: it shows on this page and the timeline. The customer never sees it.">Internal note</HelpLabel>
                  <textarea
                    value={declineNote}
                    maxLength={STAFF_NOTE_MAX}
                    onChange={(e) => setDeclineNote(e.target.value)}
                    rows={2}
                    placeholder="For example: a patch repair on one seam, not a full coating. Called the customer."
                    className={textareaCls}
                  />
                </label>
                <p className="text-[11.5px] leading-snug text-adm-muted">No email goes out. Let {email} know yourself. It moves to the Not approved tab.</p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={decline} disabled={pending || !reason || (reason === 'other' && !declineNote.trim())} className={BUTTON.danger}>
                    {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Ban className="h-3.5 w-3.5" />}
                    Mark not approved
                  </button>
                  <button type="button" onClick={() => setDeclining(false)} className={BUTTON.default}>
                    Cancel
                  </button>
                </div>
              </div>
            )}
            {asking && (
              <div className="grid gap-2 rounded-lg border border-adm-line bg-adm-input/60 p-2.5">
                <p className="text-[12px] font-semibold text-adm-ink">What’s missing?</p>
                <div className="grid gap-1 sm:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
                  {INFO_ITEMS.map((item) => (
                    <label key={item.key} className="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-[12.5px] text-adm-text hover:bg-adm-ink/[0.04]">
                      <input
                        type="checkbox"
                        checked={items.includes(item.key)}
                        onChange={(e) => setItems((list) => (e.target.checked ? [...list, item.key] : list.filter((k) => k !== item.key)))}
                        className="h-4 w-4 accent-adm-blue-bright"
                      />
                      {item.label}
                    </label>
                  ))}
                </div>
                <label className={labelCls}>
                  <HelpLabel help="Optional, unless you ticked Other. It goes in the email as “A note from our team”, in your words. Be friendly: they’ll learn to take better photos next time.">
                    Note to the customer
                  </HelpLabel>
                  <textarea
                    ref={noteRef}
                    value={note}
                    maxLength={INFO_NOTE_MAX}
                    onChange={(e) => setNote(e.target.value)}
                    rows={3}
                    placeholder="For example: the after photos are too close up. Please send a few of the whole roof from a ladder."
                    className={textareaCls}
                  />
                </label>
                <p className="text-[11.5px] leading-snug text-adm-muted">
                  Emails {email}
                  {props.installerRequestTo ? ` and the installer (${props.installerRequestTo})` : ''} with a link to add photos and details from their phone. It waits in Needs more
                  info until they do.
                </p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={sendRequest} disabled={pending || (!items.length && !note.trim())} className={BUTTON.gold}>
                    {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                    Send request
                  </button>
                  <button type="button" onClick={() => setAsking(false)} className={BUTTON.default}>
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="grid gap-2">
            <p className="flex items-start gap-1.5 text-[12.5px] leading-snug text-adm-text">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-adm-green" />
              <span>
                {reviewRequired ? props.approvedLine ?? 'Approved.' : 'Registered before the review began. Its certificate was emailed when it came in, so it counts as approved.'}
              </span>
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => run(() => resendCertificate(id))} disabled={pending} className={BUTTON.default}>
                {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                Resend certificate
              </button>
              <InfoTip
                label="Resend certificate"
                size="xs"
                help={`Emails the certificate to ${email} again${props.installerCopyTo ? `, with a copy to the installer (${props.installerCopyTo})` : ''}. Use it when they lost the email or never got it. A sent email can’t be taken back.`}
              />
              {props.canUndo && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      if (
                        window.confirm(
                          `Undo this approval? The certificate email hasn’t gone yet, and it won’t go. The registration goes back to ${props.undoBackTo ?? 'Needs review'}, where it was before. If the installer already opened the certificate in their portal, their link stops showing it again.`,
                        )
                      )
                        run(() => undoApproval(id))
                    }}
                    disabled={pending}
                    className={BUTTON.danger}
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Undo approval
                  </button>
                  <InfoTip
                    label="Undo approval"
                    size="xs"
                    help={`Only while the certificate email hasn’t gone out yet (it failed, or is waiting to try again). It goes back to ${props.undoBackTo ?? 'Needs review'}, where it was before. Once the customer has their certificate by email, the approval stands, so they’re never left with a link that stops working. A contractor can open an approved certificate in their portal straight away: after an undo, their link stops showing it until it’s approved.`}
                  />
                </>
              )}
            </div>
          </div>
        )}
      </div>

      <Result result={result} />

      <div className="flex flex-wrap items-center gap-2 border-t border-adm-line-soft pt-3">
        {prevHref ? (
          <Link href={prevHref} className={BUTTON.default} aria-label="Previous in the queue (P)">
            <ChevronLeft className="h-3.5 w-3.5" />
            Previous
          </Link>
        ) : null}
        {nextHref ? (
          <Link href={nextHref} className={twMerge(BUTTON.default, 'font-semibold')} aria-label={`${props.nextLabel ?? 'Next in the queue'} (N)`}>
            {props.nextLabel ?? 'Next in queue'}
            <ChevronRight className="h-3.5 w-3.5" />
            <span className={KBD}>N</span>
          </Link>
        ) : (
          <span className="text-[11.5px] text-adm-muted">Last one in this queue.</span>
        )}
        <InfoTip
          label="keyboard shortcuts"
          size="xs"
          help={{
            what: 'Keyboard shortcuts, to work through the queue quickly (not while you’re typing in a box).',
            points: [
              '1 to 6: pick the review type.',
              'A: approve (asks you to confirm).',
              'R: ask for more.',
              'S: save the review type.',
              'N or J: next in the queue. P or K: previous. At the end of Needs review, Next goes on to Resubmitted.',
              'In the photo viewer: arrows go through the photos, Z zooms, Esc closes.',
            ],
          }}
        />
      </div>

      {confirming && (
        <Modal title="Approve this warranty?" icon={<ShieldCheck className="h-4 w-4 text-adm-gold-text" />} onClose={() => setConfirming(false)}>
          <div className="grid gap-3 p-4 text-[13px] leading-relaxed text-adm-text">
            <p>
              This emails the warranty certificate to <strong className="text-adm-ink">{email}</strong>
              {props.installerCopyTo ? (
                <>
                  , with a copy to the installer (<strong className="text-adm-ink">{props.installerCopyTo}</strong>)
                </>
              ) : null}
              . A sent email can’t be taken back.
            </p>
            {dirty && <p className="text-[12px] text-adm-muted">Your image type, review type and Lucid link are saved with it.</p>}
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" onClick={() => setConfirming(false)} className={BUTTON.default}>
                Cancel
              </button>
              <button type="button" onClick={() => approve(false)} className={nextHref ? BUTTON.default : BUTTON.gold} autoFocus={!nextHref}>
                Approve
              </button>
              {nextHref && (
                <button type="button" onClick={() => approve(true)} className={BUTTON.gold} autoFocus>
                  Approve and open next
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}

// ─── Internal notes ───────────────────────────────────────────────────────

/** Adds a staff-only note to the registration's timeline. */
export function NoteBox({ id, disabled }: { id: string; disabled?: boolean }) {
  const router = useRouter()
  const [text, setText] = useState('')
  const [pending, start] = useTransition()
  const [result, setResult] = useState<ActionResult | null>(null)
  return (
    <form
      className="grid gap-1.5 border-b border-adm-line-soft p-3"
      onSubmit={(e) => {
        e.preventDefault()
        setResult(null)
        start(async () => {
          const r = await addInternalNote(id, text)
          setResult(r)
          if (r.ok) {
            setText('')
            router.refresh()
          }
        })
      }}
    >
      <label className={labelCls}>
        <HelpLabel help="Notes for staff only, like “Called the customer, more photos coming”. They show on the timeline below. Customers never see them.">Internal note</HelpLabel>
        <textarea value={text} onChange={(e) => setText(e.target.value)} maxLength={STAFF_NOTE_MAX} rows={2} disabled={disabled} className={textareaCls} placeholder="Only staff see this." />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" disabled={disabled || pending || !text.trim()} className={BUTTON.default}>
          {pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          Add note
        </button>
        {result && !result.ok && <span className="text-[11.5px] text-adm-red">{result.error}</span>}
      </div>
    </form>
  )
}
