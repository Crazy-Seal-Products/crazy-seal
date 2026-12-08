/**
 * The brand studio's marketing kit: what a contractor can download or share
 * with their own logo, colors and contact details on it. Everything here is
 * Crazy Seal's own material from the marketing library: photos from the image
 * packages (/marketing/images/), the RV and Facilities brochures from the
 * training's sales kits, the 21 video ads (/marketing/videos/), and the
 * wording of the contractor pages (src/lib/contractors/content.ts), so the kit
 * never promises more than the main site does. Plain module.
 *
 *   post, wide, story, flyer   designed here and drawn with the contractor's brand
 *                              (src/lib/brand-studio/templates.tsx), as a PNG, or a
 *                              PDF for the flyer
 *   brochure                   Crazy Seal's own PDF, with the contractor's details
 *                              in its "contact your dealer" box
 *   video                      Crazy Seal's video ad, with a matching end card and
 *                              a caption that carries their details
 */

import { SEGMENT_COPY } from '@/lib/contractors/content'
import type { Segment } from '@/lib/contractors/types'
import { VIDEO_PACKAGES, type VideoPackage } from '@/lib/marketing/video-packages'

const MEDIA = 'https://media.crazyseal.com/site-assets/wp-media'

/** Crazy Seal's logo, for the installer mark on the pieces that carry it (templates.tsx's CertifiedMark). */
export const CRAZY_SEAL_LOGO = `${MEDIA}/2019/03/CRAZY-SEAL-LOGO-1000x800.png`

export type AssetKind = 'post' | 'wide' | 'story' | 'flyer' | 'brochure' | 'video' | 'endcard'
export type DesignFormat = 'post' | 'wide' | 'story' | 'flyer' | 'endcard'

export const FORMATS: Record<DesignFormat, { width: number; height: number; label: string; fits: string }> = {
  post: { width: 1080, height: 1080, label: 'Square post', fits: 'Facebook and Instagram posts' },
  wide: { width: 1200, height: 630, label: 'Wide post', fits: 'Facebook, LinkedIn, X and Google Business' },
  story: { width: 1080, height: 1920, label: 'Story', fits: 'Instagram and Facebook stories' },
  flyer: { width: 1275, height: 1650, label: 'Flyer', fits: 'Print on letter paper, or send as a picture' },
  endcard: { width: 1920, height: 1080, label: 'Video end card', fits: 'The last few seconds of a video' },
}

/** The kinds, in the order the studio's filter lists them. */
export const KIND_LABEL: Record<AssetKind, { one: string; many: string }> = {
  post: { one: 'Square post', many: 'Square posts' },
  wide: { one: 'Wide post', many: 'Wide posts' },
  story: { one: 'Story', many: 'Stories' },
  flyer: { one: 'Flyer', many: 'Flyers' },
  brochure: { one: 'Brochure', many: 'Brochures' },
  video: { one: 'Video', many: 'Videos' },
  endcard: { one: 'Video end card', many: 'Video end cards' },
}

export interface Photo {
  src: string
  /** Width over height, so a crop keeps the part that matters on both renderers. */
  aspect: number
  /** Which part of the photo to keep when it's cropped. */
  focus?: 'top' | 'center' | 'bottom'
  /** Labels the photo already carries (BEFORE / AFTER along its bottom). */
  labelled?: boolean
}

export type Template = 'framed' | 'beforeAfter' | 'hero' | 'traits' | 'wide' | 'story' | 'flyer' | 'endcard'

