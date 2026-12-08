'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Hand, Loader2, Undo2 } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { assignLead, claimLead, releaseLead } from '@/lib/portal/admin/lead-actions'
import type { OwnerRef } from '@/lib/portal/admin/lead-stages'
import type { ActionResult } from '../controls'
import { BUTTON } from '../styles'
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
 * a moment ago), the message shows here and the page reloads to show who.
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
  const router = useRouter()
  const [pending, start] = useTransition()
  const [result, setResult] = useState<ActionResult | null>(null)
  const mine = Boolean(owner && owner.id === perms.myStaffId)

  const run = (action: () => Promise<ActionResult>) => {
    setResult(null)
    start(async () => {
      const r = await action()
      setResult(r)
      // Somebody else moved first: show the lead as it is now.
      if (!r.ok) router.refresh()
    })
  }

  const feedback = result && (
    <span role={result.ok ? 'status' : 'alert'} className={twMerge('text-[11px] leading-tight', result.ok ? 'text-adm-green' : 'text-adm-red')}>
      {result.ok ? result.message : result.error}
    </span>
  )

  if (!perms.ready) return <span className={twMerge('text-[12px] text-adm-faint', className)}>—</span>

  if (perms.canAssign) {
    const value = owner?.id ?? ''
    // An owner who is no longer an active rep still shows, so the menu says who has it now.
    const options = owner && !reps.some((r) => r.id === owner.id) ? [...reps, owner] : reps
    return (
      <span className={twMerge('inline-flex flex-wrap items-center gap-1.5', className)}>
        <select
          aria-label={`Owner of ${leadName}`}
          value={value}
          disabled={pending}
          onChange={(e) => {
            const to = e.target.value || null
            if (to === (owner?.id ?? null)) return
            run(() => assignLead(leadId, to, owner?.id ?? null))
          }}
          className={twMerge(
            'h-7 max-w-[11rem] rounded-md border border-adm-line bg-adm-input px-1.5 text-[12px] text-adm-ink focus:border-adm-blue-bright focus:outline-none focus:ring-2 focus:ring-adm-blue-bright/25 disabled:opacity-60',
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
        {feedback}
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
        {feedback}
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
        {feedback}
      </span>
    )
  }

  return (
    <span className={twMerge('inline-flex flex-wrap items-center gap-1.5', className)}>
      <OwnerBadge owner={owner} you={mine} />
      {feedback}
    </span>
  )
}
