'use client'

import Link from 'next/link'
import { MessageCircle } from 'lucide-react'
import { Panel, PanelTitle, ViewHeader, portalButton, type Help } from '@/components/portal/ui'
import { REBATE_MILESTONES, type ProStatus } from '@/lib/pro/config'
import { StatusPills } from '@/components/contractor/dashboard/AccountSummary'

const STEPS = `${REBATE_MILESTONES.slice(0, -1).join(', ')} and ${REBATE_MILESTONES[REBATE_MILESTONES.length - 1]}`

const PAGE_HELP: Help = {
  what: 'Your status with Crazy Seal, how close you are to a rebate, and where to ask a question.',
  points: [
    'The tags at the top of this page are your status; “How status works” says how you get each one.',
    'Rebates aren’t paid by themselves yet: when you reach a step, talk to Crazy Seal about one.',
    'Orders here are your Crazy Seal orders under the email you sign in with.',
  ],
}

const METER_HELP: Help = {
  what: 'Counts every Crazy Seal order ever placed under the email you sign in with.',
  points: [
    `The rebate steps are at ${STEPS} orders.`,
    'Every order counts, whatever you bought.',
    'This is your own count. The discount levels on the Price list count your whole company’s orders, so the two numbers can be different.',
  ],
}

const STATUS_HELP = 'The tags at the top of this page, and how you get each one. You can have more than one. Member shows only when you have no other tag.'

// No Crazy Seal phone or email in the portal (the user, 2026-12-14): a contractor's Crazy Seal rep gives them their own contact.
const CONTACT_HELP = 'Crazy Curtis answers questions about your orders, rebates and the portal, and sends anything he can’t answer to the Crazy Seal team. Their answers come by email. Your Crazy Seal rep gives you their own contact.'

/** Status pills and how they're earned, the rebate meter, and what every Pro gets (Pro Hub's Perks page). */
export function RewardsView({
  statuses,
  rebate,
  orderCount,
  memberOnly,
}: {
  statuses: ProStatus[]
  rebate: { current: number; next: number; remaining: number } | null
  orderCount: number
  memberOnly: boolean
}) {
  const pct = rebate?.next ? Math.min(100, Math.round((rebate.current / rebate.next) * 100)) : 100
  return (
    <div>
      <ViewHeader
        kicker="Rewards"
        title="Perks & status"
        description="Why spending stays with Crazy Seal. Rebates are a conversation today; the meter tracks toward the next one."
        help={PAGE_HELP}
        helpLabel="Rewards"
      >
        <StatusPills statuses={statuses} />
      </ViewHeader>

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel>
          <PanelTitle help={METER_HELP}>Your rebate meter</PanelTitle>
          {rebate && rebate.remaining > 0 ? (
            <>
              <p className="text-sm text-white/80">
                {rebate.remaining} more {rebate.remaining === 1 ? 'order' : 'orders'} on your account until your next rebate conversation
              </p>
              <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-white/10">
                <div className="h-full rounded-full bg-gradient-to-r from-secondary to-highlight" style={{ width: `${pct}%` }} />
              </div>
              <p className="mt-2 text-xs text-white/45">
                {rebate.current} / {rebate.next} lifetime orders on your account
              </p>
            </>
          ) : rebate ? (
            <p className="text-sm text-white/70">
              {orderCount} lifetime orders on your account. You’ve passed every milestone; talk to your Crazy Seal person about rebates.
            </p>
          ) : (
            <p className="text-sm text-white/70">No orders to count: this account has no email to look them up by.</p>
          )}
        </Panel>

        <Panel>
          <PanelTitle help={STATUS_HELP}>How status works</PanelTitle>
          <ul className="space-y-2 text-sm text-white/75">
            <li>
              <strong className="text-white">Member</strong>: anyone with an account. Orders and certificates.
            </li>
            <li>
              <strong className="text-white">Pro</strong>: tagged a dealer in Crazy Seal’s store, or staff made you Pro.
            </li>
            <li>
              <strong className="text-white">Commercial</strong>: fleet, shop or facility accounts.
            </li>
            <li>
              <strong className="text-white">High Volume</strong>: five or more orders, automatically.
            </li>
          </ul>
        </Panel>

        <Panel>
          <PanelTitle>What you already get</PanelTitle>
          <ul className="list-disc space-y-1.5 pl-5 text-sm text-white/75">
            <li>No franchise fees and no inventory sitting in the shop</li>
            <li>Fast, free on-demand shipping</li>
            <li>50-year warranty on kits and products</li>
            <li>File warranties for the owner from your order list</li>
          </ul>
        </Panel>

        <Panel>
          <PanelTitle help={CONTACT_HELP}>Questions?</PanelTitle>
          <p className="text-sm text-white/75">Questions on a job, a rebate, or a custom kit? Ask Crazy Curtis, or have him send it to the Crazy Seal team.</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Link href="/portal/support/" className={portalButton}>
              <MessageCircle className="h-4 w-4" /> Ask Crazy Curtis
            </Link>
          </div>
        </Panel>
      </div>

      {memberOnly && (
        <Link href="/professionals/#start-a-conversation" className="mt-5 block rounded-3xl border border-white/10 bg-white/[0.035] p-5 hover:border-highlight/40">
          <p className="font-bold">Not a Pro yet?</p>
          <p className="mt-1 text-sm text-white/60">Tell us about your shop and we’ll set you up.</p>
        </Link>
      )}
    </div>
  )
}
