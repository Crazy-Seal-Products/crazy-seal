'use client'

import { useState, useTransition } from 'react'
import { Users } from 'lucide-react'
import { acceptInvitation, declineInvitation } from '@/lib/contractor/invitation-actions'
import { portalButton, portalGhostButton } from '@/components/portal/portal-styles'
import { InfoTip } from '@/components/contractor/InfoTip'

/** "You're invited to join …": joining a team always takes the person's own yes. */
export function InvitationBanner({
  contractorName,
  roleLabel,
  accessSummary,
}: {
  contractorName: string
  roleLabel: string
  /** A Team member's switches in words ("Build and save quotes, Warranties"), or null for other roles. */
  accessSummary?: string | null
}) {
  const [pending, start] = useTransition()
  const [message, setMessage] = useState<string | null>(null)
  if (message === 'declined') return null
  return (
    <div className="flex flex-col gap-4 rounded-3xl border border-white/[0.08] bg-[var(--p-raised)] p-5 md:flex-row md:items-center">
      <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-[var(--p-primary)] text-[var(--p-primary-ink)]">
        <Users className="h-5 w-5" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-1 font-semibold">
          <span className="min-w-0">You’re invited to join {contractorName}</span>
          <InfoTip
            label="This invite"
            className="-my-1.5"
            help={{
              what: `${contractorName} asked you to join their team in this portal.`,
              points: [
                `Accept: you join as ${roleLabel}. You then work in their portal, and they see the work you do there.`,
                ...(accessSummary ? [`What they gave you: ${accessSummary}. Their owner can change it later.`] : []),
                'Your own Crazy Seal orders and warranties stay yours either way.',
                'Decline: the invite goes away and nothing else changes. They will see that you said no.',
              ],
            }}
          />
        </p>
        <p className="mt-0.5 text-sm text-[var(--p-muted)]">
          {accessSummary
            ? `As ${roleLabel}: ${accessSummary}. Your own orders and warranties stay yours.`
            : `As ${roleLabel}. Accept to work their projects, quotes and orders in this portal. Your own orders and warranties stay yours.`}
        </p>
        {message && message !== 'declined' && <p className="mt-2 text-sm text-red-300">{message}</p>}
      </div>
      <div className="flex gap-2">
        <button
          type="button"
          disabled={pending}
          className={portalButton}
          onClick={() =>
            start(async () => {
              const r = await acceptInvitation()
              if (r && !r.ok) setMessage(r.error)
            })
          }
        >
          Accept
        </button>
        <button
          type="button"
          disabled={pending}
          className={portalGhostButton}
          onClick={() =>
            start(async () => {
              const r = await declineInvitation()
              setMessage(r.ok ? 'declined' : r.error)
            })
          }
        >
          Decline
        </button>
      </div>
    </div>
  )
}
