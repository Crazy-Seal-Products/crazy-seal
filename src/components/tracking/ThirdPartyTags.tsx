'use client'

import { useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'
import { GoogleTagManager } from '@next/third-parties/google'
import { isPrivatePath, needsFullLoad } from '@/lib/tracking/private-paths'
import { ClickCease } from './ClickCease'
import { GoogleAds } from './GoogleAds'
import { MetaPixel } from './MetaPixel'

/**
 * Google Tag Manager, the Meta pixel, the Google Ads tag and ClickCease, for
 * every page except the private ones (src/lib/tracking/private-paths.ts).
 *
 * Those scripts report each page's full address to their owners. On a
 * warranty certificate, a set-password link or a quote, the address is a key
 * that works for whoever has it, so on those pages the scripts are not loaded
 * at all.
 *
 * The decision is made once, from the page the visit starts on: a tag script
 * can't be unloaded, and private pages are reached from an email link (a
 * fresh page load), not by clicking through the public site. Each tag also
 * skips its own page-view events on private paths, for the visitor who does
 * click from a public page to one.
 */
export function ThirdPartyTags({ gtmId }: { gtmId?: string }) {
  const pathname = usePathname()
  const [startedPrivate] = useState(() => isPrivatePath(pathname))

  // With the tags loaded, a link into a private page opens as a whole new page (which starts
  // without them) instead of a move inside the app, which would keep them and show them the
  // page's address. Runs before Next.js's own link handling.
  useEffect(() => {
    if (startedPrivate) return
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      const link = (event.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      if (!link || (link.target && link.target !== '_self') || link.hasAttribute('download')) return
      if (!needsFullLoad(window.location.pathname, link.href, window.location.origin)) return
      event.preventDefault()
      event.stopPropagation()
      window.location.assign(link.href)
    }
    document.addEventListener('click', onClick, true)
    return () => document.removeEventListener('click', onClick, true)
  }, [startedPrivate])

  if (startedPrivate) return null
  return (
    <>
      {gtmId && <GoogleTagManager gtmId={gtmId} />}
      <MetaPixel />
      <ClickCease />
      <GoogleAds />
    </>
  )
}
