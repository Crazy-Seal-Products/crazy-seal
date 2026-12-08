'use client'

import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Camera, FileVideo, Loader2, Mic, MicOff, Monitor, RefreshCw, Square, SwitchCamera, Video } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { durationLabel } from '@/lib/support/attachment-types'
import { MAX_VIDEO_SECONDS } from '@/lib/support/staff-types'
import { AdminPortal, Modal } from '@/components/portal/admin/modal'
import { BUTTON } from '@/components/portal/admin/styles'
import { InfoTip } from '@/components/portal/admin/InfoTip'
import { setCapture } from './capture-state'
import { browserEnv, recordOptions } from './media'
import { useRecorder, videoDuration } from './useRecorder'
import type { AttachmentSource } from '@/lib/support/attachment-types'

/**
 * "Record a video" for a ticket. What it offers depends on the device
 * (src/components/curtis/media.ts):
 * - a computer: record the screen, with the microphone if wanted;
 * - a phone or tablet: record with the camera in the page;
 * - everywhere: choose a video, or take one with the camera app. On an
 *   iPhone that's also how a Control Center screen recording is attached.
 * Recordings stop by themselves at three minutes. While the screen is being
 * recorded the dialog folds into a small bar with the time and Stop.
 */

export interface RecordedVideo {
  blob: Blob
  source: AttachmentSource
  durationMs: number | null
  fileName?: string
}

function useTick(active: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    const t = window.setInterval(() => setNow(Date.now()), 250)
    return () => window.clearInterval(t)
  }, [active])
  return now
}

function LiveVideo({ stream, mirror }: { stream: MediaStream; mirror: boolean }) {
  const ref = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const v = ref.current
    if (!v) return
    v.srcObject = stream
    v.play().catch(() => undefined)
    return () => {
      v.srcObject = null
    }
  }, [stream])
  return <video ref={ref} muted playsInline autoPlay className={twMerge('max-h-[50vh] w-full rounded-lg bg-black object-contain', mirror && '-scale-x-100')} />
}

