/**
 * Captions for the marketing kit, in the contractor's own voice with their
 * name, phone and kind of roof filled in, and their web address after it.
 * White-label: the claims are Crazy Seal's ready-made ad copy's (the
 * marketing library's, src/components/marketing-assets/AdCopyExamples.tsx),
 * so the kit never promises more than Crazy Seal does, but the words never
 * name Crazy Seal.
 * Plain module.
 */

import { webLine, type StudioBrand } from './brand'
import type { AssetKind } from './catalog'

export const PLATFORMS = [
  { key: 'facebook', label: 'Facebook' },
  { key: 'instagram', label: 'Instagram' },
  { key: 'linkedin', label: 'LinkedIn' },
  { key: 'google', label: 'Google Business' },
  { key: 'x', label: 'X (Twitter)' },
  { key: 'pinterest', label: 'Pinterest' },
] as const

export type Platform = (typeof PLATFORMS)[number]['key']

/** Where each kind of piece is usually posted first. */
export const DEFAULT_PLATFORM: Record<AssetKind, Platform> = {
  post: 'facebook',
  wide: 'facebook',
  story: 'instagram',
  flyer: 'facebook',
}

/** The words for each platform: [Business Name], [Application Type] and [Phone Number] are filled in. */
const COPY: Record<Platform, string[]> = {
  facebook: [
    'Now offering a seamless silicone membrane for your [Application Type]!',
    'Say goodbye to water leaks and fading with our seamless, fluid-applied roof system. [Business Name] installs it for long-lasting protection and peace of mind.',
    'Key features:',
    [
      '• Maintenance free: one and done',
      '• Waterproof: a seamless membrane keeps you dry',
      '• Durable: high-grade silicone infused with fibers',
      '• UV resistant: no fading or chalking over time',
      '• Energy efficient: its reflectivity keeps the roof cooler',
    ].join('\n'),
    'Call us today at [Phone Number] to learn more or schedule your installation!',
  ],
  instagram: [
    'Now offering a seamless silicone membrane for your [Application Type]!',
    'At [Business Name], we install a seamless, watertight roof system. Say goodbye to leaks and hello to a roof you can stop worrying about.',
    [
      '• Seamless, chemically bonded membrane',
      '• Waterproof, scratch resistant and flexible',
      '• Resists UV rays, chalking and fading',
      '• No maintenance',
      '• Reflective, for a cooler roof',
    ].join('\n'),
    'Contact us today at [Phone Number] to schedule your installation!',
  ],
  linkedin: [
    '[Business Name] now offers a seamless silicone membrane for your [Application Type].',
    'This fluid-applied system gives long-lasting protection:',
    [
      '• Waterproof, flexible membrane',
      '• UV resistance against fading and chalking',
      '• Energy efficiency for lower roof and inside temperatures',
      '• Easy upkeep with stain-resistant properties',
    ].join('\n'),
    'Contact us at [Phone Number] to learn more and schedule your installation.',
  ],
  google: [
    'Now offering a seamless silicone membrane for your [Application Type] at [Business Name]!',
    'A seamless, fluid-applied roof system that puts a watertight barrier over your roof, for long-lasting protection and peace of mind:',
    [
      '• Waterproof and flexible membrane',
      '• UV resistance against fading and chalking',
      '• Energy efficiency for cooler temperatures',
      '• No maintenance, with stain-resistant properties',
    ].join('\n'),
    'Contact us today at [Phone Number] to learn more and schedule your installation!',
  ],
  x: [
    'Now offering a seamless silicone membrane for your [Application Type] at [Business Name]!',
    'Seamless, durable protection with UV resistance and energy efficiency. Contact us at [Phone Number] to learn more and schedule your installation.',
  ],
  pinterest: [
    'Now offering a seamless silicone membrane for your [Application Type] at [Business Name]!',
    'Seamless, long-lasting protection: a waterproof and flexible membrane, UV resistance and energy efficiency.',
    'Contact us at [Phone Number] to learn more and schedule your installation.',
  ],
}

/** The caption for this platform, filled in for this contractor. */
export function captionFor(platform: Platform, brand: Pick<StudioBrand, 'name' | 'phone' | 'website' | 'pageLabel'>, application: string): string {
  let text = (COPY[platform] ?? COPY.facebook).join('\n\n')
  text = text.replaceAll('[Business Name]', brand.name).replaceAll('[Application Type]', application)
  // With no phone, "Call us today at [Phone Number] to learn more" reads "Call us today to learn more".
  text = brand.phone ? text.replaceAll('[Phone Number]', brand.phone) : text.replaceAll(' at [Phone Number]', '').replaceAll('[Phone Number]', '')
  const web = webLine(brand)
  return web ? `${text}\n\n${web}` : text
}