export interface DesignAsset {
  id: string
  kind: Exclude<AssetKind, 'brochure' | 'video'>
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

export interface StampBox {
  /** 0-based page the box is on. */
  page: number
  /** The inside of the box, in PDF points from the page's bottom-left corner. */
  x: number
  y: number
  w: number
  h: number
  /** Its corner radius, in points. */
  r: number
  /** The box's own fill: white with dark type, or Crazy Seal blue with white type. */
  tone: 'light' | 'dark'
}

export interface BrochureAsset {
  id: string
  kind: 'brochure'
  title: string
  description: string
  segments: Segment[]
  /** Crazy Seal's PDF, as the training's sales kit links it. */
  pdf: string
  /** Page size in points (both brochures are letter, landscape, two sides). */
  page: { width: number; height: number }
  /** Pictures of each side, for the preview (public/brand-studio/). */
  sides: string[]
  stamp: StampBox
  application: string
}

export interface VideoAsset {
  id: string
  kind: 'video'
  title: string
  description: string
  segments: Segment[]
  video: VideoPackage
  application: string
}

export type StudioAsset = DesignAsset | BrochureAsset | VideoAsset

const RV = SEGMENT_COPY.rv
const COMMERCIAL = SEGMENT_COPY.commercial

const photo = (path: string, aspect: number, focus?: Photo['focus'], labelled = false): Photo => ({ src: `${MEDIA}/${path}`, aspect, focus, labelled })

const P = {
  rvBeforeAfter: photo('2019/07/Square-Monaco-Front-to-Back.jpg', 1, 'bottom', true),
  rvAerial: photo('2019/07/Square-Winnebago-Arial-Before-After.jpg', 1, 'bottom', true),
  rvAfter: photo('2019/07/Winnebago-After-1-1024x1024.jpg', 1, 'center'),
  rvBefore: photo('2019/07/Winnebago-Before-1-1024x1024.jpg', 1, 'center'),
  rvRoller: photo('2019/06/100-Roller.jpg', 960 / 540, 'center'),
  rvCaulk: photo('2019/06/045-Caulk-Seams.jpg', 960 / 540, 'center'),
  rvPatch: photo('2019/06/049-Patch-After.jpg', 960 / 540, 'center'),
  comBefore: photo('2022/01/Left-1-Before-Square-1024x1024.jpg', 1, 'center'),
  comAfter: photo('2022/01/Left-1-After-Square-1024x1024.jpg', 1, 'center'),
  comFlat: photo('2022/01/Center-Full-2-After-1024x576.jpg', 1024 / 576, 'center'),
  comPhase1: photo('2024/02/Restaurant-Phase-1-1024x576.jpg', 1024 / 576, 'center'),
  comPhase3: photo('2024/02/Restaurant-Phase-3-1024x576.jpg', 1024 / 576, 'center'),
  comPhase4: photo('2024/02/Restaurant-Phase-4-Complete-1024x576.jpg', 1024 / 576, 'center'),
  sunroom: photo('2022/01/Non-RV-Sunroom-1.jpg', 1, 'bottom', true),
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
    description: 'A real RV roof before and after Crazy Seal, with your logo and phone.',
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
    title: 'Now offering Crazy Seal',
    description: 'Tell your followers you install the Crazy Seal RV Roof System.',
    segments: ['rv'],
    kicker: 'Now offering',
    headline: ['The Crazy Seal', 'RV Roof System.'],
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
    title: 'Why Crazy Seal',
    description: 'Six reasons in one post: waterproof, reflective, tough and more.',
    segments: ['rv', 'commercial'],
    kicker: 'The Crazy Seal system',
    headline: ['One seamless membrane.', 'Maintenance free.'],
    photos: [P.rvRoller],
    points: TRAITS,
    application: 'roof',
  },
  {
    id: 'commercial-before-after',
    kind: 'post',
    format: 'post',
    template: 'beforeAfter',
    title: 'Flat roof, before and after',
    description: 'A commercial flat roof from above, before and after Crazy Seal.',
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
    photos: [P.rvAfter, P.rvCaulk, P.rvPatch, P.rvRoller],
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
    photos: [P.comFlat, P.comPhase1, P.comPhase3, P.comPhase4],
    points: COMMERCIAL.trust,
    application: 'commercial roof',
  },
]

/** The card at the end of a video ad (not in the gallery: each video offers it). */
export const END_CARD: DesignAsset = {
  id: 'video-end-card',
  kind: 'endcard',
  format: 'endcard',
  template: 'endcard',
  title: 'Video end card',
  description: 'Your logo, name and phone, to show at the end of a video.',
  segments: ['rv', 'commercial'],
  kicker: 'Crazy Seal installer',
  headline: ['Call for a quote', ''],
  photos: [],
  points: [],
  application: 'roof',
}

