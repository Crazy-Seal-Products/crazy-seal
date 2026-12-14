'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { motion } from 'framer-motion'
import { Check, Clapperboard, Loader2, Play } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { EASE_OUT_EXPO } from '@/components/motion'
import { MASCOT_NAME, MASCOT_POSES } from '@/components/onboarding/mascot'
import { InfoTip, Panel, type Help } from '@/components/portal/ui'
import { INTRO_VIDEO_TITLE, type PortalIntroVideo as Video } from '@/lib/onboarding/content-shared'
import { TrackedVideo, useIntroSave, type VideoProblem, type WatchProgress } from './TrackedVideo'

const HELP: Help = {
  what: 'A short welcome video: how you make money with Crazy Seal, and how this portal helps you do it.',
  points: [
    'Everyone on your team watches at least half of it once, when they first open the portal.',
    'In getting started, watching half of it finishes the first step. Skipping ahead doesn’t count.',
    'Watch it on a phone or a computer. Tap the picture to play it.',
  ],
}

const SOON_HELP: Help = {
  what: 'Crazy Seal is making a short welcome video for this spot.',
  points: [
    'Until it’s ready you don’t need to do anything here: carry on with the steps below.',
    'When it’s added, it plays right here and on the Training page.',
  ],
}

/**
 * The welcome video's spot ("Welcome to the Crazy Seal dealer portal"), at
 * the top of getting started and Training. Plays the video file staff added
 * in admin Training; until there is one, a "coming soon" card with Crazy
 * Curtis. In getting started (`step`), playing half of it (skipping ahead
 * doesn't count) finishes that step (finishIntroVideo), as the welcome page
 * does (/portal/welcome/).
 */
export function IntroVideo({
  video,
  step = null,
  className,
}: {
  video: Video | null
  /** Getting started's video step: whether it's done, and whether this person can tick it (not in View as). */
  step?: { done: boolean; canMark: boolean; viewAs: boolean } | null
  className?: string
}) {
  if (!video) return <ComingSoon className={className} />
  return <Player video={video} step={step} className={className} />
}

function ComingSoon({ className }: { className?: string }) {
  return (
    <Panel className={twMerge('overflow-hidden', className)}>
      <div aria-hidden="true" className="pointer-events-none absolute -right-16 -top-20 h-64 w-64 rounded-full bg-[var(--p-primary)] opacity-20 blur-3xl" />
      <div className="relative flex flex-col items-center gap-5 text-center sm:flex-row sm:text-left">
        <motion.div
          initial={{ opacity: 0, scale: 0.85, rotate: -6 }}
          animate={{ opacity: 1, scale: 1, rotate: 0 }}
          transition={{ duration: 0.7, ease: EASE_OUT_EXPO }}
          className="relative grid h-32 w-32 shrink-0 place-items-center rounded-[2rem] bg-white/[0.05] ring-1 ring-white/10"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={MASCOT_POSES.wave} alt={`${MASCOT_NAME}, Crazy Seal’s mascot`} className="h-28 w-28 object-contain drop-shadow-[0_12px_24px_rgba(0,0,0,0.35)]" />
        </motion.div>
        <div className="min-w-0">
          <p className="inline-flex items-center gap-1.5 rounded-full bg-[color-mix(in_oklab,var(--p-accent)_14%,transparent)] px-2.5 py-1 text-[11px] font-bold uppercase tracking-[0.18em] text-[var(--p-accent)] ring-1 ring-[color-mix(in_oklab,var(--p-accent)_30%,transparent)]">
            <Clapperboard className="h-3.5 w-3.5" /> Intro video coming soon
          </p>
          <h2 className="mt-3 flex flex-wrap items-center gap-x-1 text-xl font-bold text-[var(--p-ink)] md:text-2xl">
            {INTRO_VIDEO_TITLE}
            <InfoTip label="Intro video" help={SOON_HELP} className="-my-1" />
          </h2>
          <p className="mt-2 max-w-xl text-sm text-[var(--p-muted)]">
            {MASCOT_NAME} is getting ready to show you how you make money with Crazy Seal. Until the video’s ready, the steps below walk you through it.
          </p>
        </div>
      </div>
    </Panel>
  )
}

function Player({ video, step, className }: { video: Video; step: { done: boolean; canMark: boolean; viewAs: boolean } | null; className?: string }) {
  const router = useRouter()
  const [p, setP] = useState<WatchProgress>({ watched: 0, duration: video.duration })
  // This phone or browser can't play it, or it never started: say so (someone else on the team can finish the step).
  const [problem, setProblem] = useState<VideoProblem>(null)
  const failed = problem === 'unsupported' || problem === 'stuck'
  // Only getting started's step saves (Training just plays it); never in View as, never once it's done.
  const saving = Boolean(step && !step.done && !step.viewAs)
  const save = useIntroSave({ url: video.url, skip: !saving, onSaved: () => router.refresh() })
  const done = Boolean(step?.done) || save.state.status === 'saved'
  const pct = p.duration > 0 ? Math.min(100, Math.round((p.watched / p.duration) * 100)) : 0

  return (
    <Panel className={className}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          {step && <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-[var(--p-muted)]">Step 1 · Watch the welcome video</p>}
          <h2 className="flex min-w-0 items-center gap-1 text-base font-bold text-[var(--p-ink)] md:text-lg">
            <span className="min-w-0">{video.title || INTRO_VIDEO_TITLE}</span>
            <InfoTip label="Welcome video" help={HELP} className="-my-1.5" />
          </h2>
        </div>
        {step && done && (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-400/15 px-2.5 py-1 text-xs font-semibold text-emerald-300 ring-1 ring-emerald-300/25">
            <Check className="h-3.5 w-3.5" /> Watched
          </span>
        )}
      </div>
      <TrackedVideo
        video={video}
        onStart={save.start}
        onProgress={(next) => {
          setP(next)
          save.progress(next)
        }}
        onHalf={saving ? save.half : undefined}
        onProblem={setProblem}
      />
      {step && !done && (
        <div className="mt-4 flex flex-wrap items-center gap-3 text-sm text-[var(--p-muted)]">
          {step.viewAs ? (
            <p>You’re viewing as this contractor: this step is done when they watch half of the video.</p>
          ) : !step.canMark ? (
            <p>Your role can’t do this step. When your company’s owner or an admin watches half of it, it counts for everyone.</p>
          ) : failed ? (
            <p>
              {problem === 'stuck' ? 'The video isn’t playing.' : 'This video won’t play here.'} Watch it on a computer to finish this step; anyone on your team who watches half of it finishes it for everyone.
            </p>
          ) : problem === 'network' ? (
            <p>The video stopped loading. Check your connection, then tap Try again on the video.</p>
          ) : save.state.status === 'saving' || save.state.status === 'waiting' ? (
            <p className="flex items-center gap-1.5">
              <Loader2 className="h-4 w-4 animate-spin" /> {save.state.status === 'waiting' ? 'Keep watching a little longer…' : 'Saving…'}
            </p>
          ) : save.state.status === 'failed' ? (
            <p role="alert" className="flex flex-wrap items-center gap-2 text-red-300">
              {save.state.error}
              <button type="button" onClick={save.retry} className="font-semibold underline underline-offset-2">
                Try again
              </button>
            </p>
          ) : (
            <p className="flex items-center gap-1.5">
              <Play className="h-4 w-4 text-[var(--p-accent)]" />
              {pct > 0 ? `${pct}% watched. Half of it finishes this step.` : 'Play the video. Watching half of it finishes this step.'}
            </p>
          )}
        </div>
      )}
    </Panel>
  )
}
