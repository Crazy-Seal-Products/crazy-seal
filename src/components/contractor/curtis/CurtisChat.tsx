'use client'

import React, { useCallback, useEffect, useRef, useState } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { ArrowUp, Camera, CircleCheck, Loader2, Mic, RotateCcw, Search, Square, X } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import type { ProposalView } from '@/lib/agent/actions'
import { MASCOT_HEAD, MASCOT_NAME } from '@/components/onboarding/mascot'
import { markdownToHtml } from '@/components/assistant/markdown'
import { FRESH_AFTER_MS, readChat, saveChat, sessionStore } from '@/components/curtis/chat-store'
import { useDictation } from '@/components/curtis/useDictation'
import { formatElapsed } from '@/components/curtis/dictation'
import { InfoTip } from '../InfoTip'
import { ASK_PORTAL_CURTIS, OPEN_PORTAL_CURTIS, portalRequestsChanged } from './events'
import { PortalCard } from './PortalCard'
import { usePhotos, type Photos } from './photos'

/**
 * The conversation with Crazy Curtis in the contractor portal, used by the
 * corner panel (PortalCurtis) and by the Crazy Curtis page (the Support page)
 * alike, with the same chat: one Curtis. There's nothing to pick: they just
 * talk, and Curtis works out whether they want an answer, a lookup, a request
 * to the Crazy Seal team or their past requests (the decisions layer and his
 * tools, as in the admin).
 *
 * Under the message box: photos (for a request) and the voice button. When
 * Curtis can't answer (switched off, over a limit, down twice in a row), the
 * same box sends the message straight to the Crazy Seal team instead, photos
 * and all, so nobody is ever stuck.
 */

export interface PortalCurtisStatus {
  /** Curtis answers (the AI is on and set up); otherwise the box sends to the team. */
  available: boolean
  /** Why not, in plain words. */
  message: string | null
}

type Item =
  | { id: string; kind: 'user'; text: string; photos?: number }
  | { id: string; kind: 'assistant'; text: string; failed?: boolean }
  | { id: string; kind: 'card'; card: ProposalView }
  | { id: string; kind: 'notice'; text: string; retry?: string }
  | { id: string; kind: 'sent'; text: string }

type StreamEvent =
  | { t: 'meta'; conversationId: string }
  | { t: 'text'; d: string }
  | { t: 'tool'; name: string; label: string }
  | { t: 'proposal'; card: ProposalView }
  | { t: 'notice'; kind: string; message: string }
  | { t: 'done' }
  | { t: 'error'; message: string; fallback?: boolean; retry?: boolean }

/** A turn can run this long (the chat route's time limit): a question this new with no answer yet is still being answered. */
const STILL_ANSWERING_MS = 130_000

/** Two failed answers in a row: the AI is likely down, and the box sends to the team instead. */
const DOWN = 'Curtis is having trouble answering right now.'

let seq = 0
const nextId = () => `p${Date.now()}-${++seq}`

