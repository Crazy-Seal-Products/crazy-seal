'use client'

import { useSyncExternalStore } from 'react'

/**
 * Whether a screen capture is under way, for the Curtis panel and buttons to
 * get out of the picture: 'browser-snap' while the browser takes a
 * screenshot (they hide), 'recording' while the screen is being recorded
 * (the panel folds away to a small recording bar).
 */
export type CaptureState = 'idle' | 'browser-snap' | 'recording'

let state: CaptureState = 'idle'
const listeners = new Set<() => void>()

export function setCapture(next: CaptureState) {
  if (state === next) return
  state = next
  for (const l of listeners) l()
}

export function useCapture(): CaptureState {
  return useSyncExternalStore(
    (onChange) => {
      listeners.add(onChange)
      return () => listeners.delete(onChange)
    },
    () => state,
    () => 'idle',
  )
}
