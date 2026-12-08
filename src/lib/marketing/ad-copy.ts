/**
 * Crazy Seal's ready-made ad copy, one block per platform, with [Business
 * Name], [Phone Number] and [Application Type] for the contractor to fill in.
 * The marketing library's image and video package pages show it as is
 * (src/components/marketing-assets/AdCopyExamples.tsx); the portal's brand
 * studio fills the placeholders with the contractor's own details for each
 * post's caption (src/lib/brand-studio/captions.ts). Plain module.
 */

export interface AdCopyBlock {
  heading: string
  intro: string[]
  bulletLabel?: string
  bullets: string[]
  outro: string[]
}

export const AD_COPY: AdCopyBlock[] = [
  {
    heading: 'Facebook Ad Copy',
    intro: [
      'Now offering the Crazy Seal Roofing System for your [Application Type]!',
      'Say goodbye to water leaks and fading with our seamless, fluid-applied roofing solution. [Business Name] now offers Crazy Seal installations, providing you with long-lasting protection and peace of mind.',
    ],
    bulletLabel: 'Key Features:',
    bullets: [
      'Maintenance free: One and done for a lifetime of fun.',
      'Waterproof: Seamless membrane keeps you dry and safe.',
      'Durable: High-grade silicone infused with fibers ensures strength and longevity.',
      'UV Resistance: Prevents fading and chalking over time.',
      'Energy Efficiency: Reflectivity helps reduce roof and internal temperatures.',
    ],
    outro: [
      'Choose quality, durability, and superior performance for your roof. Call us today at [Phone Number] to learn more or schedule your installation!',
    ],
  },
  {
    heading: 'Instagram Ad Copy',
    intro: [
      'Now offering the Crazy Seal Roofing System for your [Application Type]!',
      'At [Business Name], we now provide Crazy Seal installations, bringing you a seamless, watertight solution for your roof. Say goodbye to leaks and hello to the ultimate roofing system.',
    ],
    bulletLabel: 'Benefits:',
    bullets: [
      'Seamless, chemically bonded membrane',
      'Waterproof, scratch-resistant, and flexible',
      'Superior resistance to UV rays, chalking, and fading',
      'No maintenance with stain-resistant properties',
      'Energy efficiency for lower roof temperatures',
    ],
    outro: [
      'Contact us today at [Phone Number] to schedule your installation!',
    ],
  },
  {
    heading: 'YouTube Ad Copy',
    intro: [
      'Now offering the Crazy Seal Roofing System for your [Application Type]!',
      '[Business Name] is proud to introduce the Crazy Seal system, providing unparalleled protection and long-lasting performance for your roof. Watch to learn how our seamless, fluid-applied roofing solution can safeguard you against leaks, UV rays, and other harsh conditions.',
    ],
    bulletLabel: 'Key Features:',
    bullets: [
      'Seamless, chemically bonded membrane',
      'Waterproof and flexible to prevent water intrusion',
      'UV resistance to protect against fading and chalking',
      'Energy efficiency for reduced temperatures',
    ],
    outro: [
      'If you want the ultimate protection for your roof, contact us today at [Phone Number] to learn more and schedule your installation!',
    ],
  },
  {
    heading: 'LinkedIn Ad Copy',
    intro: [
      'Now offering the Crazy Seal Roofing System for your [Application Type] at [Business Name]!',
      "This seamless, fluid-applied roofing system provides unparalleled protection and long-lasting performance. Crazy Seal's key benefits include:",
    ],
    bullets: [
      'Waterproof, flexible membrane',
      'UV resistance to prevent fading and chalking',
      'Energy efficiency for reduced roof and internal temperatures',
      'Easy maintenance with stain-resistant properties',
    ],
    outro: [
      'Contact us at [Phone Number] to learn more and schedule your installation.',
    ],
  },
  {
    heading: 'Google My Business Ad Copy',
    intro: [
      'Now offering the Crazy Seal Roofing System for your [Application Type] at [Business Name]!',
      'Enjoy a seamless, fluid-applied roofing system that offers long-lasting protection and peace of mind. Crazy Seal installations provide a watertight barrier for your roof, with key features including:',
    ],
    bullets: [
      'Waterproof and flexible membrane',
      'UV resistance to prevent fading and chalking',
      'Energy efficiency for cooler temperatures',
      'No maintenance with stain-resistant properties',
    ],
    outro: [
      'Contact us today at [Phone Number] to learn more and schedule your installation!',
    ],
  },
  {
    heading: 'Twitter Ad Copy',
    intro: [
      'Now offering the Crazy Seal Roofing System for your [Application Type] at [Business Name]!',
      'Enjoy seamless, durable protection with UV resistance and energy efficiency. Contact us at [Phone Number] to learn more and schedule your installation.',
    ],
    bullets: [],
    outro: [],
  },
  {
    heading: 'Pinterest Ad Copy',
    intro: [
      'Now offering the Crazy Seal Roofing System for [Application Type] at [Business Name]!',
      'Experience seamless, long-lasting protection with Crazy Seal installations. Key features include waterproof and flexible membrane, UV resistance, and energy efficiency.',
      'Contact us at [Phone Number] to learn more and schedule your installation.',
    ],
    bullets: [],
    outro: [],
  },
]

/** Plain-text version of a block for the clipboard. */
export function adCopyText(block: AdCopyBlock) {
  return [
    ...block.intro,
    ...(block.bulletLabel ? [block.bulletLabel] : []),
    ...(block.bullets.length ? [block.bullets.map((b) => `• ${b}`).join('\n')] : []),
    ...block.outro,
  ].join('\n\n')
}
