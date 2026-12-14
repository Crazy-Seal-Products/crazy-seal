'use client'

import { useOptimistic, useTransition } from 'react'
import { Hand, Loader2, Undo2 } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { assignLead, claimLead, releaseLead } from '@/lib/portal/admin/lead-actions'
import type { OwnerRef } from '@/lib/portal/admin/lead-stages'
import type { ActionResult } from '../controls'
import { BUTTON } from '../styles'
import { showLeadToast } from './LeadToaster'
import { OwnerBadge } from './OwnerBadge'

/** What the signed-in admin can do with owners (from leadPermissions on the server). */
export interface OwnerPerms {
  ready: boolean
  myStaffId: string | null
  canClaim: boolean
  canAssign: boolean
}

/**
 * A lead's owner, and what the signed-in admin can do about it:
 *   - a Sales rep: Claim an unclaimed lead, Release their own; someone else's
 *     shows whose it is;
 *   - an Admin or Developer: a menu of the active Sales reps (and Unclaimed);
 *   - anyone else: whose it is.
 * The server checks all of it again. When it says no (another rep claimed it
 * a moment ago), the page comes back showing who has it, and the message
 * shows at the bottom of the page (LeadToaster, which the page mounts).
 */
export function LeadOwnerControl({
  leadId,
  leadName,
  owner,
  perms,
  reps,
  compact = false,
  closed = false,
  className,
}: {
  leadId: string
  leadName: string
  owner: OwnerRef | null
  perms: OwnerPerms
  reps: OwnerRef[]
  /** Tighter, for table rows and cards. */
  compact?: boolean
  /** The lead is Won, Lost, Closed or Spam: nothing to claim. */
  closed?: boolean
  className?: string
}) {
  const [pending, start] = useTransition()
  const mine = Boolean(owner && owner.id === perms.myStaffId)
  // The admin's menu shows the new pick while it saves, instead of snapping back to the old owner.
  const [picked, setPicked] = useOptimistic(owner?.id ?? '')

  // The answer goes to the page's message at the bottom (LeadToaster), not next to this control:
  // when somebody else moved first, the page comes back as it is now (the action re-renders it),
  // and this control may change or leave the view with it.
  const run = (action: () => Promise<ActionResult>) => {
    start(async () => {
      const r = await action()
      showLeadToast(r.ok ? { tone: 'ok', text: `${leadName}: ${r.message ?? 'Saved'}.` } : { tone: 'error', text: r.error })
    })
  }

  if (!perms.ready) return <span className={twMerge('text-[12px] text-adm-faint', className)}>—</span>

  if (perms.canAssign) {
    const value = picked
    // An owner who is no longer an active rep still shows, so the menu says who has it now.
    const options = owner && !reps.some((r) => r.id === owner.id) ? [...reps, owner] : reps
    return (
      <span className={twMerge('inline-flex flex-wrap items-center gap-1.5', className)}>
        <select
          aria-label={`Rep for ${leadName}`}
          value={value}
          disabled={pending}
          onChange={(e) => {
            const to = e.target.value || null
            if (to === (owner?.id ?? null)) return
            start(async () => {
              setPicked(to ?? '')
              const r = await assignLead(leadId, to, owner?.id ?? null)
              showLeadToast(r.ok ? { tone: 'ok', text: `${leadName}: ${r.message ?? 'Saved'}.` } : { tone: 'error', text: r.error })
            })
          }}
          className={twMerge(
            'h-8 rounded-md border border-adm-line bg-adm-input px-1.5 text-base text-adm-ink focus:border-adm-blue-bright focus:outline-none focus:ring-2 focus:ring-adm-blue-bright/25 disabled:opacity-60 sm:h-7 sm:text-[12px]',
            compact ? 'w-[6.5rem] @lg:w-[7.5rem]' : 'max-w-[11rem]',
            !owner && 'text-adm-muted',
          )}
        >
          <option value="">Unclaimed</option>
          {options.map((r) => (
            <option key={r.id} value={r.id} disabled={!r.active}>
              {r.name}
              {r.id === perms.myStaffId ? ' (you)' : ''}
              {!r.active ? ' (not an active rep)' : ''}
            </option>
          ))}
        </select>
        {pending && <Loader2 aria-label="Saving" className="h-3.5 w-3.5 animate-spin text-adm-muted" />}
      </span>
    )
  }

  if (perms.canClaim && !owner && !closed) {
    return (
      <span className={twMerge('inline-flex flex-wrap items-center gap-1.5', className)}>
        <button type="button" disabled={pending} onClick={() => run(() => claimLead(leadId))} className={twMerge(BUTTON.gold, compact && 'h-7 px-2.5')} aria-label={`Claim ${leadName}`}>
          {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Hand className="h-3.5 w-3.5" />}
          Claim
        </button>
      </span>
    )
  }

  if (perms.canClaim && mine) {
    return (
      <span className={twMerge('inline-flex flex-wrap items-center gap-1.5', className)}>
        <OwnerBadge owner={owner} you />
        <button
          type="button"
          disabled={pending}
          onClick={() => {
            if (!window.confirm(`Release ${leadName}? It goes back to Unclaimed, so another rep can take it.`)) return
            run(() => releaseLead(leadId))
          }}
          className={twMerge(BUTTON.default, 'h-7 px-2')}
          aria-label={`Release ${leadName}`}
        >
          {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Undo2 className="h-3.5 w-3.5" />}
          Release
        </button>
      </span>
    )
  }

  return (
    <span className={twMerge('inline-flex flex-wrap items-center gap-1.5', className)}>
      <OwnerBadge owner={owner} you={mine} />
    </span>
  )
}
