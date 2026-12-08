/**
 * Captions for the marketing kit: Crazy Seal's ready-made ad copy (the
 * marketing library's, src/lib/marketing/ad-copy.ts) with the contractor's
 * name, phone and kind of roof filled in, and their web address after it.
 * Plain module.
 */

import { AD_COPY, adCopyText } from '@/lib/marketing/ad-copy'
import { webLine, type StudioBrand } from './brand'
import type { AssetKind } from './catalog'

export const PLATFORMS = [
  { key: 'facebook', label: 'Facebook', heading: 'Facebook Ad Copy' },
  { key: 'instagram', label: 'Instagram', heading: 'Instagram Ad Copy' },
  { key: 'linkedin', label: 'LinkedIn', heading: 'LinkedIn Ad Copy' },
  { key: 'google', label: 'Google Business', heading: 'Google My Business Ad Copy' },
  { key: 'youtube', label: 'YouTube', heading: 'YouTube Ad Copy' },
  { key: 'x', label: 'X (Twitter)', heading: 'Twitter Ad Copy' },
  { key: 'pinterest', label: 'Pinterest', heading: 'Pinterest Ad Copy' },
] as const

export type Platform = (typeof PLATFORMS)[number]['key']

/** Where each kind of piece is usually posted first. */
export const DEFAULT_PLATFORM: Record<AssetKind, Platform> = {
  post: 'facebook',
  wide: 'facebook',
  story: 'instagram',
  flyer: 'facebook',
  brochure: 'facebook',
  video: 'youtube',
  endcard: 'youtube',
}

/** The platforms whose copy suits this kind of piece (a video's YouTube copy only for videos). */
export function platformsFor(kind: AssetKind) {
  return PLATFORMS.filter((p) => p.key !== 'youtube' || kind === 'video' || kind === 'endcard')
}

/** The ad copy for this platform, filled in for this contractor. */
export function captionFor(platform: Platform, brand: Pick<StudioBrand, 'name' | 'phone' | 'website' | 'pageLabel'>, application: string): string {
  const heading = PLATFORMS.find((p) => p.key === platform)?.heading
  const block = AD_COPY.find((b) => b.heading === heading) ?? AD_COPY[0]
  let text = adCopyText(block)
  text = text.replaceAll('[Business Name]', brand.name).replaceAll('[Application Type]', application)
  // With no phone, "Call us today at [Phone Number] to learn more" reads "Call us today to learn more".
  text = brand.phone ? text.replaceAll('[Phone Number]', brand.phone) : text.replaceAll(' at [Phone Number]', '').replaceAll('[Phone Number]', '')
  const web = webLine(brand)
  return web ? `${text}\n\n${web}` : text
}
