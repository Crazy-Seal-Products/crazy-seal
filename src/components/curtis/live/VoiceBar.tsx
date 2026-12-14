'use client'

import { useEffect, useRef } from 'react'
import { Loader2, Mic, MicOff, PhoneOff } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { clock, VOICE_IDLE_WORDS } from '@/lib/agent/live/voice'
import { MASCOT_HEAD } from '@/components/onboarding/mascot'
import { InfoTip } from '@/components/portal/admin/InfoTip'
import type { CurtisVoice } from './useCurtisVoice'

/**
 * The bar above the box while talking with Curtis out loud: his face (it pulses with his voice, or
 * yours), what he's doing, the time, Mute and End.
 */
export function VoiceBar({ voice, busy, docked = false }: { voice: CurtisVoice; busy: boolean; docked?: boolean }) {
  const { snap } = voice
  const ring = useRef<HTMLSpanElement>(null)
  const endButton = useRef<HTMLButtonElement>(null)
  // Talk is replaced by this bar: keyboard focus moves to End rather than falling to the page.
  useEffect(() => { if (!docked) endButton.current?.focus({ preventScroll: true }) }, [docked])
  const levels = useRef(voice.levels)
  useEffect(() => {
    levels.current = voice.levels
  })

  // The ring follows the sound each frame (straight to the element, not through React).
  useEffect(() => {
    if (snap.phase !== 'live') return
    let frame = 0
    const step = () => {
      const { input, output } = levels.current()
      const level = Math.max(output, input * 0.7)
      if (ring.current) ring.current.style.transform = `scale(${1 + Math.min(0.35, level * 0.45)})`
      frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [snap.phase])

  const working = snap.working > 0 || busy
  const label =
    snap.phase === 'connecting'
      ? 'Calling Curtis…'
      : snap.phase === 'ending'
        ? 'Hanging up…'
        : snap.muted
          ? 'Muted: Curtis can’t hear you'
          : snap.activity === 'speaking'
            ? 'Curtis is talking'
            : working
              ? 'Working on it…'
              : 'Listening'

  return (
    <div className={twMerge('flex min-w-0 items-center gap-2.5 px-2.5 py-2 sm:gap-3 sm:px-3', !docked && 'mb-2 rounded-2xl border border-adm-gold/40 bg-adm-gold/10')} role="group" aria-label="Talking with Curtis">
      <span className="relative grid h-10 w-10 shrink-0 place-items-center">
        <span
          ref={ring}
          aria-hidden="true"
          className={twMerge('absolute inset-0 rounded-full transition-transform duration-75', snap.activity === 'speaking' ? 'bg-adm-gold/45' : 'bg-adm-gold/20', snap.phase !== 'live' && 'animate-pulse')}
        />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={MASCOT_HEAD} alt="" className="relative h-9 w-9 rounded-full bg-gradient-to-b from-[#fff3d6] to-[#e8b04a] ring-2 ring-adm-gold/70" />
      </span>
      <div className="min-w-0 flex-1">
        {/* Only what he's doing is announced, not the clock every second. */}
        <p className="flex items-center gap-1.5 truncate text-[13px] font-medium text-adm-ink" aria-live="polite">
          {(snap.phase === 'connecting' || (working && snap.activity !== 'speaking')) && <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />}
          {label}
        </p>
        <p className="truncate text-[11.5px] tabular-nums text-adm-muted">
          {snap.phase === 'live' && snap.maxSeconds ? `${clock(snap.elapsedSeconds)} of ${clock(snap.maxSeconds)}` : 'Allow the microphone if asked'}
          <span className="hidden sm:inline"> · headphones help in a loud room</span>
        </p>
      </div>
      <InfoTip
        label="talking with Curtis"
        size="xs"
        className="shrink-0"
        help={{
          what: 'A live conversation: talk normally, and Curtis answers out loud while he does the work on the board.',
          points: [
            'Talk over him any time: he stops and listens.',
            'He tells you if something sounds off (a size, a missing email) and asks before anything goes to a customer.',
            `Mute keeps him from hearing you. End hangs up. Muted or not, he hangs up after ${VOICE_IDLE_WORDS} of quiet (the line costs while it’s open). Tap Talk to pick up where you left off.`,
            `One conversation runs up to ${snap.maxSeconds ? Math.round(snap.maxSeconds / 60) : 20} minutes.`,
            'Before he sends anything to a customer he tells you what and to whom; say yes after the card is on your screen (or press its button).',
            'On a phone, work takes the place of captions. Use the paperclip to attach a photo or PDF. End the call to type again.',
          ],
        }}
      />
      <button
        type="button"
        onClick={() => voice.setMuted(!snap.muted)}
        disabled={snap.phase !== 'live'}
        aria-pressed={snap.muted}
        aria-label={snap.muted ? 'Unmute' : 'Mute'}
        title={snap.muted ? 'Unmute' : 'Mute'}
        className={twMerge('grid h-10 w-10 shrink-0 place-items-center rounded-full border transition disabled:opacity-40', snap.muted ? 'border-adm-red/50 bg-red-500/10 text-adm-red' : 'border-adm-line bg-adm-input text-adm-text hover:text-adm-ink')}
      >
        {snap.muted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
      </button>
      <button
        ref={endButton}
        type="button"
        onClick={() => voice.end()}
        disabled={snap.phase === 'ending'}
        aria-label="End the conversation"
        title="End"
        className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-red-500 text-white shadow-[0_6px_16px_-6px_rgb(239_68_68/0.9)] transition hover:brightness-110 disabled:opacity-50"
      >
        <PhoneOff className="h-4 w-4" />
      </button>
    </div>
  )
}
