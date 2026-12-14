'use client'

import {
  appendTranscriptDelta,
  spokenSince,
  VOICE_HEARTBEAT_MS,
  VOICE_IDLE_SECONDS,
  VOICE_IDLE_WORDS,
  VOICE_SAMPLE_RATE,
  VOICE_START_PATH,
  VOICE_USAGE_PATH,
  VOICE_WRAP_UP_SECONDS,
  type RecentLine,
  type VoiceTurn,
} from '@/lib/agent/live/voice'
import { VOICE_HANDOFF_FAILED, VOICE_WRAP_UP } from '@/lib/agent/live/voice-prompt'
import type { WorkItem } from '@/lib/agent/live/work'

/**
 * One voice conversation with Curtis Live, in the browser (src/lib/agent/live/voice.ts):
 *
 *   POST /api/admin/curtis/live/voice  -> single-use pass + session.start + the signed ticket
 *   wss://ai-gateway.vercel.sh/v1/live/sessions (subprotocols ai-gateway-realtime.v1, ai-gateway-auth.<pass>)
 *     -> session.start, then session.input_audio.append (PCM16, 24 kHz, 40 ms pieces)
 *     <- session.output_audio.delta (played back to back), *_transcript.delta (captions),
 *        session.delegation.created (hand-off), session.usage.updated, session.closed
 *     -> session.commentary.append on the hand-off (what to say), session.thinking.append (notes)
 *
 * Hand-offs run one at a time: the page sends what was said since the last one to Curtis Live's
 * agent and the answer goes back to GPT-Live to say. The microphone goes through an AudioWorklet
 * (resampled to 24 kHz PCM16, never MediaRecorder output). Ported from Vibration Fit's VIVA Plus
 * client, which found two bugs worth keeping fixed: each capture piece is sized from a constant
 * (postMessage empties the last one), and React's mount-unmount-mount must not dispose a
 * connection mid-start (the hook waits a tick).
 */

export type VoicePhase = 'idle' | 'connecting' | 'live' | 'ending' | 'ended' | 'error'
export type VoiceActivity = 'listening' | 'thinking' | 'speaking'

export interface VoiceSnapshot {
  phase: VoicePhase
  activity: VoiceActivity
  muted: boolean
  elapsedSeconds: number
  maxSeconds: number
  /** Hand-offs in flight: his back office is working. */
  working: number
  /** Why it ended or failed, in plain words (null for an ordinary end). */
  message: string | null
  /** The start was refused for a reason that won't change by trying again now (off, today's minutes). */
  blocked: boolean
  /** What kind of failure `message` is: the microphone (live words would fail too) or anything else. */
  failure: 'microphone' | 'other' | null
}

export interface VoiceHandOff {
  /** The rep's words since the last hand-off: the message for his back office. */
  rep: string
  /** What Curtis said meanwhile. */
  curtis: string[]
  /**
   * When those words began, by this browser's clock (with a margin, so never later than they did):
   * a card shown before then was on screen when they spoke.
   */
  wordsAt: number
  /** Aborted when the hand-off has given up (timed out): don't start the work after that. */
  signal: AbortSignal
}

/**
 * onHandOff throws this when his back office didn't do it. `keepWords`: nothing reached the server
 * and the failure may pass (the connection, a busy moment), so the words go again with the next
 * hand-off. Otherwise they're done with: resending could do the work twice, or never get through.
 */
export class HandOffFailed extends Error {
  constructor(
    message: string,
    readonly keepWords = false,
  ) {
    super(message)
  }
}

export interface VoiceClientOptions {
  /** Runs a hand-off through his back office and resolves with what to say. */
  onHandOff: (h: VoiceHandOff) => Promise<string>
  /** A caption turn started or grew. */
  onTurn?: (turn: VoiceTurn) => void
  /** The work board as it is now (for his instructions at the start). */
  board: () => WorkItem[]
  /** The conversation's last lines, so a new call picks up where the last one left off. */
  recent?: () => RecentLine[]
}

interface StartAnswer {
  session?: string
  token?: string
  expiresAt?: number | null
  socketUrl?: string
  maxSeconds?: number
  start?: Record<string, unknown>
  error?: string
  code?: string
}

interface LiveEvent {
  type?: string
  delta?: unknown
  start_ms?: unknown
  end_ms?: unknown
  usage?: { seconds?: unknown }
  delegation?: { id?: unknown }
  error?: { message?: string }
}

