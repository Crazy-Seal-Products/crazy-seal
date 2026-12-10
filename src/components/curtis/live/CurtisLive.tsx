'use client'

import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowUp, FileText, ImageIcon, Loader2, Mic, Paperclip, RotateCcw, Square, X } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import type { ProposalView } from '@/lib/agent/actions'
import type { WorkItem } from '@/lib/agent/live/work'
import { LIVE_NAME } from '@/lib/agent/live/config'
import { MASCOT_HEAD } from '@/components/onboarding/mascot'
import { markdownToHtml } from '@/components/assistant/markdown'
import { InfoTip } from '@/components/portal/admin/InfoTip'
import { BUTTON } from '@/components/portal/admin/styles'
import { sessionStore } from '../chat-store'
import { ProposalCard } from '../ProposalCard'
import { uploadAttachment, UploadRefused } from '../upload'
import { DictateButton, DictationNote, useDictation } from '../useDictation'
import { useLiveDictation } from '../useLiveDictation'
import { readLive, saveLive } from './live-store'
import { WorkBoard } from './WorkBoard'

/**
 * Curtis Live's page (docs/agents/architecture.md, section 7b): talk (or type)
 * on the left, and watch the work happen on the right. Hands-free, each thing
 * the person finishes saying goes to Curtis by itself; what they say while he
 * works waits and goes next. He answers in short text. Pictures and PDFs can
 * go with a message. Cards (sending a quote) wait for the person's yes.
 */

type Item =
  | { id: number; kind: 'user'; text: string; files?: string[] }
  | { id: number; kind: 'assistant'; text: string; failed?: boolean }
  | { id: number; kind: 'card'; card: ProposalView }
  | { id: number; kind: 'notice'; text: string; retry?: string }

type StreamEvent =
  | { t: 'meta'; conversationId: string }
  | { t: 'text'; d: string }
  | { t: 'tool'; name: string; label: string }
  | { t: 'proposal'; card: ProposalView }
  | { t: 'work'; item: WorkItem }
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

export const LIVE_STARTERS: Record<string, string> = {
  quote: 'I want to build a quote.',
  log: 'I want to log a call.',
  lead: 'Someone new called in. Add them as a lead.',
  followups: 'What are my follow-ups?',
}

const SUGGESTIONS: { key: keyof typeof LIVE_STARTERS; label: string }[] = [
  { key: 'quote', label: 'Build a quote' },
  { key: 'log', label: 'Log a call' },
  { key: 'lead', label: 'Add a new lead' },
  { key: 'followups', label: 'My follow-ups' },
]

const ACCEPT = 'image/png,image/jpeg,image/webp,application/pdf'

