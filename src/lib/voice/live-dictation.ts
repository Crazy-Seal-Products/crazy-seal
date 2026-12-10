/**
 * Live dictation: the person's words appear on screen while they are still talking, for Curtis Live
 * (src/components/curtis/useLiveDictation.tsx is the React side).
 *
 * The microphone is streamed to a streaming transcription model through the Vercel AI Gateway, the
 * same gateway account everything else uses. Default model: microsoft/mai-transcribe-2-streaming
 * (first words in well under a second, final text about a tenth of a second after the person stops,
 * every word right on our test clips; chosen in Vibration Fit's benchmark of every streaming model
 * the gateway offers, and rechecked on Crazy Seal's clips on 2026-12-10). Change it with
 * AI_LIVE_DICTATION_MODEL; AI_LIVE_DICTATION=off turns live dictation off.
 *
 * How it talks to the gateway (the AI SDK 7 "transcription stream", spoken directly):
 *   POST /api/admin/curtis/live-token/   -> { token, model }: a single-use pass for one connection
 *   wss://ai-gateway.vercel.sh/v4/ai/transcription-model?ai-model-id=<model>
 *     subprotocols: ai-gateway-transcription.v1, ai-gateway-auth.<token>
 *   -> { type: 'transcription-stream.start', inputAudioFormat: { type: 'audio/pcm', rate: 16000 } }
 *   -> binary frames: 16 kHz mono 16-bit PCM, 100 ms each
 *   -> { type: 'transcription-stream.audio-done' }        when the person stops
 *   <- stream-start                    the gateway is listening
 *   <- transcript-delta { delta }      words that have settled (won't change any more), appended
 *   <- transcript-partial { text }     the words after those that may still change (replaced each time)
 *   <- transcript-final { text }       a whole segment, settled (MAI sends one, at the end)
 *   <- finish { text }                 everything, once audio-done is through
 *   <- error { error: { message } }
 *
 * What the live text is: every settled segment, then this segment's settled words with the
 * unsettled tail straight after them (no space added: the tail carries its own, and a word can be
 * split across the two, "elast" + "omeric").
 *
 * The microphone audio comes through an AudioWorklet that turns it into 16 kHz PCM in 100 ms
 * pieces. Pieces captured before the connection opens are held and sent when it does, so the first
 * words are never lost while the pass is fetched (the connection can take a few seconds to open).
 */

export const LIVE_DICTATION_SOCKET = 'wss://ai-gateway.vercel.sh/v4/ai/transcription-model'
export const LIVE_TOKEN_PATH = '/api/admin/curtis/live-token/'
export const LIVE_SAMPLE_RATE = 16_000
/** Samples in one piece of audio sent: 100 ms. */
export const LIVE_CHUNK_SAMPLES = LIVE_SAMPLE_RATE / 10
/** How long to wait for the last words after the person stops. */
export const FINISH_WAIT_MS = 2500
/** When the person stops before the connection opened: how much longer to wait for it to open. */
export const CONNECT_WAIT_MS = 6000
/** Hands-free: how long a pause after settled words means the person finished a thought. */
export const HANDS_FREE_PAUSE_MS = 1200
/** Hands-free: how long nothing must be in progress before a hand-over (see handsFreeStep). */
export const TAIL_SETTLE_MS = 300
/** How much audio to hear before deciding the microphone is sending pure silence. */
export const SILENCE_CHECK_MS = 3000
/** Loudest sample (of 32,767) at or under which the audio counts as digital silence, not a quiet room. */
export const SILENT_PEAK = 1
/** The AudioWorklet processor's registered name. */
export const CAPTURE_PROCESSOR = 'crazy-seal-live-dictation-capture'

const SOCKET_OPEN = 1

// ---------------------------------------------------------------------------------------------
// Pure pieces: what the words on screen are, and when hands-free hands a thought over.

/** Settled segments plus whatever is still in progress, as one readable string. */
export function assembleDictation(committed: string[], partial: string): string {
  return [...committed, partial]
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(' ')
}

/** Everything heard so far, in the shape the gateway sends it. */
export interface LiveTranscript {
  /** Whole settled segments (transcript-final), not yet handed over. */
  segments: string[]
  /** This segment's settled words (the deltas), not yet handed over. */
  settled: string
  /** The words after those that may still change. */
  partial: string
  /** This segment's settled words already handed over (hands-free), so a later final doesn't repeat them. */
  handedOver: string
  /** The finish part's text, once it arrives. */
  finished: string | null
  /** The gateway's error, if it sent one. */
  error: string | null
}

