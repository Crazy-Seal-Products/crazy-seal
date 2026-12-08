'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { MAX_VIDEO_BYTES, MAX_VIDEO_SECONDS } from '@/lib/support/staff-types'
import { baseType, bitrateFor, captureError, pickRecorderType, policyAllows } from './media'

/**
 * Records a short video in the page: the screen (desktop) or the camera
 * (phones, tablets, laptops). Stops by itself at MAX_VIDEO_SECONDS, near the
 * size limit, or when the person stops sharing from the browser's own bar.
 */

export type RecordSource = 'screen' | 'camera'

export type RecorderState =
  | { phase: 'idle' }
  | { phase: 'starting'; source: RecordSource }
  /** Camera only: the live picture before recording starts. */
  | { phase: 'preview'; source: 'camera'; stream: MediaStream; facing: 'user' | 'environment' }
  | { phase: 'recording'; source: RecordSource; stream: MediaStream; startedAt: number; warning: string | null }
  | { phase: 'done'; source: RecordSource; blob: Blob; url: string; durationMs: number; warning: string | null; stoppedBy: 'person' | 'time' | 'size' }
  | { phase: 'error'; source: RecordSource; message: string }

function stopTracks(stream: MediaStream | null | undefined) {
  for (const t of stream?.getTracks() ?? []) t.stop()
}

