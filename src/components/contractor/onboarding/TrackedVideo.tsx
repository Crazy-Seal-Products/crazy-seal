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
 * What's wrong with playing it, if anything:
 * - 'unsupported': this phone or browser can't play the file (it never will here);
 * - 'stuck': tapped, but nothing has played for a while (it may never start);
 * - 'network': it stopped loading (a connection drop; tapping play again may carry on).
 * Null once it plays again.
 */
export type VideoProblem = 'unsupported' | 'stuck' | 'network' | null

/** Nothing played this long after the first tap: offer a way on rather than hold them there. */
const STUCK_AFTER_MS = 20_000

/**
 * The welcome video's player (an uploaded file). It counts only what was
 * actually played: skipping ahead doesn't count, and a part watched twice
 * counts once. It says when half has been played (`onHalf`, once), against
 * the length saved with the video when the file doesn't report its own.
 */
export function TrackedVideo({
  video,
  onProgress,
  onHalf,
  onProblem,
  onStart,
  className,
}: {
  video: PortalIntroVideo
  onProgress?: (p: WatchProgress) => void
  onHalf?: (p: WatchProgress) => void
  onProblem?: (problem: VideoProblem) => void
  onStart?: () => void
  className?: string
}) {
  const ref = useRef<HTMLVideoElement>(null)
  const halfSent = useRef(false)
  const started = useRef(false)
  const problem = useRef<VideoProblem>(null)
  const stuckTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (stuckTimer.current) clearTimeout(stuckTimer.current)
    },
    [],
  )

  const report = useCallback(
    (next: VideoProblem) => {
      if (problem.current === next) return
      problem.current = next
      onProblem?.(next)
    },
    [onProblem],
  )

  const check = useCallback(() => {
    const v = ref.current
    if (!v) return
    const duration = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : video.duration
    const p = { watched: playedSeconds(v.played), duration }
    onProgress?.(p)
    // Playing again after a hiccup: the problem is over (a file that can't be played never gets here).
    if (p.watched > 0 && problem.current !== 'unsupported') report(null)
    if (!halfSent.current && duration > 0 && p.watched >= duration * INTRO_WATCH_SHARE) {
      halfSent.current = true
      onHalf?.(p)
    }
  }, [onHalf, onProgress, report, video.duration])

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
          stuckTimer.current = setTimeout(() => {
            if (playedSeconds(ref.current?.played) < 1 && problem.current !== 'unsupported') report('stuck')
          }, STUCK_AFTER_MS)
        }}
        onTimeUpdate={check}
        onPause={check}
        onEnded={check}
        onLoadedMetadata={check}
        onError={(e) => {
          const code = e.currentTarget.error?.code
          // 3: can't decode it, 4: can't play this file or format; 2: the connection dropped; 1: stopped on purpose.
          if (code === 3 || code === 4) report('unsupported')
          else if (code === 2) report('network')
        }}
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
 * Notes the start once (trying again if that fails), sends the half when it's
 * reached, and when the server says it's too soon, keeps sending the latest
 * progress until it's saved. `skip` (View as, or already watched) saves
 * nothing.
 */
export function useIntroSave({ url, skip = false, onSaved }: { url: string; skip?: boolean; onSaved?: (r: Extract<IntroResult, { ok: true }>) => void }) {
  const [state, setState] = useState<SaveState>({ status: 'idle' })
  const latest = useRef<WatchProgress>({ watched: 0, duration: 0 })
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const alive = useRef(true)
  const saved = useRef(onSaved)
  useEffect(() => {
    saved.current = onSaved
  }, [onSaved])
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      if (timer.current) clearTimeout(timer.current)
    }
  }, [])

  // Sends what it has; when the server says it's too soon, sends the latest again after the wait it gives.
  const sendRef = useRef<(input: { couldNotPlay?: boolean }) => Promise<boolean>>(async () => false)
  useEffect(() => {
    sendRef.current = async (input) => {
      if (skip) return true
      if (timer.current) clearTimeout(timer.current)
      setState({ status: 'saving' })
      const r: IntroResult = await finishIntroVideo({ watched: latest.current.watched, url, ...input }).catch(() => ({
        ok: false as const,
        error: 'That didn’t save. Check your connection and try again.',
      }))
      if (!alive.current) return r.ok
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
  }, [skip, url])

  return {
    state,
    progress: (p: WatchProgress) => {
      latest.current = p
    },
    /** Notes the start; a dropped request is tried twice more, so an honest watcher doesn't wait longer at the half. */
    start: () => {
      if (skip) return
      void (async () => {
        for (let attempt = 0; attempt < 3 && alive.current; attempt++) {
          if (await startIntroVideo().then(() => true, () => false)) return
          await new Promise((r) => setTimeout(r, 2000))
        }
      })()
    },
    half: (p: WatchProgress) => {
      latest.current = p
      void sendRef.current({})
    },
    /** Saves "couldn't play" (true once saved, so they can go on). */
    couldNotPlay: () => sendRef.current({ couldNotPlay: true }),
    retry: () => void sendRef.current({}),
  }
}
