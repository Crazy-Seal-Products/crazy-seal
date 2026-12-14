'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { motion } from 'framer-motion'
import { ArrowRight, Check, Loader2, LogOut, Play, RotateCcw, Undo2 } from 'lucide-react'
import { EASE_OUT_EXPO } from '@/components/motion'
import { CONTRACTOR_SIGN_IN } from '@/lib/contractor/next-path'
import { MASCOT_NAME, MASCOT_POSES } from '@/components/onboarding/mascot'
import { InfoTip, type Help } from '@/components/portal/ui'
import { portalButton, portalGhostButton } from '@/components/portal/portal-styles'
import { INTRO_VIDEO_TITLE, INTRO_WATCH_SHARE, type PortalIntroVideo } from '@/lib/onboarding/content-shared'
import type { WelcomeFrame } from '@/lib/onboarding/intro'
import { StaleViewGuard } from '@/components/contractor/StaleViewGuard'
import { TrackedVideo, useIntroSave, type VideoProblem, type WatchProgress } from './TrackedVideo'

const HELP: Help = {
  what: 'A short welcome video from Crazy Seal: how you make money with Crazy Seal, and how this portal helps you do it.',
  points: [
    'Watch at least half of it to open your portal. You only do this once.',
    'Skipping ahead doesn’t count: the bar counts the parts you’ve played.',
    'You can keep watching to the end after your portal opens, or watch it again any time on Training.',
    'If it won’t play on this phone or browser, tap Continue anyway. You can watch it later on a computer.',
  ],
}

/** " It's about 2 minutes long." from the video's length, or nothing when it isn't known. */
function length(seconds: number | null): string {
  if (!seconds) return ''
  if (seconds < 45) return ' It’s under a minute long.'
  const minutes = Math.round(seconds / 60)
  return ` It’s about ${minutes} minute${minutes === 1 ? '' : 's'} long.`
}

/**
 * The welcome page (/portal/welcome/): the welcome video, before the rest of
 * the portal. Continue opens once half of it has been played and saved
 * (finishIntroVideo); a phone that can't play it can carry on. Staff in View
 * as of a real contractor see it as the contractor would, but nothing is
 * saved and Continue is open for them; in a "New contractor demo" they go
 * through it as the contractor would. Back to admin ends the view.
 */
