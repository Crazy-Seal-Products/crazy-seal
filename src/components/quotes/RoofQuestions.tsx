'use client'

import { useMemo } from 'react'
import { parseRoofInputs, priceQuote, type PriceResult } from '@/lib/pricing/engine'
import type { ClientPricing } from '@/lib/pricing/load'
import type { Application, InstallMethod, RoofColor, RoofInputs, ShipTo } from '@/lib/pricing/types'

/**
 * The roof draft and live price preview the builders share (the public
 * /quote/, the contractor portal's new quote and the staff builder). The
 * preview is the pure engine run in the browser on the prices the page was
 * given (no costs, except in the admin for roles that can open Pricing). The
 * server prices the quote again when it's saved. The questions themselves are
 * in ./QuoteFlow (the public and staff builders) and PortalQuoteBuilder.
 * Seams are optional everywhere: the public and portal builders ask them only
 * for a flat roof, the staff builder for any roof, and the engine gives an RV
 * or a flat roof up to 500 sq ft its kit's Crazy Patch when there are none
 * (minPatchGallons).
 */

export interface RoofDraft {
  application: Application | ''
  installMethod: InstallMethod | ''
  sqft: string
  rvLengthFt: string
  /** Hybrid only: the direct-to-deck part, in feet of an RV's length or square feet of a flat roof. */
  deckLengthFt?: string
  deckSqft?: string
  seamsFt: string
  color: RoofColor
  roofType?: string | null
}

/** What each install method is called in the builders' choice. */
export const METHOD_CHOICE: Record<InstallMethod, string> = {
  'over-existing': 'An existing roof',
  'direct-to-deck': 'Bare wood decking',
  hybrid: 'Hybrid: part of each',
}

/**
 * Picking an install method: moving off a hybrid clears its direct-to-deck part, so it isn't kept by
 * mistake. Picking the one already chosen changes nothing (so a builder doesn't think it changed).
 */
export function withMethod<T extends RoofDraft>(draft: T, installMethod: InstallMethod): T {
  if (draft.installMethod === installMethod) return draft
  return installMethod === 'hybrid' ? { ...draft, installMethod } : { ...draft, installMethod, deckLengthFt: '', deckSqft: '' }
}

/** The direct-to-deck part's help: what it is and what happens to the rest. */
export function deckHelp(rv: boolean): { what: string; points: string[] } {
  return {
    what: rv
      ? 'How many feet of the RV’s length have the old roof cut back to the wood, for a repair. The rest of the RV gets Crazy Seal over the existing roof.'
      : 'How many square feet have the old roof taken off down to the wood deck, for a repair. The rest of the roof gets Crazy Seal over the existing roof.',
    points: [
      'The bare wood takes more Crazy Seal than an existing roof, so each part is worked out at its own rate.',
      'It must be more than 0 and less than the whole roof. All of it? Choose “Bare wood decking”. None of it? Choose “An existing roof”.',
    ],
  }
}

export const EMPTY_ROOF: RoofDraft = { application: '', installMethod: '', sqft: '', rvLengthFt: '', deckLengthFt: '', deckSqft: '', seamsFt: '', color: 'White' }

/** `override`: a staff price the staff builder is trying (a discount that replaces every other, freight), priced as the server will. */
export function usePricePreview(
  pricing: ClientPricing,
  draft: RoofDraft,
  buyer: { phone?: string | null; shipTo?: ShipTo | null } = {},
  override: { discountPct?: number | null; freight?: number | null } | null = null,
) {
  return useMemo((): { inputs: RoofInputs | null; error: string | null; result: PriceResult | null } => {
    if (!draft.application || !draft.installMethod) return { inputs: null, error: null, result: null }
    const parsed = parseRoofInputs(draft)
    if ('error' in parsed) return { inputs: null, error: parsed.error, result: null }
    const result = priceQuote({
      inputs: parsed,
      catalog: pricing.catalog,
      prices: pricing.prices,
      priceList: pricing.priceList,
      settings: pricing.settings,
      tiers: pricing.tiers,
      audience: pricing.audience,
      contractorTierId: pricing.contractorTierId,
      orderCount: pricing.orderCount,
      paymentTerms: pricing.paymentTerms,
      buyer,
      override,
    })
    return { inputs: parsed, error: null, result }
  }, [pricing, draft, buyer, override])
}
