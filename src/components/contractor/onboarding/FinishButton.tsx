'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { BadgeCheck, Loader2 } from 'lucide-react'
import { portalButton } from '@/components/portal/portal-styles'
import { finishOnboarding } from '@/lib/onboarding/actions'

/** Every step is done but Qualified didn't save: finish it (finishOnboarding), then on to their portal. */
export function FinishButton() {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [error, setError] = useState<string | null>(null)
  return (
    <span className="inline-flex flex-wrap items-center gap-3">
      <button
        type="button"
        disabled={pending}
        className={portalButton}
        onClick={() =>
          start(async () => {
            setError(null)
            const r = await finishOnboarding()
            if (!r.ok) return setError(r.error)
            if (r.next) router.push(r.next)
            else router.refresh()
          })
        }
      >
        {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <BadgeCheck className="h-4 w-4" />} Finish getting started
      </button>
      {error && (
        <span role="alert" className="text-sm text-red-300">
          {error}
        </span>
      )}
    </span>
  )
}
