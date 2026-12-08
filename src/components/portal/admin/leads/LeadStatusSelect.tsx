'use client'

import { setLeadStatus } from '@/lib/portal/admin/lead-actions'
import type { LeadStage } from '@/lib/portal/admin/lead-stages'
import { StatusSelect } from '../controls'
import { showLeadToast } from './LeadToaster'

/**
 * A lead's status menu (the list and the lead page). It saves as soon as it
 * changes; a refusal (another rep has the lead now) also shows at the bottom
 * of the page, since the row may turn into a plain badge or leave the view
 * when the page comes back.
 */
export function LeadStatusSelect({ leadId, leadName, value, options, label }: { leadId: string; leadName: string; value: string; options: readonly LeadStage[]; label: string }) {
  return (
    <StatusSelect
      value={value}
      options={options}
      label={label}
      action={async (next) => {
        const r = await setLeadStatus(leadId, next)
        if (!r.ok) showLeadToast({ tone: 'error', text: `${leadName}: ${r.error}` })
        return r
      }}
    />
  )
}
