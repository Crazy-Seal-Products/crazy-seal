'use client'

import React, { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { ArrowUp, ListChecks, Loader2, MessageCircle, RotateCcw, Search, TicketPlus, X } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import type { ProposalView } from '@/lib/agent/actions'
import { MASCOT_HEAD, MASCOT_NAME } from '@/components/onboarding/mascot'
import { markdownToHtml } from '@/components/assistant/markdown'
import { InfoTip } from '@/components/portal/admin/InfoTip'
import { AttachmentTray } from './AttachmentTray'
import { FRESH_AFTER_MS, readChat, saveChat, sessionStore } from './chat-store'
import { useCapture } from './capture-state'
import { captureBlocked, needsPolicyReload } from './media'
import { OPEN_CURTIS, type CurtisView } from './events'
import { ProposalCard } from './ProposalCard'
import { TicketForm } from './TicketForm'
import { useCurtisTray } from './tray-context'
import type { Attachments } from './useAttachments'
import { DictateButton, DictationNote, useDictation } from './useDictation'

/**
 * Crazy Curtis in the admin: the round seal button in the bottom-right corner
 * of every page (it took over from the feedback button) and the panel it
 * opens. Two tabs: the chat, and "Just file a ticket" (the plain form, which
 * takes over by itself when Curtis is switched off, down or over a limit).
 * Pictures and videos added in either go on the ticket. The chat survives
 * moving between pages, and a reload (this browser tab remembers it).
 */

type Item =
  | { id: string; kind: 'user'; text: string }
  | { id: string; kind: 'assistant'; text: string; failed?: boolean }
  | { id: string; kind: 'card'; card: ProposalView }
  | { id: string; kind: 'notice'; text: string; /** What to ask again with Try again. */ retry?: string }

type StreamEvent =
  | { t: 'meta'; conversationId: string }
  | { t: 'text'; d: string }
  | { t: 'tool'; name: string; label: string }
  | { t: 'proposal'; card: ProposalView }
  | { t: 'notice'; kind: string; message: string }
  | { t: 'done' }
  | { t: 'error'; message: string; fallback?: boolean; retry?: boolean }

/** Two failed answers in a row: the AI is likely down, and the form takes over. */
const DOWN = 'Crazy Curtis is having trouble answering right now. File a ticket below and it goes straight to the developers.'

let seq = 0
const nextId = () => `i${Date.now()}-${++seq}`

const SUGGESTIONS = [
  'How do I send a quote to a customer?',
  'Look up an order for me',
  'Something on this page isn’t working',
  'I have an idea for the back office',
]

/** Remembers (or forgets) the tab's chat, as used now. */
function store(email: string, id: string | null) {
  saveChat(sessionStore(), email, id)
}

export interface CurtisStatus {
  available: boolean
  message: string | null
}

export function CurtisLauncher({
  firstName,
  email,
  pageLabel,
  status,
  unreadTickets,
}: {
  firstName: string
  email: string
  pageLabel: string
  status: CurtisStatus
  unreadTickets: number
}) {
  const [open, setOpen] = useState(false)
  const [view, setView] = useState<CurtisView>(status.available ? 'chat' : 'ticket')
  // Set when the server said to use the form (switched off, over a limit) after the page loaded.
  const [fallback, setFallback] = useState<string | null>(status.available ? null : status.message)
  // The layout's status changes when the page refreshes (a developer flipped the switch): follow it,
  // so the panel comes back to the chat once Curtis is on again, without a full reload.
  const [seenStatus, setSeenStatus] = useState(status)
  if (seenStatus.available !== status.available || seenStatus.message !== status.message) {
    setSeenStatus(status)
    setFallback(status.available ? null : status.message)
    if (!status.available) setView('ticket')
  }
  const { attachments, draftStore } = useCurtisTray()
  const { setDraft } = draftStore
  const capture = useCapture()
  const reduce = useReducedMotion() ?? false

  // Recording needs the admin's Permissions-Policy (camera, microphone, screen capture; see
  // next.config.ts), which a browser applies to a page as it loads. Arriving here by an in-app
  // navigation (signing in redirects that way) keeps the policy of the page it was loaded as,
  // where those are off: reload once, so this page is loaded as an admin page. This runs once per
  // page load (the launcher stays mounted across admin pages) and can't loop.
  useEffect(() => {
    let loadedAs: string | null = null
    try {
      const entry = performance.getEntriesByType('navigation')[0]
      loadedAs = entry ? new URL(entry.name).pathname : null
    } catch {
      return
    }
    if (needsPolicyReload(loadedAs, captureBlocked(document))) window.location.reload()
  }, [])

  useEffect(() => {
    const onOpen = (e: Event) => {
      setOpen(true)
      const wanted = (e as CustomEvent<CurtisView>).detail
      if (wanted) setView(fallback ? 'ticket' : wanted)
    }
    window.addEventListener(OPEN_CURTIS, onOpen)
    return () => window.removeEventListener(OPEN_CURTIS, onOpen)
  }, [fallback])

  // Escape closes the panel, but not while a picture or video dialog is open over it, and not
  // while the screen is being captured or recorded: the panel is only hidden then, and the person
  // may press Escape on the page they are showing (closing it would lose what they typed).
  // Whether a dialog was open is read in the capture phase, before any dialog's own Escape handler
  // (useEscape) can close it, whichever was set up first. The panel closes in the bubble phase, so
  // an Escape something else handled and stopped (a "?" help note) doesn't reach it.
  useEffect(() => {
    if (!open || capture !== 'idle') return
    let dialogWasOpen = false
    const before = (e: KeyboardEvent) => {
      if (e.key === 'Escape') dialogWasOpen = Boolean(document.querySelector('[data-adm-portal] [role="dialog"][aria-modal="true"]'))
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !dialogWasOpen) setOpen(false)
    }
    window.addEventListener('keydown', before, true)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', before, true)
      window.removeEventListener('keydown', onKey)
    }
  }, [open, capture])

  // Closing the panel puts the keyboard focus back on the seal button, unless the person has
  // already moved on to something else on the page.
  const launcher = useRef<HTMLButtonElement>(null)
  const wasOpen = useRef(false)
  useEffect(() => {
    if (wasOpen.current && !open) {
      const active = document.activeElement
      if (!active || active === document.body || active.closest('[data-curtis-ui]')) launcher.current?.focus({ preventScroll: true })
    }
    wasOpen.current = open
  }, [open])

  const toForm = useCallback((message: string, typed = '') => {
    setFallback(message)
    // What they typed to Curtis carries over to the form (shared with the Support page's).
    if (typed.trim()) setDraft((d) => ({ ...d, details: typed }))
    setView('ticket')
  }, [setDraft])

  const hiddenForCapture = capture !== 'idle'

  return (
    <div data-curtis-ui="" className={twMerge(hiddenForCapture && 'invisible', capture === 'recording' && 'hidden')}>
      <button
        ref={launcher}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label={open ? `Close ${MASCOT_NAME}` : `Ask ${MASCOT_NAME} for help`}
        aria-expanded={open}
        title={`Ask ${MASCOT_NAME}`}
        data-tour="admin-feedback"
        className={twMerge(
          'group fixed bottom-4 right-4 z-40 grid h-14 w-14 place-items-center rounded-full bg-gradient-to-b from-[#e3f1ff] to-[#9cc8f2] shadow-[0_10px_28px_-8px_rgb(47_128_216/0.7),0_2px_6px_rgb(0_0_0/0.25)] ring-2 ring-adm-gold transition duration-200 hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-adm-blue-bright print:hidden sm:bottom-5 sm:right-5 [body:has(.adm-avoid-feedback)_&]:bottom-20',
          open && 'max-sm:hidden',
        )}
      >
        {open ? (
          <X className="h-6 w-6 text-[#123a66]" />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={MASCOT_HEAD} alt="" className="h-full w-full rounded-full object-cover transition-transform duration-200 group-hover:scale-105" draggable={false} />
        )}
        {!open && unreadTickets > 0 && (
          <span className="absolute -right-0.5 -top-0.5 grid h-5 min-w-5 place-items-center rounded-full bg-adm-blue-bright px-1 text-[10.5px] font-bold text-white ring-2 ring-adm-bg" aria-label={unreadTickets === 1 ? 'One of your tickets has news' : `${unreadTickets} of your tickets have news`}>
            {unreadTickets}
          </span>
        )}
      </button>

      <AnimatePresence>
        {open && (
          <motion.section
            role="dialog"
            aria-label={MASCOT_NAME}
            initial={reduce ? { opacity: 0 } : { opacity: 0, y: 16, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, y: 12, scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 380, damping: 32 }}
            // The whole screen on a phone, held either way; a panel in the corner where there's room for one
            // (on a phone held sideways it would be a sliver, and pushed off the top above a bottom bar).
            className="adm-glass fixed inset-0 z-50 flex flex-col overflow-hidden bg-adm-bg print:hidden [@media(min-width:40rem)_and_(min-height:501px)]:inset-auto [@media(min-width:40rem)_and_(min-height:501px)]:bottom-[5.5rem] [@media(min-width:40rem)_and_(min-height:501px)]:right-5 [@media(min-width:40rem)_and_(min-height:501px)]:h-[min(44rem,calc(100dvh-7rem))] [@media(min-width:40rem)_and_(min-height:501px)]:w-[25rem] [@media(min-width:40rem)_and_(min-height:501px)]:rounded-2xl [@media(min-width:40rem)_and_(min-height:501px)]:shadow-[0_30px_80px_-20px_rgb(0_0_0/0.55)] [body:has(.adm-avoid-feedback)_&]:[@media(min-width:40rem)_and_(min-height:501px)]:bottom-36"
          >
            <header className="flex shrink-0 items-center gap-2.5 border-b border-adm-line px-3 py-2.5 pt-[max(0.625rem,env(safe-area-inset-top))]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={MASCOT_HEAD} alt="" className="h-9 w-9 shrink-0 rounded-full bg-gradient-to-b from-[#e3f1ff] to-[#9cc8f2] ring-1 ring-black/10" />
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-1 text-[14px] font-semibold leading-tight text-adm-ink">
                  {MASCOT_NAME}
                  <InfoTip
                    label={MASCOT_NAME}
                    size="xs"
                    help={{
                      what: `${MASCOT_NAME} is our AI helper for the back office.`,
                      points: [
                        'Ask how to do something, or have him look up an order, a quote, a customer, a lead or a warranty.',
                        'Tell him what went wrong (or your idea) and he files a ticket for the developers with you.',
                        'He can only see and do what your role allows, and he always shows you a card and waits for your OK before he changes or sends anything.',
                        'AI can make mistakes. Check anything important before you tell a customer.',
                        '“Just file a ticket” skips the chat and goes straight to the developers.',
                        'Tap the microphone to say it instead of typing, and tap ■ when you’re done: your words are written into the box, and nothing goes to Curtis until you press send. The recording is turned into text by our AI service and isn’t kept.',
                        `A chat you haven’t used for ${FRESH_AFTER_MS / 3_600_000} hours starts fresh. Your tickets stay under My tickets.`,
                      ],
                    }}
                  />
                </p>
                <p className="truncate text-[11.5px] text-adm-muted">On: {pageLabel}</p>
              </div>
              <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="grid h-9 w-9 place-items-center rounded-lg text-adm-muted transition hover:bg-adm-ink/[0.06] hover:text-adm-ink">
                <X className="h-5 w-5" />
              </button>
            </header>

            <nav className="flex shrink-0 gap-1 border-b border-adm-line px-2 py-1.5" aria-label="Support">
              <Tab on={view === 'chat'} onClick={() => setView('chat')} icon={MessageCircle}>
                Chat
              </Tab>
              <Tab on={view === 'ticket'} onClick={() => setView('ticket')} icon={TicketPlus}>
                Just file a ticket
              </Tab>
              <Link
                href="/portal/admin/help/"
                onClick={() => setOpen(false)}
                className="ml-auto inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-[12px] font-medium text-adm-soft transition hover:bg-adm-ink/[0.05] hover:text-adm-ink"
              >
                <ListChecks className="h-3.5 w-3.5" /> My tickets
                {unreadTickets > 0 && <span className="grid h-4 min-w-4 place-items-center rounded-full bg-adm-blue-bright px-1 text-[10px] font-bold text-white">{unreadTickets}</span>}
              </Link>
            </nav>

            <div className={twMerge('flex min-h-0 flex-1 flex-col', view !== 'chat' && 'hidden')}>
              <CurtisChat
                firstName={firstName}
                email={email}
                pageLabel={pageLabel}
                attachments={attachments}
                fallback={fallback}
                onFallback={toForm}
                onRetry={() => setFallback(null)}
                onOpenForm={() => setView('ticket')}
                onNavigate={() => {
                  if (window.matchMedia('(max-width: 639px), (max-height: 500px)').matches) setOpen(false)
                }}
              />
            </div>
            <div className={twMerge('min-h-0 flex-1 overflow-y-auto pb-[env(safe-area-inset-bottom)]', view !== 'ticket' && 'hidden')}>
              <TicketForm attachments={attachments} draftStore={draftStore} pageLabel={pageLabel} notice={fallback} className="p-3" />
            </div>
          </motion.section>
        )}
      </AnimatePresence>
    </div>
  )
}

