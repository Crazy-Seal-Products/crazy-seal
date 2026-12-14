import type { Segment } from './types'
import { NEW_TPO_SHORT } from '@/lib/warranty/new-tpo'

/**
 * The copy every contractor page shares. It's Crazy Seal's own wording from
 * /rv-roofing and /commercial-roofing, so a contractor page never promises
 * more than the main site does. Only the contractor's name, contact details
 * and brand change from page to page. The page is white-label: it speaks for
 * the contractor and never names Crazy Seal (only the footer's small "Powered
 * by Crazy Seal" does). The brand studio's marketing kit uses it too.
 */

const MEDIA = 'https://media.crazyseal.com/site-assets/wp-media'

export interface Transformation {
  label: string
  before: string
  after: string
  aspect: string
}

/** A card in the page's services section; `icon` names its picture (the page maps it to an icon). */
export interface ServiceCard {
  icon: 'roof' | 'seams' | 'surfaces' | 'stages' | 'reflective'
  title: string
  body: string
}

export interface SegmentCopy {
  eyebrow: string
  /** What they do, for the line over the headline ("… in Boise, ID"). */
  service: string
  heroLines: [string, string]
  lead: (name: string) => string
  trust: string[]
  /**
   * The photo behind the top of the page: made for the brand studio (public/brand-studio/preview/,
   * the same photo its live preview shows), with no brand, lettering or faces in it.
   */
  heroPhoto: string
  heroShot: Transformation
  /** Surfaces it goes over (RV) or a short promise strip (commercial). */
  marquee: string[]
  servicesHeading: string
  services: ServiceCard[]
  /** Why a seamless coating instead of the usual roof: the usual way, then this one. */
  why: { heading: string; usual: { title: string; points: string[] }; seamless: { title: string; points: string[] } }
  stepsHeading: string
  steps: { title: string; body: string; image: string }[]
  traits: string[]
  galleryHeading: string
  gallery: Transformation[]
  faq: (name: string) => { q: string; a: string }[]
  closing: string
}

const TRAITS = ['Waterproof', 'Highly reflective', 'Scratch resistant', 'Flexible', 'Tough', 'Maintenance free']

const sharedFaq = (name: string) => [
  {
    q: `Who does the work?`,
    a: `${name} installs your roof. You work with them directly on your quote, scheduling and install.`,
  },
  {
    q: 'How do I get a quote?',
    a: `Call or email ${name} with a few details and photos of your roof if you have them. They'll take it from there.`,
  },
]

