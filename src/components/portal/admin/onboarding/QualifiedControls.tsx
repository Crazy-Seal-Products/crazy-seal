'use client'

import { useState, useTransition } from 'react'
import { BadgeCheck, Loader2, Undo2 } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { setContractorQualified } from '@/lib/portal/admin/onboarding-actions'
import type { ActionResult } from '../controls'
import { InfoTip } from '../ui'
import { BUTTON, inputCls } from '../styles'

/**
 * Mark a contractor Qualified by hand, or take it away, with an optional
 * reason for staff: it goes in the Pricing change log and shows here as the
 * last note. The contractor never sees it (their Activity says only what
 * changed).
 */
export function QualifiedControls({ contractorId, name, qualified, kept = false }: { contractorId: string; name: string; qualified: boolean; kept?: boolean }) {
  const [note, setNote] = useState('')
  const [pending, start] = useTransition()
  const [result, setResult] = useState<ActionResult | null>(null)

  function run(next: boolean) {
    const stop = kept ? 'They keep their discounts.' : 'Any discounts that need Qualified stop on their next quote.'
    if (!next && !window.confirm(`Take away ${name}’s Qualified? ${stop} They start getting started again from step 1.`)) return
    setResult(null)
    start(async () => {
      const r = await setContractorQualified(contractorId, next, note)
      setResult(r)
      if (r.ok) setNote('')
    })
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="inline-flex max-w-full items-center gap-1">
        <input
          className={twMerge(inputCls, 'w-56 max-w-full')}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={300}
          placeholder="Why (optional, staff only)"
          aria-label="Why (optional, staff only)"
        />
        <InfoTip
          label="Why"
          size="xs"
          help={{
            what: 'An optional note for Crazy Seal staff about why you changed Qualified.',
            points: ['It shows here as the last note and in the Pricing change log.', 'The contractor never sees it. Their Activity only says Qualified was marked or taken away.'],
          }}
        />
      </span>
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
