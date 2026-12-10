import { ImageResponse } from 'next/og'
import { getPublicContractor } from '@/lib/contractors/data'
import { PAGE_ICON_SIZE, pageIconElement } from '@/lib/contractors/page-icon'

// The tab icon of a contractor's page: their initials in their colors, not Crazy Seal's icon
// (white-label), at /contractor/<slug>/icon/. The page's metadata links it (contractorPageMetadata's
// icons: the root layout's icons would otherwise win); Next still lists the site's favicon.ico
// first. Rebuilt at most every five minutes, like the page.
export const size = { width: PAGE_ICON_SIZE, height: PAGE_ICON_SIZE }
export const contentType = 'image/png'
export const revalidate = 300

export default async function Icon({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  // A failed read draws the plain tile rather than failing the icon.
  const c = await getPublicContractor(slug).catch((err: unknown) => {
    console.error('[contractor-icon] read failed', err)
    return null
  })
  return new ImageResponse(pageIconElement(c), size)
}
