'use client'

import { Smartphone } from 'lucide-react'
import { useHomeScreen } from './useHomeScreen'

/**
 * On the Pro sign-in page, only inside the Crazy Seal app on an iPhone or iPad home screen. That app
 * keeps its own sign-in, apart from Safari's, so a sign-in link from email (which opens in the
 * browser) signs in the browser, not the app. The password works in the app. Changes nothing about
 * signing in; it only says which way to use.
 */
export function HomeScreenSignInNote() {
  const info = useHomeScreen('portal')
  if (!info || info.way.kind !== 'installed' || !info.apple) return null
  return (
    <p className="flex gap-2.5 rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-3 text-[13px] leading-snug text-white/75" role="note">
      <Smartphone className="mt-0.5 h-4 w-4 shrink-0 text-highlight" aria-hidden="true" />
      <span>
        You opened Crazy Seal from your home screen. Sign in here with your email and <strong className="text-white">password</strong>: a sign-in
        link from your email would open in your browser instead of this app. No password yet? Tap Forgot password, set one, then come back here.
      </span>
    </p>
  )
}
