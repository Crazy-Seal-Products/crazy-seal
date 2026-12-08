'use client'

import { useMemo } from 'react'
import { useRouter } from 'next/navigation'
import { PortalQuoteBuilder, type PracticeBuilder } from '@/components/quotes/PortalQuoteBuilder'
import type { ClientPricing } from '@/lib/pricing/load'
import type { RoofInputs, ShipTo } from '@/lib/pricing/types'
import { savePracticeKit } from '@/lib/onboarding/actions'
import { GET_STARTED } from '@/lib/onboarding/steps'

/**
 * Getting started's practice kit: the real quote builder, whose Save checks
 * and keeps the answers as practice (savePracticeKit) and goes on to the
 * practice order. Nothing goes into the saved quotes list.
 */
export function PracticeKitBuilder({
  pricing,
  tierLabel,
  terms,
  contractorName,
  initial,
}: {
  pricing: ClientPricing
  tierLabel: string
  terms: boolean
  contractorName: string
  initial: { inputs: RoofInputs; shipTo: ShipTo | null } | null
}) {
  const router = useRouter()
  const practice = useMemo<PracticeBuilder>(
    () => ({
      initial,
      save: async (answers) => {
        const r = await savePracticeKit(answers)
        if (!r.ok) return r
        router.push(r.next ?? `${GET_STARTED}order/`)
        return { ok: true }
      },
    }),
    [initial, router],
  )
  return <PortalQuoteBuilder pricing={pricing} projects={[]} initialProjectId={null} tierLabel={tierLabel} terms={terms} contractorName={contractorName} practice={practice} />
}
