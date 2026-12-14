'use client'

import React, { useCallback, useContext, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowUp, AudioLines, FileText, ImageIcon, Loader2, Mic, Paperclip, RotateCcw, Square, TicketPlus, X } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import type { ProposalView } from '@/lib/agent/actions'
import type { AdminSection } from '@/lib/portal/admin/sections'
import { RECORD_SECTIONS, boardContext, canViewWork, changePanels, putOnBoard, type PanelChange, type WorkItem } from '@/lib/agent/live/work'
import { VOICE_RECENT, type RecentLine, type VoiceTurn } from '@/lib/agent/live/voice'
import { LIVE_NAME } from '@/lib/agent/live/config'
import { MASCOT_HEAD } from '@/components/onboarding/mascot'
import { markdownToHtml } from '@/components/assistant/markdown'
import { InfoTip } from '@/components/portal/admin/InfoTip'
import { BUTTON } from '@/components/portal/admin/styles'
import { sessionStore } from '../chat-store'
import { ProposalCard } from '../ProposalCard'
import { TicketForm } from '../TicketForm'
import { useCurtisTray } from '../tray-context'
import { uploadAttachment, UploadRefused } from '../upload'
import { DictateButton, DictationNote, useDictation } from '../useDictation'
import { useLiveDictation } from '../useLiveDictation'
import { readLive, saveLive } from './live-store'
import { useCurtisVoice } from './useCurtisVoice'
import { canTalkLive, HandOffFailed, type VoiceHandOff } from './voice-client'
import { VoiceBar } from './VoiceBar'
import { takeTalkRequest } from './TalkToCurtis'
import { LivePanels } from './LivePanels'
import { panelTitle, WorkBoard } from './WorkBoard'

/**
 * Curtis Live's page (docs/agents/architecture.md, sections 7b and 7c): talk
 * (or type) on the left, and watch the work happen on the right. Talk is a
 * live voice conversation (GPT-Live, ./voice-client.ts): he answers out loud,
 * and each time he hands work off, what was said goes to his back office (the
 * same agent typing uses) and he says what it did. Where that can't run (off,
 * today's minutes used, no AudioWorklet), Talk falls back to hands-free words:
 * each thing the person finishes saying goes to him as a message, and he
 * answers in short text. Pictures and PDFs can go with a message. Cards
 * (sending a quote or filing a ticket) wait for the person's yes.
 */

type Item =
  | { id: number; kind: 'user'; text: string; files?: string[] }
  | { id: number; kind: 'assistant'; text: string; failed?: boolean }
  | { id: number; kind: 'card'; card: ProposalView }
  | { id: number; kind: 'notice'; text: string; retry?: string }
  /** Live captions of the voice conversation: what was said out loud, by whom. */
  | { id: number; kind: 'spoken'; speaker: VoiceTurn['speaker']; turnId: string; text: string }

type StreamEvent =
  | { t: 'meta'; conversationId: string }
  | { t: 'text'; d: string }
  | { t: 'tool'; name: string; label: string }
  | { t: 'proposal'; card: ProposalView }
  | { t: 'work'; item: WorkItem }
  | { t: 'panel'; change: PanelChange }
  | { t: 'notice'; kind: string; message: string }
  | { t: 'done'; messageId: string | null }
  | { t: 'error'; message: string; fallback?: boolean; retry?: boolean }

interface PendingFile {
  key: number
  name: string
  kind: 'image' | 'pdf'
  progress: number
  handle: string | null
  error: string | null
}

let counter = 0
const nextId = () => ++counter

/**
 * How a message went: his answer, or what went wrong. `keepWords` (by voice): nothing reached the
 * server and it may pass, so the words can go again.
 */
interface TurnResult {
  ok: boolean
  text: string
  keepWords?: boolean
}

export const LIVE_STARTERS: Record<string, string> = {
  quote: 'I want to build a quote.',
  log: 'I want to log a call.',
  lead: 'Someone new called in. Add them as a lead.',
  followups: 'What are my follow-ups?',
  customer: 'Show me customers.',
  warranty: 'Show me warranties.',
  project: 'Show me projects.',
  ticket: 'I want to file a support ticket.',
}

const SUGGESTIONS: { key: keyof typeof LIVE_STARTERS; label: string }[] = [
  { key: 'quote', label: 'Build a quote' },
  { key: 'log', label: 'Log a call' },
  { key: 'lead', label: 'Add a new lead' },
  { key: 'followups', label: 'My follow-ups' },
  { key: 'customer', label: 'Find a customer' },
  { key: 'warranty', label: 'Find a warranty' },
  { key: 'project', label: 'Find a project' },
  { key: 'ticket', label: 'File a support ticket' },
]

const ACCEPT = 'image/png,image/jpeg,image/webp,application/pdf'

