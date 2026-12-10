'use client'

import { useState, useTransition } from 'react'
import { Loader2 } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { saveQualifiedDiscounts } from '@/lib/portal/admin/onboarding-actions'
import { GATEABLE_DISCOUNTS, GATED_DISCOUNT_INFO, type GatedDiscount } from '@/lib/onboarding/gate'
import type { ActionResult } from '../controls'
import { HelpLabel } from '../ui'
import { BUTTON } from '../styles'

/**
 * Admin > Pricing: which contractor discounts need Qualified (getting started
 * in the portal). Nothing ticked: no discount waits for it. Ticking one keeps
 * it for the contractors who already get it (saveQualifiedDiscounts).
 */
export function QualifiedDiscountsForm({ initial, available }: { initial: GatedDiscount[]; available: boolean }) {
  const [picked, setPicked] = useState<GatedDiscount[]>(initial)
  const [result, setResult] = useState<ActionResult | null>(null)
  const [pending, start] = useTransition()
  const dirty = picked.length !== initial.length || picked.some((d) => !initial.includes(d))

  if (!available) {
    return <p className="p-3 text-[12.5px] text-adm-muted">This can be set after a database update (migration 065). Ask a developer. Until then no discount waits for Qualified.</p>
  }

  return (
    <form
      className="grid gap-2 p-3"
      onSubmit={(e) => {
        e.preventDefault()
        if (
          picked.some((d) => !initial.includes(d)) &&
          !window.confirm('Contractors who already get a ticked discount keep it. A contractor who doesn’t yet gets it only once they finish getting started (or you mark them Qualified). Save?')
        )
          return
        start(async () => setResult(await saveQualifiedDiscounts(picked)))
      }}
    >
      {GATEABLE_DISCOUNTS.map((d) => (
        <label key={d} className="flex cursor-pointer items-start gap-2 text-[12.5px] text-adm-ink">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 shrink-0 accent-adm-blue-bright"
            checked={picked.includes(d)}
            onChange={(e) => {
              setPicked((p) => (e.target.checked ? GATEABLE_DISCOUNTS.filter((x) => x === d || p.includes(x)) : p.filter((x) => x !== d)))
              setResult(null)
            }}
          />
          <HelpLabel help={GATED_DISCOUNT_INFO[d].help}>{GATED_DISCOUNT_INFO[d].label}</HelpLabel>
        </label>
      ))}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button type="submit" disabled={pending || !dirty} className={BUTTON.gold}>
          {pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          Save
        </button>
        {result && <span className={twMerge('text-[11.5px]', result.ok ? 'text-adm-green' : 'text-adm-red')}>{result.ok ? result.message : result.error}</span>}
      </div>
    </form>
  )
}
