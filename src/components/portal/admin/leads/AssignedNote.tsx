'use client'

import { startTransition, useEffect, useRef, useState } from 'react'
import { markLeadSeen } from '@/lib/portal/admin/lead-actions'

/**
 * The note on a lead someone assigned to you. Opening the lead clears its
 * "new for you" notice (and the number on Leads in the sidebar), but the note
 * stays on screen until you leave the page: the page reloads its data when
 * the notice is cleared, and the note shouldn't vanish while you read it.
 */
export function AssignedNote({ leadId, notice, text }: { leadId: string; notice: boolean; text: string }) {
  const [shown] = useState(notice)
  const done = useRef(false)
  useEffect(() => {
    if (!notice || done.current) return
    done.current = true
    startTransition(async () => {
      await markLeadSeen(leadId)
    })
  }, [leadId, notice])
  if (!shown) return null
  return (
    <p role="status" className="mb-2 rounded-md bg-adm-blue-bright/10 px-3 py-2 text-[12.5px] text-adm-ink ring-1 ring-inset ring-adm-blue-bright/30">
      {text}
    </p>
  )
}
