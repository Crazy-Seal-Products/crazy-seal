import { manifestResponse } from '@/lib/home-screen/apps'

/**
 * The admin's web app manifest (/portal/admin/manifest.webmanifest), so staff can put the admin on
 * their home screen as its own app ("CS Admin"). Nothing in it is private: a name, colors and icons.
 */
export function GET() {
  return manifestResponse('admin')
}
