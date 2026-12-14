'use client'

import React, { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, Calculator, Loader2, MapPin, Package, PackageX, RotateCcw, ShieldCheck, UserRound, X } from 'lucide-react'
import type { TurnstileInstance } from '@marsidev/react-turnstile'
import { ensureTurnstileToken, FormTurnstile } from '@/components/forms/FormTurnstile'
import { MASCOT_HEAD, MASCOT_NAME } from '@/components/onboarding/mascot'
import { ASSISTANT_SWITCHED_ON } from '@/lib/ai/config'
import { SUPPORT_EMAIL, SUPPORT_PHONE, SUPPORT_PHONE_TEL } from '@/lib/pro/config'
import { ChatThread, type ChatMessage } from './ChatThread'
import { CurtisOrderLookup } from './CurtisOrderLookup'
import { reopenOutcome } from './reopen'

/**
 * Crazy Curtis, the customer support helper on crazyseal.com: his round face
 * in the bottom-right corner of every public page opens the chat. He answers
 * from the website (products, installing, how much to buy, shipping, returns,
 * warranty), and from the chat a customer can also:
 *   - Track my order: the order number and the email or phone on the order
 *     show the order right in the chat (CurtisOrderLookup);
 *   - Talk to a person: a ticket for the support team, who reply by email and
 *     here.
 * The chat id and its token stay in this browser so a returning visitor sees
 * the chat, and any reply from the team, when they reopen it.
 */

const STORE_KEY = 'cs_site_chat'
const OPEN_KEY = 'cs_site_chat_open'

interface Saved {
  id: string
  token: string
}

function load(): Saved | null {
  try {
    const raw = localStorage.getItem(STORE_KEY)
    return raw ? (JSON.parse(raw) as Saved) : null
  } catch {
    return null
  }
}

function save(value: Saved | null) {
  try {
    if (value) localStorage.setItem(STORE_KEY, JSON.stringify(value))
    else localStorage.removeItem(STORE_KEY)
  } catch {
    /* private mode: the chat just won't survive a reload */
  }
}

function visitorId(): string | null {
  const match = document.cookie.match(/(?:^|;\s*)rva_visitor_id=([^;]+)/)
  return match ? decodeURIComponent(match[1]) : null
}

interface Reply {
  body: string
  from: string | null
  at: string
}

const PREVIEW_KEY = 'cs_site_chat_preview'

/**
 * Shown to everyone when NEXT_PUBLIC_SITE_CHAT=on. Until then it's off on the
 * live site, with no way around it; in local development, open any page with
 * ?chat=on to try it (?chat=off hides it again).
 */
// The widget only renders in the browser (loaded with ssr: false), so state
// can start from browser storage directly.

function previewOn(): boolean {
  try {
    const param = new URLSearchParams(window.location.search).get('chat')
    if (param === 'on') localStorage.setItem(PREVIEW_KEY, '1')
    if (param === 'off') localStorage.removeItem(PREVIEW_KEY)
    return localStorage.getItem(PREVIEW_KEY) === '1'
  } catch {
    return false
  }
}

function wasOpen(): boolean {
  try {
    return sessionStorage.getItem(OPEN_KEY) === '1'
  } catch {
    return false
  }
}

export function SiteChatGate() {
  const [show] = useState(() => ASSISTANT_SWITCHED_ON.customer || (process.env.NODE_ENV !== 'production' && previewOn()))
  return show ? <SiteChatWidget /> : null
}

type Mode = 'chat' | 'track' | 'handoff' | 'sent'

const SUBTITLE: Record<Mode, string> = {
  chat: 'Crazy Seal’s AI helper · a person is a tap away',
  track: 'Track my order',
  handoff: 'Talk to a person',
  sent: 'Talk to a person',
}

