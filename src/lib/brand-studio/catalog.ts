/**
 * The brand studio's marketing kit: what a contractor can download or share
 * with their own logo, colors and contact details on it. White-label: every
 * piece speaks for the contractor, in their colors, and names Crazy Seal only
 * in one faint "Powered by Crazy Seal" line. The photos come from Crazy Seal's
 * image packages (/marketing/images/) and the wording from the contractor
 * pages (src/lib/contractors/content.ts), so the kit never promises more than
 * the main site does. Crazy Seal's own brochures and video ads, which carry
 * Crazy Seal's brand, aren't in the kit (they stay in the training's
 * resources and the marketing library). Plain module.
 *
 *   post, wide, story, flyer   designed here and drawn with the contractor's brand
 *                              (src/lib/brand-studio/templates.tsx), as a PNG, or a
 *                              PDF for the flyer
 */

import { SEGMENT_COPY } from '@/lib/contractors/content'
import type { Segment } from '@/lib/contractors/types'

const MEDIA = 'https://media.crazyseal.com/site-assets/wp-media'

export type AssetKind = 'post' | 'wide' | 'story' | 'flyer'
export type DesignFormat = AssetKind

export const FORMATS: Record<DesignFormat, { width: number; height: number; label: string; fits: string }> = {
  post: { width: 1080, height: 1080, label: 'Square post', fits: 'Facebook and Instagram posts' },
  wide: { width: 1200, height: 630, label: 'Wide post', fits: 'Facebook, LinkedIn, X and Google Business' },
  story: { width: 1080, height: 1920, label: 'Story', fits: 'Instagram and Facebook stories' },
  flyer: { width: 1275, height: 1650, label: 'Flyer', fits: 'Print on letter paper, or send as a picture' },
}

/** The kinds, in the order the studio's filter lists them. */
export const KIND_LABEL: Record<AssetKind, { one: string; many: string }> = {
  post: { one: 'Square post', many: 'Square posts' },
  wide: { one: 'Wide post', many: 'Wide posts' },
  story: { one: 'Story', many: 'Stories' },
  flyer: { one: 'Flyer', many: 'Flyers' },
}

export interface Photo {
  src: string
  /** Width over height, so a crop keeps the part that matters on both renderers. */
  aspect: number
  /** Which part of the photo to keep when it's cropped. */
  focus?: 'top' | 'center' | 'bottom'
}

export type Template = 'framed' | 'beforeAfter' | 'hero' | 'traits' | 'wide' | 'story' | 'flyer'

export interface DesignAsset {
  id: string
  kind: AssetKind
  format: DesignFormat
  template: Template
  title: string
  description: string
  segments: Segment[]
  kicker: string
  headline: [string, string]
  photos: Photo[]
  /** Short points (traits or promises) for the templates that list them. */
  points: string[]
  /** What the caption calls the roof ("RV roof"). */
  application: string
}

/** A piece of the kit (every piece is a design drawn with their brand). */
export type StudioAsset = DesignAsset

const RV = SEGMENT_COPY.rv
const COMMERCIAL = SEGMENT_COPY.commercial

const photo = (path: string, aspect: number, focus?: Photo['focus']): Photo => ({ src: `${MEDIA}/${path}`, aspect, focus })

const P = {
  rvBeforeAfter: photo('2019/07/Square-Monaco-Front-to-Back.jpg', 1, 'bottom'),
  rvAerial: photo('2019/07/Square-Winnebago-Arial-Before-After.jpg', 1, 'bottom'),
  rvAfter: photo('2019/07/Winnebago-After-1-1024x1024.jpg', 1, 'center'),
  // The RV steps (as on the contractor page): a sealed seam, a freshly coated roof, a whole finished roof.
  // Roofs only: the installation photos show Crazy Seal's shirt, cans and buckets.
  rvSeam: photo('2019/07/Termination-Bar-After-1-1024x683.jpg', 1024 / 683, 'center'),
  rvCoat: photo('2019/09/Darrell-Cove-After-1.jpg', 1, 'center'),
  rvWhole: photo('2019/09/Dallas-Behrens-Full.jpg', 1920 / 1080, 'center'),
  comBefore: photo('2022/01/Left-1-Before-Square-1024x1024.jpg', 1, 'center'),
  comAfter: photo('2022/01/Left-1-After-Square-1024x1024.jpg', 1, 'center'),
  comFlat: photo('2022/01/Center-Full-2-After-1024x576.jpg', 1024 / 576, 'center'),
  // The commercial steps (as on the contractor page): the same roof before, a finished section, a whole finished roof.
  comFlatBefore: photo('2022/01/Center-Full-2-Before-1024x576.jpg', 1024 / 576, 'center'),
  comFull: photo('2022/01/Full-1-After-Line-0-1024x576.jpg', 1024 / 576, 'center'),
  sunroom: photo('2022/01/Non-RV-Sunroom-1.jpg', 1, 'bottom'),
}

