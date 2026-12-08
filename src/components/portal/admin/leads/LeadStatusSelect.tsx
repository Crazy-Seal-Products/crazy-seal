'use client'

import { startTransition } from 'react'
import { setLeadStatus } from '@/lib/portal/admin/lead-actions'
import { isClosedStatus, statusLabel, type LeadStage } from '@/lib/portal/admin/lead-stages'
import { StatusSelect } from '../controls'
import { showLeadToast } from './LeadToaster'

/**
 * A lead's status menu (the list and the lead page). It saves as soon as it
 * changes. A refusal (another rep has the lead now) shows at the bottom of
 * the page, since the row may turn into a plain badge or leave the view when
 * the page comes back; so does a move to a closed stage (Won, Lost, Spam),
 * with Undo, since the list then hides the lead (as the board offers).
 */
export function LeadStatusSelect({ leadId, leadName, value, options, label }: { leadId: string; leadName: string; value: string; options: readonly LeadStage[]; label: string }) {
  return (
    <StatusSelect
      value={value}
      options={options}
      label={label}
      action={async (next) => {
        const before = value
        const r = await setLeadStatus(leadId, next)
        if (!r.ok) showLeadToast({ tone: 'error', text: `${leadName}: ${r.error}` })
        else if (isClosedStatus(next) && !isClosedStatus(before)) {
          showLeadToast({
            tone: 'ok',
            text: `${leadName} moved to ${statusLabel(next)}.`,
            undo: () =>
              startTransition(async () => {
                const back = await setLeadStatus(leadId, before)
                showLeadToast(back.ok ? { tone: 'ok', text: 'Undone.' } : { tone: 'error', text: back.error })
              }),
          })
        }
        return r
      }}
    />
  )
}