function Tab({ on, onClick, icon: Icon, children }: { on: boolean; onClick: () => void; icon: React.ComponentType<{ className?: string }>; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={twMerge(
        'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[12.5px] font-medium transition',
        on ? 'bg-gradient-to-b from-adm-gold-bright to-adm-gold font-semibold text-adm-gold-ink shadow-[0_1px_8px_-2px_rgb(245_197_66/0.5)]' : 'text-adm-soft hover:bg-adm-ink/[0.05] hover:text-adm-ink',
      )}
    >
      <Icon className="h-3.5 w-3.5" />
      {children}
    </button>
  )
}

// ─── The chat ────────────────────────────────────────────────────────────

function CurtisChat({
  firstName,
  email,
  pageLabel,
  attachments,
  fallback,
  onFallback,
  onRetry,
  onOpenForm,
  onNavigate,
}: {
  firstName: string
  email: string
  pageLabel: string
  attachments: Attachments
  fallback: string | null
  /** The server said to use the form (Curtis off, over a limit): switch to it, with what they typed. */
  onFallback: (message: string, typed?: string) => void
  /** "Try Curtis again": back to the chat; if he's still off or over a limit, the next message says so again. */
  onRetry: () => void
  onOpenForm: () => void
  onNavigate: () => void
}) {
  const router = useRouter()
  // The tray's handles a ticket card's Confirm sent, to take just those off the tray once it's filed.
  const sentWithCard = useRef<string[]>([])
  const [items, setItems] = useState<Item[]>([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<string | null>(null)
  const [restoring, setRestoring] = useState(false)
  const conversationId = useRef<string | null>(null)
  // Answers that failed in a row (a finished answer starts the count again).
  const failures = useRef(0)
  // When the chat was last used (0: nothing to clear), and whether an answer is on its way.
  const lastActive = useRef(0)
  const answering = useRef(false)
  const dictation = useDictation({ value: input, onChange: setInput, max: 2000 })
  const stopDictation = dictation.cancel
  const scroller = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLTextAreaElement>(null)

  // Back after a reload, or the panel opened again: the chat this tab had, unless it has sat
  // unused too long (chat-store.ts), when the panel opens fresh.
  useEffect(() => {
    const stored = readChat(sessionStore(), email)
    if (!stored || conversationId.current) return
    conversationId.current = stored.id
    lastActive.current = stored.at
    setRestoring(true)
    fetch(`/api/admin/curtis/chat/?conversationId=${encodeURIComponent(stored.id)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { messages: { role: 'user' | 'assistant'; content: string; failed: boolean; at: string }[]; cards: ProposalView[] } | null) => {
        if (!data) {
          conversationId.current = null
          store(email, null)
          return
        }
        const merged = [
          ...data.messages.map((m) => ({ at: m.at, item: (m.role === 'user' ? { id: nextId(), kind: 'user', text: m.content } : { id: nextId(), kind: 'assistant', text: m.content || 'Sorry, that answer didn’t come through.', failed: m.failed }) as Item })),
          ...data.cards.map((c) => ({ at: c.createdAt, item: { id: nextId(), kind: 'card', card: c } as Item })),
        ].sort((a, b) => a.at.localeCompare(b.at))
        setItems(merged.map((m) => m.item))
      })
      .catch(() => undefined)
      .finally(() => setRestoring(false))
  }, [email])

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' })
  }, [items, status])

  useEffect(() => {
    box.current?.focus({ preventScroll: true })
  }, [])

  const newChat = () => {
    conversationId.current = null
    failures.current = 0
    lastActive.current = 0
    store(email, null)
    setItems([])
    setStatus(null)
    box.current?.focus()
  }

  // A chat left open and unused for FRESH_AFTER_MS starts fresh too (checked every minute, and
  // when the tab comes back into view), but never while an answer is coming.
  useEffect(() => {
    const check = () => {
      if (!lastActive.current || answering.current || Date.now() - lastActive.current < FRESH_AFTER_MS) return
      lastActive.current = 0
      conversationId.current = null
      failures.current = 0
      store(email, null)
      stopDictation()
      setItems([])
      setInput('')
      setStatus(null)
    }
    const timer = window.setInterval(check, 60_000)
    document.addEventListener('visibilitychange', check)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', check)
    }
  }, [email, stopDictation])

  async function send(text: string) {
    const message = text.trim()
    if (!message || busy) return
    dictation.cancel()
    answering.current = true
    lastActive.current = Date.now()
    setBusy(true)
    setStatus(null)
    setInput('')
    let current = nextId()
    setItems((prev) => [...prev, { id: nextId(), kind: 'user', text: message }, { id: current, kind: 'assistant', text: '' }])
    const patchCurrent = (fn: (item: Extract<Item, { kind: 'assistant' }>) => Extract<Item, { kind: 'assistant' }>) =>
      setItems((prev) => prev.map((i) => (i.id === current && i.kind === 'assistant' ? fn(i) : i)))

    try {
      const res = await fetch('/api/admin/curtis/chat/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          conversationId: conversationId.current,
          message,
          page: { path: window.location.pathname + window.location.search, label: pageLabel },
          browser: { userAgent: navigator.userAgent, viewport: `${window.innerWidth}×${window.innerHeight}`, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone },
          attachments: attachments.handles,
        }),
      })
      if (!res.ok || !res.body) {
        const data = (await res.json().catch(() => ({}))) as { error?: string; fallback?: boolean; restart?: boolean }
        setItems((prev) => prev.filter((i) => i.id !== current))
        if (data.restart) {
          conversationId.current = null
          store(email, null)
        }
        if (data.fallback) {
          onFallback(data.error ?? 'Use the form to file a ticket.', message)
          return
        }
        setItems((prev) => [...prev, { id: nextId(), kind: 'assistant', text: data.error ?? 'Something went wrong. Try again.', failed: true }])
        return
      }
      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        let nl: number
        while ((nl = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, nl).trim()
          buffer = buffer.slice(nl + 1)
          if (!line) continue
          const ev = JSON.parse(line) as StreamEvent
          if (ev.t === 'meta') {
            conversationId.current = ev.conversationId
            store(email, ev.conversationId)
          } else if (ev.t === 'text') {
            setStatus(null)
            patchCurrent((i) => ({ ...i, text: i.text + ev.d }))
          } else if (ev.t === 'tool') {
            setStatus(ev.label)
          } else if (ev.t === 'proposal') {
            // The card goes after what was said so far; anything said after it is a new bubble.
            const after = nextId()
            const prevCurrent = current
            current = after
            setItems((prev) => {
              const at = prev.findIndex((i) => i.id === prevCurrent)
              const copy = [...prev]
              copy.splice(at + 1, 0, { id: nextId(), kind: 'card', card: ev.card }, { id: after, kind: 'assistant', text: '' })
              return copy
            })
          } else if (ev.t === 'notice') {
            setItems((prev) => [...prev, { id: nextId(), kind: 'notice', text: ev.message }])
          } else if (ev.t === 'done') {
            failures.current = 0
            lastActive.current = Date.now()
            if (conversationId.current) store(email, conversationId.current)
          } else if (ev.t === 'error') {
            patchCurrent((i) => (i.text ? i : { ...i, text: ev.message, failed: true }))
            if (ev.fallback) onFallback(ev.message, message)
            else if (ev.retry && ++failures.current >= 2) onFallback(DOWN, message)
            else if (ev.retry) setItems((prev) => [...prev, { id: nextId(), kind: 'notice', text: 'Try again, or file a ticket and it goes straight to the developers.', retry: message }])
          }
        }
      }
    } catch {
      patchCurrent((i) => (i.text ? i : { ...i, text: 'The connection dropped. Try again.', failed: true }))
    } finally {
      answering.current = false
      setBusy(false)
      setStatus(null)
      setItems((prev) => prev.filter((i) => !(i.kind === 'assistant' && !i.text)))
      box.current?.focus({ preventScroll: true })
    }
  }

  const waiting = busy && items.at(-1)?.kind === 'assistant' && !(items.at(-1) as Extract<Item, { kind: 'assistant' }>).text

  return (
    <>
      <div
        ref={scroller}
        aria-live="polite"
        className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-3"
        onClick={(e) => {
          // Links to admin pages in Curtis's answers open here, without losing the chat.
          const a = (e.target as HTMLElement).closest('a')
          const href = a?.getAttribute('href')
          if (a && href?.startsWith('/') && !href.startsWith('//') && !href.includes('\\') && !a.target) {
            e.preventDefault()
            router.push(href)
            onNavigate()
          }
        }}
      >
        {fallback && (
          <div className="rounded-xl border border-adm-gold/40 bg-adm-gold/10 p-3 text-[12.5px] leading-relaxed text-adm-gold-text">
            {fallback}{' '}
            <button type="button" onClick={onRetry} className="font-semibold underline underline-offset-2 hover:no-underline">
              Try Curtis again
            </button>
          </div>
        )}
        {!items.length && !restoring && (
          <div className="space-y-3">
            <div className="flex items-start gap-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={MASCOT_HEAD} alt="" className="mt-0.5 h-7 w-7 shrink-0 rounded-full bg-gradient-to-b from-[#e3f1ff] to-[#9cc8f2]" />
              <div className="adm-glass rounded-2xl rounded-tl-md px-3.5 py-2.5 text-[14px] leading-relaxed text-adm-text">
                Hi {firstName || 'there'}! I’m {MASCOT_NAME}. Ask me how to do something in the back office, have me look something up, or tell me what’s wrong and I’ll file a ticket with you.
              </div>
            </div>
            {!fallback && (
              <div className="flex flex-wrap gap-1.5 pl-9">
                {SUGGESTIONS.map((s) => (
                  <button key={s} type="button" onClick={() => void send(s)} className="rounded-full border border-adm-line bg-adm-input px-3 py-1.5 text-left text-[12.5px] text-adm-text transition hover:border-adm-blue-bright/60 hover:text-adm-ink">
                    {s}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        {restoring && (
          <p className="flex items-center gap-2 text-[12.5px] text-adm-muted">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Bringing back your chat…
          </p>
        )}
        {items.map((item) =>
          item.kind === 'user' ? (
            <div key={item.id} className="flex justify-end">
              <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-adm-blue-bright/15 px-3.5 py-2.5 text-[14px] leading-relaxed text-adm-ink ring-1 ring-inset ring-adm-blue-bright/30">{item.text}</div>
            </div>
          ) : item.kind === 'assistant' ? (
            item.text ? (
              <div key={item.id} className="flex justify-start">
                <div
                  className={twMerge(
                    'max-w-[90%] space-y-2 break-words rounded-2xl rounded-bl-md px-3.5 py-2.5 text-[14px] leading-relaxed [&_a]:text-adm-blue-bright [&_ol]:list-decimal [&_ol]:space-y-1 [&_ol]:pl-5 [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-5',
                    item.failed ? 'bg-red-500/10 text-adm-red ring-1 ring-inset ring-red-400/30' : 'adm-glass text-adm-text',
                  )}
                  dangerouslySetInnerHTML={{ __html: markdownToHtml(item.text) }}
                />
              </div>
            ) : null
          ) : item.kind === 'card' ? (
            <ProposalCard
              key={item.id}
              card={item.card}
              extraBody={() => {
                if (item.card.tool !== 'file_ticket') return {}
                sentWithCard.current = attachments.handles
                return { attachments: attachments.handles, removedAttachments: attachments.removed }
              }}
              hold={item.card.tool === 'file_ticket' && attachments.uploading ? 'Wait for the upload to finish. Then file it.' : null}
              warning={item.card.tool === 'file_ticket' && attachments.failed ? 'A picture or video didn’t upload, so it won’t be attached. Retry or remove it below first.' : null}
              onDecided={(card, message) => {
                setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, card } : i)))
                if (card.status === 'done' && card.tool === 'file_ticket') {
                  attachments.clearFiled(sentWithCard.current)
                  router.refresh()
                }
                if (message && card.status === 'done') setStatus(null)
              }}
            />
          ) : (
            <div key={item.id} className="flex flex-wrap items-center gap-2 rounded-xl bg-adm-ink/[0.04] px-3 py-2 text-[12.5px] text-adm-text">
              <span className="min-w-0 flex-1">{item.text}</span>
              {item.retry && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setItems((prev) => prev.filter((i) => i.id !== item.id))
                    void send(item.retry!)
                  }}
                  className="inline-flex items-center gap-1 font-semibold text-adm-blue-bright hover:underline disabled:opacity-50"
                >
                  <RotateCcw className="h-3 w-3" /> Try again
                </button>
              )}
              <button type="button" onClick={onOpenForm} className="font-semibold text-adm-blue-bright hover:underline">
                File a ticket
              </button>
            </div>
          ),
        )}
        {busy && (waiting || status) && (
          <p className="flex items-center gap-2 px-1 text-[13px] text-adm-muted">
            {status ? <Search className="h-3.5 w-3.5 animate-pulse" /> : <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {status ?? 'Thinking…'}
          </p>
        )}
      </div>

      <form
        className="shrink-0 space-y-2 border-t border-adm-line p-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))]"
        onSubmit={(e) => {
          e.preventDefault()
          void send(input)
        }}
      >
        <AttachmentTray attachments={attachments} pageLabel={pageLabel} dense />
        <div className="flex items-end gap-2">
          <textarea
            ref={box}
            value={input}
            onChange={(e) => {
              lastActive.current = Date.now()
              setInput(e.target.value)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                // While dictating, Enter means "done talking": the words are written in, then they send.
                if (dictation.working) {
                  if (dictation.state === 'listening') dictation.toggle()
                  return
                }
                void send(input)
              }
            }}
            rows={1}
            maxLength={2000}
            disabled={Boolean(fallback)}
            placeholder={fallback ? 'Use “Just file a ticket” above for now.' : 'Ask Curtis anything…'}
            aria-label={`Message ${MASCOT_NAME}`}
            className="max-h-32 min-h-[44px] flex-1 resize-none rounded-xl border border-adm-line bg-adm-input px-3 py-2.5 text-base text-adm-ink placeholder:text-adm-muted focus:border-adm-blue-bright focus:outline-none focus:ring-2 focus:ring-adm-blue-bright/25 disabled:opacity-60 sm:text-[14px]"
          />
          <DictateButton dictation={dictation} disabled={Boolean(fallback)} className="h-[44px] w-[44px] rounded-xl" />
          <button type="submit" disabled={busy || !input.trim() || Boolean(fallback) || dictation.working} aria-label="Send" className="grid h-[44px] w-[44px] shrink-0 place-items-center rounded-xl bg-adm-blue-bright text-white transition hover:brightness-110 disabled:opacity-40">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowUp className="h-4 w-4" />}
          </button>
        </div>
        <DictationNote dictation={dictation} className="px-1" />
        <div className="flex items-center justify-between gap-2 text-[11px] text-adm-faint">
          <span>Curtis only sees what your role allows. AI can make mistakes.</span>
          {items.length > 0 && (
            <button type="button" onClick={newChat} className="inline-flex shrink-0 items-center gap-1 font-medium text-adm-muted hover:text-adm-ink">
              <RotateCcw className="h-3 w-3" /> New chat
            </button>
          )}
        </div>
      </form>
    </>
  )
}
