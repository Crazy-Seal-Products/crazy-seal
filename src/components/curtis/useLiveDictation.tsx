'use client'

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { microphoneError, POLICY_RELOAD } from './dictation'
import { policyAllows } from './media'
import {
  canLiveDictate,
  EMPTY_TRANSCRIPT,
  handsFreeStep,
  type HandsFreeState,
  LiveTranscriber,
  liveText,
  NEW_SILENCE_WATCH,
  silentMicrophoneMessage,
  startCapture,
  watchSilence,
} from '@/lib/voice/live-dictation'

/**
 * Live dictation for Curtis Live (src/lib/voice/live-dictation.ts does the work): the person's words
 * show while they talk.
 *
 *   mode 'dictate'    `text` grows as they talk; stop() waits for the last words and resolves with
 *                     the final text (which also stays in `text` until the next start or cancel).
 *   mode 'handsfree'  each time they finish a thought (settled words, then a pause of about 1.2 s),
 *                     onUtterance gets it and it leaves `text`. Listening goes on until stop(),
 *                     cancel() or maxMs (default 10 minutes; then it stops by itself and `notice`
 *                     says so). On stop() whatever is left goes to onUtterance too.
 *
 * When something fails (the microphone, the pass, the connection) `error` gets a plain message, the
 * state goes back to idle, and whatever was on screen stays in `text`; the page can fall back to
 * record-then-transcribe (useDictation). `failure` says which kind, so the page knows whether that
 * fallback would help: 'live' (the live connection) yes; 'microphone' and 'silent' no, the same
 * microphone would fail again.
 *
 * The microphone, the audio context and the connection are let go on stop, cancel, failure and
 * when the component unmounts.
 */

export type LiveDictationMode = 'dictate' | 'handsfree'
export type LiveDictationState = 'idle' | 'starting' | 'listening' | 'finishing'
export type LiveDictationFailure = 'microphone' | 'silent' | 'live'

export interface LiveDictation {
  /** This browser can do live dictation (a microphone, an AudioWorklet, WebSockets). */
  supported: boolean
  state: LiveDictationState
  /** The words on screen: settled, then the ones still in progress. Hands-free: only what hasn't been handed over. */
  text: string
  /** Why it stopped, in plain words; null when it didn't fail. */
  error: string | null
  /** What kind of failure `error` is. */
  failure: LiveDictationFailure | null
  /** Something to tell the person that isn't a failure (it stopped by itself after maxMs). */
  notice: string | null
  /** Opens the microphone and starts listening. */
  start: () => void
  /** Stops listening and waits for the last words. Dictate: resolves with the final text. Hands-free: the rest goes to onUtterance, resolves ''. */
  stop: () => Promise<string>
  /** Stops at once and throws everything away. */
  cancel: () => void
  /** How long it has been listening. */
  elapsedMs: number
}

export interface LiveDictationOptions {
  mode: LiveDictationMode
  /** Hands-free: each finished thought. */
  onUtterance?: (text: string) => void
  /** Stops by itself after this long (default 10 minutes). */
  maxMs?: number
}

export const LIVE_MAX_MS = 10 * 60 * 1000
const HANDS_FREE_TICK_MS = 200

const noSubscription = () => () => {}

interface Session {
  gen: number
  /** The mode it started in (a change of mode applies from the next start). */
  mode: LiveDictationMode
  stream: MediaStream | null
  ctx: AudioContext | null
  detach: (() => void) | null
  live: LiveTranscriber | null
  timeouts: number[]
  intervals: number[]
  handsFree: HandsFreeState
  /** Set once stop() has begun: a second stop() gets the same answer. */
  stopping: Promise<string> | null
}

/** Lets go of the microphone, the audio and the timers (not the connection: finish or abort it first). */
function releaseAudio(s: Session) {
  s.timeouts.forEach((t) => window.clearTimeout(t))
  s.intervals.forEach((t) => window.clearInterval(t))
  s.timeouts = []
  s.intervals = []
  s.detach?.()
  s.detach = null
  s.stream?.getTracks().forEach((t) => t.stop())
  s.stream = null
  void s.ctx?.close().catch(() => {})
  s.ctx = null
}

/** The session for start number `gen`, or null when a cancel, a failure or a newer start replaced it. */
function sessionFor(session: { current: Session | null }, generation: { current: number }, gen: number): Session | null {
  return session.current?.gen === gen && generation.current === gen ? session.current : null
}

function minutes(ms: number): string {
  const m = Math.round(ms / 60_000)
  return m >= 1 ? `${m} minute${m === 1 ? '' : 's'}` : `${Math.round(ms / 1000)} seconds`
}

