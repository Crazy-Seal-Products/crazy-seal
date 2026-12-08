// The contractor's proposal to their own customer (quotes.proposal), broken
// into the job's components: surface preparation, seams and penetrations, the
// Crazy Seal coating, and any additional work. Each component carries the
// Crazy Seal products the materials quote puts in it (synced from the quote's
// lines, so the customer is sold exactly what the contractor orders) at the
// contractor's markup, plus the labor and other lines the contractor adds.
// Plain module: the proposal builder, the save action and the printable
// proposal all price it with proposalBreakdown, so they always agree.

import { hybridSplit, round2, roofSqft } from '@/lib/pricing/engine'
import type { PublicQuoteLine, RoofInputs } from '@/lib/pricing/types'
import type { StoredProposal } from './types'

export const PROPOSAL_COMPONENTS = ['prep', 'repairs', 'coating', 'additional'] as const
export type ProposalComponent = (typeof PROPOSAL_COMPONENTS)[number]

export const COMPONENT_INFO: Record<ProposalComponent, { title: string; summary: string }> = {
  prep: {
    title: 'Surface preparation',
    summary: 'Clean, degrease and rinse the roof with Crazy Clean so the system bonds to it.',
  },
  repairs: {
    title: 'Seams, flashing & penetrations',
    summary: 'Reinforce seams and flashing with Crazy Patch, and seal every vent, fastener and penetration with Crazy Caulk.',
  },
  coating: {
    title: 'Crazy Seal roof coating',
    summary: 'A fiber-infused silicone membrane rolled on in coats to one seamless, waterproof finish.',
  },
  additional: {
    title: 'Additional work',
    summary: 'Other work included in this proposal.',
  },
}

export const PROPOSAL_UNITS = ['sq ft', 'ln ft', 'hr', 'day', 'ea', 'lot'] as const
export type ProposalUnit = (typeof PROPOSAL_UNITS)[number]

/** A labor or other line the contractor adds to a component. */
export interface ProposalItem {
  id: string
  component: ProposalComponent
  description: string
  quantity: number
  unit: ProposalUnit
  /** The customer's price per unit. */
  rate: number
}

/** A proposal as the builder edits it and the save action stores it (quotes.proposal, version 2). */
export interface Proposal {
  version: 2
  customerName: string | null
  customerEmail: string | null
  customerPhone: string | null
  /** The job site, one line. */
  siteAddress: string | null
  title: string
  /** Scope of work, shown under the title. */
  scope: string | null
  /** The contractor's markup on their Crazy Seal price, for the materials. */
  materialMarkupPct: number
  items: ProposalItem[]
  /** Dollars off the subtotal. */
  discount: number
  taxPct: number
  /** Tax the materials only (common for contractors), or the whole job. */
  taxMaterialsOnly: boolean
  depositPct: number
  /** How long the price holds. */
  validDays: number
  /** The contractor's own workmanship warranty; null leaves it off. */
  workmanshipYears: number | null
  terms: string | null
  /** Prices on every line, or only each component's subtotal. */
  showLinePrices: boolean
  /**
   * The Crazy Seal lines (at the contractor's price) and the freight the
   * proposal was saved with. The printable proposal prices from these, so a
   * later reprice of the quote doesn't change a proposal already sent; null
   * until it's saved.
   */
  materials?: PublicQuoteLine[] | null
  freight?: number | null
  /** Saved with it, for lists and the activity log. */
  total: number
  updatedAt: string
}

export interface ProposalRow {
  key: string
  kind: 'material' | 'work'
  description: string
  detail: string | null
  quantity: number
  unit: string
  unitPrice: number
  amount: number
}

export interface ProposalBreakdown {
  components: Array<{ key: ProposalComponent; title: string; summary: string; rows: ProposalRow[]; subtotal: number }>
  /** Materials at the customer's price. */
  materials: number
  /** What the materials cost the contractor (their Crazy Seal price). */
  materialsCost: number
  /** Labor and other lines. */
  work: number
  /** Freight on the Crazy Seal order, passed through at cost. */
  freight: number
  subtotal: number
  discount: number
  tax: number
  total: number
  deposit: number
  balance: number
}

export const DEFAULT_TERMS = [
  'A deposit schedules the work; the balance is due when the job is complete.',
  'Work is scheduled for dry weather: the membrane needs a dry roof and a dry forecast to cure.',
  'Hidden damage found once work starts (rot, wet insulation, deck repairs) is quoted before it is repaired.',
  'The Crazy Seal product warranty is registered in the owner’s name when the job is complete.',
].join('\n')

