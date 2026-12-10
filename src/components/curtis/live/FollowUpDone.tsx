'use client'

import { useState, useTransition } from 'react'
import { Check, Loader2 } from 'lucide-react'
import { finishFollowUpAction } from '@/lib/notes/actions'
import { BUTTON } from '@/components/portal/admin/styles'

/** The Done button on a Dashboard follow-up. */
export function FollowUpDone({ id }: { id: string }) {
  const [pending, start] = useTransition()
  const [error, setError] = useState<string | null>(null)
  return (
    <span className="inline-flex items-center gap-2">
      {error && <span className="text-[11.5px] text-adm-red">{error}</span>}
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          start(async () => {
            setError(null)
            const r = await finishFollowUpAction(id)
            if (!r.ok) setError(r.error)
          })
        }
        className={BUTTON.default}
        aria-label="Mark this follow-up done"
      >
        {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />} Done
      </button>
    </span>
  )
}