const TRAITS = RV.traits

/** The designed pieces, in the order the studio shows them (each contractor's own roofs first). */
export const DESIGNS: DesignAsset[] = [
  {
    id: 'rv-before-after',
    kind: 'post',
    format: 'post',
    template: 'framed',
    title: 'RV roof, before and after',
    description: 'A real RV roof before and after, with your logo and phone.',
    segments: ['rv'],
    kicker: RV.eyebrow,
    headline: RV.heroLines,
    photos: [P.rvBeforeAfter],
    points: [],
    application: 'RV roof',
  },
  {
    id: 'rv-now-offering',
    kind: 'post',
    format: 'post',
    template: 'hero',
    title: 'Now offering seamless RV roofs',
    description: 'Tell your followers you install seamless silicone RV roofs.',
    segments: ['rv'],
    kicker: 'Now offering',
    headline: ['Seamless silicone', 'RV roofs.'],
    photos: [P.rvAfter],
    points: ['50 Year Product Warranty'],
    application: 'RV roof',
  },
  {
    id: 'rv-aerial',
    kind: 'post',
    format: 'post',
    template: 'framed',
    title: 'RV roof from above',
    description: 'A whole RV roof from the air, before and after.',
    segments: ['rv'],
    kicker: RV.eyebrow,
    headline: ['Every seam,', 'every penetration.'],
    photos: [P.rvAerial],
    points: [],
    application: 'RV roof',
  },
  {
    id: 'rv-traits',
    kind: 'post',
    format: 'post',
    template: 'traits',
    title: 'Why our roofs',
    description: 'Six reasons in one post: waterproof, reflective, tough and more.',
    segments: ['rv', 'commercial'],
    kicker: 'Our roof system',
    headline: ['One seamless membrane.', 'Maintenance free.'],
    photos: [P.rvCoat],
    points: TRAITS,
    application: 'RV or building',
  },
  {
    id: 'commercial-before-after',
    kind: 'post',
    format: 'post',
    template: 'beforeAfter',
    title: 'Flat roof, before and after',
    description: 'A commercial flat roof from above, before and after.',
    segments: ['commercial'],
    kicker: COMMERCIAL.eyebrow,
    headline: COMMERCIAL.heroLines,
    photos: [P.comBefore, P.comAfter],
    points: [],
    application: 'commercial roof',
  },
  {
    id: 'commercial-over-existing',
    kind: 'post',
    format: 'post',
    template: 'hero',
    title: 'Over the existing roof',
    description: 'The roof doesn’t have to come off: a finished flat roof from above.',
    segments: ['commercial'],
    kicker: COMMERCIAL.eyebrow,
    headline: ['Installs over', 'the existing roof.'],
    photos: [P.comAfter],
    points: ['Staged to fit your budget'],
    application: 'commercial roof',
  },
  {
    id: 'sunroom-before-after',
    kind: 'post',
    format: 'post',
    template: 'framed',
    title: 'Sunroom, before and after',
    description: 'A flat sunroom roof before and after, for homeowners.',
    segments: ['commercial'],
    kicker: 'Flat roofs and sunrooms',
    headline: ['Seamless, from', 'edge to edge.'],
    photos: [P.sunroom],
    points: [],
    application: 'flat roof',
  },
  {
    id: 'rv-wide',
    kind: 'wide',
    format: 'wide',
    template: 'wide',
    title: 'RV roof, wide',
    description: 'A finished RV roof, sized for Facebook, LinkedIn and X.',
    segments: ['rv'],
    kicker: RV.eyebrow,
    headline: RV.heroLines,
    photos: [P.rvAfter],
    points: [],
    application: 'RV roof',
  },
  {
    id: 'commercial-wide',
    kind: 'wide',
    format: 'wide',
    template: 'wide',
    title: 'Flat roof, wide',
    description: 'A finished commercial roof, sized for Facebook, LinkedIn and X.',
    segments: ['commercial'],
    kicker: COMMERCIAL.eyebrow,
    headline: COMMERCIAL.heroLines,
    photos: [P.comFlat],
    points: [],
    application: 'commercial roof',
  },
  {
    id: 'rv-story',
    kind: 'story',
    format: 'story',
    template: 'story',
    title: 'RV roof story',
    description: 'A tall before and after for Instagram and Facebook stories.',
    segments: ['rv'],
    kicker: RV.eyebrow,
    headline: RV.heroLines,
    photos: [P.rvBeforeAfter],
    points: RV.trust,
    application: 'RV roof',
  },
  {
    id: 'commercial-story',
    kind: 'story',
    format: 'story',
    template: 'story',
    title: 'Flat roof story',
    description: 'A tall finished flat roof for Instagram and Facebook stories.',
    segments: ['commercial'],
    kicker: COMMERCIAL.eyebrow,
    headline: COMMERCIAL.heroLines,
    photos: [P.comAfter],
    points: COMMERCIAL.trust,
    application: 'commercial roof',
  },
  {
    id: 'rv-flyer',
    kind: 'flyer',
    format: 'flyer',
    template: 'flyer',
    title: 'RV roof flyer',
    description: 'A one-page flyer: how it goes on, what it does and how to reach you.',
    segments: ['rv'],
    kicker: RV.eyebrow,
    headline: RV.heroLines,
    photos: [P.rvAfter, P.rvSeam, P.rvCoat, P.rvWhole],
    points: RV.trust,
    application: 'RV roof',
  },
  {
    id: 'commercial-flyer',
    kind: 'flyer',
    format: 'flyer',
    template: 'flyer',
    title: 'Flat roof flyer',
    description: 'A one-page flyer: staged installs, what it does and how to reach you.',
    segments: ['commercial'],
    kicker: COMMERCIAL.eyebrow,
    headline: COMMERCIAL.heroLines,
    photos: [P.comFlat, P.comFlatBefore, P.comAfter, P.comFull],
    points: COMMERCIAL.trust,
    application: 'commercial roof',
  },
]

