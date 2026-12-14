'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { twMerge } from 'tailwind-merge'
import { finishIntroVideo, startIntroVideo, type IntroResult } from '@/lib/onboarding/actions'
import { INTRO_WATCH_SHARE, playedSeconds, rangesOf, type PortalIntroVideo } from '@/lib/onboarding/content-shared'
import { VIEW_AS_MARK_COOKIE } from '@/lib/pro/view-as-shared'

/** Whether this tab's View as (its mark) is no longer the browser's open view: ended or replaced in another tab. */
function viewGone(mark: string | null | undefined): boolean {
  if (!mark) return false
  const hit = document.cookie.split('; ').find((c) => c.startsWith(`${VIEW_AS_MARK_COOKIE}=`))
  return (hit ? decodeURIComponent(hit.slice(VIEW_AS_MARK_COOKIE.length + 1)) : null) !== mark
}

/** How far through the welcome video someone is: seconds actually played, and its length. */
export interface WatchProgress {
  watched: number
  duration: number
}

/**
 * What's wrong with playing it, if anything:
 * - 'unsupported': this phone or browser can't play the file (it never will here);
 * - 'stuck': it should be playing, but nothing has moved for a while;
 * - 'network': it stopped loading (a connection drop): Try again on the video reloads it.
 * Null once it plays again.
 */
export type VideoProblem = 'unsupported' | 'stuck' | 'network' | null

/** Nothing moved this long after a tap, a stall or a dropped connection (and not paused by them): offer a way on. */
const STUCK_AFTER_MS = 20_000