const CLOSE_WAIT_MS = 6000
/** Mic level (RMS, 0..1) at which the rep counts as talking. */
const VOICE_LEVEL = 0.035
/** Curtis's output above this level counts as him talking (GPT-Live streams silence too). */
const SPEAKING_LEVEL = 0.01
/** Before a hand-off, the rep's last words get this long to finish arriving. */
const SETTLE_MS = 600
const SETTLE_MAX_MS = 2000
/** A hand-off that hasn't answered by now has failed (the agent's route stops at 120 s). */
const HAND_OFF_TIMEOUT_MS = 130_000
/** The session's timeline starts a little after session.started arrives; words are dated this much earlier to be safe. */
const WORDS_MARGIN_MS = 1500
/** The most one hand-off carries (the message limit is 2,000): older words beyond it are let go. */
const HAND_OFF_MAX_CHARS = 1800
/** With no new words, a hand-off is answered here, never by sending old words again. */
const NOTHING_NEW = 'Nothing new was said for you to do. Carry on the conversation; if they asked for something, ask them to say it again.'
const BLOCKING = new Set(['off', 'person_day', 'site_day', 'not_configured', 'rate_limited', 'env_off'])

const WORKLET = `
class CurtisVoiceCapture extends AudioWorkletProcessor {
  constructor(options) {
    super()
    this.ratio = sampleRate / options.processorOptions.targetRate
    this.size = Math.round(options.processorOptions.targetRate * 0.04)
    this.pos = 0
    this.prev = 0
    this.chunk = new Int16Array(this.size)
    this.fill = 0
  }
  process(inputs) {
    const input = inputs[0] && inputs[0][0]
    if (!input) return true
    while (this.pos < input.length) {
      const i = Math.floor(this.pos)
      const frac = this.pos - i
      const a = i === 0 ? this.prev : input[i - 1]
      const b = input[i]
      let s = a + (b - a) * frac
      s = s < -1 ? -1 : s > 1 ? 1 : s
      this.chunk[this.fill++] = s < 0 ? s * 0x8000 : s * 0x7fff
      if (this.fill === this.size) {
        // Posting transfers the buffer (this.chunk is left at length 0): the next one is sized from this.size.
        this.port.postMessage(this.chunk.buffer, [this.chunk.buffer])
        this.chunk = new Int16Array(this.size)
        this.fill = 0
      }
      this.pos += this.ratio
    }
    this.pos -= input.length
    this.prev = input[input.length - 1]
    return true
  }
}
registerProcessor('curtis-voice-capture', CurtisVoiceCapture)
`

function toBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + 0x8000)))
  return btoa(binary)
}

function fromBase64Pcm16(b64: string): Float32Array<ArrayBuffer> {
  const binary = atob(b64)
  const len = binary.length - (binary.length % 2)
  const out = new Float32Array(new ArrayBuffer(len * 2))
  for (let i = 0, j = 0; i < len; i += 2, j++) {
    let v = binary.charCodeAt(i) | (binary.charCodeAt(i + 1) << 8)
    if (v >= 0x8000) v -= 0x10000
    out[j] = v / 0x8000
  }
  return out
}

function rms(analyser: AnalyserNode | null, buffer: Float32Array<ArrayBuffer> | null): number {
  if (!analyser || !buffer) return 0
  analyser.getFloatTimeDomainData(buffer)
  let sum = 0
  for (let i = 0; i < buffer.length; i++) sum += buffer[i] * buffer[i]
  return Math.sqrt(sum / buffer.length)
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = window.setTimeout(() => reject(new HandOffFailed('timed out', true)), ms)
    p.then(
      (v) => {
        window.clearTimeout(t)
        resolve(v)
      },
      (e) => {
        window.clearTimeout(t)
        reject(e)
      },
    )
  })
}

/** This browser can hold a voice conversation (a microphone, an AudioWorklet, WebSockets). */
export function canTalkLive(w: Window): boolean {
  return w.isSecureContext !== false && typeof w.navigator?.mediaDevices?.getUserMedia === 'function' && typeof w.AudioWorkletNode === 'function' && typeof w.WebSocket === 'function'
}

export class CurtisVoiceClient {
  private snap: VoiceSnapshot = { phase: 'idle', activity: 'listening', muted: false, elapsedSeconds: 0, maxSeconds: 0, working: 0, message: null, blocked: false, failure: null }
  private listeners = new Set<(s: VoiceSnapshot) => void>()

