/**
 * Dictation: the browser's own speech recognition (the Web Speech API in Chrome, Edge and Safari,
 * on desktops and phones), listening through the microphone the person already has. Chrome and
 * Edge send the audio to their maker's speech service, Safari to Apple's (or the device); nothing
 * goes to Crazy Seal or the AI until the person sends what was written. Firefox has no speech
 * recognition, so the microphone button doesn't show there.
 *
 * The pure parts, for useDictation.ts and the tests.
 */

/** What we use of SpeechRecognition (not in TypeScript's DOM types). */
export interface Recognition {
  lang: string
  continuous: boolean
  interimResults: boolean
  start(): void
  stop(): void
  abort(): void
  onresult: ((e: RecognitionResultEvent) => void) | null
  onerror: ((e: { error: string }) => void) | null
  onend: (() => void) | null
}

export interface RecognitionResultEvent {
  results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>
}

export type RecognitionConstructor = new () => Recognition

/** The browser's SpeechRecognition, or null where there is none (Firefox, older browsers). */
export function recognitionFor(win: unknown): RecognitionConstructor | null {
  const w = win as { SpeechRecognition?: RecognitionConstructor; webkitSpeechRecognition?: RecognitionConstructor } | null | undefined
  return w?.SpeechRecognition ?? w?.webkitSpeechRecognition ?? null
}

/** Everything heard so far in this session, said and still being said, as one line. */
export function heardSoFar(results: RecognitionResultEvent['results']): string {
  let text = ''
  for (let i = 0; i < results.length; i++) text += ` ${results[i][0]?.transcript ?? ''}`
  return text.replace(/\s+/g, ' ').trim()
}

/** What was in the box when dictation started, then what was heard, with a space between. */
export function withDictation(before: string, heard: string, max = Infinity): string {
  if (!heard) return before.slice(0, max)
  const gap = before && !/\s$/.test(before) ? ' ' : ''
  return `${before}${gap}${heard}`.slice(0, max)
}

/**
 * What to tell the person when dictation stops on an error; null when there is nothing to say
 * (they stopped it, or said nothing).
 */
export function dictationError(code: string): string | null {
  switch (code) {
    case 'aborted':
    case 'no-speech':
      return null
    case 'not-allowed':
    case 'service-not-allowed':
      return 'The microphone is blocked for this site. Allow it in your browser’s site settings, then tap the microphone again.'
    case 'audio-capture':
      return 'No microphone was found. Plug one in or check your sound settings.'
    case 'network':
      return 'Dictation needs an internet connection. Type it instead, or try again in a moment.'
    case 'language-not-supported':
      return 'Dictation doesn’t support your browser’s language. Type it instead.'
    default:
      return 'Dictation stopped. Tap the microphone to try again, or type instead.'
  }
}
