'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { motion } from 'framer-motion'
import { ArrowRight, Check, Loader2, LogOut, Play, RotateCcw, Undo2 } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { EASE_OUT_EXPO } from '@/components/motion'
import { CONTRACTOR_SIGN_IN } from '@/lib/contractor/next-path'
import { InfoTip, type Help } from '@/components/portal/ui'
import { portalButton, portalGhostButton } from '@/components/portal/portal-styles'
import { INTRO_VIDEO_TITLE, INTRO_WATCH_SHARE, type PortalIntroVideo } from '@/lib/onboarding/content-shared'
import type { WelcomeFrame } from '@/lib/onboarding/intro'
import { StaleViewGuard } from '@/components/contractor/StaleViewGuard'
import { TrackedVideo, useIntroSave, type VideoProblem, type WatchProgress } from './TrackedVideo'

const HELP: Help = {
  what: 'A short welcome video from Crazy Seal: how you make money with Crazy Seal, and how this portal helps you do it.',
  points: [
    'Watch at least a quarter of it to continue. You only do this once.',
    'Skipping ahead doesn’t count: the bar counts the parts you’ve played.',
    'Then a new company does four short practice steps in Get started, and the rest of the portal opens.',
    'You can keep watching to the end, or watch it again any time on Training.',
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

/*
 * Phones held sideways are short: there the page goes side by side (the video on the left, the words and
 * Continue on the right) so the whole video fits on the screen. The variant is written out in full in each
 * class (Tailwind reads class names whole): [@media(orientation:landscape)_and_(max-height:540px)].
 */

/**
 * The welcome page (/portal/welcome/): the welcome video on its own page,
 * before Get started and the rest of the portal. The video sits in a centred
 * card with soft rounded corners and a shadow; under it, how much has been
 * watched and the mark at a quarter that opens Continue. Continue opens once
 * a quarter of it (INTRO_WATCH_SHARE) has been played and saved
 * (finishIntroVideo), and goes to Get started for a new contractor, or their
 * portal; a phone that can't play it can carry on.
 * Staff in View as of a real contractor see it as the contractor would, but
 * nothing is saved and Continue is open for them; in a "New contractor demo"
 * they go through it as the contractor would. Back to admin ends the view.
 */
export function WelcomeIntro({
  video,
  firstName,
  contractorName,
  next,
  toGetStarted,
  done,
  watched,
  frame,
}: {
  video: PortalIntroVideo
  firstName: string
  contractorName: string
  /** Where Continue goes. */
  next: string
  /** Continue goes to Get started (a new contractor), not their portal. */
  toGetStarted: boolean
  /** They got through it before (watching it again): Continue is open. */
  done: boolean
  /** They watched a quarter before (nothing more to save; someone let through because it couldn't play still saves it). */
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
  const needed = Math.round(INTRO_WATCH_SHARE * 100)
  const saved = save.state.status === 'saved'
  const open = done || staffView || saved
  // As it was when the page opened: saving their watch refreshes the page, which then says "watched".
  const [before] = useState({ watched, seen: watched || done })
  const shown = before.watched ? 100 : pct
  const nextLine = toGetStarted ? 'Next: four short practice steps, then your portal opens.' : 'Next: your portal.'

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

  const status = (
    <span aria-live="polite" className="min-w-0">
      {problem === 'network' && !open ? (
        <span className="text-amber-300">The video stopped loading. Check your connection.</span>
      ) : saved || done ? (
        <span className="inline-flex items-center gap-1 text-emerald-300">
          <Check className="h-3.5 w-3.5" /> {before.watched || saved ? 'Watched. You can continue.' : 'You can continue.'}
        </span>
      ) : save.state.status === 'saving' || save.state.status === 'waiting' ? (
        <span className="inline-flex items-center gap-1.5">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> {save.state.status === 'waiting' ? 'Keep watching a little longer…' : 'Saving…'}
        </span>
      ) : staffView ? (
        'Nothing you watch here is saved.'
      ) : (
        <span className="inline-flex items-center gap-1.5">
          <Play className="h-3.5 w-3.5 shrink-0 text-[var(--p-primary)]" /> Watch at least a quarter to continue
        </span>
      )}
    </span>
  )

  const progress = (
    <div>
      <div className="flex items-center justify-between gap-3 text-xs font-semibold text-[var(--p-muted)]">
        {status}
        <span className="shrink-0 tabular-nums">{shown}% watched</span>
      </div>
      <div
        className="relative mt-2 h-2 overflow-hidden rounded-full bg-[color-mix(in_oklab,var(--p-ink)_12%,transparent)]"
        role="progressbar"
        aria-label="How much of the video you’ve watched"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={shown}
      >
        <div className="h-full rounded-full bg-[var(--p-primary)] bg-[image:var(--p-primary-grad)] transition-[width] duration-500" style={{ width: `${shown}%` }} />
        {/* The mark at a quarter that opens Continue. */}
        <div aria-hidden="true" className="absolute inset-y-0 w-0.5 bg-[var(--p-ink)] opacity-40" style={{ left: `${needed}%` }} />
      </div>
      {save.state.status === 'failed' && (
        <p role="alert" className="mt-2 flex flex-wrap items-center gap-2 text-sm text-red-300">
          {save.state.error}
          {!failed && (
            <button type="button" onClick={save.retry} className="inline-flex items-center gap-1 font-semibold underline underline-offset-2">
              <RotateCcw className="h-3.5 w-3.5" /> Try again
            </button>
          )}
        </p>
      )}
    </div>
  )

  const action =
    failed && !open ? (
      <div className="flex w-full flex-col items-center gap-2 text-center">
        <p className="text-sm text-[var(--p-muted)]">
          {problem === 'stuck' ? 'The video isn’t playing.' : 'This video won’t play on this phone or browser.'} Carry on for now; you can watch it later on Training, on a computer.
        </p>
        <button
          type="button"
          disabled={leaving || save.state.status === 'saving'}
          onClick={async () => {
            // Let through, not held back: saved as "couldn't play", then on.
            if (await save.couldNotPlay()) go()
          }}
          className={twMerge(portalButton, 'w-full px-6 py-3 text-base sm:w-auto sm:min-w-64')}
        >
          Continue anyway <ArrowRight className="h-4 w-4" />
        </button>
      </div>
    ) : (
      <div className="flex w-full flex-col items-center gap-2 text-center">
        <button type="button" disabled={!open || leaving} onClick={go} className={twMerge(portalButton, 'w-full px-6 py-3 text-base sm:w-auto sm:min-w-64')}>
          {leaving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          {open ? 'Continue' : `Watch ${needed}% to continue`} {open && !leaving && <ArrowRight className="h-4 w-4" />}
        </button>
        <p className="text-xs text-[var(--p-muted)]">{nextLine}</p>
      </div>
    )

  return (
    <div className="relative flex min-h-[100svh] flex-col overflow-hidden">
      {mark && <StaleViewGuard mark={mark} />}
      {/* A soft glow of the portal's colors behind the card, nothing busy. */}
      <div aria-hidden="true" className="pointer-events-none absolute left-1/2 top-[38%] h-[28rem] w-[min(60rem,140vw)] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--p-primary)] opacity-[0.10] blur-[120px]" />

      <header className="relative z-10 flex items-center justify-between gap-3 px-4 py-3 sm:px-8 sm:py-4 [@media(orientation:landscape)_and_(max-height:540px)]:py-2">
        <p className="min-w-0 truncate text-sm font-semibold text-[var(--p-ink)]">
          {contractorName} <span className="hidden font-normal text-[var(--p-muted)] sm:inline">· Crazy Seal dealer portal</span>
        </p>
        {back ? (
          // Ends the view (logged) and goes back, as the portal's View as banner does.
          <form action="/api/admin/view-as/exit/" method="post" className="shrink-0">
            <input type="hidden" name="back" value={back} />
            <button type="submit" className={twMerge(portalGhostButton, 'whitespace-nowrap px-3 py-2')}>
              <Undo2 className="h-4 w-4" /> Back to admin
            </button>
          </form>
        ) : (
          <button type="button" onClick={signOut} disabled={leaving} className={twMerge(portalGhostButton, 'shrink-0 whitespace-nowrap px-3 py-2')}>
            <LogOut className="h-4 w-4" /> Sign out
          </button>
        )}
      </header>

      <main className="relative z-10 mx-auto flex w-full max-w-5xl flex-1 flex-col items-center justify-center px-4 pb-8 pt-2 sm:px-8 sm:pb-12 [@media(orientation:landscape)_and_(max-height:540px)]:pb-3 [@media(orientation:landscape)_and_(max-height:540px)]:pt-0">
        {(demo || staffView) && (
          <p className="mb-4 w-full max-w-3xl rounded-2xl bg-[color-mix(in_oklab,var(--p-accent)_12%,transparent)] px-4 py-2.5 text-center text-sm text-[var(--p-ink)] ring-1 ring-[color-mix(in_oklab,var(--p-accent)_30%,transparent)] [@media(orientation:landscape)_and_(max-height:540px)]:hidden">
            {demo
              ? `This is a demo company: you’re seeing a new contractor’s first day.${open ? '' : ' Watch a quarter of the video to go on, as they would.'} It’s saved in this demo only.`
              : `You’re viewing as ${contractorName}. Each person on their team sees this page once, before their portal. Nothing you watch here is saved.`}
          </p>
        )}

        <div className="flex w-full flex-col items-center [@media(orientation:landscape)_and_(max-height:540px)]:flex-row [@media(orientation:landscape)_and_(max-height:540px)]:items-center [@media(orientation:landscape)_and_(max-height:540px)]:gap-5">
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, ease: EASE_OUT_EXPO }}
            className="max-w-2xl text-center [@media(orientation:landscape)_and_(max-height:540px)]:hidden"
          >
            <p className="text-[11px] font-bold uppercase tracking-[0.22em] text-[var(--p-kicker)]">Welcome{firstName ? `, ${firstName}` : ''}</p>
            <h1 className="mt-2 text-2xl font-bold leading-tight text-[var(--p-ink)] sm:text-3xl">
              {video.title || INTRO_VIDEO_TITLE}
              <span className="whitespace-nowrap">
                {'⁠'}
                <InfoTip label="Welcome video" help={HELP} className="-my-1 ml-1 align-middle" />
              </span>
            </h1>
            <p className="mx-auto mt-2 max-w-xl text-sm text-[var(--p-muted)] sm:text-base">
              {before.seen ? 'You’ve seen this before. Watch it again, or continue.' : `Start here: a short video on how you make money with Crazy Seal.${length(video.duration)}`}
            </p>
          </motion.div>

          {/* The video's card: centred, rounded, with a soft shadow. Never taller than the screen. */}
          <motion.section
            aria-label="Welcome video"
            initial={{ opacity: 0, y: 20, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ duration: 0.8, delay: 0.08, ease: EASE_OUT_EXPO }}
            className="mt-6 w-full max-w-[min(100%,calc((100svh_-_25rem)_*_16_/_9_+_1.5rem))] min-w-[min(100%,18rem)] rounded-[1.75rem] border border-[var(--p-line)] bg-[var(--p-raised)] p-2 shadow-[0_2px_6px_-2px_rgba(0,20,40,0.12),0_40px_80px_-32px_rgba(0,20,40,0.45)] sm:p-3 [@media(orientation:landscape)_and_(max-height:540px)]:mt-0 [@media(orientation:landscape)_and_(max-height:540px)]:max-w-[min(62%,calc((100svh_-_5rem)_*_16_/_9_+_1rem))] [@media(orientation:landscape)_and_(max-height:540px)]:p-1.5"
          >
            <TrackedVideo
              video={video}
              className="rounded-[1.25rem] shadow-none ring-0"
              onStart={save.start}
              onProgress={(next) => {
                setP(next)
                save.progress(next)
              }}
              onEnough={save.enough}
              onProblem={setProblem}
            />
            <div className="px-2 pb-1.5 pt-3 sm:px-3 [@media(orientation:landscape)_and_(max-height:540px)]:hidden">{progress}</div>
          </motion.section>

          <div className="mt-6 flex w-full max-w-md flex-col items-center [@media(orientation:landscape)_and_(max-height:540px)]:mt-0 [@media(orientation:landscape)_and_(max-height:540px)]:max-w-xs [@media(orientation:landscape)_and_(max-height:540px)]:flex-1 [@media(orientation:landscape)_and_(max-height:540px)]:gap-3">
            {/* Sideways on a phone: the title and the bar move beside the video. */}
            <div className="hidden w-full [@media(orientation:landscape)_and_(max-height:540px)]:block">
              <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-[var(--p-kicker)]">Welcome{firstName ? `, ${firstName}` : ''}</p>
              <p className="mt-1 text-base font-bold leading-snug text-[var(--p-ink)]">{video.title || INTRO_VIDEO_TITLE}</p>
              <div className="mt-3">{progress}</div>
            </div>
            {action}
          </div>
        </div>
      </main>
    </div>
  )
}