/** The flyer's three steps, from the contractor page's wording. */
export function flyerSteps(asset: DesignAsset) {
  const copy = asset.segments.includes('rv') ? RV : COMMERCIAL
  return { heading: copy.stepsHeading, steps: copy.steps.map((s, i) => ({ title: s.title, body: s.body, photo: asset.photos[i + 1] ?? null })) }
}

/** The flyer's lead paragraph, naming the contractor. */
export function flyerLead(asset: DesignAsset, name: string): string {
  return (asset.segments.includes('rv') ? RV : COMMERCIAL).lead(name)
}

export const BROCHURES: BrochureAsset[] = [
  {
    id: 'rv-brochure',
    kind: 'brochure',
    title: 'RV brochure',
    description: 'Crazy Seal’s two-sided RV brochure, with your details in the “contact your dealer” box.',
    segments: ['rv'],
    pdf: `${MEDIA}/2024/04/RV-Crazy-Seal-Brochure-for-Download-Final.pdf`,
    page: { width: 792, height: 612 },
    sides: ['/brand-studio/rv-brochure-1.jpg', '/brand-studio/rv-brochure-2.jpg'],
    // The white box along the bottom of the inside: "…please contact your dealer".
    stamp: { page: 1, x: 275.5, y: 10, w: 507.5, h: 38.3, r: 6, tone: 'light' },
    application: 'RV roof',
  },
  {
    id: 'facilities-brochure',
    kind: 'brochure',
    title: 'Facilities brochure',
    description: 'Crazy Seal’s two-sided brochure for building owners, with your details in the “contact your dealer” box.',
    segments: ['commercial'],
    pdf: `${MEDIA}/2024/04/Facilities-Crazy-Seal-Brochure-for-Download.pdf`,
    page: { width: 792, height: 612 },
    sides: ['/brand-studio/facilities-brochure-1.jpg', '/brand-studio/facilities-brochure-2.jpg'],
    // The blue box at the bottom right of the outside: "…please contact your dealer."
    stamp: { page: 0, x: 537.5, y: 9.5, w: 244.5, h: 82.5, r: 9, tone: 'dark' },
    application: 'commercial roof',
  },
]

export const VIDEOS: VideoAsset[] = VIDEO_PACKAGES.map((video) => {
  const segments: Segment[] = video.audiences.includes('generic') ? ['rv', 'commercial'] : video.audiences.includes('rv') ? ['rv'] : ['commercial']
  const footage = video.audiences.includes('commercial') ? 'commercial roofs' : video.audiences.includes('rv') ? 'RV and general footage' : 'general footage'
  return {
    id: `video-${video.number}`,
    kind: 'video',
    title: `Video ad ${video.number}`,
    description: `A ${video.seconds}-second Crazy Seal video ad (${footage}).`,
    segments,
    video,
    application: segments.length === 1 && segments[0] === 'commercial' ? 'commercial roof' : segments.length === 1 ? 'RV roof' : 'roof',
  }
})

export const ASSETS: StudioAsset[] = [...DESIGNS, ...BROCHURES, ...VIDEOS]

export function findAsset(id: string): StudioAsset | DesignAsset | null {
  if (id === END_CARD.id) return END_CARD
  return ASSETS.find((a) => a.id === id) ?? null
}

const KIND_ORDER: AssetKind[] = ['post', 'wide', 'story', 'flyer', 'brochure', 'video', 'endcard']

/**
 * The contractor's own kind of roofs first, then the rest. Within each kind, pieces made only for
 * their roofs come before ones for any roof (a commercial contractor's commercial video ads before
 * the general ones); otherwise catalog order.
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

/** Every remote picture a design draws (photos and Crazy Seal's logo), for the server to fetch first. */
export function designImages(asset: DesignAsset): string[] {
  return [...new Set([...asset.photos.map((p) => p.src), CRAZY_SEAL_LOGO])]
}