export function CurtisLive({
  email,
  firstName,
  start,
  unavailable,
  canQuotes = true,
  canLeads = true,
}: {
  email: string
  firstName: string
  start: string | null
  unavailable: string | null
  /** The Quotes and Leads sections: only the starting points the role can use are offered. */
  canQuotes?: boolean
  canLeads?: boolean
}) {
  const router = useRouter()
  const [items, setItems] = useState<Item[]>([])
  const [work, setWork] = useState<WorkItem[]>([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<string | null>(null)
  const [files, setFiles] = useState<PendingFile[]>([])
  const [tab, setTab] = useState<'talk' | 'work'>('talk')
  const [workNews, setWorkNews] = useState(false)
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
  const scroller = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const sendRef = useRef<(text: string) => Promise<void>>(async () => {})

  const setBoard = useCallback(
    (next: WorkItem[]) => {
      workRef.current = next
      setWork(next)
      saveLive(sessionStore(), email, { id: conversationId.current, work: next })
    },
    [email],
  )
  const putWork = useCallback(
    (item: WorkItem) => {
      const at = workRef.current.findIndex((w) => w.id === item.id)
      setBoard(at >= 0 ? workRef.current.map((w) => (w.id === item.id ? item : w)) : [...workRef.current, item])
      setWorkNews(true)
    },
    [setBoard],
  )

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

  // Back after a reload: the conversation and the board this tab had (live-store.ts). Read after the
  // first render (the server has no sessionStorage), in a task of its own.
  useEffect(() => {
    queueMicrotask(restore)
    // Only on first load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function restore() {
    const stored = readLive(sessionStore(), email)
    if (stored) {
      workRef.current = stored.work
      setWork(stored.work)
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
    // A dashboard card's starting point (?start=quote): said in the conversation this tab has (a quote
    // already being built stays on the board), or a new one.
    if (start) {
      if (Object.prototype.hasOwnProperty.call(LIVE_STARTERS, start) && !unavailable) void sendRef.current(LIVE_STARTERS[start])
      router.replace('/portal/admin/live/', { scroll: false })
    }
  }

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' })
  }, [items, status, live.text])

  const newConversation = () => {
    const unsaved = workRef.current.some((w) => w.kind === 'quote' && w.status === 'draft' && (w.draft.buyer.name || w.draft.roof.application))
    if (unsaved && !window.confirm('Start a new conversation? The quote being built isn’t saved, and it will be cleared from this page.')) return
    live.cancel()
    dictation.cancel()
    queue.current = []
    conversationId.current = null
    cardIds.current = new Set()
    setItems([])
    setInput('')
    setFiles([])
    setStatus(null)
    setBoard([])
    saveLive(sessionStore(), email, null)
    setTab('talk')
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

  /** Sends a message: what was typed (fromBox: the box is cleared) or said hands-free (the box is left alone). */
  async function send(text: string, opts: { fromBox?: boolean } = {}) {
    const typed = text.trim()
    const ready = files.filter((f) => f.handle)
    if (!typed && !ready.length) return
    // Busy, or a file still uploading: what was said waits and goes next (typed text stays in the box).
    if (busyRef.current || uploadingRef.current) {
      if (!opts.fromBox && typed) queue.current.push(typed)
      return
    }
    busyRef.current = true
    setBusy(true)
    setStatus(null)
    if (opts.fromBox) setInput('')
    setFiles([])
    let answer = ''
    let current = nextId()
    setItems((prev) => [...prev, { id: nextId(), kind: 'user', text: typed || 'Here you go.', files: ready.map((f) => f.name) }, { id: current, kind: 'assistant', text: '' }])
    const patchCurrent = (fn: (i: Extract<Item, { kind: 'assistant' }>) => Extract<Item, { kind: 'assistant' }>) =>
      setItems((prev) => prev.map((i) => (i.id === current && i.kind === 'assistant' ? fn(i) : i)))
    try {
      const res = await fetch('/api/admin/curtis/live/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          conversationId: conversationId.current,
          message: typed,
          work: workRef.current,
          files: ready.map((f) => f.handle),
          page: { path: '/portal/admin/live/', label: LIVE_NAME },
          browser: { userAgent: navigator.userAgent, viewport: `${window.innerWidth}×${window.innerHeight}`, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone },
        }),
      })
      if (!res.ok || !res.body) {
        const data = (await res.json().catch(() => ({}))) as { error?: string; restart?: boolean }
        setItems((prev) => prev.filter((i) => i.id !== current))
        if (data.restart) conversationId.current = null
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
            saveLive(sessionStore(), email, { id: ev.conversationId, work: workRef.current })
          } else if (ev.t === 'text') {
            setStatus(null)
            answer += ev.d
            patchCurrent((i) => ({ ...i, text: i.text + ev.d }))
          } else if (ev.t === 'tool') {
            setStatus(ev.label)
          } else if (ev.t === 'work') {
            putWork(ev.item)
          } else if (ev.t === 'proposal') {
            // A card already in the chat (a spoken yes confirmed it, or a newer one replaced it) is updated
            // where it is; a new one goes after what was said so far, and anything said after it is a new bubble.
            if (cardIds.current.has(ev.card.id)) {
              setItems((prev) => prev.map((i) => (i.kind === 'card' && i.card.id === ev.card.id ? { ...i, card: ev.card } : i)))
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
            if (answer.trim()) setAnnounce(answer.trim())
          } else if (ev.t === 'error') {
            patchCurrent((i) => (i.text ? i : { ...i, text: ev.message, failed: true }))
            if (ev.retry) setItems((prev) => [...prev, { id: nextId(), kind: 'notice', text: 'Try again, or carry on: the pages’ own buttons work too.', retry: typed }])
            setAnnounce(ev.message)
          }
        }
      }
    } catch {
      patchCurrent((i) => (i.text ? i : { ...i, text: 'The connection dropped. Try again.', failed: true }))
    } finally {
      busyRef.current = false
      setBusy(false)
      setStatus(null)
      setItems((prev) => prev.filter((i) => !(i.kind === 'assistant' && !i.text)))
      // What they said meanwhile goes next, as one message.
      if (queue.current.length) {
        const waiting = queue.current.join(' ')
        queue.current = []
        void sendRef.current(waiting)
      }
    }
  }
  sendRef.current = send

  const uploading = files.some((f) => !f.handle && !f.error)
  uploadingRef.current = uploading
  // What was said during an upload goes once it's done (and Curtis isn't busy).
  useEffect(() => {
    if (busy || uploading || !queue.current.length) return
    const waiting = queue.current.join(' ')
    queue.current = []
    void sendRef.current(waiting)
  }, [busy, uploading])
  const canSend = !busy && !uploading && (input.trim().length > 0 || files.some((f) => f.handle)) && !dictation.working

  const toggleTalk = () => {
    if (listening) void live.stop()
    else {
      dictation.cancel()
      live.start()
    }
  }

  const conversation = (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        ref={scroller}
        className="min-h-0 flex-1 space-y-3 overflow-y-auto px-1 py-2"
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
        {!items.length && !restoring && !unavailable && (
          <div className="space-y-3">
            <div className="flex items-start gap-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={MASCOT_HEAD} alt="" className="mt-0.5 h-8 w-8 shrink-0 rounded-full bg-gradient-to-b from-[#fff3d6] to-[#e8b04a]" />
              <div className="adm-glass rounded-2xl rounded-tl-md px-3.5 py-2.5 text-[14px] leading-relaxed text-adm-text">
                Hi {firstName || 'there'}! Tap <strong>Talk</strong> and tell me what you need: a quote for someone, a call to log, a new lead. I’ll do it while you talk, and you’ll see it on the board (Work, on a phone).
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5 pl-10">
              {SUGGESTIONS.filter((s) => (s.key !== 'quote' || canQuotes) && (s.key !== 'lead' || canLeads)).map((s) => (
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
        {items.map((item) =>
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
          ) : item.kind === 'card' ? (
            <ProposalCard
              key={item.id}
              card={item.card}
              onDecided={(card, _message, changed) => {
                setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, card } : i)))
                if (changed) putWork(changed)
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
          ),
        )}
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

      {/* Curtis's latest answer, for screen readers (the conversation itself isn't a live region). */}
      <p className="sr-only" role="status" aria-live="polite">
        {announce}
      </p>
      {/* The composer: Talk (hands-free), or type, with pictures and PDFs. */}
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
        <div className="flex min-w-0 items-end gap-1.5 sm:gap-2">
          {live.supported && !liveFailed ? (
            <button
              type="button"
              onClick={toggleTalk}
              disabled={Boolean(unavailable)}
              aria-pressed={listening}
              aria-label={listening ? 'Stop talking' : 'Talk to Curtis Live'}
              title={listening ? 'Stop talking' : 'Talk: say what you need, hands-free'}
              className={twMerge(
                'relative grid h-12 w-12 shrink-0 place-items-center rounded-full text-adm-gold-ink shadow-[0_8px_22px_-8px_rgb(245_197_66/0.9)] transition disabled:opacity-50',
                listening ? 'bg-red-500 text-white shadow-[0_8px_22px_-8px_rgb(239_68_68/0.9)]' : 'bg-gradient-to-b from-adm-gold-bright to-adm-gold hover:brightness-105',
              )}
            >
              {live.state === 'starting' || live.state === 'finishing' ? <Loader2 className="h-5 w-5 animate-spin" /> : listening ? <Square className="h-4 w-4 fill-current" /> : <Mic className="h-5 w-5" />}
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
            placeholder={listening ? 'Listening… or type' : 'Talk or type'}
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
        <div className="mt-1.5 flex min-h-[1.25rem] items-start gap-1.5 text-[12px] text-adm-muted" aria-live="polite">
          <InfoTip
            label="talking to Curtis Live"
            size="xs"
            className="-my-0.5 shrink-0"
            help={{
              what: 'The buttons along the bottom.',
              points: [
                'Gold microphone (Talk): tap it and just speak. Each thing you finish saying goes to him by itself. Tap ■ to stop.',
                'If live talk can’t connect, the microphone records instead: tap, talk, tap again, and your words are written in the box. Then Send.',
                'Paperclip: add a photo or a PDF (a measurement sheet, a picture of the roof). He reads it with your next message.',
                'Blue arrow: send what you typed. Enter sends too; Shift and Enter starts a new line.',
              ],
            }}
          />
          <span className="min-w-0 flex-1">
          {live.error ? (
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
    </div>
  )

  return (
    <div className="flex h-[calc(100dvh-11rem)] min-h-[26rem] min-w-0 flex-col gap-3 lg:h-[calc(100dvh-9.5rem)]">
      <header className="flex min-w-0 items-center gap-2">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={MASCOT_HEAD} alt="" className="h-9 w-9 shrink-0 rounded-full bg-gradient-to-b from-[#fff3d6] to-[#e8b04a] ring-2 ring-adm-gold/60" />
        <div className="min-w-0">
          <h1 className="text-[18px] font-semibold leading-tight text-adm-ink">{LIVE_NAME}</h1>
          <p className="truncate text-[12px] text-adm-muted">
            {listening ? 'Listening' : busy ? 'Working' : 'Ready'}
            <span className="hidden sm:inline"> · builds quotes, logs calls and adds leads while you talk</span>
          </p>
        </div>
        <InfoTip
          label={LIVE_NAME}
          help={{
            what: `${LIVE_NAME} does the work while you talk: quotes, notes and follow-ups, new leads, and lookups.`,
            points: [
              'Tap Talk and just speak. Each thing you finish saying goes to him by itself; he answers in a line or two.',
              'The right side (Work on a phone) shows what he builds, live: the quote with its kit and price, notes, new leads.',
              'Quotes are saved when you say so, and go to the customer only when you tell him to send and say yes (or press Send quote on the card).',
              'Add a photo or PDF with the paperclip (a measurement sheet, a picture of the roof): he reads it.',
              'He can only do what your role can. Notes he logs show on the record’s page under Staff notes (and on your Dashboard); quotes are in Quotes.',
              'New conversation clears this page. What was saved, sent or logged stays in the admin.',
            ],
          }}
        />
        <button type="button" onClick={newConversation} disabled={busy} aria-label="New conversation" title="New conversation" className={twMerge(BUTTON.default, 'ml-auto shrink-0')}>
          <RotateCcw className="h-3.5 w-3.5" /> <span className="hidden sm:inline">New conversation</span>
        </button>
      </header>

      {/* Phones: one side at a time. */}
      <div className="flex gap-1 rounded-xl bg-adm-ink/[0.05] p-1 lg:hidden" role="tablist" aria-label="Talk or work">
        {(['talk', 'work'] as const).map((t) => (
          <button
            key={t}
            id={`live-tab-${t}`}
            type="button"
            role="tab"
            aria-selected={tab === t}
            aria-controls={`live-panel-${t}`}
            onClick={() => {
              setTab(t)
              if (t === 'work') setWorkNews(false)
            }}
            className={twMerge('relative flex-1 rounded-lg py-2 text-[13px] font-medium transition', tab === t ? 'bg-adm-input text-adm-ink shadow-sm' : 'text-adm-muted')}
          >
            {t === 'talk' ? 'Talk' : `Work${work.length ? ` (${work.length})` : ''}`}
            {t === 'work' && workNews && tab !== 'work' && <span aria-label="New work" className="absolute right-3 top-2 h-2 w-2 rounded-full bg-adm-gold" />}
          </button>
        ))}
      </div>

      <div className="grid min-h-0 min-w-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-[minmax(340px,440px)_minmax(0,1fr)]">
        <section id="live-panel-talk" role="tabpanel" aria-labelledby="live-tab-talk" aria-label="Conversation" className={twMerge('min-h-0 min-w-0 flex-col', tab === 'talk' ? 'flex' : 'hidden lg:flex')}>
          {conversation}
        </section>
        <section id="live-panel-work" role="tabpanel" aria-labelledby="live-tab-work" aria-label="Work" className={twMerge('min-h-0 min-w-0 overflow-y-auto pb-4', tab === 'work' ? 'block' : 'hidden lg:block')}>
          <WorkBoard work={work} busy={busy} />
        </section>
      </div>
    </div>
  )
}
