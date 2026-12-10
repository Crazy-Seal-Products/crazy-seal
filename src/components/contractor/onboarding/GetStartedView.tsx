import Link from 'next/link'
import { ArrowRight, BadgePercent, Check, Eye, Lock, RotateCcw } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { InfoTip, Panel, PanelTitle, ViewHeader, type Help } from '@/components/portal/ui'
import { portalButton, portalGhostButton } from '@/components/portal/portal-styles'
import { lockedPhrase } from '@/lib/onboarding/gate'
import type { OnboardingView } from '@/lib/onboarding/view'
import { FinishButton } from './FinishButton'
import { IntroVideo } from './IntroVideo'
import { QualifiedBadge, qualifiedDate } from './QualifiedBadge'

const PAGE_HELP: Help = {
  what: 'A few short steps that show you how to use this portal: the welcome video, your marketing, your customer page, then a quote, an order and a warranty.',
  points: [
    'Take the steps in order. Each button opens the real screen in practice mode.',
    'Practice is pretend: no real quote, order, warranty, email or charge. Nothing goes to your customers.',
    'Anyone on your team can do a step their role allows, and it counts for the whole company.',
    'When every step is done, your company is a Qualified Crazy Seal contractor.',
  ],
}

const STEPS_HELP: Help = {
  what: 'Every step, in order. A tick means it’s done, with who did it and when.',
  points: ['The next step has a Start button.', 'You can practice a finished step again any time; it stays done.'],
}

const KEPT_HELP: Help = {
  what: 'Your company keeps its contractor discounts while you get started.',
  points: ['Your quotes get your discounts as before.', 'The steps are still for you: they show you how everything in the portal works, and finishing them makes your company Qualified.'],
}

const LOCKED_HELP: Help = {
  what: 'Some of your contractor discounts wait until your company is Qualified.',
  points: ['Your quotes leave them out until then. The sale that everyone gets still applies.', 'They switch on by themselves the moment you finish the last step.'],
}

