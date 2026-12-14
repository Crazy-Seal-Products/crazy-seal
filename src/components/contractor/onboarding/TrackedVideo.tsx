'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { twMerge } from 'tailwind-merge'
import { finishIntroVideo, startIntroVideo, type IntroResult } from '@/lib/onboarding/actions'
import { INTRO_WATCH_SHARE, playedSeconds, type PortalIntroVideo } from '@/lib/onboarding/content-shared'

/** How far through the welcome video someone is: seconds actually played, and its length. */
export interface WatchProgress {
  watched: number
  duration: number
}

/**
 * The welcome video's player (an uploaded file). It counts only what was
 * actually played: skipping ahead doesn't count, and a part watched twice
 * counts once. It says when half has been played (`onHalf`, once).
 */
export function TrackedVideo({
  video,
  onProgress,
  onHalf,
  onFail,
  onStart,
  className,
}: {
  video: PortalIntroVideo
  onProgress?: (p: WatchProgress) => void
  onHalf?: (p: WatchProgress) => void
  onFail?: () => void
  onStart?: () => void
  className?: string
}) {
  const ref = useRef<HTMLVideoElement>(null)
  const halfSent = useRef(false)
  const started = useRef(false)

  const check = useCallback(() => {
    const v = ref.current
    if (!v) return
    const duration = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : video.duration ?? 0
    const p = { watched: playedSeconds(v.played), duration }
    onProgress?.(p)
    if (!halfSent.current && duration > 0 && p.watched >= duration * INTRO_WATCH_SHARE) {
      halfSent.current = true
      onHalf?.(p)
    }
  }, [onHalf, onProgress, video.duration])

  return (
    <div className={twMerge('portal-own-colors relative aspect-video overflow-hidden rounded-2xl bg-black ring-1 ring-white/10 shadow-2xl', className)}>
      <video
        ref={ref}
        src={video.url}
        poster={video.poster ?? undefined}
        controls
        playsInline
        preload="metadata"
        controlsList="nodownload"
        onPlay={() => {
          if (started.current) return
          started.current = true
          onStart?.()
        }}
        onTimeUpdate={check}
        onPause={check}
        onEnded={check}
        onLoadedMetadata={check}
        onError={() => onFail?.()}
        className="absolute inset-0 h-full w-full"
      >
        <track kind="captions" />
      </video>
    </div>
  )
}

export type SaveState = { status: 'idle' } | { status: 'saving' } | { status: 'waiting' } | { status: 'saved'; message: string; qualified: boolean } | { status: 'failed'; error: string }

/**
 * Saving that this person got through the welcome video (finishIntroVideo).
 * Notes the start once, sends the half when it's reached, and when the
 * server says it's too soon, keeps sending the latest progress until it's
 * saved. `skip` (View as) saves nothing.
 */
export function useIntroSave({ skip = false, onSaved }: { skip?: boolean; onSaved?: (r: Extract<IntroResult, { ok: true }>) => void } = {}) {
  const [state, setState] = useState<SaveState>({ status: 'idle' })
  const latest = useRef<WatchProgress>({ watched: 0, duration: 0 })
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const saved = useRef(onSaved)
  useEffect(() => {
    saved.current = onSaved
  }, [onSaved])
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )

  // Sends what it has; when the server says it's too soon, sends the latest again after the wait it gives.
  const sendRef = useRef<(input: { couldNotPlay?: boolean }) => Promise<boolean>>(async () => false)
  useEffect(() => {
    sendRef.current = async (input) => {
      if (skip) return true
      if (timer.current) clearTimeout(timer.current)
      setState({ status: 'saving' })
      const r: IntroResult = await finishIntroVideo({ ...latest.current, ...input }).catch(() => ({ ok: false as const, error: 'That didn’t save. Check your connection and try again.' }))
      if (r.ok) {
        setState({ status: 'saved', message: r.message, qualified: Boolean(r.qualified) })
        saved.current?.(r)
        return true
      }
      if (r.retryIn) {
        setState({ status: 'waiting' })
        timer.current = setTimeout(() => void sendRef.current(input), Math.min(r.retryIn, 120) * 1000)
        return false
      }
      setState({ status: 'failed', error: r.error })
      return false
    }
  }, [skip])
  const send = (input: { couldNotPlay?: boolean }) => sendRef.current(input)

  return {
    state,
    progress: (p: WatchProgress) => {
      latest.current = p
    },
    start: () => {
      if (!skip) void startIntroVideo().catch(() => null)
    },
    half: (p: WatchProgress) => {
      latest.current = p
      void send({})
    },
    /** Saves "couldn't play" (true once saved, so they can go on). */
    couldNotPlay: () => send({ couldNotPlay: true }),
    retry: () => void send({}),
  }
}
