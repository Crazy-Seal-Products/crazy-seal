'use client'

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Loader2, Mic, Square } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import {
  canRecordAudio,
  encodeWav,
  formatElapsed,
  MAX_DICTATION_MS,
  microphoneError,
  MIN_DICTATION_BYTES,
  mixToMono,
  NOTHING_HEARD,
  OFFLINE,
  pickAudioType,
  POLICY_RELOAD,
  WAV_RATE,
  withDictation,
} from './dictation'
import { policyAllows } from './media'

/**
 * The microphone button for a text box (see dictation.ts): tap, talk, tap again, and what was said
 * is added to the end of the box a moment later. The person can keep typing meanwhile.
 */

export type DictationState = 'idle' | 'starting' | 'listening' | 'writing'

export interface Dictation {
  /** The browser can record from a microphone. */
  supported: boolean
  state: DictationState
  /** Recording, or opening the microphone, or writing it down: the box will still change. */
  working: boolean
  elapsedMs: number
  error: string | null
  /** Starts recording, or stops and writes it down. */
  toggle: () => void
  /** Stops at once and throws the recording away (the text was sent). */
  cancel: () => void
}

const noSubscription = () => () => {}

interface Session {
  recorder: MediaRecorder | null
  stream: MediaStream | null
  timer: number | null
}

/**
 * The recording as 16 kHz mono WAV: every transcription model reads it (the default one refuses the
 * WebM that Chrome and Firefox record). Decoding into a 16 kHz context resamples it on the way.
 */
async function toWav(blob: Blob): Promise<Blob> {
  const decoder = new OfflineAudioContext(1, 1, WAV_RATE)
  const decoded = await decoder.decodeAudioData(await blob.arrayBuffer())
  const channels = Array.from({ length: decoded.numberOfChannels }, (_, i) => decoded.getChannelData(i))
  return new Blob([encodeWav(mixToMono(channels), decoded.sampleRate)], { type: 'audio/wav' })
}

function release(s: Session | null) {
  if (!s) return
  if (s.timer != null) window.clearTimeout(s.timer)
  s.stream?.getTracks().forEach((t) => t.stop())
}

export function useDictation({
  value,
  onChange,
  max = Infinity,
  endpoint = '/api/admin/curtis/transcribe/',
}: {
  value: string
  onChange: (text: string) => void
  max?: number
  /** Where the recording is written down: the admin's route, or the contractor portal's (/api/portal/curtis/transcribe/). */
  endpoint?: string
}): Dictation {
  const supported = useSyncExternalStore(noSubscription, () => canRecordAudio(window), () => false)
  const [state, setState] = useState<DictationState>('idle')
  const [error, setError] = useState<string | null>(null)
  const [startedAt, setStartedAt] = useState(0)
  const [now, setNow] = useState(0)
  const session = useRef<Session | null>(null)
  // Each start gets a number; anything that arrives for an older one (after cancel) is dropped.
  const generation = useRef(0)
  // The box's text and setter as of the last render: the words go after what is there when they arrive.
  const latest = useRef({ value, onChange, max, endpoint })
  useEffect(() => {
    latest.current = { value, onChange, max, endpoint }
  })

  useEffect(() => {
    if (state !== 'listening') return
    const tick = window.setInterval(() => setNow(Date.now()), 500)
    return () => window.clearInterval(tick)
  }, [state])

  const cancel = useCallback(() => {
    generation.current++
    const s = session.current
    session.current = null
    if (s?.recorder && s.recorder.state !== 'inactive') {
      s.recorder.ondataavailable = null
      s.recorder.onstop = null
      try {
        s.recorder.stop()
      } catch {}
    }
    release(s)
    setState('idle')
    setError(null)
  }, [])

  // Leaving the page or closing the panel lets go of the microphone.
  useEffect(() => cancel, [cancel])

  async function write(blob: Blob, gen: number) {
    if (blob.size < MIN_DICTATION_BYTES) {
      setState('idle')
      return setError(NOTHING_HEARD)
    }
    setState('writing')
    try {
      // As recorded when the browser can't convert it: the server's fallback model reads WebM and Ogg.
      const upload = await toWav(blob).catch(() => blob)
      if (gen !== generation.current) return
      const res = await fetch(latest.current.endpoint, { method: 'POST', headers: { 'Content-Type': upload.type || 'audio/webm' }, body: upload })
      const data = (await res.json().catch(() => ({}))) as { text?: string; error?: string }
      if (gen !== generation.current) return
      if (!res.ok) return setError(data.error ?? 'Your words couldn’t be written down this time. Try again, or type it.')
      const heard = (data.text ?? '').trim()
      if (!heard) return setError(NOTHING_HEARD)
      const { value: current, onChange: set, max: limit } = latest.current
      set(withDictation(current, heard, limit))
    } catch {
      if (gen === generation.current) setError(OFFLINE)
    } finally {
      if (gen === generation.current) setState('idle')
    }
  }

  async function start() {
    // An admin page opened by an in-app link from a page without the microphone keeps that page's
    // rules until it reloads (see next.config.ts); the Curtis launcher reloads it, this is a backstop.
    if (policyAllows(document, 'microphone') === false) return setError(POLICY_RELOAD)
    setError(null)
    const gen = ++generation.current
    const s: Session = { recorder: null, stream: null, timer: null }
    session.current = s
    setState('starting')
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
    } catch (err) {
      if (gen !== generation.current) return
      session.current = null
      setState('idle')
      return setError(microphoneError(err))
    }
    if (gen !== generation.current) return stream.getTracks().forEach((t) => t.stop())
    s.stream = stream
    const type = pickAudioType((t) => MediaRecorder.isTypeSupported(t))
    let recorder: MediaRecorder
    try {
      recorder = new MediaRecorder(stream, type ? { mimeType: type, audioBitsPerSecond: 48_000 } : undefined)
    } catch {
      session.current = null
      release(s)
      setState('idle')
      return setError('The microphone couldn’t start recording. Try again, or type it.')
    }
    s.recorder = recorder
    const chunks: Blob[] = []
    recorder.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data)
    }
    recorder.onstop = () => {
      if (session.current === s) session.current = null
      release(s)
      if (gen !== generation.current) return
      void write(new Blob(chunks, { type: recorder.mimeType || type || 'audio/webm' }), gen)
    }
    // One minute at most (MAX_DICTATION_MS): then it stops and writes down what it has.
    s.timer = window.setTimeout(() => {
      if (recorder.state === 'recording') recorder.stop()
    }, MAX_DICTATION_MS)
    recorder.start(1000)
    const t = Date.now()
    setStartedAt(t)
    setNow(t)
    setState('listening')
  }

  const toggle = () => {
    if (state === 'listening') {
      const r = session.current?.recorder
      if (r && r.state === 'recording') r.stop()
    } else if (state === 'starting') {
      cancel()
    } else if (state === 'idle') {
      void start()
    }
  }

  return { supported, state, working: state !== 'idle', elapsedMs: state === 'listening' ? now - startedAt : 0, error, toggle, cancel }
}