export function useLiveDictation({ mode, onUtterance, maxMs = LIVE_MAX_MS }: LiveDictationOptions): LiveDictation {
  const supported = useSyncExternalStore(noSubscription, () => canLiveDictate(window), () => false)
  const [state, setState] = useState<LiveDictationState>('idle')
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [failure, setFailure] = useState<LiveDictationFailure | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [startedAt, setStartedAt] = useState(0)
  const [now, setNow] = useState(0)
  const session = useRef<Session | null>(null)
  // Each start gets a number; anything that arrives for an older one (after cancel or a failure) is dropped.
  const generation = useRef(0)
  // The options as of the last render, so a new onUtterance is used without restarting.
  const latest = useRef({ mode, onUtterance, maxMs })
  useEffect(() => {
    latest.current = { mode, onUtterance, maxMs }
  })

  useEffect(() => {
    if (state !== 'listening') return
    const tick = window.setInterval(() => setNow(Date.now()), 500)
    return () => window.clearInterval(tick)
  }, [state])

  const fail = useCallback((gen: number, message: string, kind: LiveDictationFailure) => {
    const s = sessionFor(session, generation, gen)
    if (!s) return
    generation.current++
    session.current = null
    s.live?.abort()
    releaseAudio(s)
    setError(message)
    setFailure(kind)
    setState('idle')
  }, [])

  const cancel = useCallback(() => {
    generation.current++
    const s = session.current
    session.current = null
    if (s) {
      s.live?.abort()
      releaseAudio(s)
    }
    setState('idle')
    setText('')
    setError(null)
    setFailure(null)
  }, [])

  // Leaving the page or closing the panel lets go of the microphone and the connection.
  useEffect(() => cancel, [cancel])

  /** Hands-free: hands over a finished thought when there is one, and shows what's left. */
  const handsFreeCheck = useCallback((gen: number) => {
    const s = sessionFor(session, generation, gen)
    if (!s?.live || s.stopping) return
    const { state: next, utterance } = handsFreeStep({ ...s.handsFree, transcript: s.live.transcript }, Date.now())
    s.handsFree = next
    if (!utterance) return
    s.live.replace(next.transcript)
    setText(liveText(next.transcript))
    latest.current.onUtterance?.(utterance)
  }, [])

  const stop = useCallback((): Promise<string> => {
    const s = session.current
    if (!s) return Promise.resolve('')
    if (s.stopping) return s.stopping
    const live = s.live
    if (!live || !s.detach) {
      // Still opening the microphone: nothing was said yet.
      cancel()
      return Promise.resolve('')
    }
    const gen = s.gen
    s.stopping = (async () => {
      setState('finishing')
      // The person is done talking: the microphone goes now, the last words come over the connection.
      releaseAudio(s)
      const result = await live.finish()
      if (!sessionFor(session, generation, gen)) return ''
      session.current = null
      setState('idle')
      if (s.mode === 'handsfree') {
        setText('')
        if (result.rest) latest.current.onUtterance?.(result.rest)
        return ''
      }
      setText(result.text)
      if (!result.ok && !result.text) {
        setError('Live dictation didn’t catch anything. Try again, or type it.')
        setFailure('live')
      }
      return result.text
    })()
    return s.stopping
  }, [cancel])

  const start = useCallback(async () => {
    if (session.current) return
    // An admin page opened by an in-app link from a page without the microphone keeps that page's
    // rules until it reloads (see next.config.ts).
    if (policyAllows(document, 'microphone') === false) {
      setError(POLICY_RELOAD)
      setFailure('microphone')
      return
    }
    const gen = ++generation.current
    const { mode: sessionMode, maxMs: limit } = latest.current
    const s: Session = {
      gen,
      mode: sessionMode,
      stream: null,
      ctx: null,
      detach: null,
      live: null,
      timeouts: [],
      intervals: [],
      handsFree: { transcript: EMPTY_TRANSCRIPT, shown: '', quietSince: Date.now() },
      stopping: null,
    }
    session.current = s
    setError(null)
    setFailure(null)
    setNotice(null)
    setText('')
    setState('starting')

    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
    } catch (err) {
      return fail(gen, microphoneError(err), 'microphone')
    }
    if (!sessionFor(session, generation, gen)) return stream.getTracks().forEach((t) => t.stop())
    s.stream = stream
    const micLabel = stream.getAudioTracks()[0]?.label

    const live = new LiveTranscriber({
      onChange: () => {
        if (!sessionFor(session, generation, gen)) return
        if (s.mode === 'handsfree') handsFreeCheck(gen)
        setText(liveText(live.transcript))
      },
      onFail: (message) => fail(gen, message, 'live'),
    })
    s.live = live

    let silence = NEW_SILENCE_WATCH
    try {
      const ctx = new AudioContext()
      s.ctx = ctx
      await ctx.resume().catch(() => {})
      const source = ctx.createMediaStreamSource(stream)
      const detach = await startCapture(ctx, source, (pcm) => {
        if (!sessionFor(session, generation, gen)) return
        if (silence.verdict === 'listening') {
          silence = watchSilence(silence, pcm)
          if (silence.verdict === 'silent') return fail(gen, silentMicrophoneMessage(micLabel), 'silent')
        }
        live.send(pcm.buffer as ArrayBuffer)
      })
      if (!sessionFor(session, generation, gen)) return detach()
      s.detach = detach
    } catch {
      return fail(gen, 'Live dictation couldn’t start in this browser. Try again, or type it.', 'live')
    }

    // The pass and the connection: the audio captured meanwhile is held and sent once it opens.
    void live.connect()

    s.timeouts.push(
      window.setTimeout(() => {
        if (!sessionFor(session, generation, gen)) return
        setNotice(`Stopped listening after ${minutes(limit)}. Tap the microphone to keep going.`)
        void stop()
      }, limit),
    )
    if (s.mode === 'handsfree') s.intervals.push(window.setInterval(() => handsFreeCheck(gen), HANDS_FREE_TICK_MS))
    const t = Date.now()
    setStartedAt(t)
    setNow(t)
    setState('listening')
  }, [fail, handsFreeCheck, stop])

  return {
    supported,
    state,
    text,
    error,
    failure,
    notice,
    start: () => void start(),
    stop,
    cancel,
    elapsedMs: state === 'listening' ? Math.max(0, now - startedAt) : 0,
  }
}