/** Starter questions that fit the page they're on (the first match wins). */
const PAGE_SUGGESTIONS: [RegExp, string[]][] = [
  [/^\/portal\/orders\//, ['Where’s my last order?', 'Track an order for me', 'Which orders still need a warranty?']],
  [/^\/portal\/warrant/, ['How do I register a warranty?', 'Do any of my warranties need attention?', 'How do I file a claim?']],
  [/^\/portal\/quotes\//, ['How do I make a quote?', 'Which of my quotes run out soon?', 'How do I order from a quote?']],
  [/^\/portal\/(projects|jobs|pipeline)\//, ['What jobs are installing now?', 'Any new website leads?', 'What do the stages mean?']],
  [/^\/portal\/customers\//, ['Find a customer for me', 'How do I add a customer?', 'Who has open projects?']],
  [/^\/portal\/roofs\//, ['Which roofs are due for an inspection?', 'Which roofs are in poor shape?', 'How do I add an inspection?']],
  [/^\/portal\/training\//, ['What’s my next lesson?', 'How far along am I?', 'What will I learn?']],
  [/^\/portal\/(catalog|systems|customer-view)\//, ['What’s my price per gallon?', 'Which products go on an EPDM roof?', 'How much coating does a 30 ft RV need?']],
  [/^\/portal\/(rewards|account)\//, ['How close am I to my next rebate?', 'What do my statuses mean?', 'How do I change my password?']],
  [/^\/portal\/team\//, ['How do I invite someone?', 'What can each role do?']],
  [/^\/portal\/brand\//, ['How do I put my logo on a flyer?', 'How do customers find my page?', 'Can your design team make my page more custom?']],
]
const DEFAULT_SUGGESTIONS = ['What needs my attention today?', 'Where’s my last order?', 'How do I register a warranty?', 'I need help from the Crazy Seal team']

function suggestionsFor(path: string, unread: number): string[] {
  const page = PAGE_SUGGESTIONS.find(([re]) => re.test(path))?.[1] ?? DEFAULT_SUGGESTIONS
  return [...(unread > 0 ? ['Show me the Crazy Seal team’s reply'] : []), ...page].slice(0, 4)
}

/** The training lessons this browser has marked done (the Training page keeps them in localStorage). */
function trainingDone(proUserId: string): string[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(`cs-portal:progress:${proUserId}`) ?? '[]')
    return Array.isArray(parsed) ? parsed.map(String).slice(0, 300) : []
  } catch {
    return []
  }
}

export function CurtisChat({
  mode,
  firstName,
  chatKey,
  proUserId,
  pageLabel,
  status: curtis,
  unread,
  onNavigate,
}: {
  /** The corner panel, or the Crazy Curtis page. */
  mode: 'panel' | 'page'
  firstName: string
  /** Whose chat this tab remembers (an account; a View as is kept apart). */
  chatKey: string
  /** For the training progress this browser keeps. */
  proUserId: string
  pageLabel: string
  status: PortalCurtisStatus
  /** Requests with a reply they haven't read. */
  unread: number
  /** After a link in an answer opened a page (the panel closes on a phone). */
  onNavigate?: () => void
}) {
  const router = useRouter()
  const pathname = usePathname()
  const [items, setItems] = useState<Item[]>([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<string | null>(null)
  const [restoring, setRestoring] = useState(false)
  // The last question's answer was still being written when the chat closed: waiting for it.
  const [catchingUp, setCatchingUp] = useState(false)
  // Set when Curtis can't answer (why): the box sends to the team instead, with this said above it.
  const [fallback, setFallback] = useState<string | null>(curtis.available ? null : curtis.message)
  // The layout's status changes when a page refreshes (Curtis switched back on): follow it.
  const [seenStatus, setSeenStatus] = useState(curtis)
  if (seenStatus.available !== curtis.available || seenStatus.message !== curtis.message) {
    setSeenStatus(curtis)
    setFallback(curtis.available ? null : curtis.message)
  }
  const [photoNote, setPhotoNote] = useState<string | null>(null)
  const photos = usePhotos()
  const dictation = useDictation({ value: input, onChange: setInput, max: 2000, endpoint: '/api/portal/curtis/transcribe/' })
  const stopDictation = dictation.cancel
  const conversationId = useRef<string | null>(null)
  const failures = useRef(0)
  const lastActive = useRef(0)
  const answering = useRef(false)
  const scroller = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const filePicker = useRef<HTMLInputElement>(null)
  // The photo handles a request card's Send took, to take just those off the list once it's sent.
  const sentWithCard = useRef<string[]>([])
  const store = useCallback((id: string | null) => saveChat(sessionStore(), chatKey, id), [chatKey])

  // Back after a reload, or opened again: the chat this tab had, unless it sat unused too long.
  // A question whose answer was still being written when it closed (the answer carries on without
  // it) is waited for: the chat is read again every few seconds until the answer is there.
  const mounted = useRef(false)
  const catchUp = useRef<number | undefined>(undefined)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      window.clearTimeout(catchUp.current)
    }
  }, [])
  useEffect(() => {
    const stored = readChat(sessionStore(), chatKey)
    if (!stored || conversationId.current) return
    conversationId.current = stored.id
    lastActive.current = stored.at
    setRestoring(true)
    let tries = 0
    let shown = -1
    const load = (): Promise<void> =>
      fetch(`/api/portal/curtis/chat/?conversationId=${encodeURIComponent(stored.id)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((data: { messages: { role: 'user' | 'assistant'; content: string; failed: boolean; at: string }[]; cards: ProposalView[] } | null) => {
          if (!mounted.current || answering.current || conversationId.current !== stored.id) return
          if (!data) {
            conversationId.current = null
            store(null)
            setCatchingUp(false)
            return
          }
          const merged = [
            ...data.messages.map((m) => ({ at: m.at, item: (m.role === 'user' ? { id: nextId(), kind: 'user', text: m.content } : { id: nextId(), kind: 'assistant', text: m.content || 'Sorry, that answer didn’t come through.', failed: m.failed }) as Item })),
            ...data.cards.map((c) => ({ at: c.createdAt, item: { id: nextId(), kind: 'card', card: c } as Item })),
          ].sort((a, b) => a.at.localeCompare(b.at))
          if (merged.length !== shown) setItems(merged.map((m) => m.item))
          shown = merged.length
          const last = merged.at(-1)
          const stillAnswering = last?.item.kind === 'user' && Date.now() - Date.parse(last.at) < STILL_ANSWERING_MS && ++tries <= 15
          setCatchingUp(Boolean(stillAnswering))
          if (stillAnswering) catchUp.current = window.setTimeout(() => void load(), 4000)
        })
        .catch(() => setCatchingUp(false))
    void load().finally(() => setRestoring(false))
  }, [chatKey, store])

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' })
  }, [items, status, catchingUp, photos.items.length])

  useEffect(() => {
    // Not on a phone: focusing the box there pops the keyboard up over the chat as it opens.
    if (window.matchMedia('(min-width: 640px) and (min-height: 501px)').matches) box.current?.focus({ preventScroll: true })
  }, [])

  const newChat = () => {
    conversationId.current = null
    failures.current = 0
    lastActive.current = 0
    store(null)
    window.clearTimeout(catchUp.current)
    setCatchingUp(false)
    setItems([])
    setStatus(null)
    box.current?.focus()
  }

  // A chat left open and unused for FRESH_AFTER_MS starts fresh too, but never while an answer is coming.
  useEffect(() => {
    const check = () => {
      if (!lastActive.current || answering.current || Date.now() - lastActive.current < FRESH_AFTER_MS) return
      lastActive.current = 0
      conversationId.current = null
      failures.current = 0
      store(null)
      stopDictation()
      window.clearTimeout(catchUp.current)
      setCatchingUp(false)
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
  }, [store, stopDictation])

  /** Curtis can't answer: the message (and its photos) goes straight to the Crazy Seal team. */
  async function sendToTeam(message: string) {
    answering.current = true
    setBusy(true)
    setInput('')
    const handles = photos.handles
    const id = nextId()
    setItems((prev) => [...prev, { id, kind: 'user', text: message, photos: handles.length }])
    try {
      const res = await fetch('/api/pro/support/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'dealer_support',
          subject: message.split('\n')[0].slice(0, 120),
          body: `${message}\n\nPage: ${window.location.pathname}\nScreen: ${window.innerWidth}×${window.innerHeight}\nSent from Crazy Curtis’s message box while he couldn’t answer.`.slice(0, 4000),
          attachments: handles,
        }),
      })
      const data = (await res.json().catch(() => null)) as { error?: string; number?: number } | null
      if (!res.ok) {
        setItems((prev) => [...prev, { id: nextId(), kind: 'assistant', text: data?.error || 'That didn’t send. Try again.', failed: true }])
        setInput(message)
        return
      }
      photos.clearSent(handles)
      setItems((prev) => [
        ...prev,
        { id: nextId(), kind: 'sent', text: `${data?.number ? `Sent to the Crazy Seal team as request #${data.number}` : 'Sent to the Crazy Seal team'}${handles.length ? `, with ${handles.length} photo${handles.length === 1 ? '' : 's'}` : ''}. They answer by email.` },
      ])
      portalRequestsChanged()
    } catch {
      setItems((prev) => [...prev, { id: nextId(), kind: 'assistant', text: 'The connection dropped. Try again.', failed: true }])
      setInput(message)
    } finally {
      answering.current = false
      setBusy(false)
    }
  }

  async function send(text: string) {
    const message = text.trim()
    // Not while the earlier chat is still coming back: it would land on top of this message.
    if (!message || busy || restoring) return
    dictation.cancel()
    if (fallback) return sendToTeam(message)
    answering.current = true
    window.clearTimeout(catchUp.current)
    setCatchingUp(false)
    lastActive.current = Date.now()
    setBusy(true)
    setStatus(null)
    setInput('')
    let current = nextId()
    setItems((prev) => [...prev, { id: nextId(), kind: 'user', text: message }, { id: current, kind: 'assistant', text: '' }])
    const patchCurrent = (fn: (item: Extract<Item, { kind: 'assistant' }>) => Extract<Item, { kind: 'assistant' }>) =>
      setItems((prev) => prev.map((i) => (i.id === current && i.kind === 'assistant' ? fn(i) : i)))
    const toTeam = (why: string) => {
      setFallback(why)
      setInput(message)
    }

    try {
      const res = await fetch('/api/portal/curtis/chat/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          conversationId: conversationId.current,
          message,
          page: { path: window.location.pathname + window.location.search, label: pageLabel },
          browser: { userAgent: navigator.userAgent, viewport: `${window.innerWidth}×${window.innerHeight}`, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone },
          attachments: photos.handles,
          training: trainingDone(proUserId),
        }),
      })
      if (!res.ok || !res.body) {
        const data = (await res.json().catch(() => ({}))) as { error?: string; fallback?: boolean; restart?: boolean }
        setItems((prev) => prev.filter((i) => i.id !== current))
        if (data.restart) {
          conversationId.current = null
          store(null)
        }
        if (data.fallback) {
          // Their message goes back in the box, to send to the team instead.
          setItems((prev) => {
            const at = prev.findLastIndex((i) => i.kind === 'user' && i.text === message)
            return at < 0 ? prev : [...prev.slice(0, at), ...prev.slice(at + 1)]
          })
          toTeam(data.error ?? 'Curtis can’t answer right now.')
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
            store(ev.conversationId)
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
            if (conversationId.current) store(conversationId.current)
            // He may have shown a reply (which counts as read) or listed requests: the page's list catches up.
            portalRequestsChanged()
          } else if (ev.t === 'error') {
            patchCurrent((i) => (i.text ? i : { ...i, text: ev.message, failed: true }))
            if (ev.fallback) toTeam(ev.message)
            else if (ev.retry && ++failures.current >= 2) toTeam(DOWN)
            else if (ev.retry) setItems((prev) => [...prev, { id: nextId(), kind: 'notice', text: 'Try again in a moment.', retry: message }])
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
    }
  }

  // The Crazy Curtis page's list of requests asks him things ("Show me request #51"); the corner
  // button, on that page, brings the keyboard to this box.
  const sendRef = useRef(send)
  useEffect(() => {
    sendRef.current = send
  })
  useEffect(() => {
    if (mode !== 'page') return
    const onAsk = (e: Event) => {
      const text = (e as CustomEvent<string>).detail
      if (typeof text === 'string' && text.trim()) void sendRef.current(text)
    }
    const onOpen = () => box.current?.focus()
    window.addEventListener(ASK_PORTAL_CURTIS, onAsk)
    window.addEventListener(OPEN_PORTAL_CURTIS, onOpen)
    return () => {
      window.removeEventListener(ASK_PORTAL_CURTIS, onAsk)
      window.removeEventListener(OPEN_PORTAL_CURTIS, onOpen)
    }
  }, [mode])

  const waiting = busy && items.at(-1)?.kind === 'assistant' && !(items.at(-1) as Extract<Item, { kind: 'assistant' }>).text
  const suggestions = suggestionsFor(pathname, unread)
  const sendable = Boolean(input.trim()) && !busy && !restoring && !dictation.working

  return (
    <>
      <div
        ref={scroller}
        aria-live="polite"
        className={twMerge('min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain', mode === 'page' ? 'px-4 py-5 sm:px-6' : 'px-3 py-3')}
        onClick={(e) => {
          // Links to portal pages in Curtis's answers open here, without losing the chat.
          const a = (e.target as HTMLElement).closest('a')
          const href = a?.getAttribute('href')
          if (a && href?.startsWith('/') && !href.startsWith('//') && !href.includes('\\') && !a.target) {
            if (!e.defaultPrevented) {
              e.preventDefault()
              router.push(href)
            }
            onNavigate?.()
          }
        }}
      >
        {!items.length && !restoring && (
          <div className={twMerge('space-y-3', mode === 'page' && 'mx-auto max-w-2xl pt-2')}>
            <div className="flex items-start gap-2.5">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={MASCOT_HEAD} alt="" className="mt-0.5 h-8 w-8 shrink-0 rounded-full bg-gradient-to-b from-[#e3f1ff] to-[#9cc8f2]" />
              <div className="rounded-2xl rounded-tl-md bg-white/[0.06] px-4 py-3 text-[15px] leading-relaxed ring-1 ring-inset ring-white/10">
                Hi {firstName || 'there'}! I’m {MASCOT_NAME}. Ask me anything about the portal, your orders, warranties, quotes, jobs or roofs, or Crazy Seal products. Need the Crazy Seal team? Tell me and I’ll send it for you, photos and all.
              </div>
            </div>
            {!fallback && (
              <div className="flex flex-wrap gap-2 pl-10">
                {suggestions.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => void send(s)}
                    className="rounded-full border border-white/15 bg-white/[0.04] px-3.5 py-2 text-left text-[13.5px] font-medium transition hover:border-[var(--p-primary,#5BA411)] hover:bg-white/[0.08]"
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        {restoring && (
          <p className="flex items-center gap-2 text-[13px] text-[var(--p-muted,#9DA3AB)]">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Bringing back your chat…
          </p>
        )}
        <div className={twMerge('space-y-3', mode === 'page' && 'mx-auto max-w-2xl')}>
          {items.map((item) =>
            item.kind === 'user' ? (
              <div key={item.id} className="flex justify-end">
                <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-[color-mix(in_oklab,var(--p-primary,#5BA411)_20%,transparent)] px-3.5 py-2.5 text-[15px] leading-relaxed ring-1 ring-inset ring-[color-mix(in_oklab,var(--p-primary,#5BA411)_40%,transparent)]">
                  {item.text}
                  {item.photos ? <span className="mt-1 block text-[12px] text-[var(--p-muted,#9DA3AB)]">+ {item.photos} photo{item.photos === 1 ? '' : 's'}</span> : null}
                </div>
              </div>
            ) : item.kind === 'assistant' ? (
              item.text ? (
                <div key={item.id} className="flex items-start justify-start gap-2">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={MASCOT_HEAD} alt="" className="mt-0.5 hidden h-7 w-7 shrink-0 rounded-full bg-gradient-to-b from-[#e3f1ff] to-[#9cc8f2] sm:block" />
                  <div
                    className={twMerge(
                      'max-w-[90%] space-y-2 break-words rounded-2xl rounded-tl-md px-3.5 py-2.5 text-[15px] leading-relaxed [&_a]:font-semibold [&_a]:text-[var(--p-kicker,#8FD63A)] [&_a]:underline [&_a]:underline-offset-2 [&_ol]:list-decimal [&_ol]:space-y-1 [&_ol]:pl-5 [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-5',
                      item.failed ? 'bg-red-500/10 text-red-200 ring-1 ring-inset ring-red-400/30' : 'bg-white/[0.06] ring-1 ring-inset ring-white/10',
                    )}
                    dangerouslySetInnerHTML={{ __html: markdownToHtml(item.text) }}
                  />
                </div>
              ) : null
            ) : item.kind === 'card' ? (
              <PortalCard
                key={item.id}
                card={item.card}
                extraEdits={() => {
                  if (item.card.tool !== 'open_support_request') return {}
                  sentWithCard.current = photos.handles
                  return { attachments: photos.handles, removedAttachments: photos.removed }
                }}
                hold={item.card.tool === 'open_support_request' && photos.uploading ? 'Wait for your photos to finish uploading. Then send it.' : null}
                warning={item.card.tool === 'open_support_request' && photos.failed ? 'A photo didn’t upload, so it won’t go. Try it again or take it out below first.' : null}
                onDecided={(card) => {
                  setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, card } : i)))
                  if (card.status === 'done' && card.tool === 'open_support_request') photos.clearSent(sentWithCard.current)
                }}
              />
            ) : item.kind === 'sent' ? (
              <p key={item.id} role="status" className="flex items-start gap-2 rounded-2xl bg-emerald-400/10 px-3.5 py-2.5 text-[14px] text-emerald-300 ring-1 ring-inset ring-emerald-300/30">
                <CircleCheck className="mt-0.5 h-4 w-4 shrink-0" />
                {item.text}
              </p>
            ) : (
              <div key={item.id} className="flex flex-wrap items-center gap-2 rounded-2xl bg-white/[0.05] px-3.5 py-2 text-[13.5px]">
                <span className="min-w-0 flex-1">{item.text}</span>
                {item.retry && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setItems((prev) => prev.filter((i) => i.id !== item.id))
                      void send(item.retry!)
                    }}
                    className="inline-flex items-center gap-1 font-semibold text-[var(--p-kicker,#8FD63A)] hover:underline disabled:opacity-50"
                  >
                    <RotateCcw className="h-3 w-3" /> Try again
                  </button>
                )}
              </div>
            ),
          )}
          {catchingUp && !busy && (
            <p className="flex items-center gap-2 px-1 text-[13px] text-[var(--p-muted,#9DA3AB)]">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Curtis is still working on your last question…
            </p>
          )}
          {busy && !fallback && (waiting || status) && (
            <p className="flex items-center gap-2 px-1 text-[13px] text-[var(--p-muted,#9DA3AB)]">
              {status ? <Search className="h-3.5 w-3.5 animate-pulse" /> : <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {status ?? 'Thinking…'}
            </p>
          )}
        </div>
      </div>

      <form
        className={twMerge('shrink-0 border-t border-white/10 pb-[max(0.625rem,env(safe-area-inset-bottom))]', mode === 'page' ? 'px-3 pt-3 sm:px-5' : 'px-2.5 pt-2.5')}
        onSubmit={(e) => {
          e.preventDefault()
          void send(input)
        }}
      >
        <div className={twMerge('space-y-2', mode === 'page' && 'mx-auto max-w-2xl')}>
          {/* The server's message (curtisStatus, checkBeforeTurn, the chat route) says only why; this says, once, where their message goes. */}
          {fallback && (
            <div className="rounded-2xl bg-amber-300/10 px-3.5 py-2.5 text-[13px] leading-relaxed text-amber-200 ring-1 ring-inset ring-amber-300/35">
              {fallback} <strong className="font-semibold">Type what you need below and it goes straight to the Crazy Seal team.</strong>{' '}
              <button type="button" onClick={() => setFallback(null)} className="font-semibold underline underline-offset-2 hover:no-underline">
                Try Curtis again
              </button>
            </div>
          )}
          <PhotoStrip photos={photos} />
          {photoNote && <p className="text-[12px] text-amber-200">{photoNote}</p>}
          <div className="flex items-end gap-1.5 rounded-2xl border border-white/15 bg-black/20 p-1.5 focus-within:border-[var(--p-primary,#5BA411)] focus-within:ring-4 focus-within:ring-[color-mix(in_oklab,var(--p-primary,#5BA411)_18%,transparent)]">
            <input
              ref={filePicker}
              type="file"
              accept="image/*,video/*"
              multiple
              hidden
              onChange={(e) => {
                const list = e.target.files
                if (list?.length) void photos.add(list).then(setPhotoNote)
                e.target.value = ''
              }}
            />
            <button
              type="button"
              onClick={() => filePicker.current?.click()}
              disabled={photos.full}
              aria-label="Add a photo"
              title="Add a photo"
              className="grid h-11 w-11 shrink-0 place-items-center rounded-xl text-[var(--p-muted,#9DA3AB)] transition hover:bg-white/10 hover:text-[var(--p-ink,#fff)] disabled:opacity-40"
            >
              <Camera className="h-5 w-5" />
            </button>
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
                  // While talking, Enter means "done": the words are written in, then they can send.
                  if (dictation.working) {
                    if (dictation.state === 'listening') dictation.toggle()
                    return
                  }
                  void send(input)
                }
              }}
              rows={1}
              maxLength={2000}
              // Short enough to stay on one line beside the three buttons on the narrowest phone.
              placeholder={fallback ? 'Write to the team…' : dictation.state === 'listening' ? 'Listening…' : 'Ask Curtis…'}
              aria-label={fallback ? 'Message to the Crazy Seal team' : `Message ${MASCOT_NAME}`}
              // The box around it shows the focus ring (focus-within); the site's own outline would draw a second one.
              style={{ outline: 'none' }}
              className="max-h-36 min-h-[44px] min-w-0 flex-1 resize-none bg-transparent px-1.5 py-2.5 text-base text-[var(--p-ink,#F5F1EC)] outline-none placeholder:text-white/40 sm:text-[15px]"
            />
            {dictation.supported && (
              <button
                type="button"
                onClick={dictation.toggle}
                disabled={dictation.state === 'writing'}
                aria-pressed={dictation.state === 'listening'}
                aria-label={dictation.state === 'listening' ? 'Stop and write it down' : 'Talk instead of typing'}
                title={dictation.state === 'listening' ? 'Stop and write it down' : 'Talk instead of typing'}
                className={twMerge(
                  'relative grid h-11 w-11 shrink-0 place-items-center rounded-xl transition disabled:opacity-40',
                  dictation.state === 'listening' ? 'bg-red-500/15 text-red-300' : 'text-[var(--p-muted,#9DA3AB)] hover:bg-white/10 hover:text-[var(--p-ink,#fff)]',
                )}
              >
                {dictation.state === 'listening' && <span aria-hidden className="absolute inset-2 animate-ping rounded-full bg-red-500/20 motion-reduce:hidden" />}
                {dictation.state === 'listening' ? (
                  <Square className="relative h-4 w-4 fill-current" />
                ) : dictation.state === 'idle' ? (
                  <Mic className="relative h-5 w-5" />
                ) : (
                  <Loader2 className="relative h-5 w-5 animate-spin" />
                )}
              </button>
            )}
            <button
              type="submit"
              disabled={!sendable}
              aria-label={fallback ? 'Send to the Crazy Seal team' : 'Send'}
              className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[var(--p-primary,#5BA411)] bg-[image:var(--p-primary-grad)] text-[var(--p-primary-ink,#fff)] shadow-[var(--p-glow)] transition hover:brightness-110 disabled:opacity-40"
            >
              {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <ArrowUp className="h-5 w-5" />}
            </button>
          </div>
          {(dictation.state !== 'idle' || dictation.error) && (
            <p role="status" className={twMerge('px-1 text-[12px]', dictation.error && dictation.state === 'idle' ? 'text-red-300' : 'text-[var(--p-muted,#9DA3AB)]')}>
              {dictation.state === 'starting'
                ? 'Opening the microphone… Allow it if your phone asks.'
                : dictation.state === 'listening'
                  ? `Listening ${formatElapsed(dictation.elapsedMs)}. Tap ■ when you’re done.`
                  : dictation.state === 'writing'
                    ? 'Writing down what you said…'
                    : dictation.error}
            </p>
          )}
          <div className="flex items-center justify-between gap-2 px-1 text-[11.5px] text-[var(--p-muted,#9DA3AB)]">
            <span className="flex items-center gap-1">
              Curtis only sees what your role can see. AI can make mistakes.
              <InfoTip
                label="the message box"
                size="xs"
                className="-my-1.5"
                help={{
                  what: 'Type your question here, or talk, and press the green arrow.',
                  points: [
                    'The camera button adds photos or a short video. They go with a request to the Crazy Seal team, so we can see the problem.',
                    'The microphone lets you talk instead of typing. Tap it, talk, then tap ■. Your words are written into the box, and nothing is sent until you press the arrow. The recording isn’t kept.',
                    'Ask anything: how to do something here, where an order is, what a warranty status means, or to send something to the team.',
                    `A chat you haven’t used for ${FRESH_AFTER_MS / 3_600_000} hours starts fresh. Your requests stay with the team, and Curtis can show them any time.`,
                  ],
                }}
              />
            </span>
            {items.length > 0 && (
              <button type="button" onClick={newChat} className="inline-flex shrink-0 items-center gap-1 font-semibold hover:text-[var(--p-ink,#fff)]">
                <RotateCcw className="h-3 w-3" /> New chat
              </button>
            )}
          </div>
        </div>
      </form>
    </>
  )
}

/** The photos waiting to go with a request: a thumbnail each, with its progress, and × to take it out. */
function PhotoStrip({ photos }: { photos: Photos }) {
  if (!photos.items.length) return null
  return (
    <ul className="flex flex-wrap gap-2" aria-label="Photos to send">
      {photos.items.map((p) => (
        <li key={p.id} className="relative">
          <div className={twMerge('h-16 w-16 overflow-hidden rounded-xl ring-1 ring-inset', p.status === 'error' ? 'ring-red-400/60' : 'ring-white/15')}>
            {p.kind === 'video' ? (
              <video src={p.previewUrl} muted playsInline className="h-full w-full object-cover" />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={p.previewUrl} alt={p.name} className="h-full w-full object-cover" />
            )}
            {p.status === 'uploading' && (
              <span className="absolute inset-0 grid place-items-center rounded-xl bg-black/55 text-[12px] font-bold text-[#fff]">{p.progress}%</span>
            )}
            {p.status === 'error' && (
              <button type="button" onClick={() => photos.retry(p.id)} title={p.error} className="absolute inset-0 grid place-items-center rounded-xl bg-red-950/70 text-[11px] font-bold text-[#fff]">
                Retry
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => photos.remove(p.id)}
            aria-label={`Take out ${p.name}`}
            className="absolute -right-1.5 -top-1.5 grid h-6 w-6 place-items-center rounded-full bg-[#0b2240] text-[#fff] ring-2 ring-[var(--p-raised,#13253d)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </li>
      ))}
      {photos.items.find((p) => p.status === 'error')?.error && <li className="basis-full text-[12px] text-red-300">{photos.items.find((p) => p.status === 'error')!.error}</li>}
    </ul>
  )
}