/**
 * The welcome video's player (an uploaded file). It counts only what was
 * actually played: skipping ahead doesn't count, and a part watched twice
 * counts once. It says when half has been played (`onHalf`, once), against
 * the length saved with the video when the file doesn't report its own.
 *
 * Problems (`onProblem`): a file this phone can't play; nothing moving 20 s
 * after a tap, a stall, a dropped connection or Try again (the watchdog,
 * re-armed each time, never while they've paused it themselves, and not when
 * they're re-watching a part); and a dropped connection, which shows Try
 * again on the video until it's tapped or the video plays on: it reloads the
 * file where they were, keeping what they had already played. A problem
 * clears only when more of the video plays.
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
  // Played ranges from before a reload (Try again): a reload clears the player's own.
  const earlier = useRef<[number, number][]>([])
  const problem = useRef<{ kind: VideoProblem; at: number }>({ kind: null, at: 0 })
  const [network, setNetwork] = useState(false)
  const watchdog = useRef<ReturnType<typeof setTimeout> | null>(null)
  // The file loaded on this page once: a later "can't play this" is the connection, not the file.
  const loadedOnce = useRef(false)
  // Try again is reloading it: the player says "paused" while it does, but they didn't pause it.
  const retrying = useRef(false)
  // The reload has the file again: a pause from here on is theirs.
  const reloaded = useRef(false)
  // Where they were (a reload puts the player back to 0, so this is only moved forward by real playing).
  const place = useRef(0)
  // When the current trouble began: the 20 s count from there, not from their latest tap of Try again.
  const troubleSince = useRef<number | null>(null)
  useEffect(
    () => () => {
      if (watchdog.current) clearTimeout(watchdog.current)
    },
    [],
  )

  const watchedNow = useCallback(() => playedSeconds([...earlier.current, ...rangesOf(ref.current?.played)]), [])

  const report = useCallback(
    (kind: VideoProblem) => {
      // Try again shows for a dropped connection until it's tapped or the video plays on, also once it's stuck.
      if (kind === 'network') setNetwork(true)
      if (kind === null) {
        setNetwork(false)
        troubleSince.current = null
      } else troubleSince.current ??= Date.now()
      if (problem.current.kind === kind) return
      // Already offered a way on (stuck): another failed Try again doesn't take it back.
      if (kind === 'network' && problem.current.kind === 'stuck') return
      problem.current = { kind, at: watchedNow() }
      onProblem?.(kind)
    },
    [onProblem, watchedNow],
  )

  // The watch arms itself again from its own timer (a seek on a stalled video fires nothing else that would).
  const rearm = useRef<() => void>(() => {})
  /** Starts (or restarts) the watch for nothing moving: 20 s, counted from when the trouble began if there is some. */
  const arm = useCallback(() => {
    if (watchdog.current) clearTimeout(watchdog.current)
    const from = watchedNow()
    const fromTime = ref.current?.currentTime ?? 0
    // Counted from when the trouble began only while it's still in trouble (errored, or Try again reloading it);
    // once the reload plays again, a full 20 s, so a healthy video isn't called stuck.
    const since = troubleSince.current
    const counting = since !== null && (retrying.current || Boolean(ref.current?.error))
    const wait = counting ? Math.max(0, since + STUCK_AFTER_MS - Date.now()) : STUCK_AFTER_MS
    watchdog.current = setTimeout(() => {
      const v = ref.current
      if (!v || problem.current.kind === 'unsupported') return
      // Paused by them (not by an error, and not Try again reloading it): they're not stuck, they're away.
      if (v.paused && !v.error && !retrying.current) return
      if (watchedNow() > from + 0.5) return
      // Nothing new played, but the picture moved (re-watching a part, or a seek): look again later.
      if (Math.abs(v.currentTime - fromTime) >= 0.5) {
        if (problem.current.kind === null) troubleSince.current = null
        rearm.current()
        return
      }
      report('stuck')
    }, wait)
  }, [report, watchedNow])
  useEffect(() => {
    rearm.current = arm
  }, [arm])

  const check = useCallback(() => {
    const v = ref.current
    if (!v) return
    const duration = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : video.duration
    const p = { watched: watchedNow(), duration }
    if (v.currentTime > 0 && !retrying.current) place.current = v.currentTime
    onProgress?.(p)
    // More of it played since the problem: it's over (a file that can't be played never plays more).
    if (problem.current.kind && problem.current.kind !== 'unsupported' && p.watched > problem.current.at + 0.25) report(null)
    if (!halfSent.current && duration > 0 && p.watched >= duration * INTRO_WATCH_SHARE) {
      halfSent.current = true
      onHalf?.(p)
    }
  }, [onHalf, onProgress, report, video.duration, watchedNow])

  /** After a dropped connection: reload the file, back to where they were, keeping what they'd played. */
  function tryAgain() {
    const v = ref.current
    if (!v) return
    if (v.currentTime > 0) place.current = v.currentTime
    earlier.current = [...earlier.current, ...rangesOf(v.played)]
    setNetwork(false)
    retrying.current = true
    reloaded.current = false
    // Seeks back to `place` and plays once the reload has the file (onLoadedMetadata), however many taps it took.
    v.load()
    arm()
  }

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
          arm()
          if (started.current) return
          started.current = true
          onStart?.()
        }}
        onPlaying={() => {
          retrying.current = false
        }}
        onWaiting={arm}
        onStalled={arm}
        onTimeUpdate={check}
        onPause={(e) => {
          // A pause of a reloaded video (it has the file again) is theirs.
          if (retrying.current && reloaded.current && e.currentTarget.readyState >= 1) retrying.current = false
          check()
        }}
        onEnded={check}
        onLoadedMetadata={(e) => {
          loadedOnce.current = true
          const v = e.currentTarget
          if (retrying.current) {
            reloaded.current = true
            v.currentTime = place.current
            void v.play().catch(() => null)
          }
          check()
        }}
        onError={(e) => {
          const code = e.currentTarget.error?.code
          // 2: the connection dropped. 3: can't decode it. 4: can't fetch or play this file: once it has loaded
          // on this page, that's the connection (a reload while still offline), not the file. 1: stopped on purpose.
          if (code === 2 || (code === 4 && loadedOnce.current)) {
            report('network')
            arm()
          } else if (code === 3 || code === 4) report('unsupported')
        }}
        className="absolute inset-0 h-full w-full"
      >
        <track kind="captions" />
      </video>
      {network && (
        <div className="absolute inset-0 grid place-items-center bg-black/60 p-4 text-center">
          <div>
            <p className="text-sm font-semibold text-white">The video stopped loading.</p>
            <button type="button" onClick={tryAgain} className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-sm font-semibold text-black">
              Try again
            </button>
          </div>
        </div>
      )}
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
export function useIntroSave({
  url,
  skip = false,
  mark = null,
  onSaved,
}: {
  url: string
  skip?: boolean
  /** In a demo (View as): the view's tag. A tab whose view has ended or been replaced saves nothing. */
  mark?: string | null
  onSaved?: (r: Extract<IntroResult, { ok: true }>) => void
}) {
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
      // The video kept playing in a tab whose view ended elsewhere: never save into whoever is signed in now.
      if (viewGone(mark)) return false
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
  }, [skip, url, mark])

  return {
    state,
    progress: (p: WatchProgress) => {
      latest.current = p
    },
    /** Notes the start; a dropped request is tried twice more, so an honest watcher doesn't wait longer at the half. */
    start: () => {
      if (skip || viewGone(mark)) return
      void (async () => {
        for (let attempt = 0; attempt < 3 && alive.current; attempt++) {
          if (await startIntroVideo().then((r) => r.ok, () => false)) return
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
