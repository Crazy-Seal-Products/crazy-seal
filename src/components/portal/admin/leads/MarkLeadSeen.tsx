'use client'

import { startTransition, useEffect, useRef } from 'react'
import { markLeadSeen } from '@/lib/portal/admin/lead-actions'

/**
 * Opening a lead someone assigned you clears its "new for you" notice (and
 * the number on Leads in the sidebar). Renders nothing.
 */
export function MarkLeadSeen({ leadId }: { leadId: string }) {
  const done = useRef(false)
  useEffect(() => {
    if (done.current) return
    done.current = true
    startTransition(async () => {
      await markLeadSeen(leadId)
    })
  }, [leadId])
  return null
}