export const EMPTY_TRANSCRIPT: LiveTranscript = { segments: [], settled: '', partial: '', handedOver: '', finished: null, error: null }

/** One message from the gateway. */
export interface StreamPart {
  type?: string
  text?: string
  delta?: string
  error?: { message?: string } | string
}

/** A text message from the socket as a stream part, or null when it isn't one. */
export function readStreamPart(raw: unknown): StreamPart | null {
  if (typeof raw !== 'string') return null
  try {
    const part = JSON.parse(raw) as unknown
    return part && typeof part === 'object' && typeof (part as StreamPart).type === 'string' ? (part as StreamPart) : null
  } catch {
    return null
  }
}

const squash = (s: string) => s.replace(/\s+/g, ' ').trim()

/**
 * The tail after `delta` settled off its front. Usually the tail starts with exactly those
 * characters; when the model changed them as it settled them ("Pro Hub" settling as "Prohub"), as
 * many words as the delta has are taken off instead.
 */
export function withoutSettledFront(partial: string, delta: string): string {
  if (!delta) return partial
  if (partial.startsWith(delta)) return partial.slice(delta.length)
  const words = delta.trim().split(/\s+/).filter(Boolean).length
  const m = partial.match(new RegExp(`^\\s*(?:\\S+\\s*){0,${words}}`))
  const cut = m ? m[0].replace(/\s+$/, '') : ''
  return partial.slice(cut.length)
}

/** The transcript after one gateway message. Unknown messages leave it as it was. */
export function applyStreamPart(t: LiveTranscript, part: StreamPart): LiveTranscript {
  switch (part.type) {
    case 'transcript-delta': {
      const delta = part.delta ?? ''
      // The settled words were the front of the tail on screen: take them off it, so they don't show
      // twice until the next partial (which follows at once) replaces the tail.
      return { ...t, settled: t.settled + delta, partial: withoutSettledFront(t.partial, delta) }
    }
    case 'transcript-partial':
      return { ...t, partial: part.text ?? '' }
    case 'transcript-final': {
      // The whole segment again, including anything hands-free already handed over: keep only the rest.
      let rest = part.text ?? ''
      if (t.handedOver) {
        const done = squash(t.handedOver)
        rest = squash(rest).startsWith(done) ? squash(rest).slice(done.length) : rest.slice(t.handedOver.length)
      }
      return { ...t, segments: rest.trim() ? [...t.segments, rest] : t.segments, settled: '', partial: '', handedOver: '' }
    }
    case 'finish':
      return { ...t, finished: part.text ?? '' }
    case 'error': {
      const e = part.error
      return { ...t, error: (typeof e === 'string' ? e : e?.message) || 'transcription error' }
    }
    default:
      return t
  }
}

/** The words to show: settled segments, then this segment's settled words and the tail after them. */
export function liveText(t: LiveTranscript): string {
  return assembleDictation(t.segments, t.settled + t.partial)
}

/** Hands the settled words over (hands-free): returns them, and the transcript without them. */
export function takeSettled(t: LiveTranscript): { text: string; transcript: LiveTranscript } {
  const text = assembleDictation(t.segments, t.settled)
  return { text, transcript: { ...t, segments: [], settled: '', handedOver: t.handedOver + t.settled } }
}

/** Hands-free bookkeeping: the transcript, the words last on screen and since when, and since when nothing has been in progress. */
export interface HandsFreeState {
  transcript: LiveTranscript
  shown: string
  quietSince: number
  /** Since when the in-progress tail has been empty (null while it has words). */
  tailEmptySince?: number | null
}

/**
 * Hands-free, one step (on every gateway message and on a timer): when settled words are waiting,
 * nothing has been in progress for a moment (TAIL_SETTLE_MS), and the words on screen haven't
 * changed for `pauseMs`, they are handed over as one utterance and leave the screen. Words moving
 * from "may change" to "settled" don't count as new words; a correction or a new word does.
 *
 * Why the moment: a delta that settles the whole tail arrives just before the next partial, so for
 * an instant mid-sentence nothing looks in progress. In a real pause the gateway keeps sending empty
 * partials, so the tail stays empty.
 */