export function SiteChatWidget() {
  const [open, setOpen] = useState(wasOpen)
  /** Once opened, the panel stays mounted and is only hidden, so closing and reopening keeps the chat as it was. */
  const [everOpened, setEverOpened] = useState(wasOpen)
  const [mode, setMode] = useState<Mode>('chat')
  /** "Talk to a person" again, after a request was already sent: the sent screen says so. */
  const [askedAgain, setAskedAgain] = useState(false)
  /** A quick pick waiting on the human check: the picks show it and ignore more taps. */
  const [verifying, setVerifying] = useState(false)
  const verifyingRef = useRef(false)
  /** What "Talk to a person" starts with (e.g. the order number, from the order card). */
  const [handoffDraft, setHandoffDraft] = useState('')
  /** Track my order stays mounted once opened, so going back to the chat and in again keeps the order shown. */
  const [trackOpened, setTrackOpened] = useState(false)
  /** The keyboard would cover Curtis's quick picks on a phone, so the message box only takes focus on wider screens. */
  const [focusOnOpen] = useState(() => typeof window !== 'undefined' && window.matchMedia('(min-width: 768px)').matches)
  const [saved, setSaved] = useState<Saved | null>(load)
  const [initial, setInitial] = useState<ChatMessage[]>([])
  const [replies, setReplies] = useState<Reply[]>([])
  const [handoffNumber, setHandoffNumber] = useState<number | null>(null)
  /** The latest request's status: once the team closes it, the customer can ask for a person again. */
  const [handoffStatus, setHandoffStatus] = useState<string | null>(null)
  // Nothing to fetch for a visitor without a saved chat.
  const [loaded, setLoaded] = useState(() => !load())
  /** The chat so far couldn't be loaded (busy, or a server problem): the chat is kept and the widget offers to try again. */
  const [loadFailed, setLoadFailed] = useState(false)
  const [turnstile, setTurnstile] = useState<string | null>(null)
  const [needsVerify, setNeedsVerify] = useState(false)
  /** Changes only on "start over", so starting a chat doesn't remount the thread mid-answer. */
  const [chatKey, setChatKey] = useState(0)
  const turnstileRef = useRef<TurnstileInstance>(null)
  /** The chat's Turnstile token as it is now (a quick pick may send before a render catches up). */
  const tokenRef = useRef<string | null>(null)
  const setChatToken = useCallback((value: string | null) => {
    tokenRef.current = value
    setTurnstile(value)
  }, [])

  useEffect(() => {
    try {
      sessionStorage.setItem(OPEN_KEY, open ? '1' : '0')
    } catch {
      /* ignore */
    }
  }, [open])

  // Reopening: fetch the chat so far and any team replies.
  useEffect(() => {
    if (!open || loaded || !saved) return
    fetch(`/api/assistant/chat/?conversationId=${encodeURIComponent(saved.id)}&token=${encodeURIComponent(saved.token)}`)
      .then(async (res) => {
        const outcome = reopenOutcome(res.status)
        if (outcome === 'forget') {
          save(null)
          setSaved(null)
          return
        }
        if (outcome === 'keep') {
          setLoadFailed(true)
          return
        }
        setLoadFailed(false)
        const data = (await res.json()) as { messages: ChatMessage[]; replies: Reply[]; handoff: { number: number; status?: string } | null }
        setInitial(data.messages)
        setReplies(data.replies)
        setHandoffNumber(data.handoff?.number ?? null)
        setHandoffStatus(data.handoff?.status ?? null)
      })
      .catch(() => setLoadFailed(true))
      .finally(() => setLoaded(true))
  }, [open, loaded, saved])

  const startOver = () => {
    save(null)
    setSaved(null)
    setInitial([])
    setReplies([])
    setHandoffNumber(null)
    setHandoffStatus(null)
    setMode('chat')
    setChatToken(null)
    setLoadFailed(false)
    setLoaded(true)
    setChatKey((k) => k + 1)
    // The last order looked up goes too (a shared computer).
    setTrackOpened(false)
    setAskedAgain(false)
  }

  const extraBody = useCallback(
    () => ({
      token: saved?.token,
      turnstileToken: saved ? undefined : tokenRef.current,
      pageUrl: window.location.pathname,
      visitorId: visitorId(),
    }),
    [saved],
  )

  const verified = Boolean(saved) || Boolean(turnstile)
  /** A request to a person is still open (sent, and not yet resolved or closed by the team). */
  const requestOpen = Boolean(handoffNumber) && handoffStatus !== 'resolved' && handoffStatus !== 'wont_fix'

  const openTrack = () => {
    setTrackOpened(true)
    setMode('track')
  }

  const talkToPerson = (draft = '') => {
    // One request per chat: once it's sent, this shows that it was (the team's replies come here).
    if (requestOpen) {
      setAskedAgain(true)
      setMode('sent')
      return
    }
    setHandoffDraft(draft)
    setMode('handoff')
  }

  /** A quick pick: a new visitor's first message needs the human check, so wait for it rather than fail. */
  const askVerified = async (ask: (text: string) => void, text: string) => {
    if (verifyingRef.current) return
    if (!saved && !tokenRef.current) {
      verifyingRef.current = true
      setVerifying(true)
      try {
        setChatToken(await ensureTurnstileToken(turnstileRef, null))
      } finally {
        verifyingRef.current = false
        setVerifying(false)
      }
    }
    ask(text)
  }

  return (
    <>
      {!open && (
        <button
          type="button"
          onClick={() => {
            setOpen(true)
            setEverOpened(true)
          }}
          className="group fixed bottom-[88px] right-4 z-40 flex items-center gap-2 rounded-full bg-[#003365] py-1 pl-1 pr-4 text-sm font-semibold text-white shadow-[0_10px_30px_-8px_rgba(0,32,67,0.55)] ring-2 ring-[#F9EA1C] transition hover:-translate-y-0.5 hover:bg-[#002347] focus-visible:outline-none focus-visible:ring-4 md:bottom-6 md:right-6"
          aria-label={`Ask ${MASCOT_NAME}, Crazy Seal’s helper: questions, your order, or a person`}
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- a small fixed drawing; next/image adds nothing here */}
          <img src={MASCOT_HEAD} alt="" width={44} height={44} className="h-11 w-11 rounded-full bg-gradient-to-b from-[#e3f1ff] to-[#9cc8f2] object-cover transition-transform duration-200 group-hover:scale-105" draggable={false} />
          <span className="leading-tight">
            Ask Curtis
            <span className="hidden text-[11px] font-medium text-white/70 sm:block">Questions · your order</span>
          </span>
        </button>
      )}

      {everOpened && (
        <div
          role="dialog"
          aria-label={`${MASCOT_NAME}, Crazy Seal support`}
          className={`${open ? 'flex' : 'hidden'} fixed inset-x-2 bottom-2 top-16 z-50 flex-col overflow-hidden rounded-2xl border border-gray-200 bg-gray-50 shadow-2xl md:inset-auto md:bottom-6 md:right-6 md:h-[640px] md:max-h-[calc(100vh-48px)] md:w-[400px]`}
        >
          <header className="flex items-center gap-2 bg-[#003365] px-3 py-2.5 text-white">
            {(mode === 'handoff' || mode === 'track') && (
              <button type="button" onClick={() => setMode('chat')} className="grid h-8 w-8 place-items-center rounded-full hover:bg-white/10" aria-label="Back to chat">
                <ArrowLeft className="h-4 w-4" />
              </button>
            )}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={MASCOT_HEAD} alt="" width={36} height={36} className="h-9 w-9 shrink-0 rounded-full bg-gradient-to-b from-[#e3f1ff] to-[#9cc8f2] ring-2 ring-[#F9EA1C]" draggable={false} />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold leading-tight">{MASCOT_NAME}</p>
              <p className="truncate text-[11px] text-white/70">{SUBTITLE[mode]}</p>
            </div>
            {saved && mode === 'chat' && (
              <button type="button" onClick={startOver} className="grid h-8 w-8 place-items-center rounded-full hover:bg-white/10" aria-label="Start a new chat" title="Start a new chat">
                <RotateCcw className="h-4 w-4" />
              </button>
            )}
            <button type="button" onClick={() => setOpen(false)} className="grid h-8 w-8 place-items-center rounded-full hover:bg-white/10" aria-label="Close chat">
              <X className="h-4 w-4" />
            </button>
          </header>

          {trackOpened && (
            <div className={mode === 'track' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
              <CurtisOrderLookup
                onOpenPage={(url) => {
                  setOpen(false)
                  try {
                    sessionStorage.setItem(OPEN_KEY, '0')
                  } catch {
                    /* ignore */
                  }
                  // A whole new page load, so no tag script on this page ever sees the order's private address.
                  window.location.assign(url)
                }}
                onTalkToPerson={talkToPerson}
                onBackToChat={() => setMode('chat')}
              />
            </div>
          )}
          {mode !== 'track' && !loaded && (
            <div className="grid flex-1 place-items-center text-gray-400">
              <Loader2 className="h-5 w-5 animate-spin" />
            </div>
          )}
          {loaded && (mode === 'handoff' || mode === 'sent') && (
            <HandoffForm
              key={handoffDraft}
              initialMessage={handoffDraft}
              saved={saved}
              onSent={(number, conversation) => {
                setHandoffNumber(number)
                setHandoffStatus('new')
                setAskedAgain(false)
                if (conversation && !saved) {
                  save(conversation)
                  setSaved(conversation)
                }
                setMode('sent')
              }}
              sent={mode === 'sent'}
              again={askedAgain}
              number={handoffNumber}
              onBack={() => setMode('chat')}
            />
          )}
          {/* The chat stays mounted (hidden) behind Track my order and Talk to a person, so coming back finds it as it was. */}
          {loaded && (
            <ChatThread
              key={chatKey}
              className={mode === 'chat' ? undefined : 'hidden'}
              endpoint="/api/assistant/chat/"
              variant="site"
              conversationId={saved?.id ?? null}
              initialMessages={initial}
              autoFocus={focusOnOpen}
              refocus={focusOnOpen}
              placeholder={verified || !needsVerify ? 'Ask Curtis anything…' : 'Please finish the check below first'}
              extraBody={extraBody}
              onConversation={(id, token) => {
                if (!token) return
                const value = { id, token }
                save(value)
                setSaved(value)
              }}
              onRequestError={(status, body) => {
                if (body.verify) {
                  setNeedsVerify(true)
                  setChatToken(null)
                  turnstileRef.current?.reset()
                }
                return false
              }}
              empty={(ask) => <Welcome ask={(text) => void askVerified(ask, text)} busy={verifying} onTrack={openTrack} onPerson={() => talkToPerson()} />}
              footer={(started) => (
                <div className="space-y-2 px-3 pb-2">
                  {loadFailed && (
                    <p className="flex flex-wrap items-center gap-x-2 rounded-xl border border-gray-200 bg-white px-3 py-2 text-[12.5px] text-gray-600">
                      Your earlier messages couldn’t be loaded just now.
                      <button
                        type="button"
                        onClick={() => {
                          // Load again (the chat remounts with what comes back).
                          setLoadFailed(false)
                          setLoaded(false)
                        }}
                        className="font-semibold text-[#003365] underline-offset-2 hover:underline"
                      >
                        Try again
                      </button>
                    </p>
                  )}
                  {replies.map((r, i) => (
                    <div key={i} className="rounded-xl border border-[#F9EA1C] bg-[#FFFBD6] px-3 py-2 text-[13.5px] text-gray-900">
                      <p className="mb-1 text-[11.5px] font-semibold text-[#003365]">{r.from || 'Crazy Seal Support'} replied</p>
                      <p className="whitespace-pre-wrap">{r.body}</p>
                    </div>
                  ))}
                  {/* Usually invisible; shows a checkbox only if Cloudflare wants one. */}
                  {!saved && <FormTurnstile id="site-chat-turnstile" turnstileRef={turnstileRef} onToken={setChatToken} appearance="interaction-only" />}
                  {/* Before the first message, Curtis's welcome has these buttons. */}
                  {(started || requestOpen) && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={openTrack}
                        className="flex items-center gap-1.5 rounded-full border border-[#003365]/25 bg-white px-3 py-1.5 text-[12.5px] font-semibold text-[#003365] hover:bg-[#003365]/5"
                      >
                        <Package className="h-3.5 w-3.5" />
                        Track my order
                      </button>
                      {requestOpen ? (
                        <span className="text-[12px] font-semibold text-[#003365]">Request #{handoffNumber} sent</span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => talkToPerson()}
                          className="flex items-center gap-1.5 rounded-full border border-[#003365]/25 bg-white px-3 py-1.5 text-[12.5px] font-semibold text-[#003365] hover:bg-[#003365]/5"
                        >
                          <UserRound className="h-3.5 w-3.5" />
                          Talk to a person
                        </button>
                      )}
                    </div>
                  )}
                  <p className="text-[11px] leading-snug text-gray-500">Curtis is an AI and can be wrong. Chats may be reviewed to improve service.</p>
                </div>
              )}
            />
          )}
        </div>
      )}
    </>
  )
}