/** The microphone button. Nothing shows where the browser can't record. */
export function DictateButton({ dictation, disabled, className }: { dictation: Dictation; disabled?: boolean; className?: string }) {
  if (!dictation.supported) return null
  const { state } = dictation
  const label = state === 'listening' ? 'Stop and write it down' : state === 'writing' ? 'Writing it down…' : state === 'starting' ? 'Cancel' : 'Dictate: say it instead of typing'
  return (
    <button
      type="button"
      onClick={dictation.toggle}
      disabled={disabled || state === 'writing'}
      aria-pressed={state === 'listening'}
      aria-label={label}
      title={label}
      className={twMerge(
        'relative grid h-10 w-10 shrink-0 place-items-center rounded-lg border transition disabled:opacity-40',
        state === 'listening' ? 'border-red-400/60 bg-red-500/10 text-adm-red' : 'border-adm-line bg-adm-input text-adm-muted hover:border-adm-blue-bright/60 hover:text-adm-ink',
        className,
      )}
    >
      {state === 'listening' && <span aria-hidden className="absolute inset-1.5 animate-ping rounded-full bg-red-500/20 motion-reduce:hidden" />}
      {state === 'listening' ? (
        <Square className="relative h-3.5 w-3.5 fill-current" />
      ) : state === 'idle' ? (
        <Mic className="relative h-4 w-4" />
      ) : (
        <Loader2 className="relative h-4 w-4 animate-spin" />
      )}
    </button>
  )
}

/** What dictation is doing, or why it stopped. */
export function DictationNote({ dictation, className }: { dictation: Dictation; className?: string }) {
  const { state, error } = dictation
  const text =
    state === 'starting'
      ? 'Opening the microphone… Allow it if your browser asks.'
      : state === 'listening'
        ? `Listening ${formatElapsed(dictation.elapsedMs)}. Tap ■ when you’re done.`
        : state === 'writing'
          ? 'Writing down what you said…'
          : error
  return (
    <p role="status" className={twMerge('text-[11.5px] leading-snug empty:hidden', error && state === 'idle' ? 'text-adm-red' : 'text-adm-muted', className)}>
      {text}
    </p>
  )
}
