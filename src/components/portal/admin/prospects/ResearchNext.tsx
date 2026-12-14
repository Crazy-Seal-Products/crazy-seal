'use client'

import { useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowRight, Loader2 } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { claimNextProspect } from '@/lib/prospects/actions'
import { flowHref, type NextFilters } from '@/lib/prospects/flow'
import { BUTTON } from '../styles'
import { showLeadToast } from '../leads/LeadToaster'

/**
 * "Research next": opens the best company nobody has checked yet that matches the queue's
 * filters and that no one else has open. It's held for you for 20 minutes.
 */
export function ResearchNext({ filters, skip = [], label = 'Research next', className, quiet = false }: { filters: NextFilters; skip?: number[]; label?: string; className?: string; quiet?: boolean }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const r = await claimNextProspect(filters, skip).catch(() => ({ ok: false as const, error: 'The admin couldn’t be reached. Check your connection and try again.' }))
          if (!r.ok) {
            showLeadToast({ tone: 'error', text: r.error })
            return
          }
          router.push(flowHref(r.id, filters, skip))
        })
      }
      className={twMerge(quiet ? BUTTON.default : BUTTON.gold, className)}
    >
      {label}
      {pending ? <Loader2 aria-hidden className="h-3.5 w-3.5 animate-spin" /> : <ArrowRight aria-hidden className="h-3.5 w-3.5" />}
    </button>
  )
}
