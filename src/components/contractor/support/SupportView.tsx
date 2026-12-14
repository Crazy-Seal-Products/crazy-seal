'use client'

import React, { Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { Lightbulb, Loader2, Send, Trash2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { SUPPORT_PHONE } from '@/lib/pro/config'
import { assistantOpen } from '@/lib/ai/config'
import { ChatThread, type ChatMessage } from '@/components/assistant/ChatThread'
import { InfoTip } from '@/components/contractor/InfoTip'
import { MASCOT_HEAD } from '@/components/onboarding/mascot'

/** Crazy Curtis's round face, as on the Tour button and in the menu. */
const CURTIS_FACE = 'rounded-full bg-gradient-to-b from-[#e3f1ff] to-[#9cc8f2]'

/**
 * Crazy Curtis, the contractor portal's help page (Support, moved from Pro Hub's
 * Support tab, same data through /api/pro/support): every request the person
 * has sent with the team's replies, and "Ask the team" to send one. When the
 * support agent is switched on (NEXT_PUBLIC_DEALER_CHAT, see src/lib/ai/config.ts)
 * it also has the agent, shown as Crazy Curtis (in writing; Curtis Live, the
 * voice, is the admin's), which talks them through questions and checks their
 * own orders and warranty jobs, and their last 20 chats with it.
 */

interface ChatRow {
  id: string
  title: string | null
  message_count: number
  last_message_at: string
}

interface TicketRow {
  id: string
  number: number
  kind: string
  status: string
  subject: string
  pro_unread: boolean
  updated_at: string
}

interface TicketDetail {
  ticket: { id: string; number: number; kind: string; kindLabel: string; status: string; statusLabel: string; subject: string; resolution: string | null; createdAt: string }
  messages: { from: string; mine: boolean; staff: boolean; body: string; at: string }[]
}

type View = { type: 'chat'; id: string | null } | { type: 'ticket'; id: string } | { type: 'feedback' }

const STATUS_STYLE: Record<string, string> = {
  new: 'bg-highlight/20 text-highlight',
  triaged: 'bg-sky-400/15 text-sky-200',
  in_progress: 'bg-sky-400/15 text-sky-200',
  waiting: 'bg-amber-400/15 text-amber-200',
  resolved: 'bg-secondary/20 text-secondary-light',
  wont_fix: 'bg-white/10 text-white/60',
}
// The contractor's words for a request's status and kind, on the list and on an opened request alike.
// The API's statusLabel and kindLabel are the admin's words (New, Triaged, Waiting on them, Won’t fix).
const STATUS_TEXT: Record<string, string> = { new: 'Sent', triaged: 'Seen', in_progress: 'In progress', waiting: 'Replied', resolved: 'Resolved', wont_fix: 'Closed' }
const KIND_TEXT: Record<string, string> = { dealer_support: 'Support', general_feedback: 'Feedback', feature_request: 'Feature request' }
const statusText = (status: string) => STATUS_TEXT[status] ?? status
const kindText = (kind: string) => KIND_TEXT[kind] ?? kind

function when(iso: string) {
  const d = new Date(iso)
  const days = Math.floor((Date.now() - d.getTime()) / 86_400_000)
  if (days < 1) return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  if (days < 7) return d.toLocaleDateString([], { weekday: 'short' })
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' })
}

export function SupportView() {
  return (
    <Suspense fallback={null}>
      <SupportTab />
    </Suspense>
  )
}

function SupportTab() {
  const params = useSearchParams()
  const [chats, setChats] = useState<ChatRow[]>([])
  const [tickets, setTickets] = useState<TicketRow[]>([])
  const [limit, setLimit] = useState(20)
  const [assistantOn, setAssistantOn] = useState(() => assistantOpen('dealer'))
  const [loading, setLoading] = useState(true)
  const [view, setView] = useState<View>(() => {
    const ticket = params.get('ticket')
    if (ticket) return { type: 'ticket', id: ticket }
    return assistantOpen('dealer') ? { type: 'chat', id: null } : { type: 'feedback' }
  })
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([])
  const [chatLoading, setChatLoading] = useState(false)

  // From lg up the page fits the window: its height is the window's less what sits above it (the View-as
  // banner, which can wrap, the top bar and the page's top padding), measured here, and the page's bottom padding.
  // A chat or a request keeps exactly that height, so its reply box stays on screen while the messages scroll;
  // "Ask the team" fills at least that height and grows when the form needs more, so Send is never cut off.
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const place = () => {
      let top = 0
      for (let n: HTMLElement | null = el; n; n = n.offsetParent as HTMLElement | null) top += n.offsetTop
      el.style.setProperty('--support-above', `${top}px`)
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [])

  const refresh = useCallback(
    () =>
      fetch('/api/pro/support/').then(async (res) => {
        if (!res.ok) return
        const data = (await res.json()) as { chats: ChatRow[]; tickets: TicketRow[]; chatLimit: number; assistantOn: boolean }
        setChats(data.chats)
        setTickets(data.tickets)
        setLimit(data.chatLimit)
        setAssistantOn(data.assistantOn)
        // Without the agent, an empty new chat has nothing to offer; open "Ask the team" instead.
        if (!data.assistantOn) setView((v) => (v.type === 'chat' && v.id === null ? { type: 'feedback' } : v))
      }),
    [],
  )

  useEffect(() => {
    refresh().finally(() => setLoading(false))
  }, [refresh])

  async function openChat(id: string | null) {
    if (!id) {
      setChatMessages([])
      setView({ type: 'chat', id: null })
      return
    }
    setChatLoading(true)
    try {
      const res = await fetch(`/api/pro/support/chats/${id}/`)
      const data = (await res.json()) as { messages?: ChatMessage[] }
      setChatMessages(data.messages ?? [])
      setView({ type: 'chat', id })
    } finally {
      setChatLoading(false)
    }
  }

  async function deleteChat(id: string) {
    if (!window.confirm('Delete this chat? This can’t be undone.')) return
    await fetch(`/api/pro/support/chats/${id}/`, { method: 'DELETE' })
    if (view.type === 'chat' && view.id === id) openChat(null)
    refresh()
  }

  const unread = tickets.filter((t) => t.pro_unread).length
  const disabledReason = assistantOn ? null : `Crazy Curtis isn’t switched on yet. Use “Ask the team”, or call ${SUPPORT_PHONE}.`

  return (
    <div
      ref={box}
      className={cn(
        'flex flex-col',
        view.type === 'feedback'
          ? 'lg:min-h-[calc(100dvh-var(--support-above,6rem)-2rem)]'
          : 'lg:h-[calc(100dvh-var(--support-above,6rem)-2rem)] lg:min-h-[560px]',
      )}
    >
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.28em] text-highlight">Help</p>
          <h1 className="mt-2 flex items-center gap-2 text-2xl font-extrabold tracking-tight text-white md:text-3xl">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={MASCOT_HEAD} alt="" className={cn('h-9 w-9 shrink-0 md:h-10 md:w-10', CURTIS_FACE)} /> Crazy Curtis
            <InfoTip
              label="Crazy Curtis"
              size="md"
              className="-ml-1"
              help={{
                what: assistantOn
                  ? 'Crazy Curtis, Crazy Seal’s helper, answers your questions in writing. Or send a question to our team.'
                  : 'Get help from Crazy Seal. Send a question or an idea to our team, and read their answers.',
                points: [
                  ...(assistantOn ? ['Crazy Curtis is an automated helper, not a person. He answers right away. Ask him to bring in the team, and he sends your question to people at Crazy Seal as a request.'] : []),
                  'Ask the team sends your message to people at Crazy Seal. Their answers show up here and come by email.',
                  'Only you and Crazy Seal see your requests. Your teammates don’t.',
                  `In a hurry? Call ${SUPPORT_PHONE}, Monday to Friday, 9 AM to 6 PM Eastern.`,
                ],
              }}
            />
          </h1>
          <p className="mt-1 text-sm text-blue-100/60">
            {assistantOn
              ? `Crazy Curtis is an automated helper, not a person. He knows the products, your orders and your warranty jobs. To reach a person, ask him to bring in the team, tap “Ask the team”, or call ${SUPPORT_PHONE}.`
              : 'Crazy Curtis, our automated helper, isn’t switched on yet. Ask the team about a product, an order or a warranty job, or send feedback. Replies show up here and by email.'}
          </p>
        </div>
        <div className="flex gap-2">
          {assistantOn && (
            <button
              type="button"
              onClick={() => openChat(null)}
              className="flex items-center gap-1.5 rounded-full bg-accent px-4 py-2 text-sm font-semibold text-[#fff] hover:brightness-110"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={MASCOT_HEAD} alt="" className={cn('-my-1 -ml-1.5 h-6 w-6', CURTIS_FACE)} /> Ask Crazy Curtis
            </button>
          )}
          <button
            type="button"
            onClick={() => setView({ type: 'feedback' })}
            className="flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.04] px-4 py-2 text-sm font-semibold text-white hover:bg-white/[0.09] disabled:opacity-50"
          >
            <Lightbulb className="h-4 w-4" /> Ask the team
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:min-h-0 lg:flex-1 lg:grid-cols-[280px_minmax(0,1fr)]">
        <aside className="order-2 min-h-0 space-y-4 lg:order-1 lg:overflow-y-auto">
          <section className="rounded-2xl border border-white/[0.07] bg-white/[0.035]">
            <h2 className="flex items-center justify-between border-b border-white/[0.06] px-3 py-2 text-sm font-semibold text-white">
              <span className="flex items-center gap-0.5">
                Requests
                <InfoTip
                  label="Requests"
                  size="xs"
                  className="-my-1.5"
                  help={{
                    what: 'Questions and ideas you sent to Crazy Seal, newest first. Tap one to read the answers and write back.',
                    points: [
                      'A dot by a request means we wrote back and you haven’t read it yet.',
                      'Sent: we got it. Seen: we read it. In progress: we’re working on it. Replied: we answered you.',
                      'Resolved or Closed: it’s finished. Write back to open it again.',
                    ],
                  }}
                />
              </span>
              {unread > 0 && <span className="rounded-full bg-highlight px-2 py-0.5 text-[11px] font-bold text-[#15181C]">{unread} new repl{unread === 1 ? 'y' : 'ies'}</span>}
            </h2>
            {loading ? (
              <p className="px-3 py-3 text-sm text-white/40">Loading…</p>
            ) : tickets.length === 0 ? (
              <p className="px-3 py-3 text-sm text-white/55">
                {assistantOn ? 'No requests yet. Ask Crazy Curtis to bring in the team, or use “Ask the team”.' : 'No requests yet. Use “Ask the team” to send one.'}
              </p>
            ) : (
              <ul className="divide-y divide-white/[0.06]">
                {tickets.map((t) => (
                  <li key={t.id}>
                    <button
                      type="button"
                      onClick={() => setView({ type: 'ticket', id: t.id })}
                      className={cn('w-full px-3 py-2 text-left hover:bg-white/[0.04]', view.type === 'ticket' && view.id === t.id && 'bg-white/[0.07]')}
                    >
                      <span className="flex items-center gap-1.5">
                        {t.pro_unread && <span className="h-2 w-2 shrink-0 rounded-full bg-highlight" aria-label="New reply" />}
                        <span className="truncate text-sm font-medium text-white">{t.subject}</span>
                      </span>
                      <span className="mt-0.5 flex items-center gap-1.5 text-[11.5px] text-white/50">
                        <span className={cn('rounded px-1.5 py-0.5 text-[10.5px] font-semibold', STATUS_STYLE[t.status])}>{statusText(t.status)}</span>
                        {kindText(t.kind)} · #{t.number} · {when(t.updated_at)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {(assistantOn || chats.length > 0) && (
            <section className="rounded-2xl border border-white/[0.07] bg-white/[0.035]">
              <h2 className="flex items-center justify-between border-b border-white/[0.06] px-3 py-2 text-sm font-semibold text-white">
                <span className="flex items-center gap-0.5">
                  Recent chats
                  <InfoTip
                    label="Recent chats"
                    size="xs"
                    className="-my-1.5"
                    help={`Your past chats with Crazy Curtis. Tap one to read it again. Only the newest ${limit} are kept. The bin button deletes a chat for good.`}
                  />
                </span>
                <span className="text-[11px] font-normal text-white/40">{chats.length} of {limit} kept</span>
              </h2>
              {chats.length === 0 ? (
                <p className="px-3 py-3 text-sm text-white/55">Your chats with Crazy Curtis show up here. The newest {limit} are kept.</p>
              ) : (
                <ul className="divide-y divide-white/[0.06]">
                  {chats.map((c) => (
                    <li key={c.id} className={cn('group flex items-center', view.type === 'chat' && view.id === c.id && 'bg-white/[0.07]')}>
                      <button type="button" onClick={() => openChat(c.id)} className="min-w-0 flex-1 px-3 py-2 text-left hover:bg-white/[0.04]">
                        <span className="block truncate text-sm text-white">{c.title || 'Chat'}</span>
                        <span className="text-[11.5px] text-white/50">{when(c.last_message_at)}</span>
                      </button>
                      <button type="button" onClick={() => deleteChat(c.id)} className="px-2 text-white/30 hover:text-red-300" aria-label="Delete chat">
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </aside>

        {/* Below lg the page scrolls: "Ask the team" takes the height it needs, and a chat or a request gets a
            window-high box so its reply box stays on screen while the messages scroll. */}
        <section
          className={cn(
            // On the light look the chat sits on white (its white text and tints turn navy there, see globals.css).
            'order-1 flex flex-col overflow-hidden rounded-2xl border border-white/[0.07] bg-[#1F2328]/70 lg:order-2 lg:min-h-0 [.portal-light_&]:bg-[#fff]',
            view.type !== 'feedback' && 'h-[calc(100dvh-8rem)] max-h-[48rem] min-h-[360px] lg:h-auto lg:max-h-none lg:min-h-0',
          )}
        >
          {view.type === 'chat' &&
            (chatLoading ? (
              <div className="grid flex-1 place-items-center text-white/40">
                <Loader2 className="h-5 w-5 animate-spin" />
              </div>
            ) : (
              <ChatThread
                endpoint="/api/pro/support/chat/"
                variant="portal"
                conversationId={view.id}
                initialMessages={chatMessages}
                disabledReason={disabledReason}
                placeholder="Ask about an install, a product, your orders or warranty jobs…"
                onConversation={(id) => setView({ type: 'chat', id })}
                onTurnDone={refresh}
                empty={
                  <div className="mx-auto max-w-md space-y-3 pt-6 text-center">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={MASCOT_HEAD} alt="" className={cn('mx-auto h-14 w-14', CURTIS_FACE)} />
                    <p className="text-base font-semibold text-white">Hi, I’m Crazy Curtis. How can I help today?</p>
                    <p className="text-sm text-white/55">
                      Ask about prep and install steps, coverage, talking points for a customer, an order’s status, or a warranty registration. If it needs a person, I can open a request for the team.
                    </p>
                  </div>
                }
              />
            ))}
          {view.type === 'ticket' && <TicketView id={view.id} onChange={refresh} onOpenChat={openChat} />}
          {view.type === 'feedback' && (
            <FeedbackForm
              onSent={(id) => {
                refresh()
                setView({ type: 'ticket', id })
              }}
            />
          )}
        </section>
      </div>
    </div>
  )
}

function TicketView({ id, onChange, onOpenChat }: { id: string; onChange: () => void; onOpenChat: (id: string) => void }) {
  const [data, setData] = useState<(TicketDetail & { ticket: TicketDetail['ticket'] & { conversationId?: string | null } }) | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [reply, setReply] = useState('')
  const [busy, setBusy] = useState(false)

  // The request on screen now. Refreshed after each render, before the effects below run.
  const openId = useRef(id)
  useLayoutEffect(() => {
    openId.current = id
  })

  const load = useCallback(
    () =>
      fetch(`/api/pro/support/tickets/${id}/`)
        .then(async (res) => {
          const json = await res.json()
          // The person has opened another request since this one was asked for: a slow answer
          // must not replace what is on screen now (a reply typed under it would go to the other).
          if (openId.current !== id) return
          if (!res.ok) setError(json.error || 'Could not load this request')
          else {
            setData(json)
            onChange()
          }
        })
        .catch(() => {
          if (openId.current === id) setError('Could not load this request')
        }),
    // onChange only refreshes the unread dots; it's stable from the parent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [id],
  )

  // Opening another request clears the one shown, and a reply started under it, until it loads.
  const [shownId, setShownId] = useState(id)
  if (shownId !== id) {
    setShownId(id)
    setData(null)
    setError(null)
    setReply('')
  }

  useEffect(() => {
    load()
  }, [load])

  if (error) return <p className="p-6 text-sm text-red-300">{error}</p>
  if (!data) {
    return (
      <div className="grid flex-1 place-items-center text-white/40">
        <Loader2 className="h-5 w-5 animate-spin" />
      </div>
    )
  }
  const t = data.ticket
  const closed = t.status === 'resolved' || t.status === 'wont_fix'

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="border-b border-white/10 px-4 py-3">
        <p className="text-[11.5px] font-semibold uppercase tracking-wide text-white/50">
          {kindText(t.kind)} · #{t.number}
        </p>
        <h2 className="text-lg font-bold text-white">{t.subject}</h2>
        <p className="mt-0.5 flex flex-wrap items-center gap-2 text-[12.5px] text-white/50">
          <span className={cn('rounded px-1.5 py-0.5 text-[11px] font-semibold', STATUS_STYLE[t.status])}>{statusText(t.status)}</span>
          Opened {new Date(t.createdAt).toLocaleDateString()}
          {t.conversationId && (
            <button type="button" onClick={() => onOpenChat(t.conversationId!)} className="font-semibold text-highlight hover:underline">
              View the chat
            </button>
          )}
        </p>
      </header>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
        {data.messages.map((m, i) => (
          <div key={i} className={cn('flex', m.mine ? 'justify-end' : 'justify-start')}>
            <div
              className={cn(
                'max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm',
                m.mine ? 'rounded-br-md bg-accent text-[#fff]' : m.staff ? 'rounded-bl-md border border-highlight/40 bg-highlight/10 text-white' : 'rounded-bl-md border border-white/10 bg-white/[0.05] text-white/90',
              )}
            >
              <p className={cn('mb-1 text-[11px] font-semibold', m.mine ? 'text-white/70' : 'text-highlight')}>
                {m.from} · {when(m.at)}
              </p>
              <p className="whitespace-pre-wrap leading-relaxed">{m.body}</p>
            </div>
          </div>
        ))}
        {closed && t.resolution && (
          <div className="rounded-xl border border-secondary/30 bg-secondary/10 px-3.5 py-2.5 text-sm text-white/90">
            <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide">Resolution</p>
            <p className="whitespace-pre-wrap">{t.resolution}</p>
          </div>
        )}
      </div>
      <form
        className="flex items-end gap-2 border-t border-white/10 p-3"
        onSubmit={async (e) => {
          e.preventDefault()
          if (!reply.trim()) return
          setBusy(true)
          try {
            const res = await fetch(`/api/pro/support/tickets/${id}/`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ body: reply }),
            })
            if (res.ok) {
              setReply('')
              await load()
            } else setError((await res.json()).error || 'Could not send')
          } finally {
            setBusy(false)
          }
        }}
      >
        <textarea
          value={reply}
          onChange={(e) => setReply(e.target.value)}
          rows={2}
          maxLength={4000}
          placeholder={closed ? 'Reply to reopen this request…' : 'Reply to the team…'}
          className="min-h-[44px] flex-1 resize-none rounded-xl border border-white/15 bg-white/[0.05] px-3 py-2.5 text-sm text-white placeholder:text-white/35 focus:border-highlight/60 focus:outline-none focus:ring-2 focus:ring-highlight/20"
        />
        <button type="submit" disabled={busy || !reply.trim()} className="grid h-11 w-11 place-items-center rounded-xl bg-accent text-[#fff] disabled:opacity-40" aria-label="Send reply">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
        </button>
      </form>
    </div>
  )
}

function FeedbackForm({ onSent }: { onSent: (id: string) => void }) {
  const [kind, setKind] = useState<'dealer_support' | 'general_feedback' | 'feature_request'>('dealer_support')
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const field = 'w-full rounded-lg border border-white/15 bg-white/[0.05] px-3 py-2 text-sm text-white placeholder:text-white/35 focus:border-highlight/60 focus:outline-none focus:ring-2 focus:ring-highlight/20'

  return (
    <form
      className="mx-auto w-full max-w-xl space-y-3 overflow-y-auto p-5 lg:min-h-0 lg:flex-1"
      onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true)
        setError(null)
        try {
          const res = await fetch('/api/pro/support/', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ kind, subject, body }),
          })
          const data = await res.json()
          if (!res.ok) setError(data.error || 'Could not send')
          else onSent(data.id)
        } finally {
          setBusy(false)
        }
      }}
    >
      <h2 className="flex items-center gap-1 text-lg font-bold text-white">
        Ask the team
        <InfoTip
          label="Ask the team"
          className="-my-1.5"
          help={{
            what: 'Send a message to the people at Crazy Seal.',
            points: [
              'Pick the kind that fits best, then write your message. The title is optional.',
              'Every kind goes straight to our team. Their answers show up here and come by email.',
              'Only Crazy Seal sees it, not your teammates.',
            ],
          }}
        />
      </h2>
      <p className="text-sm text-white/55">Only the Crazy Seal team sees what you send. You’ll get replies here and by email.</p>
      <div className="grid gap-2 xl:grid-cols-3">
        {(
          [
            ['dealer_support', 'Get help', 'A question about a product, an order or a warranty job'],
            ['general_feedback', 'Feedback or knowledge', 'Something we should know, or something that isn’t working right'],
            ['feature_request', 'Feature request', 'Something you wish the portal could do'],
          ] as const
        ).map(([key, label, hint]) => (
          <button
            key={key}
            type="button"
            onClick={() => setKind(key)}
            className={cn('rounded-xl border p-3 text-left', kind === key ? 'border-highlight/50 bg-highlight/10' : 'border-white/10 bg-white/[0.03] hover:border-white/20')}
          >
            <span className="block text-sm font-semibold text-white">{label}</span>
            <span className="mt-0.5 block text-[12px] text-white/50">{hint}</span>
          </button>
        ))}
      </div>
      <input className={field} placeholder="Short title (optional)" value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={150} />
      <textarea className={`${field} min-h-[140px]`} placeholder="Tell us more…" value={body} onChange={(e) => setBody(e.target.value)} required maxLength={4000} />
      {error && <p className="text-sm text-red-300">{error}</p>}
      <button type="submit" disabled={busy || !body.trim()} className="flex items-center gap-2 rounded-full bg-accent px-4 py-2 text-sm font-semibold text-[#fff] hover:brightness-110 disabled:opacity-50">
        {busy && <Loader2 className="h-4 w-4 animate-spin" />}
        Send
      </button>
    </form>
  )
}