export const SEGMENT_COPY: Record<Segment, SegmentCopy> = {
  rv: {
    eyebrow: 'RV roofing',
    service: 'RV roof coating and restoration',
    heroLines: ['Your RV roof,', 'sealed for good.'],
    lead: (name) =>
      `${name} installs a seamless, fiber-infused silicone RV roof: one membrane over every seam and penetration, backed by a 50 year product warranty.`,
    trust: ['50 Year Product Warranty', 'Seamless silicone membrane', 'Professionally installed'],
    heroPhoto: '/brand-studio/preview/rv-hero.jpg',
    heroShot: {
      label: 'Winnebago, full roof',
      before: `${MEDIA}/2019/07/Winnebago-Before-1-1024x1024.jpg`,
      after: `${MEDIA}/2019/07/Winnebago-After-1-1024x1024.jpg`,
      aspect: '1/1',
    },
    marquee: ['TPO', 'EPDM', 'Rubber', 'Vinyl', 'Aluminum', 'Fiberglass'],
    servicesHeading: 'One seamless roof, end to end',
    services: [
      { icon: 'roof', title: 'Full RV roof systems', body: 'A seamless, fiber-infused silicone membrane over the whole roof, backed by a 50 year product warranty.' },
      { icon: 'seams', title: 'Seams and penetrations', body: 'Vents, skylights, antennas and solar mounts are sealed first, then joined into the same membrane.' },
      { icon: 'surfaces', title: 'Goes over the roof you have', body: 'TPO, EPDM, rubber, vinyl, aluminum and fiberglass.' },
    ],
    why: {
      heading: 'Why a seamless roof, not another patch job',
      usual: {
        title: 'A typical RV roof',
        points: [
          'A substrate like rubber or EPDM is laid down first with adhesive.',
          'Components are screwed, tacked and nailed on top, creating hundreds of potential leak points.',
          'Only a layer of sealant protects those penetrations, and over time it can rot or deteriorate.',
        ],
      },
      seamless: {
        title: 'A seamless silicone roof',
        points: [
          'Every seam and penetration is sealed first.',
          'A final membrane goes on top, over the roof you already have.',
          'It all merges into one seamless membrane, backed by a 50 year product warranty.',
        ],
      },
    },
    stepsHeading: 'Sealed in three steps',
    steps: [
      {
        title: 'Seal the seams',
        body: 'Specially formulated caulk and mastic seal every seam and penetration first.',
        // Roofs only: the installation photos show Crazy Seal's shirt, cans and buckets.
        image: `${MEDIA}/2019/07/Termination-Bar-After-1-1024x683.jpg`,
      },
      {
        title: 'Coat the roof',
        body: 'A final membrane goes on top of the sealed penetrations.',
        image: `${MEDIA}/2019/09/Darrell-Cove-After-1.jpg`,
      },
      {
        title: 'One membrane',
        body: 'Every part shares the same base formula, merging into one seamless, chemically bonded membrane over every square inch.',
        image: `${MEDIA}/2019/09/Dallas-Behrens-Full.jpg`,
      },
    ],
    traits: TRAITS,
    galleryHeading: 'Every seam, every penetration',
    gallery: [
      {
        label: 'Skylight & solar',
        before: `${MEDIA}/2019/07/Skylight-Solar-Before-1024x683.jpg`,
        after: `${MEDIA}/2019/07/Skylight-Solar-After-1024x683.jpg`,
        aspect: '3/2',
      },
      {
        label: 'Antenna & penetrations',
        before: `${MEDIA}/2019/07/Antennae-Before-2-1024x683.jpg`,
        after: `${MEDIA}/2019/07/Antennae-After-2-1024x683.jpg`,
        aspect: '3/2',
      },
      {
        label: 'Roof vent',
        before: `${MEDIA}/2019/07/Vent-Before-1-1024x683.jpg`,
        after: `${MEDIA}/2019/07/Vent-After-1-1024x683.jpg`,
        aspect: '3/2',
      },
    ],
    faq: (name) => [
      {
        q: 'What kinds of RV roofs does it go over?',
        a: `TPO, EPDM, rubber, vinyl, aluminum and fiberglass. ${NEW_TPO_SHORT}`,
      },
      { q: 'What’s the warranty?', a: 'The RV roof system is backed by a 50 year product warranty.' },
      ...sharedFaq(name),
    ],
    closing: 'Ready for a roof you can stop worrying about?',
  },
  commercial: {
    eyebrow: 'Commercial roofing',
    service: 'Commercial roof coating and restoration',
    heroLines: ['Break the', 'repair-replace cycle.'],
    lead: (name) =>
      `${name} installs a seamless, fiber-infused silicone roof that goes over your existing roof, in stages, as budget allows.`,
    trust: ['Seamless silicone membrane', 'Installs over the existing roof', 'Staged to fit your budget'],
    heroPhoto: '/brand-studio/preview/commercial-hero.jpg',
    heroShot: {
      label: 'Flat roof, full coverage',
      before: `${MEDIA}/2022/01/Center-Full-2-Before-1024x576.jpg`,
      after: `${MEDIA}/2022/01/Center-Full-2-After-1024x576.jpg`,
      aspect: '16/9',
    },
    marquee: ['Over the existing roof', 'Staged installs', 'One permanent membrane', 'Trusted on thousands of roofs nationwide'],
    servicesHeading: 'Restore the roof you have',
    services: [
      { icon: 'roof', title: 'Flat roof restoration', body: 'A seamless, fiber-infused silicone roof that goes over your existing roof. The old roof doesn’t come off.' },
      { icon: 'stages', title: 'Staged installs', body: 'Install in stages as budget allows. Every stage chemically bonds to the last.' },
      { icon: 'reflective', title: 'A reflective, tough finish', body: 'Waterproof, highly reflective, scratch resistant and maintenance free.' },
    ],
    why: {
      heading: 'Why a coating, not a roof replacement',
      usual: {
        title: 'The repair-replace cycle',
        points: ['Patch the leaks, then patch them again.', 'Tear off the old roof to replace it.', 'Pay for the whole roof at once.'],
      },
      seamless: {
        title: 'A seamless silicone roof',
        points: [
          'Installs over the existing roof.',
          'Staged installs let you spread the cost across budget years.',
          'Every repair chemically bonds to the last until the whole roof is one permanent membrane.',
        ],
      },
    },
    stepsHeading: 'A permanent roof, one stage at a time',
    steps: [
      {
        title: 'Spec the roof',
        body: 'Square footage, current problems and your budget cycle shape a custom kit and a staged plan.',
        // Real roofs with nothing lettered on them (the restaurant drawings say "Completed Crazy Seal roof").
        image: `${MEDIA}/2022/01/Center-Full-2-Before-1024x576.jpg`,
      },
      {
        title: 'Install in stages',
        body: 'Each stage goes over the existing roof, so you can spread the cost across budget years.',
        image: `${MEDIA}/2022/01/Left-1-After-Square-1024x1024.jpg`,
      },
      {
        title: 'One membrane',
        body: 'Every repair chemically bonds to the last until the whole roof is one permanent membrane.',
        image: `${MEDIA}/2022/01/Full-1-After-Line-0-1024x576.jpg`,
      },
    ],
    traits: TRAITS,
    galleryHeading: 'Real flat roofs, start to finish',
    gallery: [
      {
        label: 'Full roof',
        before: `${MEDIA}/2022/01/Full-1-Before-1-Line-0-1024x576.jpg`,
        after: `${MEDIA}/2022/01/Full-1-After-Line-0-1024x576.jpg`,
        aspect: '16/9',
      },
      {
        label: 'Left section',
        before: `${MEDIA}/2022/01/Left-1-Before-Square-1024x1024.jpg`,
        after: `${MEDIA}/2022/01/Left-1-After-Square-1024x1024.jpg`,
        aspect: '1/1',
      },
      {
        label: 'Right section',
        before: `${MEDIA}/2022/01/Right-1-Before-Square-1024x1024.jpg`,
        after: `${MEDIA}/2022/01/Right-1-After-Square-1024x1024.jpg`,
        aspect: '1/1',
      },
    ],
    faq: (name) => [
      { q: 'Does the old roof have to come off?', a: 'No. The system installs over the existing roof.' },
      { q: 'Can we spread out the cost?', a: 'Yes. Staged installs let you spread the cost across budget years.' },
      ...sharedFaq(name),
    ],
    closing: 'Ready to stop patching the same roof?',
  },
}
