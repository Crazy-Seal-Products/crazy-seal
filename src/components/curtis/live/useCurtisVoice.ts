'use client'

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { canTalkLive, CurtisVoiceClient, type VoiceClientOptions, type VoiceSnapshot } from './voice-client'

/**
 * A voice conversation with Curtis Live for the admin (./voice-client.ts). Each Talk makes a new
 * conversation; the latest options are used without restarting it. Leaving the admin hangs up and
 * lets go of the microphone.
 */

const IDLE: VoiceSnapshot = { phase: 'idle', activity: 'listening', muted: false, elapsedSeconds: 0, maxSeconds: 0, working: 0, message: null, blocked: false, failure: null }
/** After this many failed starts in a row (not the microphone), Talk uses live words for the rest of the visit. */
const GIVE_UP_AFTER = 2
const noSubscription = () => () => {}

export interface CurtisVoice {
  /** This browser can (a microphone, an AudioWorklet, WebSockets). */
  supported: boolean
  /**
   * Worth trying: supported, not refused for good (switched off, today's minutes), and not failed to
   * connect twice in a row. Otherwise Talk falls back to live words.
   */
  usable: boolean
  snap: VoiceSnapshot
  /** connecting, live or hanging up */
  active: boolean
  start: () => void
  end: (reason?: 'ended' | 'new_conversation') => void
  setMuted: (muted: boolean) => void
  note: (kind: 'thinking' | 'commentary', text: string) => void
  /** Mic and Curtis levels (0..1) right now, for the picture. */
  levels: () => { input: number; output: number }
}

export function useCurtisVoice(opts: VoiceClientOptions): CurtisVoice {
  const supported = useSyncExternalStore(noSubscription, () => canTalkLive(window), () => false)
  const [client, setClient] = useState<CurtisVoiceClient | null>(null)
  // Failed starts in a row (a microphone refusal doesn't count: live words would need it too).
  const [failures, setFailures] = useState(0)
  const clientRef = useRef<CurtisVoiceClient | null>(null)
  const latest = useRef(opts)
  useEffect(() => {
    latest.current = opts
  })

  const subscribe = useCallback((cb: () => void) => (client ? client.subscribe(cb) : () => {}), [client])
  const snap = useSyncExternalStore(subscribe, () => client?.getSnapshot() ?? IDLE, () => IDLE)

  // Leaving the admin hangs up (the client is made on a tap, so a development double mount never meets one).
  useEffect(() => () => clientRef.current?.dispose(), [])

  const start = useCallback(() => {
    const phase = clientRef.current?.getSnapshot().phase
    if (phase === 'connecting' || phase === 'live' || phase === 'ending') return
    clientRef.current?.dispose()
    const c = new CurtisVoiceClient({
      onHandOff: (h) => latest.current.onHandOff(h),
      onTurn: (t) => latest.current.onTurn?.(t),
      board: () => latest.current.board(),
      recent: () => latest.current.recent?.() ?? [],
    })
    clientRef.current = c
    setClient(c)
    void c.start().then(() => {
      const s = c.getSnapshot()
      if (s.phase === 'live') setFailures(0)
      else if (s.phase === 'error' && s.failure === 'other') setFailures((n) => n + 1)
    })
  }, [])

  const active = snap.phase === 'connecting' || snap.phase === 'live' || snap.phase === 'ending'
  return {
    supported,
    usable: supported && !snap.blocked && failures < GIVE_UP_AFTER,
    snap,
    active,
    start,
    end: (reason) => void clientRef.current?.end(reason),
    setMuted: (m) => clientRef.current?.setMuted(m),
    note: (kind, text) => clientRef.current?.note(kind, text),
    levels: () => clientRef.current?.levels() ?? { input: 0, output: 0 },
  }
}
