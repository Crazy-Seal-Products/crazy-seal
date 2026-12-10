'use client'

import { useTransition } from 'react'
import { Loader2, PhoneOutgoing } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { markLeadCalled } from '@/lib/portal/admin/lead-actions'
import { BUTTON } from '../styles'
import { showLeadToast } from './LeadToaster'

/**
 * "Called them", on a lead whose buyer asked for a call: you called them
 * back, so it stops showing "Wants a call", without moving it to another
 * stage. Saved in the lead's history.
 */
export function CalledButton({ leadId, leadName, compact = false }: { leadId: string; leadName: string; compact?: boolean }) {
  const [pending, start] = useTransition()
  return (
    <button
      type="button"
      disabled={pending}
      aria-label={`Called ${leadName} back`}
      title="You called them back: this stops showing “Wants a call”."
      onClick={() =>
        start(async () => {
          const r = await markLeadCalled(leadId)
          showLeadToast(r.ok ? { tone: 'ok', text: `${leadName}: ${r.message ?? 'Saved'}.` } : { tone: 'error', text: r.error })
        })
      }
      className={twMerge(BUTTON.default, compact && 'h-6 px-1.5 text-[11px]')}
    >
      {pending ? <Loader2 className="h-3 w-3 animate-spin" /> : <PhoneOutgoing aria-hidden="true" className="h-3 w-3" />}
      Called them
    </button>
  )
}