export function handsFreeStep(s: HandsFreeState, now: number, pauseMs = HANDS_FREE_PAUSE_MS): { state: HandsFreeState; utterance: string | null } {
  const tailEmpty = !s.transcript.partial.trim()
  const tailEmptySince = tailEmpty ? (s.tailEmptySince ?? now) : null
  const shown = liveText(s.transcript)
  if (shown !== s.shown) return { state: { ...s, shown, quietSince: now, tailEmptySince }, utterance: null }
  const state = { ...s, tailEmptySince }
  const waiting = s.transcript.segments.some((x) => x.trim()) || Boolean(s.transcript.settled.trim())
  if (!waiting || tailEmptySince == null || now - tailEmptySince < TAIL_SETTLE_MS || now - s.quietSince < pauseMs) return { state, utterance: null }
  const { text, transcript } = takeSettled(s.transcript)
  return { state: { transcript, shown: liveText(transcript), quietSince: now, tailEmptySince }, utterance: text || null }
}

/** The loudest sample in a piece of PCM16 audio. */
export function peakOf(pcm: Int16Array): number {
  let peak = 0
  for (let i = 0; i < pcm.length; i++) {
    const v = Math.abs(pcm[i])
    if (v > peak) peak = v
  }
  return peak
}

/** Silence check: how much was heard and how loud, and the verdict once there's enough. */
export interface SilenceWatch {
  samples: number
  peak: number
  verdict: 'listening' | 'sound' | 'silent'
}

export const NEW_SILENCE_WATCH: SilenceWatch = { samples: 0, peak: 0, verdict: 'listening' }

/**
 * After the first few seconds: 'silent' when the microphone sent nothing but digital silence (a
 * muted microphone, or the wrong input chosen, often a virtual one), else 'sound'. A real
 * microphone in a quiet room still hisses a little; only a dead input is exactly flat.
 */
export function watchSilence(w: SilenceWatch, pcm: Int16Array, rate = LIVE_SAMPLE_RATE): SilenceWatch {
  if (w.verdict !== 'listening') return w
  const samples = w.samples + pcm.length
  const peak = Math.max(w.peak, peakOf(pcm))
  if (peak > SILENT_PEAK) return { samples, peak, verdict: 'sound' }
  return { samples, peak, verdict: samples >= (rate * SILENCE_CHECK_MS) / 1000 ? 'silent' : 'listening' }
}

/** What to say when the microphone sends only silence, naming it when the browser says which it is. */
export function silentMicrophoneMessage(label?: string | null): string {
  const which = label?.trim() ? `Your microphone (${label.trim()})` : 'Your microphone'
  return `${which} is sending only silence. It may be muted, or a different input may be chosen in your sound settings. Fix that, then tap the microphone again.`
}

// ---------------------------------------------------------------------------------------------
// The connection to the gateway. No browser audio here, so it can run anywhere with fetch and
// WebSocket (the tests and the live check drive it with recorded audio).

export interface LiveResult {
  /** True when the stream worked end to end (the text may still be empty). */
  ok: boolean
  /** Everything said: the finish part's text, or the live text when that never came. */
  text: string
  /** Hands-free: what hasn't been handed over yet. Dictate: the same as `text`. */
  rest: string
  /** Seconds of audio sent. */
  seconds: number
  /** The gateway model that wrote it down. */
  model: string | null
  /** Why it failed, for the log. */
  error?: string
}

type SocketLike = {
  readyState: number
  binaryType: string
  send(data: string | ArrayBufferLike | ArrayBufferView): void
  close(): void
  onopen: ((ev: unknown) => void) | null
  onmessage: ((ev: { data: unknown }) => void) | null
  onerror: ((ev: unknown) => void) | null
  onclose: ((ev: unknown) => void) | null
}

export interface LiveTranscriberOptions {
  /** Every change to the transcript. */
  onChange?: (t: LiveTranscript) => void
  /** The stream failed before the person stopped: a plain message for them. Called at most once. */
  onFail?: (message: string) => void
  /** Where the pass comes from (default LIVE_TOKEN_PATH), and the fetch and WebSocket to use. */
  tokenUrl?: string
  fetch?: typeof fetch
  WebSocket?: new (url: string, protocols?: string | string[]) => unknown
  finishWaitMs?: number
}

export const LIVE_FAILED = 'Live dictation stopped working. Try again, or type it.'

/**
 * One live dictation connection. `connect()` fetches the pass and opens the socket; `send()` takes
 * 100 ms pieces of PCM16 audio (held until the socket opens); `finish()` says the audio is done and
 * waits for the last words; `abort()` drops everything.
 */
export class LiveTranscriber {
  private ws: SocketLike | null = null
  private queue: ArrayBuffer[] = []
  private open = false
  private finishing = false
  private closed = false
  private failed: string | null = null
  private samplesSent = 0
  private model: string | null = null
  private done: (() => void) | null = null
  private t: LiveTranscript = EMPTY_TRANSCRIPT
  private readonly opts: LiveTranscriberOptions

