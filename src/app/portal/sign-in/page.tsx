import type { Metadata } from 'next'

/**
 * The contractor sign-in (the same page as /pro/login/) at an address inside the portal, where the
 * portal sends signed-out people (src/lib/contractor/guard.ts). The portal's home screen app covers
 * /portal/ only (src/lib/home-screen/apps.ts). An iPhone opens an address outside it in a separate
 * browser sheet, and a sign-in there may not reach the app.
 */
export const metadata: Metadata = { title: 'Sign in' }

export { default } from '@/app/pro/login/page'