/** What Curtis says first, with the most asked-for help one tap away. */
function Welcome({ ask, busy, onTrack, onPerson }: { ask: (text: string) => void; busy: boolean; onTrack: () => void; onPerson: () => void }) {
  const pick =
    'flex items-center gap-2 rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-left text-[13px] font-semibold leading-tight text-[#003365] transition hover:border-[#003365]/40 hover:bg-[#003365]/[0.03] disabled:opacity-50'
  return (
    <div className="space-y-3 px-1 pt-1">
      <div className="flex items-start gap-2.5">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={MASCOT_HEAD} alt="" width={36} height={36} className="mt-0.5 h-9 w-9 shrink-0 rounded-full bg-gradient-to-b from-[#e3f1ff] to-[#9cc8f2]" draggable={false} />
        <p className="rounded-2xl rounded-tl-md border border-gray-200 bg-white px-3.5 py-2.5 text-[14px] leading-relaxed text-gray-800">
          Hi, I’m {MASCOT_NAME}! Ask me anything about Crazy Seal: which products you need, how to put it on, shipping, returns or your warranty. I can look up your order too.
        </p>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={onTrack} className={pick}>
          <Package className="h-4 w-4 shrink-0" aria-hidden="true" />
          Where’s my order?
        </button>
        <button type="button" disabled={busy} onClick={() => ask('How much Crazy Seal do I need for my roof?')} className={pick}>
          <Calculator className="h-4 w-4 shrink-0" aria-hidden="true" />
          How much do I need?
        </button>
        <button type="button" disabled={busy} onClick={() => ask('How do I register my warranty, and what does it cover?')} className={pick}>
          <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
          My warranty
        </button>
        <button type="button" disabled={busy} onClick={() => ask('Part of my order arrived damaged or I want to return something. What do I do?')} className={pick}>
          <PackageX className="h-4 w-4 shrink-0" aria-hidden="true" />
          Returns or damage
        </button>
        <button type="button" disabled={busy} onClick={() => ask('Can someone install it for me? How do I find an installer near me?')} className={pick}>
          <MapPin className="h-4 w-4 shrink-0" aria-hidden="true" />
          Find an installer
        </button>
        <button type="button" onClick={onPerson} className={pick}>
          <UserRound className="h-4 w-4 shrink-0" aria-hidden="true" />
          Talk to a person
        </button>
      </div>
      {busy && <p className="px-1 text-[12.5px] text-gray-500">One moment…</p>}
      <p className="px-1 text-[12.5px] leading-relaxed text-gray-500">
        Rather call?{' '}
        <a href={`tel:${SUPPORT_PHONE_TEL}`} className="font-semibold text-[#003365] underline-offset-2 hover:underline">
          {SUPPORT_PHONE}
        </a>
        , Mon–Fri 9AM–6PM EST, or email{' '}
        <a href={`mailto:${SUPPORT_EMAIL}`} className="font-semibold text-[#003365] underline-offset-2 hover:underline">
          {SUPPORT_EMAIL}
        </a>
        .
      </p>
    </div>
  )
}

