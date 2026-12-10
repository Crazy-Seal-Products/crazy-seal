import type { Metadata, MetadataRoute } from 'next'
import type { AppLabels } from './steps'

/**
 * The two apps people can put on a home screen: the contractor portal, and the admin for staff.
 * Each has its own web app manifest (served by src/app/portal/manifest.webmanifest and
 * src/app/portal/admin/manifest.webmanifest) and head tags (appMetadata, in the portal's and the
 * admin's layouts). Only portal and admin pages link a manifest, so the public website never
 * offers to install anything: a homeowner's phone would install an app that opens on a sign-in page.
 *
 * - Contractor portal: starts at /portal/ and covers /portal/ only (its scope), not the public
 *   website: a link to crazyseal.com opens in the browser, not in the app. The portal sends
 *   signed-out people to its own sign-in address, /portal/sign-in/, inside the app (an iPhone opens
 *   an address outside the app, such as /pro/login/, in a separate sheet whose sign-in may not reach
 *   the app).
 * - Admin: a separate app ("CS Admin") that starts at /portal/admin/. Its scope is /portal/ as well,
 *   so the staff sign-in page (/portal/login/) and View as (a contractor's portal) stay inside it.
 *
 * Icons are in public/app-icons/, made from the Crazy Seal logo by scripts/make-app-icons.mjs.
 */
export type HomeScreenApp = 'portal' | 'admin'

interface AppDef {
  manifestPath: string
  name: string
  shortName: string
  description: string
  id: string
  startUrl: string
  /**
   * The page the code a computer shows opens on the phone, with ?home-screen=1 (phoneLink): one
   * whose sign-in, if it asks, still ends with the steps.
   */
  phonePage: string
  scope: string
  themeColor: string
  backgroundColor: string
  icons: { any192: string; any512: string; maskable192: string; maskable512: string; apple: string }
  labels: AppLabels
}

const ICONS = '/app-icons'

export const HOME_SCREEN_APPS: Record<HomeScreenApp, AppDef> = {
  portal: {
    manifestPath: '/portal/manifest.webmanifest',
    name: 'Crazy Seal Portal',
    shortName: 'Crazy Seal',
    description: 'Your Crazy Seal portal: build quotes, order kits and file warranties.',
    id: '/portal/',
    startUrl: '/portal/',
    // Signed out, it goes to the portal's sign-in, whose ?next= brings the ?home-screen=1 back.
    phonePage: '/portal/',
    scope: '/portal/',
    // The portal's navy (its sidebar) for the phone's status bar; a white splash like the light pages.
    themeColor: '#002244',
    backgroundColor: '#FFFFFF',
    icons: {
      any192: `${ICONS}/portal-192.png`,
      any512: `${ICONS}/portal-512.png`,
      maskable192: `${ICONS}/portal-maskable-192.png`,
      maskable512: `${ICONS}/portal-maskable-512.png`,
      apple: `${ICONS}/portal-apple-touch.png`,
    },
    labels: {
      iconName: 'Crazy Seal',
      opens: 'your portal',
      signInOnce:
        'The first time you open it, it may ask you to sign in once. Use your email and password there: a sign-in link from your email opens in your browser, not in the app. After that it stays signed in as long as you open it at least every 30 days (once a year it asks you to sign in again).',
      findIt: 'tap the round button with your initials at the top right, and Add to home screen',
      findItOnComputer: 'click the round button with your initials at the top right, and Add to your phone',
    },
  },
  admin: {
    manifestPath: '/portal/admin/manifest.webmanifest',
    name: 'Crazy Seal Admin',
    shortName: 'CS Admin',
    description: 'The Crazy Seal admin, for staff.',
    id: '/portal/admin/',
    startUrl: '/portal/admin/',
    // The staff sign-in: the admin's own pages send someone signed out to it without the
    // ?home-screen=1. It notes the request (wanted.ts), and goes straight on if they're signed in.
    phonePage: '/portal/login/',
    scope: '/portal/',
    themeColor: '#0B2545',
    backgroundColor: '#0B2545',
    icons: {
      any192: `${ICONS}/admin-192.png`,
      any512: `${ICONS}/admin-512.png`,
      maskable192: `${ICONS}/admin-maskable-192.png`,
      maskable512: `${ICONS}/admin-maskable-512.png`,
      apple: `${ICONS}/admin-apple-touch.png`,
    },
    labels: {
      iconName: 'CS Admin',
      opens: 'the admin',
      signInOnce: 'The first time you open it, it may ask you to sign in once with your staff email and password. After that it stays signed in the same as this browser.',
      findIt: 'open Your account (your name at the bottom of the menu) and choose Add to home screen',
      findItOnComputer: 'open Your account (your name at the bottom of the menu) and choose Add to your phone',
    },
  },
}

/**
 * The address added to a page's link that opens the steps for putting the app on this device's
 * home screen (the pop-up in core.tsx reads it). The pop-up on a computer shows it as a code to scan
 * with a phone. It survives signing in: the sign-in pages note it on the device (wanted.ts).
 */
export const ADD_PARAM = 'home-screen'

/** The link a phone opens to add `app` to its home screen (the code the computer's pop-up shows). */
export function phoneLink(app: HomeScreenApp, origin: string): string {
  const url = new URL(HOME_SCREEN_APPS[app].phonePage, origin)
  url.searchParams.set(ADD_PARAM, '1')
  return url.href
}

/** The web app manifest for one app (https://developer.mozilla.org/docs/Web/Manifest). */
export function manifestFor(app: HomeScreenApp): MetadataRoute.Manifest {
  const a = HOME_SCREEN_APPS[app]
  return {
    id: a.id,
    name: a.name,
    short_name: a.shortName,
    description: a.description,
    start_url: a.startUrl,
    scope: a.scope,
    display: 'standalone',
    theme_color: a.themeColor,
    background_color: a.backgroundColor,
    categories: ['business', 'productivity'],
    prefer_related_applications: false,
    icons: [
      { src: a.icons.any192, sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: a.icons.any512, sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: a.icons.maskable192, sizes: '192x192', type: 'image/png', purpose: 'maskable' },
      { src: a.icons.maskable512, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  }
}

/** The manifest as a response (the two manifest.webmanifest routes). */
export function manifestResponse(app: HomeScreenApp): Response {
  return new Response(JSON.stringify(manifestFor(app)), {
    headers: {
      'Content-Type': 'application/manifest+json; charset=utf-8',
      // Short, so a changed name or icon reaches phones soon; browsers re-check it now and then anyway.
      'Cache-Control': 'public, max-age=3600',
    },
  })
}

/**
 * The head tags for an app's pages: its manifest, and for iPhones and iPads (which read their own
 * tags) the icon, the name under it and opening full screen. Spread into a layout's metadata.
 */
export function appMetadata(app: HomeScreenApp): Pick<Metadata, 'manifest' | 'appleWebApp' | 'icons' | 'other'> {
  const a = HOME_SCREEN_APPS[app]
  return {
    manifest: a.manifestPath,
    appleWebApp: { capable: true, title: a.labels.iconName, statusBarStyle: 'default' },
    // The site's own icon stays the tab's icon. The home screen icon is solid (an iPhone fills a
    // see-through icon with black).
    icons: { icon: '/icon.png', apple: [{ url: a.icons.apple, sizes: '180x180', type: 'image/png' }] },
    // Next writes mobile-web-app-capable for appleWebApp.capable; iOS before 17 only reads this one.
    other: { 'apple-mobile-web-app-capable': 'yes' },
  }
}
