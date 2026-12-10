import { ImageResponse } from 'next/og'
import { getPublicContractor } from '@/lib/contractors/data'
import { PAGE_ICON_SIZE, pageIconElement } from '@/lib/contractors/page-icon'

// The tab icon of a contractor's page: their initials in their colors, not Crazy Seal's icon
// (white-label). Next lists the site's favicon.ico first and this after it; this replaces the
// site's icon.png for these pages. Rebuilt at most every five minutes, like the page.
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
