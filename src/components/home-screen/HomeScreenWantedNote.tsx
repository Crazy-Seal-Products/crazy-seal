'use client'

import { useEffect } from 'react'
import { Smartphone } from 'lucide-react'
import { HOME_SCREEN_APPS, type HomeScreenApp } from '@/lib/home-screen/apps'
import { noteStepsWanted } from '@/lib/home-screen/wanted'

/**
 * On a sign-in page opened from the code a computer shows (?home-screen=1, on it or on its ?next=):
 * says the steps come next, and notes the request on this device so they do, wherever signing in
 * lands them (wanted.ts). Changes nothing about signing in.
 */
export function HomeScreenWantedNote({ app }: { app: HomeScreenApp }) {
  useEffect(() => noteStepsWanted(app), [app])
  return (
    <p className="flex gap-2.5 rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-3 text-[13px] leading-snug text-white/75" role="note">
      <Smartphone className="mt-0.5 h-4 w-4 shrink-0 text-highlight" aria-hidden="true" />
      <span>Sign in, and we’ll show you how to put {HOME_SCREEN_APPS[app].labels.iconName} on this phone’s home screen.</span>
    </p>
  )
}
