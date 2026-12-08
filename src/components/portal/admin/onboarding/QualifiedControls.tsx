'use client'

import { useState, useTransition } from 'react'
import { BadgeCheck, Loader2, Undo2 } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { setContractorQualified } from '@/lib/portal/admin/onboarding-actions'
import type { ActionResult } from '../controls'
import { BUTTON, inputCls } from '../styles'

/**
 * Mark a contractor Qualified by hand, or take it away, with an optional
 * reason that goes in their Activity and the Pricing change log.
 */
export function QualifiedControls({ contractorId, name, qualified }: { contractorId: string; name: string; qualified: boolean }) {
  const [note, setNote] = useState('')
  const [pending, start] = useTransition()
  const [result, setResult] = useState<ActionResult | null>(null)

  function run(next: boolean) {
    if (!next && !window.confirm(`Take away ${name}’s Qualified? Any discounts that need Qualified stop on their next quote, and they start getting started again from step 1.`)) return
    setResult(null)
    start(async () => {
      const r = await setContractorQualified(contractorId, next, note)
      setResult(r)
      if (r.ok) setNote('')
    })
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <input
        className={twMerge(inputCls, 'w-56 max-w-full')}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        maxLength={300}
        placeholder="Why (optional)"
        aria-label="Why (optional)"
      />
      {qualified ? (
        <button type="button" disabled={pending} onClick={() => run(false)} className={BUTTON.danger}>
          {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Undo2 className="h-3.5 w-3.5" />} Take away Qualified
        </button>
      ) : (
        <button type="button" disabled={pending} onClick={() => run(true)} className={BUTTON.gold}>
          {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <BadgeCheck className="h-3.5 w-3.5" />} Mark Qualified
        </button>
      )}
      {result && <span className={twMerge('text-[11.5px]', result.ok ? 'text-adm-green' : 'text-adm-red')}>{result.ok ? (result.message ?? 'Done') : result.error}</span>}
    </div>
  )
}
