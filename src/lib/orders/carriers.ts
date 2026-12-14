/**
 * Carriers: who is carrying a package, and where its tracking page is.
 *
 * Today every shipment comes from Shopify: Thermo enters each box's tracking
 * number there (almost all FedEx; a few freight orders go by Estes or Saia),
 * and Shopify gives us the carrier's name, the number, a tracking link and the
 * carrier's scan events (src/lib/orders/shipments.ts reads them).
 *
 * Everything carrier-specific lives behind CarrierAdapter, so a direct
 * connection can be added without touching the screens: the plan (Wave 3,
 * after the January visit to Thermo) is to read FedEx's Track API straight
 * from Thermo's FedEx account instead of going through Shopify. That adapter
 * would implement `track()` and return the same ShipmentEvent shape Shopify's
 * events are turned into. Note from the meeting research: since October 20,
 * 2026, FedEx's Track API needs includeDetailedScans=true to return scan
 * history.
 */

/** One scan from a carrier: where the package was, when, and what happened. */
export interface CarrierScan {
  /** Our stage for the scan (see ShipmentStage in ./shipments). */
  stage: string
  at: string | null
  message: string | null
  location: string | null
}

/** What a carrier's own API says about one tracking number (for a future direct connection). */
export interface CarrierTracking {
  number: string
  stage: string
  estimatedDeliveryAt: string | null
  deliveredAt: string | null
  scans: CarrierScan[]
}

export interface CarrierAdapter {
  /** Short key, e.g. 'fedex'. */
  key: string
  /** The name customers know, e.g. 'FedEx'. */
  name: string
  /** True when Shopify's carrier name (trackingInfo.company) is this carrier. */
  matches(company: string): boolean
  /** The carrier's public tracking page for a number, when Shopify didn't give one. */
  trackingUrl(number: string): string | null
  /**
   * Live tracking straight from the carrier. Not set by any adapter yet; a
   * FedEx Track API adapter would add it (Wave 3).
   */
  track?(numbers: string[]): Promise<CarrierTracking[]>
}

const enc = encodeURIComponent

export const CARRIERS: CarrierAdapter[] = [
  {
    key: 'fedex',
    name: 'FedEx',
    matches: (c) => /fed\s*ex/i.test(c),
    trackingUrl: (n) => `https://www.fedex.com/fedextrack/?trknbr=${enc(n)}`,
  },
  {
    key: 'ups',
    name: 'UPS',
    matches: (c) => /\bups\b|united parcel/i.test(c),
    trackingUrl: (n) => `https://www.ups.com/track?tracknum=${enc(n)}`,
  },
  {
    key: 'usps',
    name: 'USPS',
    matches: (c) => /usps|postal service|post office/i.test(c),
    trackingUrl: (n) => `https://tools.usps.com/go/TrackConfirmAction?tLabels=${enc(n)}`,
  },
  {
    key: 'dhl',
    name: 'DHL',
    matches: (c) => /\bdhl\b/i.test(c),
    trackingUrl: (n) => `https://www.dhl.com/us-en/home/tracking.html?tracking-id=${enc(n)}`,
  },
  {
    key: 'estes',
    name: 'Estes',
    matches: (c) => /estes/i.test(c),
    trackingUrl: (n) => `https://www.estes-express.com/myestes/shipment-tracking/?type=PRO&query=${enc(n)}`,
  },
  {
    key: 'saia',
    name: 'Saia',
    matches: (c) => /saia/i.test(c),
    trackingUrl: (n) => `https://www.saia.com/track/details;pro=${enc(n)}`,
  },
]

/** The adapter for Shopify's carrier name, or null for one we don't know ("Other"). */
export function carrierFor(company: string | null | undefined): CarrierAdapter | null {
  const name = (company ?? '').trim()
  if (!name) return null
  return CARRIERS.find((c) => c.matches(name)) ?? null
}

/** The carrier's name to show: ours when we know the carrier, else Shopify's, else null. */
export function carrierName(company: string | null | undefined): string | null {
  const known = carrierFor(company)
  if (known) return known.name
  const name = (company ?? '').trim()
  return name && name.toLowerCase() !== 'other' ? name.slice(0, 60) : null
}

/** An https address, or null. Anything else Shopify hands us (javascript:, http:, junk) is dropped. */
function safeHttps(url: string | null | undefined): string | null {
  if (typeof url !== 'string' || url.length > 1000) return null
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null
    return parsed.href
  } catch {
    return null
  }
}

/**
 * Where a tracking number's link goes: the link Shopify gave (https only), or
 * the carrier's tracking page built from the number, or null when neither
 * works (an unknown carrier with no link).
 */
export function trackingLink(info: { company?: string | null; number?: string | null; url?: string | null }): string | null {
  const fromShopify = safeHttps(info.url)
  if (fromShopify) return fromShopify
  const number = (info.number ?? '').trim()
  if (!number) return null
  return carrierFor(info.company)?.trackingUrl(number) ?? null
}
