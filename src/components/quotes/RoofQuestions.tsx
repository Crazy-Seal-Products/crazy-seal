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
  seamsFt: string
  color: RoofColor
  roofType?: string | null
}

export const EMPTY_ROOF: RoofDraft = { application: '', installMethod: '', sqft: '', rvLengthFt: '', seamsFt: '', color: 'White' }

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
