'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { motion } from 'framer-motion'
import { Check, Clapperboard, Loader2, Play } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { EASE_OUT_EXPO } from '@/components/motion'
import { MASCOT_NAME, MASCOT_POSES } from '@/components/onboarding/mascot'
import { InfoTip, Panel, type Help } from '@/components/portal/ui'
import { portalButton } from '@/components/portal/portal-styles'
import { VideoFrame } from '@/components/contractor/training/VideoFrame'
import { INTRO_VIDEO_TITLE, parseVideo, type PortalIntroVideo as Video } from '@/lib/onboarding/content-shared'
import { confirmOnboardingStep } from '@/lib/onboarding/actions'

const HELP: Help = {
  what: 'A short welcome video: how you make money with Crazy Seal, and how this portal helps you do it.',
  points: [
    'It goes with the Tour button (Crazy Curtis shows you around the menu) and the getting-started steps.',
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
 * the top of getting started and Training. Plays the video staff added in
 * admin Training (YouTube, Vimeo or an uploaded file); until there is one, a
 * "coming soon" card with Crazy Curtis. In getting started (`step`), "I
 * watched it" shows once the video has been played and finishes that step.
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
  const source = parseVideo(video?.url)
  if (!video || !source) return <ComingSoon className={className} />
  return <Player video={video} source={source} step={step} className={className} />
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

function Player({ video, source, step, className }: { video: Video; source: NonNullable<ReturnType<typeof parseVideo>>; step: { done: boolean; canMark: boolean; viewAs: boolean } | null; className?: string }) {
  const router = useRouter()
  const [played, setPlayed] = useState(false)
  // A file this phone or browser can't play never starts: they can still carry on.
  const [failed, setFailed] = useState(false)
  const [pending, start] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const [marked, setMarked] = useState(false)
  const done = Boolean(step?.done) || marked

  function watched() {
    setError(null)
    start(async () => {
      const r = await confirmOnboardingStep('video')
      if (!r.ok) return setError(r.error)
      setMarked(true)
      router.refresh()
    })
  }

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
        {done && (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-400/15 px-2.5 py-1 text-xs font-semibold text-emerald-300 ring-1 ring-emerald-300/25">
            <Check className="h-3.5 w-3.5" /> Watched
          </span>
        )}
      </div>
      {source.kind === 'file' ? (
        <div className="portal-own-colors relative aspect-video overflow-hidden rounded-2xl bg-black ring-1 ring-white/10" onClickCapture={() => setPlayed(true)}>
          <video
            src={source.src}
            poster={video.poster ?? undefined}
            controls
            playsInline
            preload="metadata"
            onPlay={() => setPlayed(true)}
            onError={() => setFailed(true)}
            className="absolute inset-0 h-full w-full"
          >
            <track kind="captions" />
          </video>
        </div>
      ) : (
        <div onClickCapture={() => setPlayed(true)}>
          <VideoFrame
            title={video.title || INTRO_VIDEO_TITLE}
            youtubeId={source.kind === 'youtube' ? source.id : undefined}
            vimeoId={source.kind === 'vimeo' ? source.id : undefined}
            poster={video.poster ?? undefined}
          />
        </div>
      )}
      {step && !done && (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          {step.viewAs ? (
            <p className="text-sm text-[var(--p-muted)]">You’re viewing as this contractor: they tick this themselves after watching.</p>
          ) : !step.canMark ? (
            <p className="text-sm text-[var(--p-muted)]">Your role can’t tick this step. Ask your company’s owner or an admin to do it; it counts for everyone.</p>
          ) : failed ? (
            <span className="flex flex-wrap items-center gap-3">
              <span className="text-sm text-[var(--p-muted)]">This video won’t play on this phone or browser. Carry on for now; you can watch it later on a computer.</span>
              <button type="button" onClick={watched} disabled={pending} className={portalButton}>
                {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Carry on
              </button>
            </span>
          ) : played ? (
            <button type="button" onClick={watched} disabled={pending} className={portalButton}>
              {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} I watched it
            </button>
          ) : (
            <p className="flex items-center gap-1.5 text-sm text-[var(--p-muted)]">
              <Play className="h-4 w-4 text-[var(--p-accent)]" /> Play the video. When it’s done, tap “I watched it” here.
            </p>
          )}
          {error && (
            <p role="alert" className="text-sm text-red-300">
              {error}
            </p>
          )}
        </div>
      )}
    </Panel>
  )
}