export function RecordDialog({ onAttach, onClose }: { onAttach: (video: RecordedVideo) => string | null; onClose: () => void }) {
  const options = useMemo(() => recordOptions(browserEnv()), [])
  const rec = useRecorder()
  const { state } = rec
  const [mic, setMic] = useState(options.platform !== 'desktop')
  const [error, setError] = useState<string | null>(null)
  const [reading, setReading] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const recording = state.phase === 'recording'
  const now = useTick(recording)
  const elapsed = recording ? now - state.startedAt : 0
  const screenRecording = recording && state.source === 'screen'

  // While the screen is being recorded, the Curtis panel folds away.
  useEffect(() => {
    setCapture(screenRecording ? 'recording' : 'idle')
    return () => setCapture('idle')
  }, [screenRecording])

  // Escape, a tap on the dimmed edge and the X all come here: a video being recorded, or recorded
  // and not attached yet, is only thrown away when the person says so, on a question in the dialog
  // (not window.confirm, which a browser can suppress and which pauses the 3-minute stop). Asked
  // again while the question is up, it keeps the video.
  const [asking, setAsking] = useState(false)
  const losing = state.phase === 'recording' || state.phase === 'done'
  const discard = () => {
    setAsking(false)
    rec.reset()
    onClose()
  }
  const close = () => {
    if (asking && losing) return keep()
    if (losing) return setAsking(true)
    discard()
  }
  // "Keep it" (or asking again): the question goes, and the keyboard focus stays in the dialog.
  const body = useRef<HTMLDivElement>(null)
  const keep = () => {
    setAsking(false)
    requestAnimationFrame(() => body.current?.focus())
  }

  const attach = (video: RecordedVideo) => {
    const problem = onAttach(video)
    if (problem) setError(problem)
    else {
      rec.reset()
      onClose()
    }
  }

  const pick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    setError(null)
    setReading(true)
    const durationMs = await videoDuration(f)
    setReading(false)
    attach({ blob: f, source: 'file', durationMs, fileName: f.name })
  }

  if (screenRecording) {
    return (
      <AdminPortal>
      <div
        data-curtis-ui=""
        role="status"
        className="fixed bottom-4 left-1/2 z-[70] flex -translate-x-1/2 items-center gap-3 rounded-full border border-red-400/40 bg-[#1b1f27]/95 py-1.5 pl-4 pr-1.5 text-[13px] text-white shadow-2xl backdrop-blur"
      >
        <span className="relative flex h-2.5 w-2.5">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-500 opacity-60" />
          <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-red-500" />
        </span>
        <span className="tabular-nums">
          Recording {durationLabel(elapsed)} <span className="text-white/50">/ {durationLabel(MAX_VIDEO_SECONDS * 1000)}</span>
        </span>
        <button type="button" onClick={rec.stop} className="inline-flex items-center gap-1.5 rounded-full bg-red-500 px-3 py-1.5 text-[12.5px] font-semibold text-white transition hover:bg-red-600">
          <Square className="h-3 w-3 fill-current" /> Stop
        </button>
      </div>
      </AdminPortal>
    )
  }

  const tips = {
    what: 'A short video shows the developers exactly what happened.',
    points: [
      options.screen ? 'On a computer, “Record my screen” records a tab, a window or your whole screen. Your browser asks which one.' : null,
      options.camera ? '“Record with the camera” uses your device’s camera, for example to film another screen.' : null,
      options.platform === 'ios'
        ? 'To record your iPhone or iPad screen: open Control Center, tap Screen Recording, show the problem, stop it, then tap “Choose or take a video” and pick it from Photos.'
        : options.platform === 'android'
          ? 'To record your Android screen: pull down the quick settings, tap Screen record, show the problem, stop it, then tap “Choose or take a video”.'
          : null,
      `Videos can be up to ${MAX_VIDEO_SECONDS / 60} minutes. Recording stops by itself at ${MAX_VIDEO_SECONDS / 60} minutes.`,
      'The video shows whatever is on screen, customer details included. Only you and the developers see it.',
    ].filter((p): p is string => Boolean(p)),
  }

  return (
    <Modal title="Record a video" icon={<Video className="h-4 w-4 text-adm-gold" />} onClose={close} className="max-w-lg">
      <div ref={body} tabIndex={-1} className="grid gap-3 p-3 outline-none sm:p-4" data-curtis-ui="">
        <input ref={file} type="file" accept="video/*,.mov,.mp4,.webm" className="hidden" onChange={pick} />

        {asking && losing && (
          <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-adm-gold/50 bg-adm-gold/10 p-2.5 text-[12.5px] text-adm-gold-text">
            <span className="min-w-0 flex-1">{state.phase === 'recording' ? 'Stop and throw away this recording?' : 'Throw away this video? It isn’t attached yet.'}</span>
            <button type="button" autoFocus onClick={keep} className={BUTTON.default}>
              Keep it
            </button>
            <button type="button" onClick={discard} className={BUTTON.danger}>
              Throw away
            </button>
          </div>
        )}

        {state.phase === 'idle' || state.phase === 'error' || state.phase === 'starting' ? (
          <>
            <div className="flex items-start gap-2 text-[12.5px] leading-relaxed text-adm-muted">
              <p className="min-w-0 flex-1">Show the developers what happened. Pick how you’d like to record.</p>
              <InfoTip label="Record a video" help={tips} />
            </div>
            <div className="grid gap-2">
              {options.screen && (
                <button
                  type="button"
                  disabled={state.phase === 'starting'}
                  onClick={() => {
                    setError(null)
                    void rec.startScreen(mic)
                  }}
                  className="flex items-center gap-3 rounded-lg border border-adm-line bg-adm-input p-3 text-left transition hover:border-adm-blue-bright/60 disabled:opacity-60"
                >
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-adm-blue-bright/15 text-adm-blue-bright">
                    {state.phase === 'starting' && state.source === 'screen' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Monitor className="h-4 w-4" />}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[13.5px] font-semibold text-adm-ink">Record my screen</span>
                    <span className="block text-[12px] text-adm-muted">Your browser asks which tab, window or screen to share.</span>
                  </span>
                </button>
              )}
              {options.camera && (
                <button
                  type="button"
                  disabled={state.phase === 'starting'}
                  onClick={() => {
                    setError(null)
                    void rec.openCamera(options.platform === 'desktop' ? 'user' : 'environment', mic)
                  }}
                  className="flex items-center gap-3 rounded-lg border border-adm-line bg-adm-input p-3 text-left transition hover:border-adm-blue-bright/60 disabled:opacity-60"
                >
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-adm-blue-bright/15 text-adm-blue-bright">
                    {state.phase === 'starting' && state.source === 'camera' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Camera className="h-4 w-4" />}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[13.5px] font-semibold text-adm-ink">Record with the camera</span>
                    <span className="block text-[12px] text-adm-muted">Film the problem, for example on another screen.</span>
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={() => file.current?.click()}
                disabled={reading}
                className="flex items-center gap-3 rounded-lg border border-adm-line bg-adm-input p-3 text-left transition hover:border-adm-blue-bright/60 disabled:opacity-60"
              >
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-adm-gold/15 text-adm-gold-text">
                  {reading ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileVideo className="h-4 w-4" />}
                </span>
                <span className="min-w-0">
                  <span className="block text-[13.5px] font-semibold text-adm-ink">Choose or take a video</span>
                  <span className="block text-[12px] text-adm-muted">
                    {options.platform === 'ios'
                      ? 'From Photos (like a Control Center screen recording), or take one now.'
                      : options.platform === 'android'
                        ? 'From your gallery (like a screen recording), or take one now.'
                        : 'An MP4, MOV or WebM file, up to 3 minutes.'}
                  </span>
                </span>
              </button>
            </div>
            {(options.screen || options.camera) && (
              <label className="flex cursor-pointer items-center gap-2 text-[12.5px] text-adm-text">
                <input type="checkbox" checked={mic} onChange={(e) => setMic(e.target.checked)} className="h-4 w-4 accent-[#2f80d8]" />
                {mic ? <Mic className="h-3.5 w-3.5 text-adm-muted" /> : <MicOff className="h-3.5 w-3.5 text-adm-muted" />}
                Record my voice too
              </label>
            )}
            {options.why && <p className="text-[12px] text-adm-muted">{options.why}</p>}
          </>
        ) : state.phase === 'preview' ? (
          <>
            <LiveVideo stream={state.stream} mirror={state.facing === 'user'} />
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={rec.startCamera} className={twMerge(BUTTON.gold, 'h-10 px-4 text-[13px]')}>
                <span className="h-2.5 w-2.5 rounded-full bg-red-600" /> Start recording
              </button>
              {options.platform !== 'desktop' && (
                <button type="button" onClick={() => void rec.openCamera(state.facing === 'user' ? 'environment' : 'user', mic)} className={BUTTON.default}>
                  <SwitchCamera className="h-3.5 w-3.5" /> Switch camera
                </button>
              )}
              <button type="button" onClick={rec.reset} className={twMerge(BUTTON.default, 'ml-auto')}>
                Back
              </button>
            </div>
          </>
        ) : state.phase === 'recording' ? (
          <>
            <LiveVideo stream={state.stream} mirror={false} />
            <div className="flex items-center gap-3">
              <span className="flex items-center gap-2 text-[13px] tabular-nums text-adm-ink">
                <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-red-500" />
                {durationLabel(elapsed)} <span className="text-adm-muted">/ {durationLabel(MAX_VIDEO_SECONDS * 1000)}</span>
              </span>
              <button type="button" onClick={rec.stop} className="ml-auto inline-flex h-10 items-center gap-1.5 rounded-md bg-red-500 px-4 text-[13px] font-semibold text-white hover:bg-red-600">
                <Square className="h-3 w-3 fill-current" /> Stop
              </button>
            </div>
          </>
        ) : state.phase === 'done' ? (
          <>
            <video src={state.url} controls playsInline className="max-h-[50vh] w-full rounded-lg bg-black" />
            <p className="text-[12px] text-adm-muted">
              {durationLabel(state.durationMs)} long.
              {state.stoppedBy === 'time' && ` It stopped at ${MAX_VIDEO_SECONDS / 60} minutes, the longest a video can be.`}
              {state.stoppedBy === 'size' && ' It stopped because the file reached the size limit.'}
            </p>
            {state.warning && <p className="rounded-md bg-adm-gold/10 px-3 py-2 text-[12px] text-adm-gold-text">{state.warning}</p>}
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => attach({ blob: state.blob, source: state.source, durationMs: state.durationMs })} className={BUTTON.gold}>
                Attach video
              </button>
              <button type="button" onClick={rec.reset} className={BUTTON.default}>
                <RefreshCw className="h-3.5 w-3.5" /> Record again
              </button>
            </div>
          </>
        ) : null}

        {state.phase === 'error' && <p className="rounded-md bg-red-500/10 px-3 py-2 text-[12px] text-adm-red">{state.message}</p>}
        {error && <p className="rounded-md bg-red-500/10 px-3 py-2 text-[12px] text-adm-red">{error}</p>}
      </div>
    </Modal>
  )
}
