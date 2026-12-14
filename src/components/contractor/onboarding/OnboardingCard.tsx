import Link from 'next/link'
import { ArrowRight, BadgePercent, Check, Eye, ListChecks, Lock } from 'lucide-react'
import { InfoTip, Panel, ProgressBar, type Help } from '@/components/portal/ui'
import { portalButton, portalGhostButton } from '@/components/portal/portal-styles'
import { lockedPhrase } from '@/lib/onboarding/gate'
import { GET_STARTED } from '@/lib/onboarding/steps'
import type { OnboardingView } from '@/lib/onboarding/view'
import { FinishButton } from './FinishButton'
import { QualifiedBadge } from './QualifiedBadge'

const HELP: Help = {
  what: 'Four short steps that show you how to use this portal. Finish them and your company is a Qualified Crazy Seal contractor.',
  points: [
    'One step at a time: the button opens the screen you use for real, in practice mode.',
    'Practice is pretend: no real quote, order, warranty or email is made, and nothing is charged.',
    'Anyone on your team can do a step their access allows. Your company’s progress is saved.',
    'It takes about 10 minutes in all.',
  ],
}

function qualifiedHelp(gatesDiscounts: boolean): Help {
  return {
    what: 'Your company finished getting started, so it’s a Qualified Crazy Seal contractor.',
    points: [
      'Your contractor discounts apply to every quote you price, automatically.',
      ...(gatesDiscounts ? ['A quote you saved before you were Qualified keeps its price. If refreshing lowers it, the quote shows Refresh my price.'] : []),
      'Practice again opens Get started, any time.',
    ],
  }
}

/**
 * The dashboard's getting-started card: one clear next step at a time, with
 * the button straight into it; once Qualified, a small badge. Nothing before
 * 065 is applied. Inline on the page, never a pop-up, so it never covers the
 * tour or anything else.
 */
export function OnboardingCard({ view }: { view: OnboardingView }) {
  if (!view.available) return null

  // Marked Qualified by staff with steps left: the badge, and still the next step (everyone gets started).
  if (view.qualifiedAt && !(view.qualifiedByStaff && view.next)) {
    return (
      // Stacked on a phone, side by side from sm.
      <div className="flex flex-col items-start gap-2 rounded-2xl border border-[var(--p-line)] bg-white/[0.03] px-4 py-3 sm:flex-row sm:items-center sm:gap-3">
        <QualifiedBadge at={view.qualifiedAt} className="shrink-0" />
        <span className="min-w-0 text-sm text-[var(--p-muted)]">
          Qualified Crazy Seal contractor: your contractor discounts apply to the quotes you price.
          <span className="whitespace-nowrap">
            {'\u2060'}
            <InfoTip label="Qualified" help={qualifiedHelp(view.gatesDiscounts)} size="xs" className="-my-1.5 ml-0.5 align-middle" />
          </span>
        </span>
        <Link href={GET_STARTED} className="shrink-0 text-sm font-semibold text-[var(--p-accent)] hover:underline sm:ml-auto">
          Practice again
        </Link>
      </div>
    )
  }

  const step = view.steps.find((s) => s.key === view.next) ?? null
  const pct = view.progress.total ? Math.round((view.progress.done / view.progress.total) * 100) : 0

  return (
    <Panel className="overflow-hidden">
      <div aria-hidden="true" className="pointer-events-none absolute -right-20 -top-24 h-64 w-64 rounded-full bg-[var(--p-primary)] opacity-20 blur-3xl" />
      <div className="relative grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] lg:items-center">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-[0.25em] text-[var(--p-kicker,#F9EA1C)]">Get started</p>
          <h2 className="mt-1.5 text-xl font-bold text-[var(--p-ink)] md:text-2xl">
            Become a Qualified Crazy Seal{' '}
            {/* The "?" stays with the last word when the title wraps. */}
            <span className="whitespace-nowrap">
              contractor
              <InfoTip label="Get started" help={HELP} className="-my-1 ml-1 align-middle" />
            </span>
          </h2>
          <p className="mt-2 text-sm text-[var(--p-muted)]">
            {view.progress.done} of {view.progress.total} steps done
            {view.progress.minutesLeft ? ` · about ${view.progress.minutesLeft} minutes left` : ''}
          </p>
          <ProgressBar pct={pct} className="mt-3 h-2" />
          {view.locked.length > 0 && (
            <p className="mt-3 flex items-start gap-2 text-sm text-[var(--p-ink)]">
              <Lock className="mt-0.5 h-4 w-4 shrink-0 text-[var(--p-accent)]" />
              <span>Finish to unlock {lockedPhrase(view.locked)}.</span>
            </p>
          )}
          {view.qualifiedAt && (
            <div className="mt-3 flex flex-col items-start gap-1.5 text-sm text-[var(--p-ink)]">
              <QualifiedBadge at={view.qualifiedAt} />
              <span>Crazy Seal marked your company Qualified, so your contractor discounts apply. These steps still show you how everything works.</span>
            </div>
          )}
          {view.discountsKept && (
            <p className="mt-3 flex items-start gap-2 text-sm text-[var(--p-ink)]">
              <BadgePercent className="mt-0.5 h-4 w-4 shrink-0 text-[var(--p-primary)]" />
              <span>Your contractor discounts already apply. These steps still show you how everything works.</span>
            </p>
          )}
        </div>

        {step ? (
          <div className="min-w-0 rounded-2xl border border-[var(--p-line)] bg-white/[0.04] p-4">
            <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-[var(--p-muted)]">
              Next step · {view.steps.findIndex((s) => s.key === step.key) + 1} of {view.progress.total}
            </p>
            <p className="mt-1 text-lg font-bold text-[var(--p-ink)]">{step.title}</p>
            <p className="mt-1 text-sm text-[var(--p-muted)]">{step.what}</p>
            {view.viewAs && (
              <p className="mt-3 flex items-start gap-2 rounded-xl bg-white/[0.04] px-3 py-2 text-xs text-[var(--p-muted)] ring-1 ring-white/[0.06]">
                <Eye className="mt-0.5 h-3.5 w-3.5 shrink-0" /> You’re viewing as this contractor. You can open the practice screens, but steps only count when they do them.
              </p>
            )}
            {!step.canDo && !view.viewAs && (
              <p className="mt-3 rounded-xl bg-white/[0.04] px-3 py-2 text-xs text-[var(--p-muted)] ring-1 ring-white/[0.06]">
                Your access can’t do this step. Ask {step.whoCan.length ? step.whoCan.join(' or ') : 'your company’s owner or an admin'} to do it; it counts for everyone.
              </p>
            )}
            <div className="mt-4 flex flex-wrap gap-2">
              {step.canDo && (
                <Link href={step.href} className={portalButton}>
                  Start <ArrowRight className="h-4 w-4" />
                </Link>
              )}
              <Link href={GET_STARTED} className={portalGhostButton}>
                <ListChecks className="h-4 w-4" /> All steps
              </Link>
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-start gap-3 text-sm text-[var(--p-muted)]">
            <span className="flex items-center gap-2">
              <Check className="h-4 w-4 text-emerald-300" /> Every step is done.
            </span>
            {!view.viewAs && <FinishButton />}
          </div>
        )}
      </div>
    </Panel>
  )
}
