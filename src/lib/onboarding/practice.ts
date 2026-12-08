import type { RoofInputs, ShipTo } from '@/lib/pricing/types'

/**
 * What practice keeps (contractor_onboarding_steps.data, 065). Practice never
 * makes a quote, a Shopify draft or order, a warranty, an email or an upload:
 * this record is all there is. Plain module: the practice screens read it.
 */

/** The practice order's number, as the warranty form asks for it. */
export const PRACTICE_ORDER_NUMBER = 'PRACTICE-1001'

export interface PracticeLine {
  title: string
  size: string
  quantity: number
  unitFull: number
  unitPrice: number
  lineTotal: number
  image: string | null
  /** "Covers 400 sq ft", as the quote shows it. */
  detail: string
}

/** The practice kit: the builder's answers and Crazy Seal's price for them when it was saved. */
export interface PracticeKit {
  inputs: RoofInputs
  shipTo: ShipTo | null
  summary: string
  lines: PracticeLine[]
  subtotalFull: number
  discountPct: number
  discountTotal: number
  /** The discount's name as the quote would show it ("Live offer", a tier's name); null for none. */
  discountName: string | null
  shipping: 'free' | 'freight'
  shippingTotal: number | null
  total: number
  basis: string
  pricedAt: string
}

export interface PracticeOrder {
  number: string
  total: number
  summary: string
}

export interface PracticeWarranty {
  orderNumber: string
  projectType: string | null
  before: number
  after: number
  rating: number
}

function num(v: unknown, fallback = 0): number {
  const n = Number(v)
  return Number.isFinite(n) ? n : fallback
}

/** A saved practice kit, or null when what's saved isn't one (a hand-edited row). */
export function readPracticeKit(data: Record<string, unknown> | null | undefined): PracticeKit | null {
  if (!data || typeof data !== 'object' || !data.inputs || !Array.isArray(data.lines)) return null
  const lines = (data.lines as Record<string, unknown>[]).map((l) => ({
    title: String(l.title ?? ''),
    size: String(l.size ?? ''),
    quantity: num(l.quantity),
    unitFull: num(l.unitFull),
    unitPrice: num(l.unitPrice),
    lineTotal: num(l.lineTotal),
    image: typeof l.image === 'string' ? l.image : null,
    detail: String(l.detail ?? ''),
  }))
  return {
    inputs: data.inputs as RoofInputs,
    shipTo: (data.shipTo as ShipTo | null) ?? null,
    summary: String(data.summary ?? ''),
    lines,
    subtotalFull: num(data.subtotalFull),
    discountPct: num(data.discountPct),
    discountTotal: num(data.discountTotal),
    discountName: typeof data.discountName === 'string' ? data.discountName : null,
    shipping: data.shipping === 'freight' ? 'freight' : 'free',
    shippingTotal: data.shippingTotal == null ? null : num(data.shippingTotal),
    total: num(data.total),
    basis: String(data.basis ?? ''),
    pricedAt: String(data.pricedAt ?? ''),
  }
}

export function readPracticeOrder(data: Record<string, unknown> | null | undefined): PracticeOrder | null {
  if (!data || typeof data.number !== 'string') return null
  return { number: data.number, total: num(data.total), summary: String(data.summary ?? '') }
}