export function CurtisLive({
  email,
  firstName,
  page,
  onLive,
  onCallChange,
  unavailable,
  sections,
}: {
  email: string
  firstName: string
  page: { path: string; label: string }
  onLive: boolean
  onCallChange: (active: boolean) => void
  unavailable: string | null
  sections: AdminSection[]
}) {
  const router = useRouter()
  const panels = useContext(LivePanels)
  // A streamed result might arrive after the person navigated.
  const workspace = useRef({ page, panels, onLive })
  workspace.current = { page, panels, onLive }
  const changeSidePanel = (panel: 'sidebar' | 'activity', open: boolean) => workspace.current.panels.change(panel, open)
  const starters: Record<string, boolean> = {
    quote: sections.includes('quotes'),
    lead: sections.includes('leads'),
    log: true,
    followups: true,
    customer: sections.includes('customers'),
    warranty: sections.includes('warranties'),
    project: sections.includes('projects'),
    ticket: true,
  }
  const [items, setItems] = useState<Item[]>([])
  const [formOpen, setFormOpen] = useState(Boolean(unavailable))
  const [ticketResult, setTicketResult] = useState<ProposalView | null>(null)
  const showTicketResult = (card: ProposalView) => {
    if (card.tool === 'file_ticket') setTicketResult(card.status === 'done' || card.status === 'failed' ? card : null)
  }
  const ticket = items.findLast((i) => i.kind === 'card' && i.card.tool === 'file_ticket' && i.card.status === 'proposed')
  const [work, setWork] = useState<WorkItem[]>([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<string | null>(null)
  const [files, setFiles] = useState<PendingFile[]>([])
  // The files as of now (a hand-off can wait for Curtis to be free; it must not send ones already sent).
  const filesRef = useRef<PendingFile[]>([])
  filesRef.current = files
  const board = useRef<HTMLElement>(null)
  const [restoring, setRestoring] = useState(false)
  // Curtis's latest finished answer, read out by screen readers (the conversation itself isn't a live region).
  const [announce, setAnnounce] = useState('')
  const conversationId = useRef<string | null>(null)
  const workRef = useRef<WorkItem[]>([])
  const busyRef = useRef(false)
  // What they said while Curtis was working (or a file was uploading): sent together when he's done.
  const queue = useRef<string[]>([])
  const uploadingRef = useRef(false)
  // The cards already in the chat, so a card shown again (a spoken yes confirmed it) replaces its old self.
  const cardIds = useRef<Set<string>>(new Set())
  // When each card first appeared on this screen: by voice, a yes counts only for a card shown before the words began.
  const cardShownAt = useRef<Map<string, number>>(new Map())
  // A card received while browsing isn't visible until they return. A yes spoken
  // before that point or while the board is hidden must never confirm it.
  useEffect(() => {
    const shown = cardShownAt.current
    if (!onLive || formOpen) {
      shown.clear()
      return
    }
    for (const item of items) {
      if (item.kind === 'card' && item.card.status === 'proposed' && !shown.has(item.card.id)) shown.set(item.card.id, Date.now())
    }
  }, [onLive, formOpen, items])
  const scroller = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const sendRef = useRef<(text: string) => Promise<TurnResult>>(async () => ({ ok: true, text: '' }))

  const setBoard = useCallback(
    (next: WorkItem[]) => {
      workRef.current = next
      setWork(next)
      saveLive(sessionStore(), email, { id: conversationId.current, work: next })
    },
    [email],
  )
  const revealWork = () => {
    if (!workspace.current.onLive) return
    // Dismiss any overlay hiding the requested work. Docked panels can stay open.
    if (!window.matchMedia('(min-width: 64rem)').matches) changeSidePanel('sidebar', false)
    if (!window.matchMedia('(min-width: 1440px)').matches) changeSidePanel('activity', false)
  }
  const putWork = useCallback(
    (item: WorkItem) => {
      setBoard(putOnBoard(workRef.current, item))
    },
    [setBoard],
  )
  const applyPanel = (change: PanelChange) => {
    if (change.panel === 'navigate') return router.push(change.href)
    if (change.panel !== 'work') return changeSidePanel(change.panel, change.open)
    if (change.open) revealWork()
    setBoard(changePanels(workRef.current, change))
  }
  const focusWorkspace = () => {
    changeSidePanel('sidebar', false)
    changeSidePanel('activity', false)
  }

  // Hands-free: each finished thought goes to Curtis, or waits while he's working.
  const live = useLiveDictation({
    mode: 'handsfree',
    onUtterance: (said) => {
      const words = said.trim()
      if (!words) return
      if (busyRef.current || uploadingRef.current) queue.current.push(words)
      else void sendRef.current(words)
    },
  })
  // Typing's own microphone (record, then written in): for browsers without live dictation, or when it fails.
  const dictation = useDictation({ value: input, onChange: setInput, max: 2000 })
  const liveFailed = live.failure === 'live'
  const listening = live.state === 'listening' || live.state === 'starting' || live.state === 'finishing'

  // Talking out loud. Each hand-off from his voice is a message to his back office; captions go in the chat.
  const handOffRef = useRef<(h: VoiceHandOff) => Promise<string>>(async () => '')
  const voice = useCurtisVoice({
    onHandOff: (h) => handOffRef.current(h),
    onTurn: (turn) =>
      setItems((prev) => {
        const at = prev.findIndex((i) => i.kind === 'spoken' && i.turnId === turn.id)
        if (at < 0) return [...prev, { id: nextId(), kind: 'spoken', speaker: turn.speaker, turnId: turn.id, text: turn.text }]
        const copy = [...prev]
        copy[at] = { ...(copy[at] as Extract<Item, { kind: 'spoken' }>), text: turn.text }
        return copy
      }),
    board: () => boardContext(workRef.current),
    // What was said and typed so far, so tapping Talk again picks up where it left off.
    recent: () =>
      items.flatMap((i): RecentLine[] =>
        i.kind === 'user' ? [{ who: 'rep', text: i.text }] : i.kind === 'spoken' ? [{ who: i.speaker === 'rep' ? 'rep' : 'curtis', text: i.text }] : i.kind === 'assistant' && !i.failed && i.text ? [{ who: 'curtis', text: i.text }] : [],
      ).slice(-VOICE_RECENT.lines),
  })
  // Refused for a reason trying again won't fix (switched off, today's minutes used), or failing to connect: Talk falls back to live words.
  const voiceUsable = voice.usable
  const talking = voice.active
  useEffect(() => { onCallChange(talking || listening) }, [talking, listening, onCallChange])
  // Waiting for Curtis to be free (a typed message still being answered) before a hand-off goes.
  const idleWaiters = useRef<(() => void)[]>([])
  const whenIdle = async () => {
    while (busyRef.current || uploadingRef.current) await new Promise<void>((r) => idleWaiters.current.push(r))
  }

  // Back after a reload: the conversation and the board this tab had (live-store.ts). Read after the
  // first render (the server has no sessionStorage), in a task of its own.
  // Once: development's double mount would otherwise bring the conversation back twice.
  const restored = useRef(false)
  useEffect(() => {
    if (restored.current) return
    restored.current = true
    queueMicrotask(restore)
    // Only on first load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function restore() {
    const stored = readLive(sessionStore(), email)
    if (stored) {
      workRef.current = stored.work.filter((w) => canViewWork(w, sections))
      setWork(workRef.current)
      if (stored.id) {
        conversationId.current = stored.id
        setRestoring(true)
        fetch(`/api/admin/curtis/live/?conversationId=${encodeURIComponent(stored.id)}`)
          // Gone (404): start a new one. Any other failure keeps the conversation (the next message carries on in it).
          .then((r) => (r.ok ? r.json() : r.status === 404 ? null : undefined))
          .then((data: { messages: { role: 'user' | 'assistant'; content: string; failed: boolean; at: string }[]; cards: ProposalView[] } | null | undefined) => {
            if (data === undefined) return
            if (!data) {
              conversationId.current = null
              return
            }
            const merged = [
              ...data.messages.map((m) => ({ at: m.at, item: (m.role === 'user' ? { id: nextId(), kind: 'user', text: m.content } : { id: nextId(), kind: 'assistant', text: m.content || 'Sorry, that answer didn’t come through.', failed: m.failed }) as Item })),
              ...data.cards.map((c) => ({ at: c.createdAt, item: { id: nextId(), kind: 'card', card: c } as Item })),
            ].sort((a, b) => a.at.localeCompare(b.at))
            for (const c of data.cards) cardIds.current.add(c.id)
            // Anything sent while this loaded stays after what came back.
            setItems((prev) => [...merged.map((m) => m.item), ...prev])
          })
          .catch(() => undefined)
          .finally(() => setRestoring(false))
      }
    }
  }

  // Only the Dashboard's Talk gesture starts voice. Never rewrite history on
  // entry: a late replace would take someone who just pressed Back to Live again.
  const startVoice = voice.start
  useEffect(() => {
    if (!onLive) return
    let cancelled = false
    queueMicrotask(() => {
      if (cancelled || !workspace.current.onLive || !takeTalkRequest()) return
      if (window.location.pathname.replace(/\/$/, '') !== '/portal/admin/live') return
      if (!talking && !listening && !unavailable && canTalkLive(window)) startVoice()
    })
    return () => { cancelled = true }
  }, [onLive, startVoice, talking, listening, unavailable])

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' })
  }, [items, status, live.text])

  const newConversation = () => {
    const unsaved = workRef.current.some((w) => w.kind === 'quote' && w.status === 'draft' && (w.draft.buyer.name || w.draft.roof.application))
    if (unsaved && !window.confirm('Start a new conversation? The quote being built isn’t saved, and it will be cleared from this page.')) return
    voice.end('new_conversation')
    live.cancel()
    dictation.cancel()
    queue.current = []
    conversationId.current = null
    cardIds.current = new Set()
    cardShownAt.current = new Map()
    setItems([])
    setFormOpen(false)
    setTicketResult(null)
    setInput('')
    setFiles([])
    setStatus(null)
    setBoard([])
    saveLive(sessionStore(), email, null)
    focusWorkspace()
  }

  async function addFiles(list: FileList | null) {
    if (!list) return
    for (const file of Array.from(list).slice(0, 6)) {
      const kind: PendingFile['kind'] = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf') ? 'pdf' : 'image'
      const key = nextId()
      setFiles((prev) => [...prev, { key, name: file.name, kind, progress: 0, handle: null, error: null }])
      const patch = (p: Partial<PendingFile>) => setFiles((prev) => prev.map((f) => (f.key === key ? { ...f, ...p } : f)))
      try {
        const up = await uploadAttachment(file, { kind: kind === 'pdf' ? 'document' : 'screenshot', source: 'file', fileName: file.name }, (pct) => patch({ progress: pct }))
        patch({ handle: up.handle, progress: 100 })
      } catch (err) {
        patch({ error: err instanceof UploadRefused ? err.message : 'It didn’t upload. Remove it and try again.' })
      }
    }
  }

  /**
   * Sends a message: what was typed (fromBox: the box is cleared), said hands-free (the box is left
   * alone), or handed off by his voice (voice: no bubbles, the captions show what was said and he
   * says the answer; cards and the board still show). Resolves with his answer.
   */
  async function send(text: string, opts: { fromBox?: boolean; voice?: { said: string[]; cardsSeen: string[] }; signal?: AbortSignal } = {}): Promise<TurnResult> {
    const typed = text.trim()
    if (opts.voice) await whenIdle()
    // The hand-off gave up while this waited: don't start the work now.
    if (opts.signal?.aborted) return { ok: false, text: 'It took too long to start.', keepWords: true }
    const ready = filesRef.current.filter((f) => f.handle)
    if (!typed && !ready.length) return { ok: true, text: '' }
    // Busy, or a file still uploading: what was said waits and goes next (typed text stays in the box).
    if (busyRef.current || uploadingRef.current) {
      if (!opts.fromBox && typed) queue.current.push(typed)
      return { ok: true, text: '' }
    }
    busyRef.current = true
    setBusy(true)
    setStatus(null)
    if (opts.fromBox) setInput('')
    setFiles([])
    let answer = ''
    let failure: string | null = null
    // The server took the message (its first event): from here a retry could do the work twice.
    let reached = false
    let retryable = false
    let current = nextId()
    const shown = !opts.voice
    if (shown) setItems((prev) => [...prev, { id: nextId(), kind: 'user', text: typed || 'Here you go.', files: ready.map((f) => f.name) }, { id: current, kind: 'assistant', text: '' }])
    else if (ready.length) setItems((prev) => [...prev, { id: nextId(), kind: 'notice', text: `Sent with what you said: ${ready.map((f) => f.name).join(', ')}` }])
    const patchCurrent = (fn: (i: Extract<Item, { kind: 'assistant' }>) => Extract<Item, { kind: 'assistant' }>) =>
      setItems((prev) => prev.map((i) => (i.id === current && i.kind === 'assistant' ? fn(i) : i)))
    try {
      const { page, panels, onLive } = workspace.current
      if (opts.voice && (!onLive || formOpen)) opts.voice.cardsSeen = []
      const ticketReview = onLive && !formOpen && ticket?.kind === 'card'
        ? { id: ticket.card.id, ...Object.fromEntries(ticket.card.fields.map((f) => [f.name, f.value])) }
        : undefined
      const sidebar = window.matchMedia('(min-width: 64rem)').matches
        ? panels.desktopNav ?? window.matchMedia('(min-width: 80rem)').matches
        : panels.sidebar
      const activity = window.matchMedia('(min-width: 1440px)').matches ? panels.desktopRail : panels.activity
      const res = await fetch('/api/admin/curtis/live/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          conversationId: conversationId.current,
          message: typed,
          work: boardContext(workRef.current),
          sidebar, activity,
          files: ready.map((f) => f.handle),
          ticketReview,
          page,
          browser: { userAgent: navigator.userAgent, viewport: `${window.innerWidth}×${window.innerHeight}`, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone },
          ...(opts.voice ? { voice: opts.voice } : {}),
        }),
        // A turn the server never finishes mustn't hold the page (or a paid voice call) forever.
        signal: opts.signal ? AbortSignal.any([opts.signal, AbortSignal.timeout(130_000)]) : AbortSignal.timeout(130_000),
      })
      if (!res.ok || !res.body) {
        const data = (await res.json().catch(() => ({}))) as { error?: string; restart?: boolean }
        setItems((prev) => prev.filter((i) => i.id !== current))
        if (data.restart) conversationId.current = null
        failure = data.error ?? 'Something went wrong. Try again.'
        setItems((prev) => [...prev, { id: nextId(), kind: 'assistant', text: failure!, failed: true }])
        // Busy, the server's trouble, or a conversation to start again: it may pass. A refusal won't.
        return { ok: false, text: failure, keepWords: res.status === 429 || res.status >= 500 || Boolean(data.restart) }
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
            reached = true
            conversationId.current = ev.conversationId
            saveLive(sessionStore(), email, { id: ev.conversationId, work: workRef.current })
          } else if (ev.t === 'text') {
            setStatus(null)
            answer += ev.d
            patchCurrent((i) => ({ ...i, text: i.text + ev.d }))
          } else if (ev.t === 'tool') {
            setStatus(ev.label)
          } else if (ev.t === 'work') {
            revealWork()
            putWork(ev.item)
          } else if (ev.t === 'panel') {
            applyPanel(ev.change)
          } else if (ev.t === 'proposal') {
            if (ev.card.status === 'proposed') {
              setFormOpen(false)
              revealWork()
            }
            showTicketResult(ev.card)
            // A card already in the chat (a spoken yes confirmed it, or a newer one replaced it) is updated
            // where it is; a new one goes after what was said so far, and anything said after it is a new bubble.
            if (cardIds.current.has(ev.card.id)) {
              setItems((prev) => prev.map((i) => (i.kind === 'card' && i.card.id === ev.card.id ? { ...i, card: ev.card } : i)))
            } else if (!shown) {
              // By voice: the card goes at the end of the conversation, under what was just said.
              cardIds.current.add(ev.card.id)
              setItems((prev) => [...prev, { id: nextId(), kind: 'card', card: ev.card }])
            } else {
              cardIds.current.add(ev.card.id)
              const after = nextId()
              const prevCurrent = current
              current = after
              setItems((prev) => {
                const at = prev.findIndex((i) => i.id === prevCurrent)
                const copy = [...prev]
                copy.splice(at + 1, 0, { id: nextId(), kind: 'card', card: ev.card }, { id: after, kind: 'assistant', text: '' })
                return copy
              })
            }
          } else if (ev.t === 'notice') {
            setItems((prev) => [...prev, { id: nextId(), kind: 'notice', text: ev.message }])
          } else if (ev.t === 'done') {
            saveLive(sessionStore(), email, { id: conversationId.current, work: workRef.current })
            // By voice he says it himself; a screen reader reading it too would talk over him.
            if (answer.trim() && shown) setAnnounce(answer.trim())
          } else if (ev.t === 'error') {
            failure = ev.message
            if (shown) {
              patchCurrent((i) => (i.text ? i : { ...i, text: ev.message, failed: true }))
              if (ev.retry) setItems((prev) => [...prev, { id: nextId(), kind: 'notice', text: 'Try again, or carry on: the pages’ own buttons work too.', retry: typed }])
            } else {
              setItems((prev) => [...prev, { id: nextId(), kind: 'notice', text: `That didn’t go through: ${ev.message}` }])
            }
            setAnnounce(ev.message)
          }
        }
      }
    } catch {
      failure = 'The connection dropped.'
      retryable = true
      if (shown) patchCurrent((i) => (i.text ? i : { ...i, text: 'The connection dropped. Try again.', failed: true }))
      else setItems((prev) => [...prev, { id: nextId(), kind: 'notice', text: 'The connection dropped while Curtis was working. Say it again, or use the page’s buttons.' }])
    } finally {
      busyRef.current = false
      setBusy(false)
      setStatus(null)
      setItems((prev) => prev.filter((i) => !(i.kind === 'assistant' && !i.text)))
      const waiters = idleWaiters.current
      idleWaiters.current = []
      waiters.forEach((w) => w())
      // What they said meanwhile goes next, as one message.
      if (queue.current.length) {
        const waiting = queue.current.join(' ')
        queue.current = []
        void sendRef.current(waiting)
      }
    }
    // Typed while talking: Curtis hears about it, so the conversation carries on from it.
    if (shown && talking && typed) voice.note('thinking', `They typed instead of saying it: ${JSON.stringify(typed.slice(0, 400))}. Your answer on the screen: ${JSON.stringify((failure ?? answer).slice(0, 600))}`)
    return failure ? { ok: false, text: `${failure} ${answer}`.trim(), keepWords: retryable && !reached } : { ok: true, text: answer }
  }
  sendRef.current = send
  const voiceActive = useRef(false)
  useEffect(() => {
    voiceActive.current = voice.snap.phase === 'live'
  })
  handOffRef.current = async (h) => {
    // The cards on screen before these words began: only those can take a spoken yes.
    const cardsSeen = [...cardShownAt.current].filter(([, at]) => at < h.wordsAt).map(([id]) => id)
    const r = await send(h.rep, { voice: { said: h.curtis, cardsSeen }, signal: h.signal })
    if (!r.ok) throw new HandOffFailed(r.text, Boolean(r.keepWords))
    // Hung up while he was working: nobody will hear the answer, so it goes in the chat.
    if (!voiceActive.current && r.text.trim()) setItems((prev) => [...prev, { id: nextId(), kind: 'assistant', text: r.text }])
    return r.text
  }

  const uploading = files.some((f) => !f.handle && !f.error)
  // Pictures added while reviewing the card go with File ticket, just as they do
  // with spoken approval. Leave PDFs and later uploads in the composer.
  const ticketPictures = files.flatMap((f) => f.kind === 'image' && f.handle ? [f.handle] : [])
  const ticketWarning = [
    ticketPictures.length ? 'Filing includes the pictures shown below.' : '',
    files.some((f) => f.kind === 'image' && f.error) ? 'A failed upload will be left out.' : '',
    files.some((f) => f.kind === 'pdf') ? 'PDFs stay in Live.' : '',
  ].filter(Boolean).join(' ')
  uploadingRef.current = uploading
  // What was said during an upload goes once it's done (and Curtis isn't busy).
  useEffect(() => {
    if (busy || uploading) return
    const waiters = idleWaiters.current
    idleWaiters.current = []
    waiters.forEach((w) => w())
    if (!queue.current.length) return
    const waiting = queue.current.join(' ')
    queue.current = []
    void sendRef.current(waiting)
  }, [busy, uploading])
  const canSend = !busy && !uploading && (input.trim().length > 0 || files.some((f) => f.handle)) && !dictation.working

  const toggleTalk = () => {
    if (talking) return voice.end()
    if (listening) return void live.stop()
    dictation.cancel()
    focusWorkspace()
    if (voiceUsable) voice.start()
    else live.start()
  }

  const visible = work.filter((w) => !w.closed)
  const closed = work.filter((w) => w.closed).reverse()
  const waiting = (i: Item) => i.kind === 'card' && (i.card.status === 'proposed' || i.card.status === 'running')
  const pending = items.filter(waiting).reverse()
  const firstCard = pending[0]?.id
  // Move expired confirmations back to the transcript, so one can't keep a phone in Work.
  const nextExpiry = Math.min(...pending.map((i) => i.kind === 'card' && i.card.status === 'proposed' ? Date.parse(i.card.expiresAt) : Infinity))
  useEffect(() => {
    if (!Number.isFinite(nextExpiry)) return
    const timer = window.setTimeout(() => {
      const now = Date.now()
      setItems((prev) => prev.map((i) =>
        i.kind === 'card' && i.card.status === 'proposed' && Date.parse(i.card.expiresAt) <= now
          ? { ...i, card: { ...i.card, status: 'expired' } }
          : i))
    }, Math.max(0, nextExpiry - Date.now()) + 50)
    return () => window.clearTimeout(timer)
  }, [nextExpiry])
  const hasWork = Boolean(formOpen || visible.length || pending.length || status)
  const allClosed = !hasWork && closed.length > 0
  const last = items.at(-1)

  // The transcript stays mounted while the phone shows work. Bring the active panel or
  // confirmation into view, and resume at the latest caption when the last panel closes.
  useEffect(() => {
    if (board.current) board.current.scrollTop = 0
  }, [work, firstCard, onLive, formOpen])
  useEffect(() => {
    if (!hasWork && scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight
  }, [hasWork, onLive])

  if (!onLive) {
    if (!talking && !listening) return null
    const latest = visible.at(-1)
    const hint = pending.length ? 'Review confirmation' : status || (latest ? panelTitle(latest) : 'Return to conversation')
    return (
      <aside aria-label="Curtis Live call" className="fixed inset-x-2 bottom-[max(.5rem,env(safe-area-inset-bottom))] z-[55] mx-auto max-w-sm overflow-hidden rounded-2xl border border-adm-gold/60 bg-adm-bg shadow-lg sm:left-auto sm:right-4 sm:w-[24rem]">
        <Link href="/portal/admin/live/" aria-label="Return to Curtis Live" className="flex items-center gap-2 border-b border-adm-line bg-adm-gold/10 px-3 py-1.5 text-sm hover:underline">
          <strong className="shrink-0">{LIVE_NAME}</strong>
          <span className="ml-auto truncate text-adm-blue-bright">{hint}</span>
          <span aria-hidden="true">›</span>
        </Link>
        {talking ? <VoiceBar voice={voice} busy={busy} docked /> : (
          <div className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
            <span className="truncate" role="status">{busy ? 'Working…' : announce || 'Listening'}</span>
            <button type="button" onClick={() => void live.stop()} className={BUTTON.default}>Stop talking</button>
          </div>
        )}
      </aside>
    )
  }

  const renderItem = (item: Item) =>
    item.kind === 'user' ? (
      <div key={item.id} className="flex justify-end">
        <div className="max-w-[88%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-adm-gold/15 px-3.5 py-2.5 text-[14px] leading-relaxed text-adm-ink ring-1 ring-inset ring-adm-gold/30">
          {item.text}
          {item.files?.length ? <span className="mt-1 block text-[11.5px] text-adm-muted">Sent: {item.files.join(', ')}</span> : null}
        </div>
      </div>
    ) : item.kind === 'assistant' ? (
      item.text ? (
        <div key={item.id} className="flex justify-start">
          <div
            className={twMerge(
              'max-w-[92%] space-y-2 break-words rounded-2xl rounded-bl-md px-3.5 py-2.5 text-[14px] leading-relaxed [&_a]:text-adm-blue-bright [&_ol]:list-decimal [&_ol]:pl-5 [&_ul]:list-disc [&_ul]:pl-5',
              item.failed ? 'bg-red-500/10 text-adm-red ring-1 ring-inset ring-red-400/30' : 'adm-glass text-adm-text',
            )}
            dangerouslySetInnerHTML={{ __html: markdownToHtml(item.text) }}
          />
        </div>
      ) : null
    ) : item.kind === 'spoken' ? (
      <div key={item.id} className={twMerge('flex', item.speaker === 'rep' ? 'justify-end' : 'justify-start')}>
        <p
          className={twMerge(
            'max-w-[88%] whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2 text-[14px] leading-relaxed',
            item.speaker === 'rep' ? 'rounded-br-md bg-adm-gold/15 text-adm-ink ring-1 ring-inset ring-adm-gold/30' : 'adm-glass rounded-bl-md text-adm-text',
          )}
        >
          <span className="sr-only">{item.speaker === 'rep' ? 'You said: ' : 'Curtis said: '}</span>
          {item.text.trim()}
        </p>
      </div>
    ) : item.kind === 'card' ? (
      <ProposalCard
        key={item.id}
        card={item.card}
        extraBody={item === ticket ? () => ({ attachments: ticketPictures }) : undefined}
        hold={item === ticket && uploading ? 'Wait for the upload to finish.' : null}
        warning={item === ticket ? ticketWarning : null}
        onFieldChange={item.card.tool === 'file_ticket' ? (name, value) => {
          setItems((prev) => prev.map((i) => i.id === item.id && i.kind === 'card'
            ? { ...i, card: { ...i.card, fields: i.card.fields.map((f) => f.name === name ? { ...f, value } : f) } }
            : i))
        } : undefined}
        onDecided={(card, message, changed) => {
          setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, card } : i)))
          showTicketResult(card)
          if (item === ticket && card.status === 'done' && ticketPictures.length) {
            setFiles((prev) => prev.filter((f) => !f.handle || !ticketPictures.includes(f.handle)))
          }
          if (changed) putWork(changed)
          // Talking: Curtis hears what they pressed, so he doesn't ask for a yes that was already given.
          if (talking) voice.note('thinking', `They pressed a button on the card "${card.title}" on the screen. Result: ${JSON.stringify(String(message ?? card.status).slice(0, 400))}`)
        }}
      />
    ) : (
      <div key={item.id} className="flex flex-wrap items-center gap-2 rounded-xl bg-adm-ink/[0.04] px-3 py-2 text-[12.5px] text-adm-text">
        <span className="min-w-0 flex-1">{item.text}</span>
        {item.retry && (
          <button type="button" onClick={() => void send(item.retry!)} disabled={busy} className={BUTTON.default}>
            <RotateCcw className="h-3.5 w-3.5" /> Try again
          </button>
        )}
      </div>
    )

  const conversation = (
    <div
      ref={scroller}
      className="min-h-0 min-w-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-1 py-2 [overflow-wrap:anywhere]"
      onClick={(e) => {
        const a = (e.target as HTMLElement).closest('a')
        const href = a?.getAttribute('href')
        if (a && href?.startsWith('/') && !href.startsWith('//') && !href.includes('\\') && !a.target) {
          e.preventDefault()
          router.push(href)
        }
      }}
    >
      {unavailable && <p className="rounded-xl border border-adm-gold/40 bg-adm-gold/10 p-3 text-[13px] leading-relaxed text-adm-gold-text">{unavailable}</p>}
      {!items.length && !restoring && !unavailable && !talking && (
        <div className="space-y-3">
          <div className="flex items-start gap-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={MASCOT_HEAD} alt="" className="mt-0.5 h-8 w-8 shrink-0 rounded-full bg-gradient-to-b from-[#fff3d6] to-[#e8b04a]" />
            <div className="adm-glass rounded-2xl rounded-tl-md px-3.5 py-2.5 text-[14px] leading-relaxed text-adm-text">
              Hi {firstName || 'there'}! Tap <strong>Talk</strong> or type what you need. I can pull up records and work on tasks while we talk.
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5 pl-10">
            {SUGGESTIONS.filter((s) => starters[s.key]).map((s) => (
              <button key={s.key} type="button" onClick={() => void send(LIVE_STARTERS[s.key])} className="rounded-full border border-adm-line bg-adm-input px-3 py-1.5 text-[12.5px] text-adm-text transition hover:border-adm-gold/60 hover:text-adm-ink">
                {s.label}
              </button>
            ))}
          </div>
        </div>
      )}
      {restoring && (
        <p className="flex items-center gap-2 text-[12.5px] text-adm-muted">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Bringing back your conversation…
        </p>
      )}
      {items.filter((i) => !waiting(i)).map(renderItem)}
      {busy && (
        <p className="flex items-center gap-2 text-[12.5px] text-adm-muted" role="status">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> {status ?? 'Working on it…'}
        </p>
      )}
      {live.text && (
        <div className="flex justify-end">
          <p className="max-w-[88%] rounded-2xl rounded-br-md border border-dashed border-adm-gold/50 px-3.5 py-2 text-[14px] italic leading-relaxed text-adm-muted">{live.text}</p>
        </div>
      )}
    </div>
  )

  const composer = (
    <>
      {/* Curtis's latest answer, for screen readers (the conversation itself isn't a live region). */}
      <p className="sr-only" role="status" aria-live="polite">
        {announce}
      </p>
      {/* The composer: Talk (out loud with Curtis, or hands-free words), or type, with pictures and PDFs. */}
      <div className="border-t border-adm-line pt-3">
        {files.length > 0 && (
          <ul className="mb-2 flex flex-wrap gap-1.5">
            {files.map((f) => (
              <li key={f.key} className={twMerge('inline-flex max-w-full items-center gap-1.5 rounded-lg border px-2 py-1 text-[12px]', f.error ? 'border-red-400/40 text-adm-red' : 'border-adm-line text-adm-text')}>
                {f.kind === 'pdf' ? <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> : <ImageIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
                <span className="truncate">{f.error ?? f.name}</span>
                {!f.handle && !f.error && <span className="tabular-nums text-adm-muted">{f.progress}%</span>}
                <button type="button" aria-label={`Remove ${f.name}`} onClick={() => setFiles((prev) => prev.filter((x) => x.key !== f.key))} className="rounded p-0.5 text-adm-muted hover:text-adm-ink">
                  <X className="h-3 w-3" />
                </button>
              </li>
            ))}
          </ul>
        )}
        {talking && <VoiceBar voice={voice} busy={busy} />}
        <div className={twMerge('min-w-0 items-end gap-1.5 sm:gap-2', talking ? 'hidden lg:flex' : 'flex')}>
          {talking ? null : voiceUsable || (live.supported && !liveFailed) ? (
            <button
              type="button"
              onClick={toggleTalk}
              disabled={Boolean(unavailable)}
              aria-pressed={listening}
              aria-label={listening ? 'Stop talking' : voiceUsable ? 'Talk with Curtis Live' : 'Talk to Curtis Live'}
              title={listening ? 'Stop talking' : voiceUsable ? 'Talk: a live conversation, he answers out loud' : 'Talk: say what you need, hands-free'}
              className={twMerge(
                'relative grid h-12 w-12 shrink-0 place-items-center rounded-full text-adm-gold-ink shadow-[0_8px_22px_-8px_rgb(245_197_66/0.9)] transition disabled:opacity-50',
                listening ? 'bg-red-500 text-white shadow-[0_8px_22px_-8px_rgb(239_68_68/0.9)]' : 'bg-gradient-to-b from-adm-gold-bright to-adm-gold hover:brightness-105',
              )}
            >
              {live.state === 'starting' || live.state === 'finishing' ? <Loader2 className="h-5 w-5 animate-spin" /> : listening ? <Square className="h-4 w-4 fill-current" /> : voiceUsable ? <AudioLines className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
              {live.state === 'listening' && <span aria-hidden="true" className="absolute inset-0 animate-ping rounded-full bg-red-500/30" />}
            </button>
          ) : (
            <DictateButton dictation={dictation} disabled={busy || Boolean(unavailable)} className="h-12 w-12 rounded-full" />
          )}
          <label className="sr-only" htmlFor="curtis-live-input">
            Message for {LIVE_NAME}
          </label>
          <textarea
            id="curtis-live-input"
            ref={box}
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                if (canSend) void send(input, { fromBox: true })
              }
            }}
            placeholder={talking ? 'Talking… or type' : listening ? 'Listening… or type' : 'Talk or type'}
            disabled={Boolean(unavailable)}
            className="min-h-[48px] min-w-0 flex-1 resize-none rounded-xl border border-adm-line bg-adm-input px-3 py-3 text-base text-adm-ink placeholder:text-adm-faint focus:border-adm-gold/60 focus:outline-none focus:ring-2 focus:ring-adm-gold/25 sm:text-[14px]"
          />
          <button type="button" onClick={() => fileInput.current?.click()} disabled={busy || Boolean(unavailable)} aria-label="Add a picture or PDF" title="Add a picture or PDF" className="grid h-12 w-9 shrink-0 place-items-center rounded-xl text-adm-muted transition hover:text-adm-ink disabled:opacity-50 sm:w-10">
            <Paperclip className="h-5 w-5" />
          </button>
          <input ref={fileInput} type="file" accept={ACCEPT} multiple className="hidden" onChange={(e) => void addFiles(e.target.files).finally(() => (e.target.value = ''))} />
          <button type="button" onClick={() => void send(input, { fromBox: true })} disabled={!canSend} aria-label="Send" className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-adm-blue-bright text-white transition hover:brightness-110 disabled:opacity-40">
            <ArrowUp className="h-5 w-5" />
          </button>
        </div>
        <div className={twMerge('mt-1.5 min-h-[1.25rem] items-start gap-1.5 text-[12px] text-adm-muted', talking ? 'hidden lg:flex' : 'flex')} aria-live="polite">
          <InfoTip
            label="talking to Curtis Live"
            size="xs"
            className="-my-0.5 shrink-0"
            help={{
              what: 'The buttons along the bottom.',
              points: [
                'Gold button (Talk): a live conversation. Talk normally; Curtis answers out loud, asks what he needs, speaks up if something sounds off, and does the work on the board. End hangs up.',
                'If talking out loud isn’t available (switched off, or today’s minutes are used), Talk listens instead: each thing you finish saying goes to him, and he answers in writing. Tap ■ to stop.',
                'If that can’t connect either, the microphone records: tap, talk, tap again, and your words are written in the box. Then Send.',
                'Paperclip: add a photo or a PDF (a measurement sheet, a picture of the roof). He reads it with your next message.',
                'Blue arrow: send what you typed. Enter sends too; Shift and Enter starts a new line.',
              ],
            }}
          />
          <span className="min-w-0 flex-1">
          {voice.snap.message && !talking && !listening ? (
            <span className={voice.snap.phase === 'error' ? 'text-adm-red' : undefined}>
              {voice.snap.message}
              {voice.supported && !voice.usable ? ' Talk now listens and writes instead.' : ''}
            </span>
          ) : talking ? (
            'Talking with Curtis. Just talk; he answers out loud and works on the board. You can type too.'
          ) : live.error ? (
            <span className="text-adm-red">
              {live.error}
              {liveFailed ? ' The microphone button now records instead: tap it, talk, tap again, then Send.' : ''}
            </span>
          ) : live.notice ? (
            live.notice
          ) : listening ? (
            `Listening. Just talk: Curtis acts on each thing you say${busy ? ' (what you say now goes next)' : ''}. Tap ■ to stop.`
          ) : liveFailed || !live.supported ? (
            <DictationNote dictation={dictation} />
          ) : uploading ? (
            'Uploading…'
          ) : null}
          </span>
        </div>
      </div>
    </>
  )

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col gap-3 overflow-hidden">
      <header className="flex min-w-0 items-center gap-2">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={MASCOT_HEAD} alt="" className="hidden h-9 w-9 shrink-0 rounded-full bg-gradient-to-b from-[#fff3d6] to-[#e8b04a] ring-2 ring-adm-gold/60 lg:block" />
        <div className="min-w-0">
          <h1 className="truncate text-[18px] font-semibold leading-tight text-adm-ink">
            <span className="hidden lg:inline">{LIVE_NAME}</span>
            <span className="lg:hidden">{hasWork ? 'Work' : 'Talk'}</span>
          </h1>
          <p className="hidden truncate text-[12px] text-adm-muted lg:block">
            {talking ? 'Talking' : listening ? 'Listening' : busy ? 'Working' : 'Ready'}
            <span className="hidden sm:inline"> · ask for a record or start a task</span>
          </p>
        </div>
        <InfoTip
          label={LIVE_NAME}
          help={{
            what: `${LIVE_NAME} can build quotes, file support tickets, log notes and look up records while you talk.`,
            points: [
              'Tap Talk and just talk with him: he answers out loud, asks for what’s missing, and tells you when something sounds off. The words show as you go.',
              'You can visit other admin pages while talking. Use the call bar to mute, end or return to your work.',
              'Work appears beside the conversation on desktop and replaces it on a phone. Ask Curtis to close a panel or bring it back. You can also ask for the admin menu or Activity.',
              'Quotes are saved when you say so, and go to the customer only when you tell him to send and say yes (or press Send quote on the card).',
              'Say “report what just happened” to draft a support ticket. Check the type and urgency, then say “yes, file the ticket” or press File ticket. The ticket button opens a form even if Curtis can’t answer.',
              'With the Warranties page he can approve a registration, ask the customer for more, mark one Doesn’t qualify (he asks you why) or undo either, move claims and transfers along, and fix a warranty’s details. Anything about a warranty that emails a customer or installer shows a card first, and goes only when you press its button.',
              'Add a photo or PDF with the paperclip (a measurement sheet, a picture of the roof): he reads it.',
              'He can only do what your role can. Look for his notes under Staff notes on the record and in My follow-ups. Saved quotes are in Quotes.',
              'New conversation clears this page. What was saved, sent or logged stays in the admin.',
            ],
          }}
        />
        <div className="ml-auto flex min-w-0 items-center gap-1.5 sm:gap-2">
          {closed.length > 0 && (
            <select
              aria-label="Reopen a panel"
              className="w-28 min-w-0 truncate rounded-lg border border-adm-line bg-adm-input p-2 text-base text-adm-ink sm:w-36 sm:text-sm"
              value=""
              onChange={(e) => applyPanel({ panel: 'work', open: true, id: e.target.value })}
            >
              <option disabled value="">Reopen ({closed.length})</option>
              {closed.map((w) => <option key={w.id} value={w.id}>{panelTitle(w)}</option>)}
            </select>
          )}
          <button type="button" aria-label="Support ticket form" title="File a support ticket without chat" aria-expanded={formOpen}
            onClick={() => { revealWork(); setFormOpen(!formOpen) }} className={twMerge(BUTTON.default, 'shrink-0')}>
            <TicketPlus className="size-4" /> <span className="hidden sm:inline">Support ticket</span>
          </button>
          {talking && (
            <button type="button" onClick={() => fileInput.current?.click()} disabled={busy} aria-label="Attach a picture or PDF" className="grid size-9 shrink-0 place-items-center rounded-lg border border-adm-line text-adm-text lg:hidden">
              <Paperclip className="size-4" />
            </button>
          )}
          <button type="button" onClick={newConversation} disabled={busy} aria-label="New conversation" title="New conversation" className={twMerge(BUTTON.default, 'ml-auto shrink-0')}>
            <RotateCcw className="h-3.5 w-3.5" /> <span className="hidden sm:inline">New conversation</span>
          </button>
        </div>
      </header>

      {/* One voice bar and one set of confirmation controls, even across orientation changes. */}
      <div className={twMerge(
        'grid min-h-0 min-w-0 flex-1 grid-cols-1 overflow-hidden grid-rows-[minmax(0,1fr)_auto]',
        allClosed ? 'lg:mx-auto lg:w-full lg:max-w-3xl' : 'lg:grid-cols-[minmax(320px,30%)_minmax(0,1fr)] lg:gap-x-5',
      )}>
        <section id="live-panel-talk" aria-label="Conversation" className={twMerge('col-start-1 row-start-1 min-h-0 min-w-0 flex-col overflow-hidden', hasWork ? 'hidden lg:flex' : 'flex')}>
          {conversation}
        </section>
        <section
          ref={board}
          id="live-panel-work"
          aria-label="Work"
          className={twMerge('col-start-1 row-start-1 min-h-0 min-w-0 space-y-3 overflow-y-auto pb-3 lg:col-start-2 lg:row-span-2 lg:row-start-1', allClosed ? 'hidden' : !hasWork && 'hidden lg:block')}
        >
          {status && <p role="status" className="flex items-center gap-2 p-2 text-sm text-adm-muted lg:hidden"><Loader2 className="size-4 animate-spin" />{status}</p>}
          {formOpen && (
            <LiveTicketForm
              pageLabel={page.label}
              notice={unavailable}
              onClose={() => setFormOpen(false)}
              onFiled={({ number }) => {
                if (talking) voice.note('thinking', `They filed support ticket #${number} using the form. It is already filed.`)
                if (board.current) board.current.scrollTop = 0
              }}
            />
          )}
          {pending.map(renderItem)}
          {(visible.length > 0 || !hasWork) && (
            <WorkBoard
              work={visible}
              busy={busy}
              onClose={(id) => applyPanel({ panel: 'work', id, open: false })}
              onPage={(item, page) => {
                if (item.kind !== 'followups') void send(`Show page ${page} of the ${RECORD_SECTIONS[item.kind]} results.`)
              }}
              onSelect={(item) => {
                putWork(item)
                if (talking) voice.note('thinking', `They picked a ${item.kind} from the matches. Use the newest open record for their next request.`)
              }}
            />
          )}
        </section>
        <div className="col-start-1 row-start-2 min-w-0">
          {hasWork && ticketResult && (
            <div role="status" className="flex items-center gap-2 pb-2 text-[13px] lg:hidden">
              <p className={twMerge('min-w-0 flex-1', ticketResult.status === 'done' ? 'text-adm-green' : 'text-adm-red')}>
                {ticketResult.message}{' '}
                {ticketResult.link && <Link href={ticketResult.link.href} className="font-semibold text-adm-blue-bright underline">{ticketResult.link.label}</Link>}
              </p>
              <button type="button" aria-label="Dismiss ticket update" onClick={() => setTicketResult(null)} className="grid size-9 place-items-center"><X className="size-4" /></button>
            </div>
          )}
          {/* A failed request or a written reply still needs to reach people without two-way audio. */}
          {hasWork && last && (last.kind === 'notice' || (last.kind === 'assistant' && (!talking || last.failed)) || (last.kind === 'card' && last.card.status === 'failed' && last.card.tool !== 'file_ticket')) && (
            <div className="max-h-[22dvh] overflow-y-auto pb-2 lg:hidden">{renderItem(last)}</div>
          )}
          {composer}
        </div>
      </div>
    </div>
  )
}