  private ws: WebSocket | null = null
  private ctx: AudioContext | null = null
  private stream: MediaStream | null = null
  private source: MediaStreamAudioSourceNode | null = null
  private worklet: AudioWorkletNode | null = null
  private inAnalyser: AnalyserNode | null = null
  private outGain: GainNode | null = null
  private outAnalyser: AnalyserNode | null = null
  private inBuf: Float32Array<ArrayBuffer> | null = null
  private outBuf: Float32Array<ArrayBuffer> | null = null
  private playing = new Set<AudioBufferSourceNode>()
  private nextPlayTime = 0
  private lastOutputAt = 0
  private repWordsSinceReply = 0

  private ticket: string | null = null
  private started = false
  private usageSeconds = 0
  private startedAtMs = 0
  private heartbeat: number | null = null
  private ticker: number | null = null
  private wrapUpSent = false
  private finalized = false
  private disposed = false
  /** Why it was stopped before it finished starting (End, a new conversation, leaving the page). */
  private stopReason = 'left_page'
  private closeResolve: (() => void) | null = null
  private onPageHide = () => this.beaconFinal('left_page')
  /** Minute reports go one at a time, each with the ticket the last one answered with. */
  private reporting: Promise<void> = Promise.resolve()

  private turns: VoiceTurn[] = []
  private handed: Record<string, number> = {}
  private lastRepDeltaAt = 0
  private lastRepVoiceAt = 0
  private lastCurtisVoiceAt = 0
  private lastActivityAt = 0
  private handOffs: string[] = []
  private handingOff = false

  constructor(private readonly opts: VoiceClientOptions) {}

  subscribe(listener: (s: VoiceSnapshot) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getSnapshot = (): VoiceSnapshot => this.snap

  /** Mic and Curtis levels (0..1), for the picture. */
  levels(): { input: number; output: number } {
    return { input: this.snap.muted ? 0 : Math.min(1, rms(this.inAnalyser, this.inBuf) * 6), output: Math.min(1, rms(this.outAnalyser, this.outBuf) * 5) }
  }

  private set(patch: Partial<VoiceSnapshot>) {
    this.snap = { ...this.snap, ...patch }
    for (const l of this.listeners) l(this.snap)
  }

  /**
   * A note for Curtis (GPT-Live has no tools; this is how the page tells him things):
   * `thinking` is quiet context, `commentary` something to say now.
   */
  note(kind: 'thinking' | 'commentary', content: string) {
    const text = content.trim().slice(0, 1500)
    if (text && this.snap.phase === 'live') this.send({ type: `session.${kind}.append`, delegation_id: null, content: text })
  }

  async start(): Promise<void> {
    if (this.snap.phase !== 'idle') return
    this.set({ phase: 'connecting', message: null, blocked: false, failure: null })
    try {
      // The audio context inside the tap (Safari starts audio only from a gesture), then the microphone.
      const Ctx: typeof AudioContext = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      this.ctx = new Ctx({ latencyHint: 'interactive' })
      const resumed = this.ctx.state === 'suspended' ? this.ctx.resume() : Promise.resolve()
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } })
      await resumed
      this.stopIfDisposed()

