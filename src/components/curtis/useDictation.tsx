'use client'

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Mic } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { dictationError, heardSoFar, recognitionFor, withDictation, type Recognition } from './dictation'
import { platformOf, policyAllows } from './media'

/**
 * The microphone button for a text box: the person speaks, and what they say is written after what
 * is already in the box, as they say it. It stops when they tap it again, pause long enough for the
 * browser to finish, send, or start typing. See dictation.ts for whose speech service hears it.
 */

export interface Dictation {
  /** The browser can dictate (not Firefox). */
  supported: boolean
  listening: boolean
  error: string | null
  /** Starts listening, or stops and keeps what was heard. */
  toggle: () => void
  /** Stops at once and ignores anything still on its way (the text was sent, or the person typed). */
  cancel: () => void
}

const noSubscription = () => () => {}

export function useDictation({ value, onChange, max = Infinity }: { value: string; onChange: (text: string) => void; max?: number }): Dictation {
  const supported = useSyncExternalStore(noSubscription, () => Boolean(recognitionFor(window)), () => false)
  const [listening, setListening] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const rec = useRef<Recognition | null>(null)
  // The box's text and setter as of the last render, for the recognizer's callbacks.
  const latest = useRef({ value, onChange, max })
  useEffect(() => {
    latest.current = { value, onChange, max }
  })

  const cancel = useCallback(() => {
    const r = rec.current
    rec.current = null
    if (r) {
      r.onresult = r.onerror = r.onend = null
      try {
        r.abort()
      } catch {}
    }
    setListening(false)
    setError(null)
  }, [])

  // Leaving the page or closing the panel stops the microphone.
  useEffect(() => cancel, [cancel])

  const start = () => {
    const Ctor = recognitionFor(window)
    if (!Ctor) return
    // An admin page opened by an in-app link from a page without the microphone keeps that page's
    // rules until it reloads (see next.config.ts); the Curtis launcher reloads it, this is a backstop.
    if (policyAllows(document, 'microphone') === false) return setError('Reload the page to use the microphone here.')
    setError(null)
    const r = new Ctor()
    const before = latest.current.value
    r.lang = navigator.language || 'en-US'
    // Chrome on Android repeats earlier words in continuous mode: there, one stretch of speech at a time.
    r.continuous = platformOf(navigator) !== 'android'
    r.interimResults = true
    r.onresult = (e) => {
      if (rec.current === r) latest.current.onChange(withDictation(before, heardSoFar(e.results), latest.current.max))
    }
    r.onerror = (e) => {
      const message = rec.current === r ? dictationError(e.error) : null
      if (message) setError(message)
    }
    r.onend = () => {
      if (rec.current !== r) return
      rec.current = null
      setListening(false)
    }
    rec.current = r
    try {
      r.start()
      setListening(true)
    } catch {
      rec.current = null
      setError(dictationError('start'))
    }
  }

  const toggle = () => {
    if (rec.current) rec.current.stop()
    else start()
  }

  return { supported, listening, error, toggle, cancel }
}

/** The microphone button. Nothing shows where the browser can't dictate. */
export function DictateButton({ dictation, disabled, className }: { dictation: Dictation; disabled?: boolean; className?: string }) {
  if (!dictation.supported) return null
  const { listening } = dictation
  const label = listening ? 'Stop dictating' : 'Dictate: say it instead of typing'
  return (
    <button
      type="button"
      onClick={dictation.toggle}
      disabled={disabled}
      aria-pressed={listening}
      aria-label={label}
      title={label}
      className={twMerge(
        'relative grid h-10 w-10 shrink-0 place-items-center rounded-lg border transition disabled:opacity-40',
        listening ? 'border-red-400/60 bg-red-500/10 text-adm-red' : 'border-adm-line bg-adm-input text-adm-muted hover:border-adm-blue-bright/60 hover:text-adm-ink',
        className,
      )}
    >
      {listening && <span aria-hidden className="absolute inset-1.5 animate-ping rounded-full bg-red-500/20 motion-reduce:hidden" />}
      <Mic className="relative h-4 w-4" />
    </button>
  )
}

/** "Listening…" while the microphone is on, or why dictation stopped. */
export function DictationNote({ dictation, className }: { dictation: Dictation; className?: string }) {
  const text = dictation.listening ? 'Listening… Tap the microphone when you’re done.' : dictation.error
  return (
    <p role="status" className={twMerge('text-[11.5px] leading-snug empty:hidden', dictation.listening ? 'text-adm-muted' : 'text-adm-red', className)}>
      {text}
    </p>
  )
}