function HandoffForm({
  initialMessage = '',
  saved,
  onSent,
  sent,
  again = false,
  number,
  onBack,
}: {
  initialMessage?: string
  saved: Saved | null
  onSent: (number: number, conversation: Saved | null) => void
  sent: boolean
  /** Opened again after a request was sent: nothing new was sent, so say where to add to it. */
  again?: boolean
  number: number | null
  onBack: () => void
}) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [message, setMessage] = useState(initialMessage)
  const [website, setWebsite] = useState('')
  const [token, setToken] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const turnstileRef = useRef<TurnstileInstance>(null)

  if (sent) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
        <div className="grid h-12 w-12 place-items-center rounded-full bg-[#F9EA1C] text-[#003365]">
          <UserRound className="h-6 w-6" />
        </div>
        {again ? (
          <>
            <p className="text-base font-bold text-[#003365]">You already have {number ? `request #${number}` : 'a request'} with our team</p>
            <p className="text-sm text-gray-600">To add something, like an order number or what went wrong, reply to the email we sent you. The team’s replies also show up here.</p>
          </>
        ) : (
          <>
            <p className="text-base font-bold text-[#003365]">Sent{number ? ` (request #${number})` : ''}</p>
            <p className="text-sm text-gray-600">A member of the Crazy Seal team will reply by email, usually within one business day. Replies also show up here.</p>
          </>
        )}
        <p className="text-sm text-gray-600">Urgent? Call {SUPPORT_PHONE}, Mon–Fri 9AM–6PM EST.</p>
        <button type="button" onClick={onBack} className="mt-2 text-sm font-semibold text-[#003365] underline">
          Back to chat
        </button>
      </div>
    )
  }

  // 16px on phones, so iOS doesn't zoom the page when a field is tapped.
  const field = 'w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-[16px] text-gray-900 sm:text-[14px] focus:border-[#003365] focus:outline-none focus:ring-2 focus:ring-[#003365]/20'

  return (
    <form
      className="flex flex-1 flex-col gap-2.5 overflow-y-auto p-4"
      onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true)
        setError(null)
        try {
          const res = await fetch('/api/assistant/handoff/', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              conversationId: saved?.id,
              token: saved?.token,
              name,
              email,
              phone,
              message,
              website,
              turnstileToken: token,
              pageUrl: window.location.pathname,
            }),
          })
          const data = (await res.json()) as { error?: string; number?: number; conversationId?: string; token?: string }
          if (!res.ok) {
            setError(data.error || 'Could not send. Please try again.')
            turnstileRef.current?.reset()
            setToken(null)
            return
          }
          onSent(data.number ?? 0, data.conversationId && data.token ? { id: data.conversationId, token: data.token } : null)
        } finally {
          setBusy(false)
        }
      }}
    >
      <p className="text-[13.5px] text-gray-600">
        Tell us what’s going on and a person on the Crazy Seal team will get back to you.{saved ? ' We’ll see your chat with the assistant too.' : ''}
      </p>
      <input className={field} placeholder="Your name" value={name} onChange={(e) => setName(e.target.value)} required autoComplete="name" />
      <input className={field} placeholder="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
      <input className={field} placeholder="Phone (optional)" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" />
      <textarea className={`${field} min-h-[110px]`} placeholder="How can we help?" value={message} onChange={(e) => setMessage(e.target.value)} required maxLength={4000} />
      <input type="text" tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} className="hidden" aria-hidden="true" />
      {!saved && <FormTurnstile id="site-handoff-turnstile" turnstileRef={turnstileRef} onToken={setToken} />}
      {error && <p className="text-[13px] text-red-600">{error}</p>}
      <button
        type="submit"
        disabled={busy || (!saved && !token && process.env.NODE_ENV === 'production')}
        className="mt-1 flex items-center justify-center gap-2 rounded-xl bg-[#003365] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#002347] disabled:opacity-50"
      >
        {busy && <Loader2 className="h-4 w-4 animate-spin" />}
        Send to the team
      </button>
    </form>
  )
}
