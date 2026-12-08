import React from 'react'
import { STATUS_FOR_FILER, staffTypeLabel, type staffTypeOf, type Urgency } from '@/lib/support/staff-types'
import { Badge } from '@/components/portal/admin/ui'

/** Badges for staff tickets, in the words the person who filed them sees. */

const STATUS_TONE = { new: 'gold', triaged: 'info', in_progress: 'good', waiting: 'warn', resolved: 'neutral', wont_fix: 'neutral' } as const

export function StatusBadge({ status }: { status: string }) {
  return <Badge tone={STATUS_TONE[status as keyof typeof STATUS_TONE] ?? 'neutral'}>{STATUS_FOR_FILER[status]?.label ?? status}</Badge>
}

export function TypeBadge({ type }: { type: ReturnType<typeof staffTypeOf> }) {
  return (
    <Badge tone={type === 'bug' ? 'bad' : type === 'feature_request' ? 'good' : 'info'} dot={false}>
      {staffTypeLabel(type)}
    </Badge>
  )
}

export function UrgencyBadge({ urgency }: { urgency: Urgency | null }) {
  if (!urgency) return null
  return urgency === 'urgent' ? <Badge tone="bad">Urgent</Badge> : <Badge tone="neutral">Wishlist</Badge>
}
