/**
 * The brand that goes on a contractor's marketing kit: the same logo, colors,
 * tagline and contact details as their public page (/contractor/<slug>), plus
 * their own website (067). One shape for the studio's previews (in the
 * browser, from the unsaved draft) and the downloads (on the server, from the
 * saved row), so what they see is what they get. The kit is white-label: it
 * speaks for the contractor, with Crazy Seal only as a faint "Powered by"
 * line (POWERED_BY). Plain module.
 */

import { brandColors, initialsOf } from '@/lib/contractors/theme'
import type { ContractorRow, Segment } from '@/lib/contractors/types'

/** Printed materials always point at the real site, wherever the portal runs. */
export const PUBLIC_SITE = 'https://crazyseal.com'

/** The one mention of Crazy Seal on a piece of the kit, small and faint. */
export const POWERED_BY = 'Powered by Crazy Seal'

/** What they do, under their name: "RV roofing", "Commercial roofing". */
const WORK: Record<Segment, string> = { rv: 'RV roofing', commercial: 'Commercial roofing' }

export interface StudioBrand {
  /** Their company, or their name when they have none (the public page's name). */
  name: string
  initials: string
  segment: Segment
  logoUrl: string | null
  primary: string
  onPrimary: string
  accent: string
  onAccent: string
  tagline: string | null
  phone: string | null
  email: string | null
  /** Their own website, as printed ("yourcompany.com"). */
  website: string | null
  /** Their page, when it's public (https://crazyseal.com/contractor/<slug>/). */
  pageUrl: string | null
  /** The page's address as printed ("crazyseal.com/contractor/<slug>"). */
  pageLabel: string | null
  /** "Tampa, FL" */
  place: string
  /** The line under their name: what they do and where ("RV roofing · Tampa, FL"). */
  subline: string
}

export interface StudioBrandInput {
  name: string
  segment: Segment
  theme: string
  primary: string | null
  accent: string | null
  logoUrl: string | null
  tagline: string | null
  phone: string | null
  email: string | null
  website: string | null
  slug: string
  listed: boolean
  city: string | null
  state: string | null
}

/** "https://www.example.com/" → "www.example.com"; anything else shown as typed. */
export function websiteLabel(url: string | null | undefined): string | null {
  const raw = url?.trim()
  if (!raw) return null
  return raw.replace(/^https?:\/\//i, '').replace(/\/$/, '') || null
}

export function pageUrlFor(slug: string): string {
  return `${PUBLIC_SITE}/contractor/${encodeURIComponent(slug)}/`
}

export function studioBrand(input: StudioBrandInput): StudioBrand {
  const colors = brandColors({ theme: input.theme, primary: input.primary, accent: input.accent })
  const name = input.name.trim() || 'Your company'
  const pageUrl = input.listed && input.slug ? pageUrlFor(input.slug) : null
  const place = [input.city, input.state].filter(Boolean).join(', ')
  return {
    name,
    initials: initialsOf(name) || ([...name][0] ?? '').toUpperCase(),
    segment: input.segment,
    logoUrl: input.logoUrl?.trim() || null,
    primary: colors.primary,
    onPrimary: colors.onPrimary,
    accent: colors.accent,
    onAccent: colors.onAccent,
    tagline: input.tagline?.trim() || null,
    phone: input.phone?.trim() || null,
    email: input.email?.trim() || null,
    website: websiteLabel(input.website),
    pageUrl,
    pageLabel: pageUrl ? pageUrl.replace(/^https:\/\//, '').replace(/\/$/, '') : null,
    place,
    subline: [WORK[input.segment], place].filter(Boolean).join('  ·  '),
  }
}

/** The saved brand of a contractor's row, as their downloads carry it. */
export function brandOfRow(
  c: Pick<ContractorRow, 'slug' | 'segment' | 'theme' | 'color_primary' | 'color_accent' | 'logo_url' | 'tagline' | 'phone' | 'email' | 'website' | 'is_listed' | 'city' | 'state'>,
  name: string,
): StudioBrand {
  return studioBrand({
    name,
    segment: c.segment,
    theme: c.theme,
    primary: c.color_primary,
    accent: c.color_accent,
    logoUrl: c.logo_url,
    tagline: c.tagline,
    phone: c.phone,
    email: c.email,
    website: c.website ?? null,
    slug: c.slug,
    listed: c.is_listed,
    city: c.city,
    state: c.state,
  })
}

/** The web address printed on the kit: their own website first, else their page (crazyseal.com/contractor/…). */
export function webLine(brand: Pick<StudioBrand, 'website' | 'pageLabel'>): string | null {
  return brand.website ?? brand.pageLabel
}

/** What a shared link to their page says: "Summit Roofing: RV roofing in Tampa, FL. Ask us for a quote." */
export function pageBlurb(brand: Pick<StudioBrand, 'name' | 'segment' | 'place'>): string {
  return `${brand.name}: ${WORK[brand.segment]}${brand.place ? ` in ${brand.place}` : ''}. Ask us for a quote.`
}

/** A file name for a download: "summit-roofing-rv-before-after.png". */
export function downloadName(brand: Pick<StudioBrand, 'name'>, assetId: string, ext: string): string {
  const company = brand.name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
  return `${company || 'marketing'}-${assetId}.${ext}`
}
