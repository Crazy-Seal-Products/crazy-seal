import type { Metadata } from 'next'
import { SEGMENT_COPY } from './content'
import type { PublicContractor } from './types'

/**
 * The metadata of a contractor's page (/contractor/<slug>): white-label, so
 * the browser tab and a shared link's preview (Facebook, LinkedIn, X, texts)
 * show the contractor, never Crazy Seal. The page sets its own `openGraph`
 * and `twitter`: without them it would inherit the root layout's, which are
 * Crazy Seal's (Next merges metadata one key deep). Its `keywords` are
 * cleared for the same reason. The tab icon is the site's file-based icon
 * (src/app/icon.png), which page metadata can't replace.
 * Plain module.
 */
export function contractorPageMetadata(c: Pick<PublicContractor, 'name' | 'slug' | 'segment' | 'brand'>): Metadata {
  const copy = SEGMENT_COPY[c.segment]
  const title = `${c.name} | ${copy.eyebrow}`
  const description = copy.lead(c.name)
  const logo = c.brand.logoUrl?.trim() || null
  return {
    title: { absolute: title },
    description,
    keywords: null,
    openGraph: {
      type: 'website',
      locale: 'en_US',
      siteName: c.name,
      title,
      description,
      url: `/contractor/${encodeURIComponent(c.slug)}/`,
      ...(logo ? { images: [{ url: logo, alt: c.name }] } : {}),
    },
    twitter: { card: 'summary', title, description, ...(logo ? { images: [logo] } : {}) },
    // Every contractor page shares the same copy, so they stay out of search
    // results; visitors reach them from the finder at /contractor.
    robots: { index: false, follow: true },
  }
}
