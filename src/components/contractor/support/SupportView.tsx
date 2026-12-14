'use client'

import React, { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronDown, Loader2, Send } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { MASCOT_HEAD, MASCOT_NAME } from '@/components/onboarding/mascot'
import { InfoTip } from '@/components/contractor/InfoTip'
import { CurtisChat, type PortalCurtisStatus } from '../curtis/CurtisChat'
import { PORTAL_REQUESTS_CHANGED, setPortalUnread } from '../curtis/events'

/**
 * The Crazy Curtis page (the menu's Support item): Curtis's chat, right on the
 * page, the same conversation as the seal button in the corner (which steps
 * aside here). Beside it (under it on a phone), their requests to the Crazy
 * Seal team: tap one to read the team's replies and answer. An email's "View
 * and reply in your portal" link (?ticket=…) opens that one.
 */

export interface RequestRow {
  id: string
  number: number
  status: string
  subject: string
  pro_unread: boolean
  updated_at: string
}

interface Thread {
  ticket: { id: string; number: number; status: string; subject: string; resolution: string | null }
  messages: { from: string; mine: boolean; staff: boolean; body: string; at: string }[]
}

// The contractor's words for a request's status (the admin's are New, Triaged, Waiting on them…).
const STATUS_TEXT: Record<string, string> = { new: 'Sent', triaged: 'Seen', in_progress: 'In progress', waiting: 'Replied', resolved: 'Resolved', wont_fix: 'Closed' }
const STATUS_TONE: Record<string, string> = {
  new: 'bg-sky-400/15 text-sky-200',
  triaged: 'bg-sky-400/15 text-sky-200',
  in_progress: 'bg-sky-400/15 text-sky-200',
  waiting: 'bg-amber-300/20 text-amber-200',
  resolved: 'bg-emerald-400/15 text-emerald-300',
  wont_fix: 'bg-white/10 text-white/60',
}

function when(iso: string) {
  const d = new Date(iso)
  const days = Math.floor((Date.now() - d.getTime()) / 86_400_000)
  if (days < 1) return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  if (days < 7) return d.toLocaleDateString([], { weekday: 'short' })
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' })
}