  constructor(opts: LiveTranscriberOptions = {}) {
    this.opts = opts
  }

  get transcript(): LiveTranscript {
    return this.t
  }

  /** Fetches the pass and opens the connection. Never throws: a failure goes to onFail. */
  async connect(): Promise<void> {
    const doFetch = this.opts.fetch ?? fetch
    const Socket = this.opts.WebSocket ?? WebSocket
    let token: string
    let model: string
    try {
      const res = await doFetch(this.opts.tokenUrl ?? LIVE_TOKEN_PATH, { method: 'POST' })
      const data = (await res.json().catch(() => ({}))) as { token?: string; model?: string; error?: string }
      if (!res.ok || !data.token || !data.model) return this.fail(`pass ${res.status}`, data.error || LIVE_FAILED)
      token = data.token
      model = data.model
    } catch (err) {
      return this.fail(err instanceof Error ? err.message : 'pass request failed', 'Live dictation couldn’t reach the server. Check your connection, or type it.')
    }
    if (this.closed) return
    this.model = model
    let ws: SocketLike
    try {
      ws = new Socket(`${LIVE_DICTATION_SOCKET}?ai-model-id=${encodeURIComponent(model)}`, ['ai-gateway-transcription.v1', `ai-gateway-auth.${token}`]) as SocketLike
    } catch (err) {
      return this.fail(err instanceof Error ? err.message : 'socket refused', LIVE_FAILED)
    }
    ws.binaryType = 'arraybuffer'
    this.ws = ws
    ws.onopen = () => {
      if (this.closed) return
      this.open = true
      ws.send(JSON.stringify({ type: 'transcription-stream.start', inputAudioFormat: { type: 'audio/pcm', rate: LIVE_SAMPLE_RATE } }))
      const held = this.queue
      this.queue = []
      for (const chunk of held) this.transmit(chunk)
      if (this.finishing) this.sendAudioDone()
    }
    ws.onmessage = (event) => this.handle(event.data)
    ws.onerror = () => this.fail('socket error', LIVE_FAILED)
    ws.onclose = () => {
      this.open = false
      // Closing before the last words arrived is a failure while the person is still talking;
      // after they stopped, finish() takes what it has.
      if (!this.finishing && !this.closed) this.fail('socket closed early', LIVE_FAILED)
      this.done?.()
    }
  }

  /** A 100 ms piece of 16 kHz PCM16 audio. Held until the socket opens; ignored after finish or a failure. */
  send(chunk: ArrayBuffer): void {
    if (this.failed || this.finishing || this.closed) return
    if (this.open) this.transmit(chunk)
    else this.queue.push(chunk)
  }

  /** Puts back a transcript worked on outside (hands-free bookkeeping). */
  replace(t: LiveTranscript): void {
    this.t = t
  }

  private transmit(chunk: ArrayBuffer) {
    if (this.ws?.readyState !== SOCKET_OPEN) return
    this.samplesSent += chunk.byteLength / 2
    this.ws.send(chunk)
  }

  private sendAudioDone() {
    if (this.ws?.readyState === SOCKET_OPEN) this.ws.send(JSON.stringify({ type: 'transcription-stream.audio-done' }))
  }

  private handle(raw: unknown) {
    if (this.closed) return
    const part = readStreamPart(raw)
    if (!part) return
    const next = applyStreamPart(this.t, part)
    if (part.type === 'error') {
      this.t = next
      return this.fail(next.error ?? 'transcription error', LIVE_FAILED)
    }
    if (next === this.t) return
    this.t = next
    if (part.type === 'finish') return this.done?.()
    this.opts.onChange?.(this.t)
  }

  private fail(reason: string, message: string) {
    if (this.failed || this.closed) return
    this.failed = reason
    console.warn('[live-dictation]', reason)
    this.done?.()
    if (!this.finishing) this.opts.onFail?.(message)
  }

  /**
   * The person stopped: says the audio is done, waits (up to 2.5 s) for the last words, closes. When
   * they stop before the connection has opened, it waits for that too (up to CONNECT_WAIT_MS more),
   * so a short sentence said while it was connecting still gets written down.
   */
  async finish(): Promise<LiveResult> {
    this.finishing = true
    const heldAudio = this.open || this.queue.length > 0
    if (!this.failed && !this.closed && this.t.finished == null && heldAudio) {
      await new Promise<void>((resolve) => {
        const wait = (this.opts.finishWaitMs ?? FINISH_WAIT_MS) + (this.open ? 0 : CONNECT_WAIT_MS)
        const timer = setTimeout(resolve, wait)
        this.done = () => {
          clearTimeout(timer)
          resolve()
        }
        // Still connecting: onopen sends the held audio and then audio-done.
        if (this.open) this.sendAudioDone()
      })
    }
    const rest = liveText(this.t)
    const result: LiveResult = {
      ok: !this.failed && this.samplesSent > 0,
      text: this.t.finished?.trim() || rest,
      rest,
      seconds: this.samplesSent / LIVE_SAMPLE_RATE,
      model: this.model,
      ...(this.failed ? { error: this.failed } : {}),
    }
    this.close()
    return result
  }