export function WelcomeIntro({
  video,
  firstName,
  contractorName,
  next,
  done,
  watched,
  frame,
}: {
  video: PortalIntroVideo
  firstName: string
  contractorName: string
  /** Where Continue goes. */
  next: string
  /** They got through it before (watching it again): Continue is open. */
  done: boolean
  /** They watched half before (nothing more to save; someone let through because it couldn't play still saves it). */
  watched: boolean
  /** Who's looking: the contractor, staff in View as, or staff in a demo (welcomeFrame). */
  frame: WelcomeFrame
}) {
  const router = useRouter()
  const { back, staffView, demo, mark } = frame
  const [p, setP] = useState<WatchProgress>({ watched: 0, duration: video.duration })
  const [problem, setProblem] = useState<VideoProblem>(null)
  // Can't play here, or nothing played for a while after the tap: they may carry on (not held back).
  const failed = problem === 'unsupported' || problem === 'stuck'
  const [leaving, setLeaving] = useState(false)
  const save = useIntroSave({ url: video.url, skip: staffView || watched, mark })
  const pct = p.duration > 0 ? Math.min(100, Math.round((p.watched / p.duration) * 100)) : 0
  const half = Math.round(INTRO_WATCH_SHARE * 100)
  const saved = save.state.status === 'saved'
  const open = done || staffView || saved

  // If the page doesn't change (a dropped connection), the buttons come back.
  function leave(to: () => void) {
    setLeaving(true)
    to()
    setTimeout(() => setLeaving(false), 10_000)
  }

  function go() {
    leave(() => router.push(next))
  }

  async function signOut() {
    setLeaving(true)
    // A request that hangs gives up after 8 s, so the buttons always come back.
    const stop = new AbortController()
    const limit = setTimeout(() => stop.abort(), 8000)
    try {
      await fetch('/api/pro/auth/logout/', { method: 'POST', signal: stop.signal }).catch(() => null)
    } finally {
      clearTimeout(limit)
      leave(() => router.replace(CONTRACTOR_SIGN_IN))
    }
  }

  return (
    <div className="relative flex min-h-screen flex-col overflow-hidden">
      {mark && <StaleViewGuard mark={mark} />}
      <div aria-hidden="true" className="pointer-events-none absolute -left-40 -top-40 h-[32rem] w-[32rem] rounded-full bg-[var(--p-primary)] opacity-[0.16] blur-[120px]" />
      <div aria-hidden="true" className="pointer-events-none absolute -bottom-48 -right-40 h-[30rem] w-[30rem] rounded-full bg-[var(--p-accent)] opacity-[0.10] blur-[120px]" />

      <header className="relative z-10 flex items-center justify-between gap-3 px-4 py-4 sm:px-8">
        <p className="min-w-0 truncate text-sm font-semibold text-[var(--p-ink)]">
          {contractorName} <span className="hidden font-normal text-[var(--p-muted)] sm:inline">· Crazy Seal dealer portal</span>
        </p>
        {back ? (
          // Ends the view (logged) and goes back, as the portal's View as banner does.
          <form action="/api/admin/view-as/exit/" method="post" className="shrink-0">
            <input type="hidden" name="back" value={back} />
            <button type="submit" className={`${portalGhostButton} whitespace-nowrap`}>
              <Undo2 className="h-4 w-4" /> Back to admin
            </button>
          </form>
        ) : (
          <button type="button" onClick={signOut} disabled={leaving} className={`${portalGhostButton} shrink-0 whitespace-nowrap`}>
            <LogOut className="h-4 w-4" /> Sign out
          </button>
        )}
      </header>

      <main className="relative z-10 mx-auto flex w-full max-w-5xl flex-1 flex-col px-4 pb-10 sm:px-8">
        {demo && (
          <p className="mb-4 rounded-xl bg-[color-mix(in_oklab,var(--p-accent)_12%,transparent)] px-4 py-3 text-sm text-[var(--p-ink)] ring-1 ring-[color-mix(in_oklab,var(--p-accent)_30%,transparent)]">
            This is a demo company: you’re seeing a new contractor’s first day.{open ? '' : ' Watch half the video to go on, as they would.'} It’s saved in this demo only, and the next demo starts over.
          </p>
        )}
        {staffView && (
          <p className="mb-4 rounded-xl bg-[color-mix(in_oklab,var(--p-accent)_12%,transparent)] px-4 py-3 text-sm text-[var(--p-ink)] ring-1 ring-[color-mix(in_oklab,var(--p-accent)_30%,transparent)]">
            You’re viewing as {contractorName}. Each person on their team sees this page before their portal opens, until they’ve watched half the video. Nothing you watch here is saved.
          </p>
        )}
        <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.7, ease: EASE_OUT_EXPO }} className="flex items-end gap-4">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={MASCOT_POSES.wave} alt={`${MASCOT_NAME}, Crazy Seal’s mascot`} className="hidden h-24 w-24 shrink-0 object-contain drop-shadow-[0_12px_24px_rgba(0,0,0,0.35)] sm:block" />
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-[var(--p-kicker)]">Welcome{firstName ? `, ${firstName}` : ''}</p>
            <h1 className="mt-1 flex flex-wrap items-center gap-x-1 text-2xl font-bold text-[var(--p-ink)] md:text-3xl">
              {video.title || INTRO_VIDEO_TITLE}
              <InfoTip label="Welcome video" help={HELP} className="-my-1" />
            </h1>
            <p className="mt-1.5 text-sm text-[var(--p-muted)]">
              {watched
                ? 'You’ve watched it. Keep watching, or carry on to your portal.'
                : done
                  ? 'Your portal is open. Try the video again here, or carry on.'
                  : `Watch at least half of this short video to open your portal.${length(video.duration)}`}
            </p>
          </div>
        </motion.div>

        <motion.div initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.8, delay: 0.1, ease: EASE_OUT_EXPO }} className="mt-6">
          <TrackedVideo
            video={video}
            onStart={save.start}
            onProgress={(next) => {
              setP(next)
              save.progress(next)
            }}
            onHalf={save.half}
            onProblem={setProblem}
          />
        </motion.div>

        <div className="mt-5 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 flex-1">
            {failed && !open ? (
              <>
                <p className="text-sm text-[var(--p-muted)]">
                  {problem === 'stuck' ? 'The video isn’t playing.' : 'This video won’t play on this phone or browser.'} Carry on for now; you can watch it later on Training, on a computer.
                </p>
                {save.state.status === 'failed' && (
                  <p role="alert" className="mt-2 text-sm text-red-300">
                    {save.state.error}
                  </p>
                )}
              </>
            ) : (
              <>
                <div className="flex items-center justify-between gap-3 text-xs font-semibold text-[var(--p-muted)]">
                  <span aria-live="polite">
                    {problem === 'network' && !open ? (
                      <span className="text-amber-200">The video stopped loading. Check your connection.</span>
                    ) : saved || done ? (
                      <span className="inline-flex items-center gap-1 text-emerald-300">
                        <Check className="h-3.5 w-3.5" /> {save.state.status === 'saved' && save.state.qualified ? 'Watched. Your company is Qualified!' : watched || saved ? 'Watched. Your portal is open.' : 'Your portal is open.'}
                      </span>
                    ) : save.state.status === 'saving' || save.state.status === 'waiting' ? (
                      <span className="inline-flex items-center gap-1.5">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" /> {save.state.status === 'waiting' ? 'Keep watching a little longer…' : 'Saving…'}
                      </span>
                    ) : pct > 0 ? (
                      `${pct}% watched · ${half}% opens your portal`
                    ) : (
                      <span className="inline-flex items-center gap-1.5">
                        <Play className="h-3.5 w-3.5 text-[var(--p-accent)]" /> Tap the video to play it
                      </span>
                    )}
                  </span>
                </div>
                <div className="relative mt-2 h-2 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-label="How much of the video you’ve watched" aria-valuemin={0} aria-valuemax={100} aria-valuenow={watched ? 100 : pct}>
                  <div className="h-full rounded-full bg-[image:var(--p-primary-grad)] transition-[width] duration-500" style={{ width: `${watched ? 100 : pct}%` }} />
                  <div aria-hidden="true" className="absolute inset-y-0 w-0.5 bg-white/60" style={{ left: `${half}%` }} />
                </div>
                {save.state.status === 'failed' && (
                  <p role="alert" className="mt-2 flex flex-wrap items-center gap-2 text-sm text-red-300">
                    {save.state.error}
                    <button type="button" onClick={save.retry} className="inline-flex items-center gap-1 font-semibold underline underline-offset-2">
                      <RotateCcw className="h-3.5 w-3.5" /> Try again
                    </button>
                  </p>
                )}
              </>
            )}
          </div>
          {failed && !open ? (
            <button
              type="button"
              disabled={leaving || save.state.status === 'saving'}
              onClick={async () => {
                // Let through, not held back: saved as "couldn't play", then on.
                if (await save.couldNotPlay()) go()
              }}
              className={portalButton}
            >
              Continue anyway <ArrowRight className="h-4 w-4" />
            </button>
          ) : (
            <button type="button" disabled={!open || leaving} onClick={go} className={`${portalButton} sm:min-w-56`}>
              {leaving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {open ? 'Continue to your portal' : `Watch ${half}% to continue`} {open && !leaving && <ArrowRight className="h-4 w-4" />}
            </button>
          )}
        </div>
      </main>
    </div>
  )
}