/** Which component a Crazy Seal product belongs in, by its title. */
export function componentForProduct(title: string): ProposalComponent {
  const t = title.toLowerCase()
  if (t.includes('clean')) return 'prep'
  if (t.includes('patch') || t.includes('caulk') || t.includes('tape')) return 'repairs'
  return 'coating'
}

const APPLICATION_TITLE: Record<RoofInputs['application'], string> = {
  rv: 'RV roof restoration',
  commercial: 'Commercial roof restoration',
  residential: 'Flat roof restoration',
}

/** A hybrid's part of the scope: "directly over the bare wood decking on 8 ft of it, and over the existing roof on the other 30 ft". */
function hybridScope(inputs: RoofInputs): string {
  const s = hybridSplit(inputs)!
  const n = (v: number) => v.toLocaleString('en-US')
  const [deck, over] = s.deckFt != null && s.overFt != null ? [`${n(s.deckFt)} ft`, `${n(s.overFt)} ft`] : [`${n(s.deckSqft)} sq ft`, `${n(s.overSqft)} sq ft`]
  return `directly over the bare wood decking on ${deck} of it, where the old roof comes off, and over the existing roof on the other ${over}`
}

/** "Restore the 2,400 sq ft roof…": the default scope of work, from the roof the quote priced. */
export function defaultScope(inputs: RoofInputs): string {
  const sqft = roofSqft(inputs)
  const roof = inputs.application === 'rv' && inputs.rvLengthFt ? `${inputs.rvLengthFt} ft RV roof` : `${sqft.toLocaleString('en-US')} sq ft roof`
  const base = inputs.installMethod === 'direct-to-deck' ? 'directly over the bare wood decking' : inputs.installMethod === 'hybrid' ? hybridScope(inputs) : 'over the existing roof, with no tear-off'
  const seams = inputs.seamsFt > 0 ? `reinforce ${inputs.seamsFt.toLocaleString('en-US')} ft of seams and flashing, ` : ''
  return `Restore the ${roof} with the Crazy Seal roof system, ${base}: clean and prep the surface, ${seams}seal every penetration and fastener, then roll on the fiber-infused silicone membrane in ${inputs.color.toLowerCase()} to one seamless, waterproof finish.`
}