      const res = await fetch(VOICE_START_PATH, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ work: this.opts.board(), recent: this.opts.recent?.() ?? [] }) })
      const data = (await res.json().catch(() => ({}))) as StartAnswer
      if (!res.ok || !data.token || !data.session || !data.socketUrl || !data.start) {
        throw Object.assign(new Error(data.error || 'Curtis couldn’t pick up just now. Try again in a moment.'), { blocked: BLOCKING.has(data.code ?? '') })
      }
      if (data.expiresAt && Date.now() >= data.expiresAt * 1000) throw new Error('The connection expired before it opened. Try again.')
      this.ticket = data.session
      this.set({ maxSeconds: data.maxSeconds ?? 0 })
      this.stopIfDisposed()
      await this.audioGraph()
      this.stopIfDisposed()
      await this.openSocket(data.socketUrl, data.token, data.start)
    } catch (err) {
      if (this.disposed) {
        await this.teardown()
        if (this.ticket) void this.sendFinal(this.stopReason, null)
        return
      }
      const microphone = err instanceof DOMException && ['NotAllowedError', 'SecurityError', 'NotFoundError', 'NotReadableError'].includes(err.name)
      const message =
        err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'SecurityError')
          ? 'Curtis needs your microphone to hear you. Allow it in your browser’s settings for this site, then try again.'
          : err instanceof DOMException && err.name === 'NotFoundError'
            ? 'No microphone was found. Plug one in or pick one in your sound settings, then try again.'
            : err instanceof Error
              ? err.message
              : 'Curtis couldn’t pick up just now.'
      await this.teardown()
      if (this.ticket) void this.sendFinal('start_failed', message)
      const phase = this.snap.phase as VoicePhase
      if (phase === 'ending' || phase === 'ended') return
      this.set({ phase: 'error', message, blocked: Boolean((err as { blocked?: boolean }).blocked), failure: microphone ? 'microphone' : 'other' })
    }
  }

  private async audioGraph() {
    const ctx = this.ctx!
    const url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }))
    try {
      await ctx.audioWorklet.addModule(url)
    } finally {
      URL.revokeObjectURL(url)
    }
    this.source = ctx.createMediaStreamSource(this.stream!)
    this.inAnalyser = ctx.createAnalyser()
    this.inAnalyser.fftSize = 1024
    this.inBuf = new Float32Array(new ArrayBuffer(this.inAnalyser.fftSize * 4))
    this.worklet = new AudioWorkletNode(ctx, 'curtis-voice-capture', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], processorOptions: { targetRate: VOICE_SAMPLE_RATE } })
    this.worklet.port.onmessage = (e: MessageEvent<ArrayBuffer>) => this.sendAudio(e.data)
    // The worklet runs only while connected through to the speakers; a gain of zero keeps it silent.
    const sink = ctx.createGain()
    sink.gain.value = 0
    this.source.connect(this.inAnalyser)
    this.source.connect(this.worklet)
    this.worklet.connect(sink)
    sink.connect(ctx.destination)
    this.outGain = ctx.createGain()
    this.outAnalyser = ctx.createAnalyser()
    this.outAnalyser.fftSize = 1024
    this.outBuf = new Float32Array(new ArrayBuffer(this.outAnalyser.fftSize * 4))
    this.outGain.connect(this.outAnalyser)
    this.outAnalyser.connect(ctx.destination)
  }

  private openSocket(url: string, token: string, start: Record<string, unknown>): Promise<void> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url, ['ai-gateway-realtime.v1', `ai-gateway-auth.${token}`])
      this.ws = ws
      let opened = false
      const timer = window.setTimeout(() => {
        if (!this.started) reject(new Error('Curtis took too long to pick up. Try again.'))
      }, 15_000)
      ws.onopen = () => {
        opened = true
        this.send({ type: 'session.start', session: start })
      }
      ws.onmessage = (event) => {
        let e: LiveEvent
        try {
          e = JSON.parse(typeof event.data === 'string' ? event.data : '')
        } catch {
          return
        }
        if (e.type === 'session.started' && !this.started) {
          window.clearTimeout(timer)
          // Stopped while it was connecting: hang up at once (the catch in start() tidies up).
          if (this.disposed) {
            this.send({ type: 'session.close' })
            reject(new Error('Stopped while connecting.'))
            return
          }
          this.onStarted()
          resolve()
          return
        }
        this.handle(e)
      }
      ws.onerror = () => {
        if (!this.started) {
          window.clearTimeout(timer)
          reject(new Error(opened ? 'Curtis couldn’t start the conversation.' : 'Couldn’t reach Curtis. Check your connection.'))
        }
      }
      ws.onclose = () => {
        window.clearTimeout(timer)
        this.closeResolve?.()
        if (!this.started) return reject(new Error('Curtis couldn’t start the conversation.'))
        if (this.snap.phase === 'live') void this.finish('connection_lost', 'The connection dropped. Tap Talk to pick up again.')
      }
    })
  }

  private onStarted() {
    this.started = true
    this.startedAtMs = Date.now()
    this.lastActivityAt = Date.now()
    this.set({ phase: 'live', activity: 'listening' })
    window.addEventListener('pagehide', this.onPageHide)
    this.heartbeat = window.setInterval(() => void this.report(false, 'ended', null), VOICE_HEARTBEAT_MS)
    this.ticker = window.setInterval(() => this.tick(), 250)
    // GPT-Live never speaks first on its own: his instructions say how to open.
    this.send({ type: 'session.instructions.append', delegation_id: null, content: 'Say your short hello now.' })
  }

  private tick() {
    if (this.snap.phase !== 'live' || !this.ctx) return
    const now = Date.now()
    const elapsed = (now - this.startedAtMs) / 1000
    if (rms(this.outAnalyser, this.outBuf) >= SPEAKING_LEVEL) this.lastCurtisVoiceAt = now
    const inputLevel = this.snap.muted ? 0 : rms(this.inAnalyser, this.inBuf)
    if (inputLevel >= VOICE_LEVEL) this.lastRepVoiceAt = now
    const speaking = now - this.lastCurtisVoiceAt < 400
    const activity: VoiceActivity = speaking ? 'speaking' : this.snap.working > 0 || (inputLevel < VOICE_LEVEL && now - this.lastRepVoiceAt < 1800) ? 'thinking' : 'listening'
    if (Math.floor(elapsed) !== this.snap.elapsedSeconds || activity !== this.snap.activity) this.set({ elapsedSeconds: Math.floor(elapsed), activity })

    // Quiet both ways (and nothing being worked on) for too long: hang up, it costs while open.
    const busy = this.snap.working > 0 || speaking
    if (busy || now - this.lastRepVoiceAt < 1000) this.lastActivityAt = now
    if (now - this.lastActivityAt > VOICE_IDLE_SECONDS * 1000) {
      void this.finish('idle', `Hung up after ${VOICE_IDLE_WORDS} of quiet. Tap Talk to pick up where you left off.`)
      return
    }
    const max = this.snap.maxSeconds
    if (max > 0 && !this.wrapUpSent && elapsed >= max - VOICE_WRAP_UP_SECONDS) {
      this.wrapUpSent = true
      this.send({ type: 'session.instructions.append', delegation_id: null, content: VOICE_WRAP_UP })
    }
    if (max > 0 && elapsed >= max) void this.finish('time_limit', `That’s the ${Math.round(max / 60)}-minute limit for one conversation. Tap Talk to start another.`)
  }

  private send(event: Record<string, unknown>) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(event))
  }

  private sendAudio(buffer: ArrayBuffer) {
    if (!this.started || this.snap.phase !== 'live') return
    // Muted: the session keeps its timeline, but nothing they say leaves the device.
    this.send({ type: 'session.input_audio.append', audio: toBase64(this.snap.muted ? new ArrayBuffer(buffer.byteLength) : buffer) })
  }

  private handle(e: LiveEvent) {
    // Hanging up: words still arriving belong to a conversation that's over (and maybe a cleared chat).
    if (this.snap.phase !== 'live' && e.type !== 'session.closed' && e.type !== 'session.usage.updated') return
    switch (e.type) {
      case 'session.output_audio.delta':
        if (typeof e.delta === 'string') this.play(e.delta)
        break
      case 'session.input_transcript.delta':
        if (typeof e.delta === 'string') {
          this.lastRepDeltaAt = Date.now()
          this.lastActivityAt = Date.now()
          this.repWordsSinceReply += e.delta.split(/\s+/).filter(Boolean).length
          this.caption('rep', e)
          this.flushIfInterrupted()
        }
        break
      case 'session.output_transcript.delta':
        if (typeof e.delta === 'string') this.caption('curtis', e)
        break
      case 'session.usage.updated':
        if (typeof e.usage?.seconds === 'number') this.usageSeconds = e.usage.seconds
        break
      case 'session.delegation.created':
        if (typeof e.delegation?.id === 'string') this.queueHandOff(e.delegation.id)
        break
      case 'session.closed':
        if (typeof e.usage?.seconds === 'number') this.usageSeconds = e.usage.seconds
        this.closeResolve?.()
        break
      case 'error':
        // A refused command is recoverable; a fatal error closes the socket and onclose ends it.
        console.warn('[curtis-voice]', e.error?.message)
        break
    }
  }

  private caption(speaker: 'rep' | 'curtis', e: LiveEvent) {
    const before = new Set(this.turns)
    this.turns = appendTranscriptDelta(this.turns, speaker, e.delta as string, Number(e.start_ms), Number(e.end_ms))
    // The one turn that's new or grew (the others are the same objects).
    const changed = this.turns.find((t) => !before.has(t))
    if (changed) this.opts.onTurn?.(changed)
  }

  private play(b64: string) {
    const ctx = this.ctx
    if (!ctx || !this.outGain) return
    const samples = fromBase64Pcm16(b64)
    if (!samples.length) return
    const buffer = ctx.createBuffer(1, samples.length, VOICE_SAMPLE_RATE)
    buffer.copyToChannel(samples, 0)
    const node = ctx.createBufferSource()
    node.buffer = buffer
    node.connect(this.outGain)
    const at = Math.max(this.nextPlayTime, ctx.currentTime + 0.04)
    node.start(at)
    this.nextPlayTime = at + buffer.duration
    this.lastOutputAt = performance.now()
    this.repWordsSinceReply = 0
    this.playing.add(node)
    node.onended = () => this.playing.delete(node)
  }

  /** They cut in (a few real words, not "mm-hm") and no new reply is coming: drop what's queued so he stops with them. */
  private flushIfInterrupted() {
    const ctx = this.ctx
    if (!ctx) return
    if (this.nextPlayTime - ctx.currentTime > 0.6 && this.repWordsSinceReply >= 3 && performance.now() - this.lastOutputAt > 400) {
      for (const node of this.playing) {
        try {
          node.stop()
        } catch {
          /* already stopped */
        }
      }
      this.playing.clear()
      this.nextPlayTime = ctx.currentTime
    }
  }

  private queueHandOff(id: string) {
    this.handOffs.push(id)
    if (!this.handingOff) void this.runHandOffs()
  }

  /** One at a time: each gets what was said since the one before. */
  private async runHandOffs() {
    this.handingOff = true
    try {
      while (this.handOffs.length && this.snap.phase === 'live') {
        const id = this.handOffs.shift()!
        this.set({ working: this.snap.working + 1 })
        try {
          // Their last words may still be arriving.
          const until = Date.now() + SETTLE_MAX_MS
          while (Date.now() - this.lastRepDeltaAt < SETTLE_MS && Date.now() < until) await new Promise((r) => window.setTimeout(r, 100))
          if (this.snap.phase !== 'live') break
          const since = spokenSince(this.turns, this.handed)
          let answer: string
          if (!since.rep) {
            // Never send old words again: a "yes" said before a card appeared must not become a new yes.
            this.handed = since.handed
            answer = NOTHING_NEW
          } else {
            const wordsAt = this.startedAtMs + (since.repFromMs ?? 0) - WORDS_MARGIN_MS
            // A long stretch (or words kept from failed hand-offs) is cut to its newest part.
            const rep = since.rep.length > HAND_OFF_MAX_CHARS ? since.rep.slice(-HAND_OFF_MAX_CHARS).replace(/^\S*\s/, '') : since.rep
            const giveUp = new AbortController()
            try {
              answer = (await withTimeout(this.opts.onHandOff({ rep, curtis: since.curtis, wordsAt, signal: giveUp.signal }), HAND_OFF_TIMEOUT_MS)).trim() || 'Done.'
              this.handed = since.handed
            } catch (err) {
              giveUp.abort()
              // Kept only when nothing reached the server and it may pass; otherwise let go (see HandOffFailed).
              if (!(err instanceof HandOffFailed && err.keepWords)) this.handed = since.handed
              const reason = err instanceof HandOffFailed && err.message && err.message !== 'timed out' ? err.message : null
              answer = reason ? `${VOICE_HANDOFF_FAILED} What went wrong: ${JSON.stringify(reason.slice(0, 300))}` : VOICE_HANDOFF_FAILED
            }
          }
          if (this.snap.phase === 'live') this.send({ type: 'session.commentary.append', delegation_id: id, content: answer.slice(0, 1500) })
        } finally {
          this.set({ working: Math.max(0, this.snap.working - 1) })
          this.lastActivityAt = Date.now()
        }
      }
    } finally {
      this.handingOff = false
    }
  }

  setMuted(muted: boolean) {
    if (this.snap.phase !== 'live' || muted === this.snap.muted) return
    this.send({ type: muted ? 'session.input_audio.mute' : 'session.input_audio.unmute' })
    this.set({ muted })
  }

  /** They hang up (or start a new conversation). */
  async end(reason: 'ended' | 'new_conversation' = 'ended'): Promise<void> {
    if (this.snap.phase === 'connecting') {
      // Still connecting: stop it where it is (start() sees `disposed` and tidies up). A socket that's
      // open but not started is closed now; one that starts anyway hangs up on session.started.
      this.disposed = true
      this.stopReason = reason
      try {
        if (this.ws && this.ws.readyState <= WebSocket.OPEN) this.ws.close()
      } catch {
        /* closing anyway */
      }
      this.set({ phase: 'ended', message: null })
      return
    }
    if (this.snap.phase === 'live') await this.finish(reason, null)
  }

  private async finish(reason: string, message: string | null) {
    if (this.snap.phase === 'ending' || this.snap.phase === 'ended') return
    this.set({ phase: 'ending' })
    this.clearTimers()
    if (this.ws?.readyState === WebSocket.OPEN && this.started) {
      const closed = new Promise<void>((r) => (this.closeResolve = r))
      this.send({ type: 'session.close' })
      await Promise.race([closed, new Promise((r) => window.setTimeout(r, CLOSE_WAIT_MS))])
    }
    // His last words finish (briefly) on an ordinary end.
    const ctx = this.ctx
    if (ctx && reason === 'ended') {
      const tail = Math.min(3, Math.max(0, this.nextPlayTime - ctx.currentTime))
      if (tail > 0) await new Promise((r) => window.setTimeout(r, tail * 1000))
    }
    await this.teardown()
    await this.sendFinal(reason, reason === 'connection_lost' ? message : null)
    this.set({ phase: 'ended', message, activity: 'listening', working: 0 })
  }

  /** The larger of GPT-Live's own count and the time on this clock: never fewer seconds than it ran. */
  private seconds(): number {
    const local = this.startedAtMs ? (Date.now() - this.startedAtMs) / 1000 : 0
    return Math.max(this.usageSeconds, local)
  }

  /** One report at a time, each with the ticket the last answered with (it carries what's been counted). */
  private report(final: boolean, reason: string, error: string | null): Promise<void> {
    const send = async () => {
      if (!this.ticket) return
      const res = await fetch(VOICE_USAGE_PATH, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        keepalive: final,
        body: JSON.stringify({ session: this.ticket, seconds: this.seconds(), final, reason, ...(error ? { error } : {}) }),
      })
      const data = (await res.json().catch(() => ({}))) as { session?: unknown }
      if (typeof data.session === 'string') this.ticket = data.session
    }
    this.reporting = this.reporting.then(send).catch(() => undefined)
    return this.reporting
  }

  private async sendFinal(reason: string, error: string | null) {
    if (this.finalized || !this.ticket) return
    this.finalized = true
    window.removeEventListener('pagehide', this.onPageHide)
    await this.report(true, reason, error)
  }

  /** The tab is going away mid-conversation: close and report in one go (no waiting for a report in flight). */
  private beaconFinal(reason: string) {
    if (this.finalized || !this.ticket || !this.started) return
    this.finalized = true
    this.send({ type: 'session.close' })
    try {
      void fetch(VOICE_USAGE_PATH, { method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true, body: JSON.stringify({ session: this.ticket, seconds: this.seconds(), final: true, reason }) }).catch(() => undefined)
    } catch {
      /* nothing more to do while unloading */
    }
  }

  private clearTimers() {
    if (this.heartbeat) window.clearInterval(this.heartbeat)
    if (this.ticker) window.clearInterval(this.ticker)
    this.heartbeat = null
    this.ticker = null
  }

  private async teardown() {
    this.clearTimers()
    window.removeEventListener('pagehide', this.onPageHide)
    try {
      if (this.ws && this.ws.readyState <= WebSocket.OPEN) this.ws.close()
    } catch {
      /* already closed */
    }
    this.ws = null
    for (const node of this.playing) {
      try {
        node.stop()
      } catch {
        /* already stopped */
      }
    }
    this.playing.clear()
    this.worklet?.port.close()
    this.worklet?.disconnect()
    this.source?.disconnect()
    this.stream?.getTracks().forEach((t) => t.stop())
    this.stream = null
    if (this.ctx && this.ctx.state !== 'closed') await this.ctx.close().catch(() => {})
    this.ctx = null
    this.handOffs = []
  }

  private stopIfDisposed() {
    if (this.disposed) throw new Error('Closed while connecting.')
  }

  /** Leaving the page (or a new conversation replacing this one): never leave a connection or the microphone open. */
  dispose() {
    this.disposed = true
    if (this.started) this.beaconFinal('left_page')
    if (this.ws || this.stream || this.ctx) void this.teardown()
    this.listeners.clear()
  }
}
