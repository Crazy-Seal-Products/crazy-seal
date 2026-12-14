'use client'

import { motion } from 'framer-motion'
import { Clapperboard } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { EASE_OUT_EXPO } from '@/components/motion'
import { MASCOT_NAME, MASCOT_POSES } from '@/components/onboarding/mascot'
import { InfoTip, Panel, type Help } from '@/components/portal/ui'
import { INTRO_VIDEO_TITLE, type PortalIntroVideo as Video } from '@/lib/onboarding/content-shared'
import { TrackedVideo } from './TrackedVideo'

const HELP: Help = {
  what: 'A short welcome video: how you make money with Crazy Seal, and how this portal helps you do it.',
  points: [
    'Everyone on your team watches at least a quarter of it once, on the welcome page, when they first open the portal.',
    'Watch it again here any time, on a phone or a computer. Tap the picture to play it.',
  ],
}

const SOON_HELP: Help = {
  what: 'Crazy Seal is making a short welcome video for this spot.',
  points: [
    'Until it’s ready you don’t need to do anything here.',
    'When it’s added, it plays when you first open the portal, and right here.',
  ],
}

/**
 * The welcome video's spot ("Welcome to the Crazy Seal dealer portal"), at
 * the top of Training, to watch again. Plays the video file staff added in
 * admin Training; until there is one, a "coming soon" card with Crazy
 * Curtis. Nothing is saved here: the welcome page (/portal/welcome/) is
 * where each person's first watch counts.
 */
export function IntroVideo({ video, className }: { video: Video | null; className?: string }) {
  if (!video) return <ComingSoon className={className} />
  return <Player video={video} className={className} />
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
            {MASCOT_NAME} is getting ready to show you how you make money with Crazy Seal. Until the video’s ready, Get started walks you through the portal.
          </p>
        </div>
      </div>
    </Panel>
  )
}

function Player({ video, className }: { video: Video; className?: string }) {
  return (
    <Panel className={className}>
      <h2 className="mb-4 flex min-w-0 items-center gap-1 text-base font-bold text-[var(--p-ink)] md:text-lg">
        <span className="min-w-0">{video.title || INTRO_VIDEO_TITLE}</span>
        <InfoTip label="Welcome video" help={HELP} className="-my-1.5" />
      </h2>
      <TrackedVideo video={video} />
    </Panel>
  )
}