let seq = 0
/** A new line's id (unique enough within one proposal). */
export function itemId(): string {
  seq += 1
  return `i${Date.now().toString(36)}${seq.toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

/** The labor lines a new proposal starts with, sized from the roof; the contractor fills in the rates. */
export function defaultItems(inputs: RoofInputs): ProposalItem[] {
  const sqft = roofSqft(inputs)
  return [
    { id: itemId(), component: 'prep', description: 'Power wash, clean and prep the roof', quantity: sqft, unit: 'sq ft', rate: 0 },
    inputs.seamsFt > 0
      ? { id: itemId(), component: 'repairs', description: 'Seam, flashing and penetration repair', quantity: inputs.seamsFt, unit: 'ln ft', rate: 0 }
      : { id: itemId(), component: 'repairs', description: 'Seal penetrations and fasteners', quantity: 1, unit: 'lot', rate: 0 },
    { id: itemId(), component: 'coating', description: 'Apply the Crazy Seal membrane', quantity: sqft, unit: 'sq ft', rate: 0 },
  ]
}

/**
 * The proposal to edit or print: a saved version 2 proposal as it is, an
 * older one (one labor figure and notes) carried over, or a new one for this
 * quote, with the customer filled in from its project when there is one.
 */
export function normalizeProposal(
  stored: StoredProposal | null,
  inputs: RoofInputs,
  prefill: { customerName?: string | null; customerEmail?: string | null; customerPhone?: string | null; siteAddress?: string | null } = {},
): Proposal {
  const base: Proposal = {
    version: 2,
    customerName: prefill.customerName ?? null,
    customerEmail: prefill.customerEmail ?? null,
    customerPhone: prefill.customerPhone ?? null,
    siteAddress: prefill.siteAddress ?? null,
    title: APPLICATION_TITLE[inputs.application] ?? 'Roof restoration',
    scope: defaultScope(inputs),
    materialMarkupPct: 25,
    items: defaultItems(inputs),
    discount: 0,
    taxPct: 0,
    taxMaterialsOnly: true,
    depositPct: 50,
    validDays: 30,
    workmanshipYears: null,
    terms: DEFAULT_TERMS,
    showLinePrices: true,
    total: 0,
    updatedAt: new Date(0).toISOString(),
  }
  if (!stored) return base
  if (stored.version === 2) return { ...base, ...stored, version: 2, items: (stored.items ?? []).map((i) => ({ ...i, id: i.id || itemId() })) }
  // A version 1 proposal: one labor figure for the job, and notes.
  const labor = Number(stored.labor) || 0
  return {
    ...base,
    customerName: stored.customerName ?? base.customerName,
    materialMarkupPct: Number(stored.materialMarkupPct) || 0,
    items: labor > 0 ? [{ id: itemId(), component: 'coating', description: 'Installation labor', quantity: 1, unit: 'lot', rate: labor }] : base.items,
    scope: stored.notes || base.scope,
    total: Number(stored.total) || 0,
    updatedAt: stored.updatedAt ?? base.updatedAt,
  }
}

/** Prices the proposal: each component's rows and subtotal, then discount, tax, deposit and total. */
export function proposalBreakdown(lines: PublicQuoteLine[], freight: number, p: Pick<Proposal, 'materialMarkupPct' | 'items' | 'discount' | 'taxPct' | 'taxMaterialsOnly' | 'depositPct'>): ProposalBreakdown {
  const markup = 1 + Math.max(0, p.materialMarkupPct || 0) / 100
  const rows = new Map<ProposalComponent, ProposalRow[]>(PROPOSAL_COMPONENTS.map((c) => [c, []]))
  let materials = 0
  let materialsCost = 0
  lines.forEach((l, i) => {
    const unitPrice = round2(l.unit_price * markup)
    const amount = round2(unitPrice * l.quantity)
    materials += amount
    materialsCost += l.line_total
    rows.get(componentForProduct(l.product_title))!.push({
      key: `m${i}`,
      kind: 'material',
      description: `${l.product_title}${l.variant_title ? ` · ${l.variant_title}` : ''}`,
      detail: l.detail || null,
      quantity: l.quantity,
      unit: 'ea',
      unitPrice,
      amount,
    })
  })
  let work = 0
  for (const item of p.items) {
    const amount = round2((item.quantity || 0) * (item.rate || 0))
    work += amount
    rows.get(item.component)?.push({ key: item.id, kind: 'work', description: item.description, detail: null, quantity: item.quantity, unit: item.unit, unitPrice: item.rate, amount })
  }
  materials = round2(materials)
  work = round2(work)
  freight = round2(Math.max(0, freight || 0))
  const subtotal = round2(materials + work + freight)
  const discount = round2(Math.min(Math.max(0, p.discount || 0), subtotal))
  // Tax the discounted base: the materials' share of the discount comes off them first.
  const taxBase = p.taxMaterialsOnly ? (subtotal > 0 ? materials * (1 - discount / subtotal) : 0) : subtotal - discount
  const tax = round2(Math.max(0, taxBase) * (Math.max(0, p.taxPct || 0) / 100))
  const total = round2(subtotal - discount + tax)
  const deposit = round2(total * (Math.min(100, Math.max(0, p.depositPct || 0)) / 100))
  return {
    components: PROPOSAL_COMPONENTS.map((key) => {
      const r = rows.get(key)!
      return { key, ...COMPONENT_INFO[key], rows: r, subtotal: round2(r.reduce((s, x) => s + x.amount, 0)) }
    }),
    materials,
    materialsCost: round2(materialsCost),
    work,
    freight,
    subtotal,
    discount,
    tax,
    total,
    deposit,
    balance: round2(total - deposit),
  }
}

/**
 * What a proposal is priced from: the materials and freight saved with it,
 * else (never saved) the quote's lines and freight as they are now.
 */
export function proposalMaterials(p: Pick<Proposal, 'materials' | 'freight'>, quoteLines: PublicQuoteLine[], quoteFreight: number): { lines: PublicQuoteLine[]; freight: number } {
  return { lines: p.materials ?? quoteLines, freight: p.freight ?? quoteFreight }
}

/** Whether the quote was repriced after the proposal was saved (its lines or freight no longer match). */
export function repricedSinceSaved(p: Pick<Proposal, 'materials' | 'freight'>, quoteLines: PublicQuoteLine[], quoteFreight: number): boolean {
  if (!p.materials) return false
  const key = (ls: PublicQuoteLine[]) => JSON.stringify(ls.map((l) => [l.variant_id, l.quantity, l.unit_price]))
  return key(p.materials) !== key(quoteLines) || (p.freight ?? 0) !== (quoteFreight ?? 0)
}

/** "2,400 sq ft", "1 lot", "3 hr": a quantity with its unit. */
export function qtyLabel(quantity: number, unit: string): string {
  const n = quantity.toLocaleString('en-US', { maximumFractionDigits: 2 })
  return unit === 'ea' ? n : `${n} ${unit}`
}