/** The same non-AI form and persistent draft as Support. The live call stays mounted. */
function LiveTicketForm({ pageLabel, notice, onClose, onFiled }: {
  pageLabel: string
  notice: string | null
  onClose: () => void
  onFiled: (ticket: { number: number }) => void
}) {
  const { attachments, draftStore } = useCurtisTray()
  return (
    <section aria-label="File a support ticket" data-tone="orange" className="adm-work overflow-hidden rounded-2xl" data-curtis-ui>
      <header className="adm-work-head flex items-center gap-3 px-4 py-3.5">
        <span aria-hidden="true" className="adm-work-icon grid size-10 shrink-0 place-items-center rounded-xl">
          <TicketPlus className="size-5" strokeWidth={2.2} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="adm-work-kicker text-[11px] font-bold uppercase tracking-[0.08em]">Support</p>
          <h2 className="mt-0.5 text-[16px] font-bold leading-snug text-adm-ink">File a support ticket</h2>
        </div>
        <button type="button" aria-label="Close ticket form" className="grid size-9 place-items-center rounded-lg text-adm-muted transition hover:bg-adm-ink/[0.07] hover:text-adm-ink" onClick={onClose}><X className="size-4" /></button>
      </header>
      <TicketForm className="px-4 py-4" attachments={attachments} draftStore={draftStore} pageLabel={pageLabel} notice={notice} onFiled={onFiled} />
    </section>
  )
}