export function SupportView({
  firstName,
  chatKey,
  proUserId,
  status,
  requests: firstRequests,
  openRequest,
}: {
  firstName: string
  chatKey: string
  proUserId: string
  status: PortalCurtisStatus
  requests: RequestRow[]
  /** A request to open at once (an email's link). */
  openRequest: string | null
}) {
  const [requests, setRequests] = useState(firstRequests)
  const unread = requests.filter((r) => r.pro_unread).length

  // Their list again, after Curtis sent a request or showed a reply (which counts as read), or a reply here.
  const reload = useCallback(() => {
    fetch('/api/pro/support/')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { tickets?: RequestRow[] } | null) => {
        if (!data?.tickets) return
        setRequests(data.tickets)
        setPortalUnread(data.tickets.filter((t) => t.pro_unread).length)
      })
      .catch(() => undefined)
  }, [])
  useEffect(() => {
    window.addEventListener(PORTAL_REQUESTS_CHANGED, reload)
    return () => window.removeEventListener(PORTAL_REQUESTS_CHANGED, reload)
  }, [reload])

  return (
    <div className="mx-auto w-full max-w-6xl">
      <header className="mb-5 flex items-center gap-4">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={MASCOT_HEAD} alt="" className="h-14 w-14 shrink-0 rounded-full bg-gradient-to-b from-[#e3f1ff] to-[#9cc8f2] ring-2 ring-[#F5C542] md:h-16 md:w-16" />
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-[0.3em] text-[var(--p-kicker,#F9EA1C)]">Help</p>
          <h1 className="mt-1 text-2xl font-bold text-[var(--p-ink,#F5F1EC)] md:text-3xl">
            {MASCOT_NAME}
            <span className="whitespace-nowrap">
              {'⁠'}
              <InfoTip
                label={MASCOT_NAME}
                size="md"
                className="-my-1 ml-1.5"
                help={{
                  what: `${MASCOT_NAME} is Crazy Seal’s helper. Just tell him what you need, in your own words. He’s also the seal button in the corner of every other page, with the same chat.`,
                  points: [
                    'Ask how to do something in the portal, or about Crazy Seal products and putting them on.',
                    'He looks up your own orders (with tracking), warranties, quotes, customers, jobs, roofs, training, prices and team, as far as your role can see them.',
                    'Need the Crazy Seal team? Tell him. He writes it up with your photos and shows you a card; nothing is sent until you press its button.',
                    'Your requests are listed beside the chat (under it on a phone). Tap one to read the team’s replies and answer them.',
                    'Only you and Crazy Seal see your requests. Your teammates don’t.',
                  ],
                }}
              />
            </span>
          </h1>
          <p className="mt-1 text-[14px] leading-snug text-[var(--p-muted,#9DA3AB)]">Ask anything, in your own words. He looks things up for you and gets the Crazy Seal team when you need a person.</p>
        </div>
      </header>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start">
        <section
          aria-label={`Chat with ${MASCOT_NAME}`}
          className="flex h-[calc(100dvh-13rem)] min-h-[min(480px,calc(100dvh-5rem))] flex-col overflow-hidden rounded-3xl border border-[var(--p-line,rgba(255,255,255,0.08))] bg-[image:var(--p-panel,linear-gradient(160deg,rgba(18,95,151,0.3),rgba(3,40,74,0.8)))] shadow-[var(--p-shadow,0_28px_60px_-34px_rgba(0,0,0,0.85))] lg:h-[calc(100dvh-12rem)]"
        >
          <CurtisChat mode="page" firstName={firstName} chatKey={chatKey} proUserId={proUserId} pageLabel={MASCOT_NAME} status={status} unread={unread} />
        </section>

        <aside className="space-y-4 lg:sticky lg:top-4">
          <Requests requests={requests} openFirst={openRequest} onChanged={reload} />
        </aside>
      </div>
    </div>
  )
}

/** Their requests to the Crazy Seal team, newest first; one opens in place with its replies and a reply box. */
function Requests({ requests, openFirst, onChanged }: { requests: RequestRow[]; openFirst: string | null; onChanged: () => void }) {
  const [openId, setOpenId] = useState<string | null>(openFirst && requests.some((r) => r.id === openFirst) ? openFirst : null)
  const shown = requests.slice(0, 8)
  const opened = useRef(false)
  // An email's link: scrolled into view once (on a phone the list sits under the chat).
  useEffect(() => {
    if (opened.current || !openFirst) return
    opened.current = true
    document.getElementById(`request-${openFirst}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }, [openFirst])

  return (
    <section className="rounded-3xl border border-[var(--p-line,rgba(255,255,255,0.08))] bg-[image:var(--p-panel,linear-gradient(160deg,rgba(18,95,151,0.3),rgba(3,40,74,0.8)))] p-4 shadow-[var(--p-shadow,0_28px_60px_-34px_rgba(0,0,0,0.85))]">
      <h2 className="flex items-center gap-1 text-[15px] font-bold text-[var(--p-ink,#F5F1EC)]">
        Your requests
        <InfoTip
          label="Your requests"
          size="xs"
          className="-my-1"
          help={{
            what: 'What you (or Curtis, for you) sent to the Crazy Seal team, newest first.',
            points: [
              'Tap one to read the team’s replies and answer them. A dot means a reply you haven’t read.',
              'Sent: we have it. Seen and In progress: we’re on it. Replied: we answered, and may be waiting on you. Resolved or Closed: it’s done.',
              'Replies also come by email. You can ask Curtis about any of them too.',
            ],
          }}
        />
      </h2>
      {shown.length === 0 ? (
        <p className="mt-2 text-[13.5px] leading-relaxed text-[var(--p-muted,#9DA3AB)]">Nothing yet. When you need the Crazy Seal team, tell Curtis and he’ll send it for you.</p>
      ) : (
        <ul className="mt-2 divide-y divide-white/10">
          {shown.map((r) => (
            <li key={r.id} id={`request-${r.id}`} className="scroll-mt-4">
              <button
                type="button"
                onClick={() => setOpenId((id) => (id === r.id ? null : r.id))}
                aria-expanded={openId === r.id}
                className="flex w-full items-center gap-2 py-2.5 text-left"
              >
                {r.pro_unread && <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--p-primary,#5BA411)]" aria-label="New reply" />}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] font-semibold text-[var(--p-ink,#F5F1EC)]">{r.subject}</span>
                  <span className="text-[12px] text-[var(--p-muted,#9DA3AB)]">
                    #{r.number} · {when(r.updated_at)}
                  </span>
                </span>
                <span className={twMerge('shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold', STATUS_TONE[r.status] ?? 'bg-white/10 text-white/60')}>{STATUS_TEXT[r.status] ?? r.status}</span>
                <ChevronDown className={twMerge('h-4 w-4 shrink-0 text-[var(--p-muted,#9DA3AB)] transition', openId === r.id && 'rotate-180')} />
              </button>
              {openId === r.id && <RequestThread id={r.id} onChanged={onChanged} />}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** One request: the conversation with the team (never their internal notes), and a reply box. */
function RequestThread({ id, onChanged }: { id: string; onChanged: () => void }) {
  const [thread, setThread] = useState<Thread | null>(null)
  const [failed, setFailed] = useState(false)
  const [reply, setReply] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => {
    fetch(`/api/pro/support/tickets/${id}/`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: Thread | null) => {
        if (!data) return setFailed(true)
        setThread(data)
        // Opening it marks the reply read: the list (and the seal button's dot) catch up.
        onChanged()
      })
      .catch(() => setFailed(true))
  }, [id, onChanged])
  useEffect(() => {
    load()
  }, [load])

  async function send() {
    const body = reply.trim()
    if (!body || sending) return
    setSending(true)
    setError(null)
    try {
      const res = await fetch(`/api/pro/support/tickets/${id}/`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ body }) })
      const data = (await res.json().catch(() => null)) as { error?: string } | null
      if (!res.ok) return setError(data?.error ?? 'That didn’t send. Try again.')
      setReply('')
      load()
    } catch {
      setError('The connection dropped. Try again.')
    } finally {
      setSending(false)
    }
  }

  if (failed) return <p className="pb-3 text-[13px] text-red-300">This request couldn’t be opened. Try again in a moment.</p>
  if (!thread) {
    return (
      <p className="flex items-center gap-2 pb-3 text-[13px] text-[var(--p-muted,#9DA3AB)]">
        <Loader2 className="h-3.5 w-3.5 animate-spin" /> Opening…
      </p>
    )
  }
  const done = thread.ticket.status === 'resolved' || thread.ticket.status === 'wont_fix'
  return (
    <div className="space-y-2 pb-3">
      {thread.messages.map((m, i) => (
        <div key={i} className={twMerge('rounded-2xl px-3 py-2 text-[13.5px] leading-relaxed', m.mine ? 'ml-5 bg-[color-mix(in_oklab,var(--p-primary,#5BA411)_16%,transparent)]' : 'mr-5 bg-white/[0.06]')}>
          <p className="mb-0.5 text-[11.5px] font-semibold text-[var(--p-muted,#9DA3AB)]">
            {m.from} · {when(m.at)}
          </p>
          <p className="whitespace-pre-wrap break-words text-[var(--p-ink,#F5F1EC)]">{m.body}</p>
        </div>
      ))}
      {thread.ticket.resolution && <p className="rounded-2xl bg-emerald-400/10 px-3 py-2 text-[13px] text-emerald-300">{thread.ticket.resolution}</p>}
      <form
        className="space-y-2 pt-1"
        onSubmit={(e) => {
          e.preventDefault()
          void send()
        }}
      >
        <textarea
          value={reply}
          onChange={(e) => setReply(e.target.value.slice(0, 4000))}
          rows={2}
          aria-label="Your reply"
          placeholder={done ? 'Add something? The team will see it.' : 'Write your reply…'}
          className="w-full resize-y rounded-2xl border border-white/15 bg-black/20 px-3 py-2 text-base text-[var(--p-ink,#F5F1EC)] outline-none placeholder:text-white/40 focus:border-[var(--p-primary,#5BA411)] sm:text-[14px]"
        />
        {error && <p className="text-[12.5px] text-red-300">{error}</p>}
        <button
          type="submit"
          disabled={!reply.trim() || sending}
          className="inline-flex h-10 items-center gap-2 rounded-full bg-[var(--p-primary,#5BA411)] bg-[image:var(--p-primary-grad)] px-4 text-[13.5px] font-semibold text-[var(--p-primary-ink,#fff)] shadow-[var(--p-glow)] transition hover:brightness-110 disabled:opacity-50"
        >
          {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          Send reply
        </button>
      </form>
    </div>
  )
}
