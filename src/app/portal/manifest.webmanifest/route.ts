import { manifestResponse } from '@/lib/home-screen/apps'

/**
 * The contractor portal's web app manifest (/portal/manifest.webmanifest): what a phone or computer
 * reads to put the portal on its home screen. Linked from the portal's pages only (appMetadata in
 * src/app/portal/layout.tsx), not the whole site; see src/lib/home-screen/apps.ts.
 */
export function GET() {
  return manifestResponse('portal')
}
