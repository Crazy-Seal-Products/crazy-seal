import Link from 'next/link'
import { ArrowRight, BadgePercent, Check, Eye, Lock, PlayCircle, RotateCcw } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { InfoTip, Panel, PanelTitle, ProgressBar, ViewHeader, type Help } from '@/components/portal/ui'
import { portalButton, portalGhostButton } from '@/components/portal/portal-styles'
import { lockedPhrase } from '@/lib/onboarding/gate'
import { GET_STARTED } from '@/lib/onboarding/steps'
import type { OnboardingStepView, OnboardingView } from '@/lib/onboarding/view'
import { FinishButton } from './FinishButton'
import { QualifiedBadge, qualifiedDate } from './QualifiedBadge'

const PAGE_HELP: Help = {
  what: 'Four short practice steps that show you how to use this portal: build a quote, order it, register its warranty, then see your branding.',
  points: [
    'Take the steps in order. Each Start button opens the real screen in practice mode.',
    'Practice is pretend: no real quote, order, warranty, email or charge. Nothing goes to your customers.',
    'Anyone on your team can do a step their access allows, and it counts for the whole company.',
    'A new company’s portal opens when every step is done. Until then you can still use Crazy Curtis and your Account.',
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

/** The welcome page, coming back here after. */
const WELCOME_AGAIN = `/portal/welcome/?next=${encodeURIComponent(GET_STARTED)}`

/** "Chase", "Chase or Olive", "Chase, Olive or Sam". */
function either(names: string[]): string {
  if (names.length < 2) return names[0] ?? ''
  return `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}`
}

/** For a step this person's access can't do: whom to ask. */
function askLine(s: OnboardingStepView): string {
  return s.whoCan.length
    ? `Your access can’t do this step. Ask ${either(s.whoCan)} to do it; it counts for everyone.`
    : 'Your access can’t do this step. Ask your company’s owner or an admin to do it; it counts for everyone.'
}

/** Getting started (/portal/get-started/): the four steps with one clear next one, and Qualified. */
export function GetStartedView({ view, contractorName }: { view: OnboardingView; contractorName: string }) {
  const header = (
    <ViewHeader
      kicker="Get started"
      title="Become a Qualified Crazy Seal contractor"
      description={
        view.held
          ? 'Four short practice steps, about 10 minutes. When they’re done, the rest of your portal opens.'
          : `Four short practice steps, about 10 minutes. Learn the portal by doing each thing once. When you’re done, ${contractorName} is Qualified.`
      }
      help={PAGE_HELP}
      helpLabel="Get started"
    >
      {view.hasVideo && (
        <Link href={WELCOME_AGAIN} className={twMerge(portalGhostButton, 'w-fit')}>
          <PlayCircle className="h-4 w-4" /> Welcome video
        </Link>
      )}
    </ViewHeader>
  )
  if (!view.available) {
    return (
      <>
        {header}
        <Panel>
          <p className="text-sm text-[var(--p-muted)]">Getting started isn’t switched on yet. Check back soon, or ask Crazy Curtis.</p>
        </Panel>
      </>
    )
  }

  const pct = view.progress.total ? Math.round((view.progress.done / view.progress.total) * 100) : 0

  return (
    <>
      {header}
      <div className="grid gap-5">
        {view.viewAs && (
          <p className="flex items-start gap-2 rounded-2xl bg-white/[0.04] px-4 py-3 text-sm text-[var(--p-muted)] ring-1 ring-white/[0.07]">
            <Eye className="mt-0.5 h-4 w-4 shrink-0" /> You’re viewing as this contractor. You can open every practice screen to show them how, but steps only count when they do them.
            {view.held ? ' Their portal opens when they finish, or when you mark them Qualified on their admin page.' : ' To mark them Qualified, use Qualified on their admin page.'}
          </p>
        )}

        {view.held && !view.viewAs && (
          <p className="flex items-start gap-2 rounded-2xl bg-[color-mix(in_oklab,var(--p-primary)_10%,transparent)] px-4 py-3 text-sm text-[var(--p-ink)] ring-1 ring-[color-mix(in_oklab,var(--p-primary)_28%,transparent)]">
            <Lock className="mt-0.5 h-4 w-4 shrink-0 text-[var(--p-primary)]" />
            <span>Your portal opens when these four steps are done. Questions? Ask Crazy Curtis, the round button in the corner.</span>
          </p>
        )}

        {view.qualifiedAt ? (
          <Panel>
            <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center">
              <QualifiedBadge at={view.qualifiedAt} className="shrink-0" />
              <p className="min-w-0 flex-1 text-sm text-[var(--p-muted)]">
                {view.qualifiedByStaff ? 'Crazy Seal marked your company Qualified' : 'Your company finished getting started'} on {qualifiedDate(view.qualifiedAt)}.{' '}
                {view.gatesDiscounts ? 'Your contractor discounts apply to every quote you price from now on. A quote saved before then shows Refresh my price when refreshing lowers it.' : 'Your contractor discounts apply to every quote you price.'} Practice any step
                again whenever you like.
              </p>
              <Link href="/portal/" className={twMerge(portalButton, 'shrink-0')}>
                Go to your portal <ArrowRight className="h-4 w-4" />
              </Link>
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

        <Panel>
          <PanelTitle help={STEPS_HELP} helpLabel="The steps">
            The steps{' '}
            <span className="text-sm font-medium text-[var(--p-muted)]">
              · {view.progress.done} of {view.progress.total} done
            </span>
          </PanelTitle>
          <ProgressBar pct={pct} className="-mt-1 mb-5 h-2" />
          <ol className="grid gap-3">
            {view.steps.map((s, i) => {
              const n = i + 1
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
                  <div className="flex min-w-0 flex-1 items-start gap-3 sm:items-center">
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
                      {s.status !== 'done' && !s.canDo && !view.viewAs && <p className="mt-1 text-xs text-[var(--p-muted)]">{askLine(s)}</p>}
                    </div>
                  </div>
                  <div className="flex shrink-0 gap-2 pl-12 sm:pl-0">
                    {next && s.canDo && (
                      <Link href={s.href} className={twMerge(portalButton, 'w-full sm:w-auto')}>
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