/** Getting started (/portal/get-started/): the welcome video, every step with one clear next one, and Qualified. */
export function GetStartedView({ view, contractorName }: { view: OnboardingView; contractorName: string }) {
  const header = (
    <ViewHeader
      kicker="Get started"
      title="Become a Qualified Crazy Seal contractor"
      description={`About 15 minutes. Learn the portal by doing each thing once, for practice. When you’re done, ${contractorName} is Qualified.`}
      help={PAGE_HELP}
      helpLabel="Get started"
    />
  )
  if (!view.available) {
    return (
      <>
        {header}
        <Panel>
          <p className="text-sm text-[var(--p-muted)]">Getting started isn’t switched on yet. Check back soon, or ask Crazy Seal in Support.</p>
        </Panel>
      </>
    )
  }

  const listed = view.steps.filter((s) => s.status !== 'optional' && s.key !== 'video')
  const video = view.steps.find((s) => s.key === 'video')
  const offset = view.video ? 1 : 0

  return (
    <>
      {header}
      <div className="grid gap-5">
        {view.viewAs && (
          <p className="flex items-start gap-2 rounded-2xl bg-white/[0.04] px-4 py-3 text-sm text-[var(--p-muted)] ring-1 ring-white/[0.07]">
            <Eye className="mt-0.5 h-4 w-4 shrink-0" /> You’re viewing as this contractor. You can open every practice screen to show them how, but steps only count when they do them. To mark them Qualified, use Qualified on their admin page.
          </p>
        )}

        {view.qualifiedAt ? (
          <Panel>
            <div className="flex flex-col items-start gap-2 sm:flex-row sm:items-center sm:gap-3">
              <QualifiedBadge at={view.qualifiedAt} className="shrink-0" />
              <p className="min-w-0 text-sm text-[var(--p-muted)]">
                {view.qualifiedByStaff ? 'Crazy Seal marked your company Qualified' : 'Your company finished getting started'} on {qualifiedDate(view.qualifiedAt)}.{' '}
                {view.gatesDiscounts ? 'Your contractor discounts apply to every quote you price from now on. A quote saved before then shows Refresh my price when refreshing lowers it.' : 'Your contractor discounts apply to every quote you price.'} Practice any step
                again whenever you like.
              </p>
            </div>
          </Panel>
        ) : view.discountsKept ? (
          <p className="flex flex-wrap items-center gap-2 rounded-2xl bg-[color-mix(in_oklab,var(--p-primary)_10%,transparent)] px-4 py-3 text-sm text-[var(--p-ink)] ring-1 ring-[color-mix(in_oklab,var(--p-primary)_28%,transparent)]">
            <BadgePercent className="h-4 w-4 shrink-0 text-[var(--p-primary)]" />
            <span className="min-w-0 flex-1">Your contractor discounts already apply. The steps below still show you how everything works.</span>
            <InfoTip label="Your discounts" help={KEPT_HELP} size="xs" className="-my-1.5" />
          </p>
        ) : (
          view.locked.length > 0 && (
            <p className="flex flex-wrap items-center gap-2 rounded-2xl bg-[color-mix(in_oklab,var(--p-accent)_10%,transparent)] px-4 py-3 text-sm text-[var(--p-ink)] ring-1 ring-[color-mix(in_oklab,var(--p-accent)_28%,transparent)]">
              <Lock className="h-4 w-4 shrink-0 text-[var(--p-accent)]" />
              <span className="min-w-0 flex-1">Finish every step to unlock {lockedPhrase(view.locked)}.</span>
              <InfoTip label="Locked discounts" help={LOCKED_HELP} size="xs" className="-my-1.5" />
            </p>
          )
        )}

        <div id="welcome-video" className="scroll-mt-24">
          <IntroVideo video={view.video} step={view.video && video ? { done: video.status === 'done', canMark: video.canDo, viewAs: view.viewAs } : null} />
        </div>

        <Panel>
          <PanelTitle help={STEPS_HELP} helpLabel="The steps">
            The steps{' '}
            <span className="text-sm font-medium text-[var(--p-muted)]">
              · {view.progress.done} of {view.progress.total} done
            </span>
          </PanelTitle>
          <ol className="grid gap-3">
            {listed.map((s, i) => {
              const n = i + 1 + offset
              const next = s.status === 'next'
              return (
                <li
                  key={s.key}
                  className={twMerge(
                    'flex flex-col gap-3 rounded-2xl border p-4 sm:flex-row sm:items-center',
                    next ? 'border-[var(--p-primary)] bg-[color-mix(in_oklab,var(--p-primary)_10%,transparent)]' : 'border-[var(--p-line)] bg-white/[0.03]',
                    s.status === 'later' && 'opacity-70',
                  )}
                >
                  <span
                    className={twMerge(
                      'grid h-9 w-9 shrink-0 place-items-center rounded-full text-sm font-bold tabular-nums',
                      s.status === 'done' ? 'bg-emerald-400/20 text-emerald-300' : next ? 'bg-[var(--p-primary)] bg-[image:var(--p-primary-grad)] text-[var(--p-primary-ink)]' : 'bg-white/[0.06] text-[var(--p-muted)]',
                    )}
                    aria-hidden="true"
                  >
                    {s.status === 'done' ? <Check className="h-4 w-4" /> : n}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-x-1 font-semibold text-[var(--p-ink)]">
                      <span className="sr-only">Step {n}: </span>
                      {s.title}
                      <InfoTip label={s.title} help={{ what: s.what, points: [`Done when: ${s.doneHint}`, `About ${s.minutes} minute${s.minutes === 1 ? '' : 's'}.`] }} size="xs" className="-my-1.5" />
                    </p>
                    <p className="mt-0.5 text-sm text-[var(--p-muted)]">
                      {s.status === 'done' ? `Done ${s.doneAt ? qualifiedDate(s.doneAt) : ''}${s.doneBy ? ` by ${s.doneBy}` : ''}` : s.what}
                    </p>
                    {next && !s.canDo && !view.viewAs && <p className="mt-1 text-xs text-[var(--p-muted)]">Your role can’t do this step. Ask your company’s owner or an admin to do it.</p>}
                  </div>
                  <div className="flex shrink-0 gap-2">
                    {next && s.canDo && (
                      <Link href={s.href} className={portalButton}>
                        Start <ArrowRight className="h-4 w-4" />
                      </Link>
                    )}
                    {s.status === 'done' && s.canDo && (
                      <Link href={s.href} className={portalGhostButton}>
                        <RotateCcw className="h-4 w-4" /> Practice again
                      </Link>
                    )}
                    {s.status === 'later' && <span className="text-xs text-[var(--p-muted)]">After the step above</span>}
                  </div>
                </li>
              )
            })}
          </ol>
          {!view.qualifiedAt && view.next === null && !view.viewAs && (
            <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-[var(--p-line)] pt-4 text-sm text-[var(--p-muted)]">
              Every step is done. <FinishButton />
            </div>
          )}
        </Panel>
      </div>
    </>
  )
}
