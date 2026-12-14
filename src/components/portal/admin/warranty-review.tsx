'use client'

import React, { useEffect, useEffectEvent, useRef, useState, useTransition } from 'react'
import { createPortal } from 'react-dom'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { AlertTriangle, Ban, Check, ChevronLeft, ChevronRight, ExternalLink, Loader2, MailQuestion, Maximize2, RotateCcw, Send, ShieldCheck, X, ZoomIn, ZoomOut } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import {
  ANYWAY,
  DEFAULT_INFO_ITEMS,
  INFO_ITEMS,
  INFO_NOTE_MAX,
  NOT_QUALIFY_MAX,
  REVIEW_STATUS_LABEL,
  type ChangedSince,
  type InfoItem,
  type ReviewDecisionKind,
  type ReviewResult,
  type ReviewStatus,
  type SeenCheck,
} from '@/lib/warranty/review-shared'
import { approveRegistration, markNotApproved, reopenRegistration, requestMoreInfo, resendCertificate, resendInfoRequest, undoApproval } from '@/lib/portal/admin/warranty-actions'
import type { ActionResult } from './controls'
import { Modal } from './modal'
import { BUTTON, labelCls, textareaCls } from './styles'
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
  onOpen,
}: {
  label: 'Before' | 'After'
  urls: string[]
  added: Set<string>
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
}: {
  before: string[]
  after: string[]
  other: string[]
  added: string[]
}) {
  const [open, setOpen] = useState<number | null>(null)
  const slides: Slide[] = [
    ...before.map((url) => ({ url, label: 'Before' as const })),
    ...after.map((url) => ({ url, label: 'After' as const })),
    ...other.map((url) => ({ url, label: added.includes(url) ? ('Added' as const) : ('Photo' as const) })),
  ]
  const openUrl = (url: string) => setOpen(Math.max(0, slides.findIndex((s) => s.url === url)))
  const addedSet = new Set(added)
  if (!slides.length) return <p className="px-3 py-6 text-center text-[12.5px] text-adm-muted">No photos uploaded.</p>
  return (
    <div className="space-y-3 p-3">
      {before.length || after.length ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <Stage label="Before" urls={before} added={addedSet} onOpen={openUrl} />
          <Stage label="After" urls={after} added={addedSet} onOpen={openUrl} />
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
  /** Filed under the review (false: from before it began, or the review is off; its certificate went out when it came in). */
  underReview: boolean
  email: string
  /** Who else gets the certificate (the installer's copy, a portal contractor's too), if anyone. */
  installerCopyTo: string | null
  /** Who else gets a request for more (the installer), if anyone. */
  installerRequestTo: string | null
  /** The request for more that's out, if it's waiting on the customer. */
  request: { items: InfoItem[]; note: string | null } | null
  approvedLine: string | null
  /** While it doesn't qualify: when, who, why, and where "Put back" returns it. */
  notApproved?: { line: string; reason: string | null; backTo: string } | null
  /** The approval can still be taken back (under the review: its certificate email hasn't gone). */
  canUndo: boolean
  /** Where an undone approval goes back to. */
  undoBackTo?: string
  /** The next registration waiting on a reviewer. */
  nextHref: string | null
  /** Open with the Ask for more box showing (the photo viewer's "Ask for more" lands here). */
  startAsking?: boolean
}

function Result({ result }: { result: ActionResult | null }) {
  if (!result) return null
  return (
    <p role="status" className={twMerge('text-[12px] leading-snug', result.ok ? 'text-adm-green' : 'text-adm-red')}>
      {result.ok ? result.message ?? 'Done' : result.error}
    </p>
  )
}

// Keyboard hints: not on a phone, where there's no keyboard to press them on and the buttons need the room.
const KBD = 'inline-grid h-[18px] min-w-[18px] place-items-center rounded border border-adm-line bg-adm-input px-1 font-mono text-[10px] font-semibold text-adm-soft max-sm:hidden'

const STATUS_PILL: Record<string, string> = {
  submitted: 'bg-adm-gold/15 text-adm-gold-text',
  resubmitted: 'bg-adm-gold/15 text-adm-gold-text',
  flagged: 'bg-adm-blue-bright/15 text-adm-blue-bright',
  approved: 'bg-adm-green/15 text-adm-green',
  not_approved: 'bg-adm-red/15 text-adm-red',
}

/**
 * A registration's review (the owner's decisions of 2026-12-13 and 2026-12-14): Approve, Ask for
 * more, or Doesn't qualify. Approving one under the review emails the certificate (after a confirm);
 * asking for more emails the customer a link to add it; Doesn't qualify asks why and saves that as a
 * staff note, and emails nobody. Keyboard: A approves, R asks for more, D doesn't qualify, N opens
 * the next one waiting. Each decision sends the status this page showed: when someone else changed it
 * since, nothing happens and it says who, to what and why, with "Approve anyway" (or the like) and
 * Cancel (the owner's decision of 2026-12-14).
 */
export function ReviewDesk(props: DeskProps) {
  const { id, status, reviewOn, underReview, email, nextHref } = props
  const router = useRouter()
  const [pending, start] = useTransition()
  const [result, setResult] = useState<ActionResult | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [asking, setAsking] = useState(!!props.startAsking && underReview && status !== 'approved')
  const [items, setItems] = useState<InfoItem[]>(props.request?.items.length ? props.request.items : DEFAULT_INFO_ITEMS)
  const [note, setNote] = useState(props.request?.note ?? '')
  const noteRef = useRef<HTMLTextAreaElement>(null)
  const reasonRef = useRef<HTMLTextAreaElement>(null)
  const [denying, setDenying] = useState(false)
  const [reason, setReason] = useState('')
  // Someone else changed it since this page loaded: what changed, and how to go ahead anyway.
  const [changed, setChanged] = useState<{ decision: ReviewDecisionKind; info: ChangedSince; message: string; goAhead: () => void } | null>(null)
  const decided = status === 'approved' || status === 'not_approved'
  const canApprove = status !== 'approved'
  const canAsk = underReview && status !== 'approved'
  const canDeny = status !== 'not_approved' && !(underReview && status === 'approved')
  const label = REVIEW_STATUS_LABEL[status as ReviewStatus] ?? status

  // A fresh registration (the next one waiting) starts empty.
  const [shownId, setShownId] = useState(id)
  if (shownId !== id) {
    setShownId(id)
    setResult(null)
    setAsking(false)
    setConfirming(false)
    setItems(props.request?.items.length ? props.request.items : DEFAULT_INFO_ITEMS)
    setNote(props.request?.note ?? '')
    setDenying(false)
    setReason('')
    setChanged(null)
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

  /**
   * A decision, sent with the status this page shows. Changed since: nothing happened, and the dialog
   * says who changed it; going ahead sends it again with the status they were told about.
   */
  function decide(decision: ReviewDecisionKind, call: (check: SeenCheck) => Promise<ReviewResult>, then?: (r: ReviewResult) => void, check: SeenCheck = { seen: status }) {
    setResult(null)
    setChanged(null)
    start(async () => {
      const r = await call(check)
      if (!r.ok && r.changed?.canGoAhead) {
        const info = r.changed
        setChanged({ decision, info, message: r.error, goAhead: () => decide(decision, call, then, { seen: info.status, anyway: true }) })
      } else if (!r.ok && r.changed) {
        // It can't be done from where it is now (say, it's approved): just what happened.
        setResult({ ok: false, error: `Changed since you opened it: ${r.error}` })
      } else {
        setResult(r)
        then?.(r)
      }
      // The page shows it as it is now (after a change since, too).
      router.refresh()
    })
  }

  const approve = (andNext: boolean) => {
    setConfirming(false)
    decide(
      'approve',
      (check) => approveRegistration(id, check),
      (r) => {
        if (r.ok && andNext && nextHref) router.push(nextHref)
      },
    )
  }
  // Under the review, approving emails the certificate: it asks first. Otherwise it saves at once.
  const askApprove = () => (underReview ? setConfirming(true) : approve(false))
  const openAsk = () => {
    setAsking((x) => !x)
    setDenying(false)
    setTimeout(() => noteRef.current?.focus(), 50)
  }
  const openDeny = () => {
    setDenying((x) => !x)
    setAsking(false)
    setTimeout(() => reasonRef.current?.focus(), 50)
  }
  const sendRequest = () =>
    decide(
      'ask',
      (check) => requestMoreInfo(id, { items, note }, check),
      (r) => {
        if (r.ok) setAsking(false)
      },
    )
  const deny = () => {
    if (!reason.trim()) return setResult({ ok: false, error: 'Say why it doesn’t qualify.' })
    decide(
      'deny',
      (check) => markNotApproved(id, reason, 'admin', check),
      (r) => {
        if (r.ok) {
          setDenying(false)
          setReason('')
        }
      },
    )
  }

  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target) || pending || confirming || document.querySelector('[role="dialog"]')) return
    const key = e.key.toLowerCase()
    if (key === 'a' && canApprove) {
      e.preventDefault()
      askApprove()
    } else if (key === 'r' && canAsk) {
      e.preventDefault()
      openAsk()
    } else if (key === 'd' && canDeny) {
      e.preventDefault()
      openDeny()
    } else if ((key === 'n' || key === 'j') && nextHref) {
      e.preventDefault()
      router.push(nextHref)
    }
  })
  useEffect(() => {
    const listener = (e: KeyboardEvent) => onKey(e)
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [])

  return (
    // One column that never grows past the box: a long email in a form below would widen it off screen.
    <div className="grid grid-cols-[minmax(0,1fr)] gap-2.5 p-3">
      <p className="flex items-center justify-between gap-2 text-[12.5px] text-adm-muted">
        Status
        <span className={twMerge('rounded-full px-2 py-0.5 text-[11.5px] font-semibold', STATUS_PILL[status] ?? 'bg-adm-ink/[0.06] text-adm-text')}>{label}</span>
      </p>

      {status === 'approved' ? (
        <p className="flex items-start gap-1.5 text-[12.5px] leading-snug text-adm-text">
          <Check className="mt-0.5 h-4 w-4 shrink-0 text-adm-green" />
          <span>{props.approvedLine ?? 'Approved.'}</span>
        </p>
      ) : status === 'not_approved' && props.notApproved ? (
        <div className="grid gap-1 rounded-lg border border-adm-line bg-adm-ink/[0.03] px-2.5 py-2 text-[12.5px] leading-snug text-adm-text">
          <p className="flex items-start gap-1.5">
            <Ban className="mt-0.5 h-3.5 w-3.5 shrink-0 text-adm-red" />
            <span>{props.notApproved.line}</span>
          </p>
          {props.notApproved.reason ? (
            <p className="whitespace-pre-line rounded-md bg-adm-ink/[0.04] px-2 py-1.5 text-[12px]">{props.notApproved.reason}</p>
          ) : (
            <p className="text-[11.5px] text-adm-muted">No reason was written down. The staff notes below may say more.</p>
          )}
          <p className="text-[11.5px] text-adm-muted">No email went out: the sales rep tells the customer. You can still approve it{underReview ? ' or ask for more' : ''}.</p>
        </div>
      ) : (
        <p className="text-[12px] leading-snug text-adm-muted">
          {status === 'flagged'
            ? 'We asked the customer for more. You can still approve it, send another request, or mark it Doesn’t qualify.'
            : status === 'resubmitted'
              ? 'The customer sent what we asked for. Check it, then approve it, ask again, or mark it Doesn’t qualify.'
              : underReview
                ? 'Nobody has approved this yet. The customer is waiting for their certificate.'
                : 'Nobody has reviewed this yet. It came in before the review began, so its certificate was emailed then: approving it emails nobody.'}
        </p>
      )}

      {!decided || status === 'not_approved' ? (
        <div className="grid grid-cols-2 gap-2">
          <span className="flex items-center gap-1">
            <button type="button" onClick={askApprove} disabled={pending} className={twMerge(BUTTON.gold, 'h-10 flex-1 justify-center text-[13px]')}>
              {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
              Approve
              <span className={twMerge(KBD, 'border-adm-gold-ink/20 bg-adm-gold-ink/10 text-adm-gold-ink')}>A</span>
            </button>
            <InfoTip
              label="Approve"
              size="xs"
              help={
                underReview
                  ? `The job qualifies. It asks you to confirm, then emails the warranty certificate to ${email}${props.installerCopyTo ? `, with a copy to the installer (${props.installerCopyTo})` : ''}. A sent email can’t be taken back.`
                  : 'The job qualifies. It saves at once. This one came in before the review began, so its certificate was emailed then: nobody is emailed now.'
              }
            />
          </span>
          <span className="flex items-center gap-1">
            <button
              type="button"
              onClick={openAsk}
              disabled={pending || !canAsk}
              aria-expanded={asking}
              className={twMerge(BUTTON.default, 'h-10 flex-1 justify-center text-[13px] font-semibold', asking && 'border-adm-blue-bright text-adm-ink')}
            >
              <MailQuestion className="h-4 w-4" />
              Ask for more
              <span className={KBD}>R</span>
            </button>
            <InfoTip
              label="Ask for more"
              size="xs"
              help={
                !reviewOn
                  ? 'Asking the customer for more starts once warranty review is switched on (migration 060).'
                  : !underReview
                    ? 'This one came in before the review began, and its certificate was emailed then, so there’s nothing to ask for here. Call or email the customer instead.'
                    : 'Tick what’s missing, add a note if you like, and send. The customer (and the installer) get an email with a link to add photos and details from their phone. It waits in Needs more info, then comes back as Resubmitted.'
              }
            />
          </span>
        </div>
      ) : null}

      {status === 'flagged' && props.request && underReview && (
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

      {canDeny && (
        <span className="inline-flex items-center gap-1">
          <button type="button" onClick={openDeny} disabled={pending} aria-expanded={denying} className={twMerge(BUTTON.danger, 'w-fit', denying && 'bg-red-500/10')}>
            <Ban className="h-3.5 w-3.5" />
            Doesn’t qualify
            <span className={KBD}>D</span>
          </button>
          <InfoTip
            label="Doesn’t qualify"
            size="xs"
            help={{
              what: 'For a registration that doesn’t qualify for the warranty: a repair, a duplicate, a test or junk.',
              points: [
                'It asks you why, then to confirm. Your reason is saved as a staff note at the bottom of this box.',
                'No email goes out. Let the customer (and the contractor, if there is one) know yourself.',
                'Their certificate link stops opening: it says we couldn’t approve the warranty, and to call us.',
                'Contractors see the status on their own jobs. They never see the reason.',
                'You can still approve it later, or put it back in To review.',
              ],
            }}
          />
        </span>
      )}

      {status === 'not_approved' && (
        <span className="inline-flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              if (window.confirm(`Take back Doesn’t qualify? It goes back to ${props.notApproved?.backTo ?? 'To review'}. Nobody is emailed. The staff note with your reason stays.`)) decide('reopen', (check) => reopenRegistration(id, check))
            }}
            disabled={pending}
            className={twMerge(BUTTON.default, 'w-fit')}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Put back in {props.notApproved?.backTo ?? 'To review'}
          </button>
          <InfoTip label="Put back" size="xs" help="Takes back Doesn’t qualify: the registration goes back to where it was, to decide again. Nobody is emailed. To approve it straight away, use Approve instead." />
        </span>
      )}

      {status === 'approved' && (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              if (window.confirm(`Email the certificate to ${email} again${props.installerCopyTo ? `, with a copy to ${props.installerCopyTo}` : ''}?`)) run(() => resendCertificate(id))
            }}
            disabled={pending}
            className={BUTTON.default}
          >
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
                  const question = underReview
                    ? `Undo this approval? The certificate email hasn’t gone yet, and it won’t go. The registration goes back to ${props.undoBackTo ?? 'To review'}, where it was before.`
                    : 'Undo this approval? It goes back to To review. Nobody is emailed, and its certificate (emailed when it came in) keeps working.'
                  if (window.confirm(question)) decide('undo', (check) => undoApproval(id, check))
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
                help={
                  underReview
                    ? `Only while the certificate email hasn’t gone out yet (it failed, or is waiting to try again). It goes back to ${props.undoBackTo ?? 'To review'}. Once the customer has their certificate by email, the approval stands, so they’re never left with a link that stops working.`
                    : 'Puts it back in To review. Nobody is emailed. Its certificate was emailed when it came in, and keeps working.'
                }
              />
            </>
          )}
        </div>
      )}

      {denying && canDeny && (
        <form
          className="grid grid-cols-[minmax(0,1fr)] gap-2 rounded-lg border border-adm-red/30 bg-adm-red/[0.05] p-2.5"
          onSubmit={(e) => {
            e.preventDefault()
            deny()
          }}
        >
          <label className={labelCls}>
            <span className="font-semibold text-adm-ink">Why doesn’t it qualify?</span>
            <textarea
              ref={reasonRef}
              required
              rows={3}
              maxLength={NOT_QUALIFY_MAX}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="For example: it was a repair, not a full coating."
              className={textareaCls}
            />
          </label>
          <p className="text-[11.5px] text-adm-muted [overflow-wrap:anywhere]">Saved as a staff note below. Nothing is emailed: let {email} know yourself.</p>
          <div className="flex gap-2">
            <button type="button" onClick={() => setDenying(false)} disabled={pending} className={BUTTON.default}>
              Cancel
            </button>
            <button type="submit" disabled={pending || !reason.trim()} className={twMerge(BUTTON.danger, 'border-red-500 bg-red-600 font-semibold text-white hover:bg-red-500')}>
              {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Ban className="h-3.5 w-3.5" />}
              Confirm: doesn’t qualify
            </button>
          </div>
        </form>
      )}

      {asking && canAsk && (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-2 rounded-lg border border-adm-line bg-adm-input/60 p-2.5">
          <p className="text-[12px] font-semibold text-adm-ink">What’s missing?</p>
          <div className="grid gap-1 sm:grid-cols-2">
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
          <p className="text-[11.5px] leading-snug text-adm-muted [overflow-wrap:anywhere]">
            Emails {email}
            {props.installerRequestTo ? ` and the installer (${props.installerRequestTo})` : ''} with a link to add photos and details from their phone. It waits in Needs more info until they do.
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

      <Result result={result} />

      <div className="flex flex-wrap items-center gap-2 border-t border-adm-line-soft pt-2.5">
        {nextHref ? (
          <Link href={nextHref} className={twMerge(BUTTON.default, 'font-semibold')} aria-label="Next one to review (N)">
            Next to review
            <ChevronRight className="h-3.5 w-3.5" />
            <span className={KBD}>N</span>
          </Link>
        ) : (
          <span className="text-[11.5px] text-adm-muted">Nothing else is waiting for review.</span>
        )}
        <InfoTip
          label="Next to review and shortcuts"
          size="xs"
          help={{
            what: '“Next to review” opens the next registration waiting on us (To review or Resubmitted), oldest first, from every date.',
            points: [
              'Keyboard (not while you’re typing in a box): A approves, R asks for more, D marks it Doesn’t qualify, N opens the next one.',
              'In the photo viewer: arrows go through the photos, Z zooms, Esc closes.',
              'If someone else changed this registration after you opened it, nothing is saved: it tells you who changed it, to what and why, and asks before you go ahead anyway.',
            ],
          }}
        />
      </div>

      {confirming && (
        <Modal title="Approve this warranty?" icon={<ShieldCheck className="h-4 w-4 text-adm-gold-text" />} onClose={() => setConfirming(false)}>
          <div className="grid grid-cols-[minmax(0,1fr)] gap-3 p-4 text-[13px] leading-relaxed text-adm-text">
            <p className="[overflow-wrap:anywhere]">
              This emails the warranty certificate to <strong className="text-adm-ink">{email}</strong>
              {props.installerCopyTo ? (
                <>
                  , with a copy to the installer (<strong className="text-adm-ink">{props.installerCopyTo}</strong>)
                </>
              ) : null}
              . A sent email can’t be taken back.
            </p>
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

      {changed && (
        <Modal
          title="Changed since you opened it"
          icon={<AlertTriangle className="h-4 w-4 text-adm-gold-text" />}
          onClose={() => {
            setChanged(null)
            router.refresh()
          }}
        >
          <div className="grid grid-cols-[minmax(0,1fr)] gap-3 p-4 text-[13px] leading-relaxed text-adm-text">
            <p className="[overflow-wrap:anywhere]">
              {changed.message} <strong className="text-adm-ink">{ANYWAY[changed.decision].question}</strong>
            </p>
            {changed.decision === 'approve' && underReview && (
              <p className="text-[12px] text-adm-muted [overflow-wrap:anywhere]">Approving emails the warranty certificate to {email}. A sent email can’t be taken back.</p>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setChanged(null)
                  router.refresh()
                }}
                className={BUTTON.default}
                autoFocus
              >
                Cancel
              </button>
              <button type="button" onClick={changed.goAhead} disabled={pending} className={changed.decision === 'deny' || changed.decision === 'undo' ? twMerge(BUTTON.danger, 'border-red-500 bg-red-600 font-semibold text-white hover:bg-red-500') : BUTTON.gold}>
                {pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {ANYWAY[changed.decision].button}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}