  /** Drops everything (cancel, leaving the page). */
  abort(): void {
    this.finishing = true
    this.close()
  }

  private close() {
    this.closed = true
    // A finish() still waiting (cancelled meanwhile) returns at once.
    const waiting = this.done
    this.done = null
    waiting?.()
    this.queue = []
    try {
      if (this.ws && this.ws.readyState <= SOCKET_OPEN) this.ws.close()
    } catch {
      /* already closed */
    }
    this.ws = null
    this.open = false
  }
}

// ---------------------------------------------------------------------------------------------
// The browser's side: microphone audio into 100 ms pieces of 16 kHz PCM16.

/**
 * The AudioWorklet: runs on the browser's audio thread, takes the microphone at whatever rate the
 * device runs (usually 48 kHz), resamples it to 16 kHz by straight-line interpolation, converts to
 * 16-bit, and posts one 100 ms piece at a time.
 */
/** The capture processor's source (exported for its test: tests/agent/live-dictation.test.mjs). */
export const CAPTURE_WORKLET = `
class CrazySealLiveDictationCapture extends AudioWorkletProcessor {
  constructor() {
    super()
    this.ratio = sampleRate / ${LIVE_SAMPLE_RATE}
    this.pos = 0
    this.prev = 0
    this.chunk = new Int16Array(${LIVE_CHUNK_SAMPLES})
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
      if (this.fill === ${LIVE_CHUNK_SAMPLES}) {
        // Posting transfers the buffer, which leaves this.chunk at length 0: size the next one from
        // the constant, never from it (sized from it, every piece after the first was empty).
        this.port.postMessage(this.chunk.buffer, [this.chunk.buffer])
        this.chunk = new Int16Array(${LIVE_CHUNK_SAMPLES})
        this.fill = 0
      }
      this.pos += this.ratio
    }
    this.pos -= input.length
    this.prev = input[input.length - 1]
    return true
  }
}
registerProcessor('${CAPTURE_PROCESSOR}', CrazySealLiveDictationCapture)
`

/**
 * Starts turning the microphone (`source`) into 100 ms PCM16 pieces, each passed to `onChunk`.
 * Returns the function that stops it. Throws when the browser can't (no AudioWorklet).
 */
export async function startCapture(ctx: AudioContext, source: AudioNode, onChunk: (pcm: Int16Array) => void): Promise<() => void> {
  const url = URL.createObjectURL(new Blob([CAPTURE_WORKLET], { type: 'application/javascript' }))
  try {
    await ctx.audioWorklet.addModule(url)
  } finally {
    URL.revokeObjectURL(url)
  }
  const node = new AudioWorkletNode(ctx, CAPTURE_PROCESSOR, { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] })
  node.port.onmessage = (e: MessageEvent<ArrayBuffer>) => onChunk(new Int16Array(e.data))
  // The worklet only runs while connected through to the speakers; a gain of zero keeps it silent.
  const sink = ctx.createGain()
  sink.gain.value = 0
  source.connect(node)
  node.connect(sink)
  sink.connect(ctx.destination)
  return () => {
    try {
      node.port.onmessage = null
      node.port.close()
      source.disconnect(node)
      node.disconnect()
      sink.disconnect()
    } catch {
      /* already gone */
    }
  }
}

/** The browser can do live dictation: a microphone, an AudioWorklet, and WebSockets. */
export function canLiveDictate(win: unknown): boolean {
  const w = win as {
    navigator?: { mediaDevices?: { getUserMedia?: unknown } }
    AudioContext?: { prototype?: object }
    AudioWorkletNode?: unknown
    WebSocket?: unknown
    isSecureContext?: boolean
  } | null
  return (
    typeof w?.navigator?.mediaDevices?.getUserMedia === 'function' &&
    typeof w?.AudioWorkletNode === 'function' &&
    typeof w?.WebSocket === 'function' &&
    Boolean(w?.AudioContext?.prototype && 'audioWorklet' in w.AudioContext.prototype) &&
    w?.isSecureContext !== false
  )
}
