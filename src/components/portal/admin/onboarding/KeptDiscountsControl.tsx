'use client'

import { useState, useTransition } from 'react'
import { BadgePercent, Loader2, Undo2 } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { setDiscountsKept } from '@/lib/portal/admin/onboarding-actions'
import type { ActionResult } from '../controls'
import { InfoTip } from '../ui'
import { BUTTON } from '../styles'

const HELP = {
  what: 'Whether this contractor’s discounts that need Qualified apply before they finish getting started.',
  points: [
    'Contractors who already got a discount when Pricing ticked it in Needs Qualified keep it automatically.',
    'Keep their discounts: their discounts apply on their next quote. They still see the getting-started steps.',
    'Stop keeping them: those discounts wait until they finish getting started (or you mark them Qualified).',
  ],
}

/** Keep a contractor's discounts while they get started, or stop (setDiscountsKept). */
export function KeptDiscountsControl({ contractorId, name, kept }: { contractorId: string; name: string; kept: boolean }) {
  const [pending, start] = useTransition()
  const [result, setResult] = useState<ActionResult | null>(null)

  function run(next: boolean) {
    if (!next && !window.confirm(`Stop keeping ${name}’s discounts? Their discounts that need Qualified stop on their next quote, until they finish getting started.`)) return
    setResult(null)
    start(async () => setResult(await setDiscountsKept(contractorId, next)))
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {kept ? (
        <button type="button" disabled={pending} onClick={() => run(false)} className={BUTTON.default}>
          {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Undo2 className="h-3.5 w-3.5" />} Stop keeping their discounts
        </button>
      ) : (
        <button type="button" disabled={pending} onClick={() => run(true)} className={BUTTON.default}>
          {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <BadgePercent className="h-3.5 w-3.5" />} Keep their discounts
        </button>
      )}
      <InfoTip label="Keep their discounts" help={HELP} size="xs" />
      {result && <span className={twMerge('text-[11.5px]', result.ok ? 'text-adm-green' : 'text-adm-red')}>{result.ok ? (result.message ?? 'Done') : result.error}</span>}
    </div>
  )
}
