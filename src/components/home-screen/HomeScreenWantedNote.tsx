'use client'

import { useEffect } from 'react'
import { Smartphone } from 'lucide-react'
import { HOME_SCREEN_APPS, type HomeScreenApp } from '@/lib/home-screen/apps'
import { noteStepsWanted } from '@/lib/home-screen/wanted'
import { useHomeScreen } from './useHomeScreen'

/**
 * On a sign-in page opened from the code a computer shows (?home-screen=1, on it or on its ?next=):
 * says the steps come next, and notes the request on this device so they do, wherever signing in
 * lands them (wanted.ts). Changes nothing about signing in.
 *
 * It also holds the browser's install prompt (useHomeScreen listens for it): Chrome offers it once a
 * page load, maybe while they type their password, and signing in doesn't load a new page, so the
 * steps that follow can still be the one tap. Inside the installed app there's nothing to add: hidden.
 */
export function HomeScreenWantedNote({ app }: { app: HomeScreenApp }) {
  const info = useHomeScreen(app, { remember: false })
  const known = info !== null
  const installed = info?.way.kind === 'installed'
  useEffect(() => {
    if (known && !installed) noteStepsWanted(app)
  }, [app, known, installed])
  if (!info || installed) return null
  return (
    <p className="flex gap-2.5 rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-3 text-[13px] leading-snug text-white/75" role="note">
      <Smartphone className="mt-0.5 h-4 w-4 shrink-0 text-highlight" aria-hidden="true" />
      <span>Sign in, and we’ll show you how to add {HOME_SCREEN_APPS[app].labels.iconName} to your home screen.</span>
    </p>
  )
}
