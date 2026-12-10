/**
 * Dictation: the person taps the microphone and talks; the browser records with their own
 * microphone (getUserMedia + MediaRecorder, in every current browser, phones included); when they
 * tap again, the recording is turned into 16 kHz mono WAV (every transcription model reads it) and
 * goes to /api/admin/curtis/transcribe/, which has the AI Gateway write it down
 * (src/lib/ai/transcribe.ts), and the words are added to the box. Nothing is kept.
 *
 * Not the browser's own speech recognition (the Web Speech API): Chrome sends that to Google's
 * speech service and fails with a "network" error in browsers without it (Electron apps, Brave,
 * Chromium), Firefox has none, and Safari's needs Siri switched on.
 *
 * The pure parts, for useDictation.tsx and the tests.
 */

/** A recording stops by itself after this long, and is written down. */
export const MAX_DICTATION_MS = 60 * 1000

/** What recordings are sent at: what speech models listen at, a third of the size of 48 kHz. */
export const WAV_RATE = 16_000

/** One channel from several: their average. */
export function mixToMono(channels: Float32Array[]): Float32Array {
  if (channels.length === 1) return channels[0]
  const out = new Float32Array(channels[0]?.length ?? 0)
  for (const ch of channels) for (let i = 0; i < out.length; i++) out[i] += (ch[i] ?? 0) / channels.length
  return out
}

/** 16-bit mono PCM WAV from samples between -1 and 1. */
export function encodeWav(samples: Float32Array, rate = WAV_RATE): ArrayBuffer {
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2))
  const text = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(at + i, s.charCodeAt(i))
  }
  text(0, 'RIFF')
  view.setUint32(4, 36 + samples.length * 2, true)
  text(8, 'WAVE')
  text(12, 'fmt ')
  view.setUint32(16, 16, true) // fmt chunk size
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, 1, true) // mono
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * 2, true) // bytes per second
  view.setUint16(32, 2, true) // bytes per sample
  view.setUint16(34, 16, true) // bits per sample
  text(36, 'data')
  view.setUint32(40, samples.length * 2, true)
  for (let i = 0; i < samples.length; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]))
    view.setInt16(44 + i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true)
  }
  return view.buffer
}

/** Recordings smaller than this held no speech worth sending (a tap on and straight off). */
export const MIN_DICTATION_BYTES = 1500

/** What to record in, best first: Opus in WebM (Chrome, Edge, Firefox), AAC in MP4 (Safari), Opus in Ogg (older Firefox). */
export const AUDIO_TYPES = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/webm']

/** The first type this browser records, or '' to let it choose. */
export function pickAudioType(isSupported: (type: string) => boolean): string {
  return AUDIO_TYPES.find((t) => {
    try {
      return isSupported(t)
    } catch {
      return false
    }
  }) ?? ''
}

/** The browser can record from a microphone. */
export function canRecordAudio(win: unknown): boolean {
  const w = win as { MediaRecorder?: unknown; navigator?: { mediaDevices?: { getUserMedia?: unknown } } } | null | undefined
  return typeof w?.MediaRecorder === 'function' && typeof w?.navigator?.mediaDevices?.getUserMedia === 'function'
}

/** What was in the box, then what was said, with a space between. */
export function withDictation(before: string, heard: string, max = Infinity): string {
  if (!heard) return before.slice(0, max)
  const gap = before && !/\s$/.test(before) ? ' ' : ''
  return `${before}${gap}${heard}`.slice(0, max)
}

/** 0:07, 1:05 */
export function formatElapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export const NOTHING_HEARD = 'I didn’t catch anything. Tap the microphone and try again, a little closer to it.'
export const OFFLINE = 'Your words couldn’t be sent to be written down. Check your connection, or type it.'
export const POLICY_RELOAD = 'Reload the page to use the microphone here.'

/** What to tell the person when the microphone couldn't be opened (getUserMedia's error). */
export function microphoneError(err: unknown): string {
  const name = (err as { name?: string } | null)?.name ?? ''
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'The microphone is blocked for this site. Allow it in your browser’s site settings (the icon left of the address), then tap the microphone again.'
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No microphone was found. Plug one in, or check your sound settings.'
  if (name === 'NotReadableError' || name === 'AbortError') return 'Another app is using the microphone. Close it, then try again.'
  return 'The microphone couldn’t start. Try again, or type it.'
}