/** The flyer's three steps, from the contractor page's wording. */
export function flyerSteps(asset: DesignAsset) {
  const copy = asset.segments.includes('rv') ? RV : COMMERCIAL
  return { heading: copy.stepsHeading, steps: copy.steps.map((s, i) => ({ title: s.title, body: s.body, photo: asset.photos[i + 1] ?? null })) }
}

/** The flyer's lead paragraph, naming the contractor. */
export function flyerLead(asset: DesignAsset, name: string): string {
  return (asset.segments.includes('rv') ? RV : COMMERCIAL).lead(name)
}

export const ASSETS: StudioAsset[] = DESIGNS

export function findAsset(id: string): StudioAsset | null {
  return ASSETS.find((a) => a.id === id) ?? null
}

const KIND_ORDER: AssetKind[] = ['post', 'wide', 'story', 'flyer']

/**
 * The contractor's own kind of roofs first, then the rest. Within each kind, pieces made only for
 * their roofs come before ones for any roof; otherwise catalog order.
 */
export function assetsFor(segment: Segment): StudioAsset[] {
  const rank = (a: StudioAsset) => KIND_ORDER.indexOf(a.kind) * 2 + (a.segments.length === 1 ? 0 : 1)
  const sorted = (list: StudioAsset[]) =>
    list
      .map((a, i) => ({ a, i }))
      .sort((x, y) => rank(x.a) - rank(y.a) || x.i - y.i)
      .map((x) => x.a)
  return [...sorted(ASSETS.filter((a) => a.segments.includes(segment))), ...sorted(ASSETS.filter((a) => !a.segments.includes(segment)))]
}

/** Every remote picture a design draws (its photos), for the server to fetch first. */
export function designImages(asset: DesignAsset): string[] {
  return [...new Set(asset.photos.map((p) => p.src))]
}