export function useRecorder() {
  const [state, setState] = useState<RecorderState>({ phase: 'idle' })
  const recorder = useRef<MediaRecorder | null>(null)
  const streams = useRef<MediaStream[]>([])
  const timer = useRef<number | null>(null)
  const url = useRef<string | null>(null)
  const stopReason = useRef<'person' | 'time' | 'size'>('person')
  // Bumped by every start, by reset and by unmount. A camera or screen the browser hands over after
  // that (the person closed the dialog while it was starting, or during the permission prompt) is
  // stopped at once instead of being left on with nothing showing.
  const generation = useRef(0)

  const release = useCallback(() => {
    if (timer.current) window.clearTimeout(timer.current)
    timer.current = null
    for (const s of streams.current) stopTracks(s)
    streams.current = []
  }, [])

  const forget = useCallback(() => {
    if (url.current) URL.revokeObjectURL(url.current)
    url.current = null
  }, [])

  // Closing the Record a video dialog stops the camera and screen sharing. (The dialog is held by
  // the admin shell, so moving to another admin page doesn't close it: see tray-context.)
  useEffect(
    () => () => {
      generation.current++
      try {
        recorder.current?.stop()
      } catch {
        // Already stopped.
      }
      release()
      forget()
    },
    [release, forget],
  )

  const record = useCallback(
    (source: RecordSource, stream: MediaStream, warning: string | null) => {
      const mime = pickRecorderType((t) => (typeof MediaRecorder.isTypeSupported === 'function' ? MediaRecorder.isTypeSupported(t) : false))
      let mr: MediaRecorder
      try {
        mr = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), videoBitsPerSecond: bitrateFor(source) })
      } catch {
        // Some browsers refuse the options; let them choose.
        mr = new MediaRecorder(stream)
      }
      const chunks: Blob[] = []
      let bytes = 0
      const startedAt = Date.now()
      stopReason.current = 'person'
      mr.ondataavailable = (e) => {
        if (!e.data?.size) return
        chunks.push(e.data)
        bytes += e.data.size
        // Stop a little under the limit, so the last piece still fits.
        if (bytes > MAX_VIDEO_BYTES * 0.95 && mr.state === 'recording') {
          stopReason.current = 'size'
          mr.stop()
        }
      }
      mr.onstop = () => {
        release()
        const type = baseType(mr.mimeType || mime || chunks[0]?.type || 'video/webm')
        const blob = new Blob(chunks, { type })
        forget()
        if (!blob.size) {
          setState({ phase: 'error', source, message: 'Nothing was recorded. Try again.' })
          return
        }
        url.current = URL.createObjectURL(blob)
        setState({ phase: 'done', source, blob, url: url.current, durationMs: Date.now() - startedAt, warning, stoppedBy: stopReason.current })
      }
      mr.onerror = () => {
        release()
        setState({ phase: 'error', source, message: 'The recording stopped with an error. Try again, or choose a video instead.' })
      }
      // The person pressed the browser's own "Stop sharing", or the camera went away.
      for (const track of stream.getVideoTracks()) {
        track.addEventListener('ended', () => {
          if (mr.state === 'recording') mr.stop()
        })
      }
      recorder.current = mr
      mr.start(1000)
      timer.current = window.setTimeout(() => {
        if (mr.state === 'recording') {
          stopReason.current = 'time'
          mr.stop()
        }
      }, MAX_VIDEO_SECONDS * 1000)
      setState({ phase: 'recording', source, stream, startedAt, warning })
    },
    [release, forget],
  )

  /** Screen recording. Call straight from a click: browsers only allow it then. */
  const startScreen = useCallback(
    async (withMic: boolean) => {
      const gen = ++generation.current
      setState({ phase: 'starting', source: 'screen' })
      let display: MediaStream
      try {
        display = await navigator.mediaDevices.getDisplayMedia({
          video: { frameRate: { ideal: 15, max: 30 } },
          audio: false,
          // Chrome and Edge: the person may pick this tab, and switch what they share (others ignore these).
          selfBrowserSurface: 'include',
          surfaceSwitching: 'include',
        } as DisplayMediaStreamOptions)
      } catch (err) {
        if (gen === generation.current) setState({ phase: 'error', source: 'screen', message: captureError(err, 'screen', policyAllows(document, 'display-capture')) })
        return
      }
      if (gen !== generation.current) return stopTracks(display)
      streams.current.push(display)
      let warning: string | null = null
      const tracks = [...display.getVideoTracks()]
      if (withMic) {
        try {
          const mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: false })
          if (gen !== generation.current) return stopTracks(mic)
          streams.current.push(mic)
          tracks.push(...mic.getAudioTracks())
        } catch (err) {
          warning = captureError(err, 'mic', policyAllows(document, 'microphone'))
        }
      }
      if (gen !== generation.current) return
      record('screen', new MediaStream(tracks), warning)
    },
    [record],
  )

  /** The camera's live picture, before recording. Call from a click. */
  const openCamera = useCallback(
    async (facing: 'user' | 'environment', withMic: boolean) => {
      const gen = ++generation.current
      setState({ phase: 'starting', source: 'camera' })
      release()
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: withMic ? { echoCancellation: true, noiseSuppression: true } : false,
        })
        if (gen !== generation.current) return stopTracks(stream)
        streams.current.push(stream)
        setState({ phase: 'preview', source: 'camera', stream, facing })
      } catch (err) {
        // Allowed the camera but not the microphone: try again without sound.
        if (withMic) {
          try {
            const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: facing } }, audio: false })
            if (gen !== generation.current) return stopTracks(stream)
            streams.current.push(stream)
            setState({ phase: 'preview', source: 'camera', stream, facing })
            return
          } catch {
            // Fall through to the camera's own error.
          }
        }
        if (gen === generation.current) setState({ phase: 'error', source: 'camera', message: captureError(err, 'camera', policyAllows(document, 'camera')) })
      }
    },
    [release],
  )

  const startCamera = useCallback(() => {
    if (state.phase !== 'preview') return
    const warning = state.stream.getAudioTracks().length ? null : 'This video has no sound (the microphone wasn’t allowed).'
    record('camera', state.stream, warning)
  }, [state, record])

  const stop = useCallback(() => {
    const mr = recorder.current
    if (mr && mr.state === 'recording') {
      stopReason.current = 'person'
      mr.stop()
    } else {
      release()
      setState({ phase: 'idle' })
    }
  }, [release])

  /** Back to the start, dropping any recording. */
  const reset = useCallback(() => {
    generation.current++
    try {
      if (recorder.current?.state === 'recording') {
        recorder.current.onstop = null
        recorder.current.stop()
      }
    } catch {
      // Already stopped.
    }
    recorder.current = null
    release()
    forget()
    setState({ phase: 'idle' })
  }, [release, forget])

  return { state, startScreen, openCamera, startCamera, stop, reset }
}

/** How long a video file is, read from the file (null when the browser can't tell, as with some WebM recordings). */
export function videoDuration(file: Blob): Promise<number | null> {
  return new Promise((resolve) => {
    const video = document.createElement('video')
    const src = URL.createObjectURL(file)
    const done = (ms: number | null) => {
      URL.revokeObjectURL(src)
      resolve(ms)
    }
    const timeout = window.setTimeout(() => done(null), 8000)
    video.preload = 'metadata'
    video.muted = true
    video.onloadedmetadata = () => {
      window.clearTimeout(timeout)
      done(Number.isFinite(video.duration) ? Math.round(video.duration * 1000) : null)
    }
    video.onerror = () => {
      window.clearTimeout(timeout)
      done(null)
    }
    video.src = src
  })
}
