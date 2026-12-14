'use client'

import { useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowLeft, ArrowRight, BadgeCheck, Check, GraduationCap, Loader2 } from 'lucide-react'
import { InfoTip } from '@/components/portal/ui'
import { portalButton, portalGhostButton } from '@/components/portal/portal-styles'
import { confirmOnboardingStep } from '@/lib/onboarding/actions'
import { GET_STARTED } from '@/lib/onboarding/steps'
import type { OnboardingStepView } from '@/lib/onboarding/view'

/**
 * The bar at the top of a real page opened from getting started
 * (?practice=1): which step this is, what to look at, and Done, which
 * finishes the step and goes back to the list. For the step done by looking:
 * See your branding (Customer view), the last step: when it makes the company
 * Qualified, it says so and goes on to their regular portal.
 */
export function PracticeBar({ step, number, viewAs }: { step: OnboardingStepView; number: number; viewAs: boolean }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const [qualified, setQualified] = useState(false)
  const done = step.status === 'done'
  const waiting = step.status === 'later'

  function finish() {
    setError(null)
    start(async () => {
      const r = await confirmOnboardingStep(step.key)
      if (!r.ok) return setError(r.error)
      if (r.qualified) setQualified(true)
      router.push(r.next ?? GET_STARTED)
    })
  }

  if (qualified) {
    return (
      <div role="status" className="mb-6 flex flex-col gap-3 rounded-2xl border border-[var(--p-primary)] bg-[color-mix(in_oklab,var(--p-primary)_12%,transparent)] p-4 sm:flex-row sm:items-center">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[var(--p-primary)] bg-[image:var(--p-primary-grad)] text-[var(--p-primary-ink)] shadow-[var(--p-glow)]">
          <BadgeCheck className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold text-[var(--p-ink)]">You’re Qualified!</p>
          <p className="mt-0.5 text-sm text-[var(--p-muted)]">Every step is done. Your portal is open: taking you there now.</p>
        </div>
        <Link href="/portal/" className={portalButton}>
          Go to your portal <ArrowRight className="h-4 w-4" />
        </Link>
      </div>
    )
  }

  return (
    <div role="region" aria-label="Getting started" className="mb-6 flex flex-col gap-3 rounded-2xl border border-[var(--p-primary)] bg-[color-mix(in_oklab,var(--p-primary)_10%,transparent)] p-4 sm:flex-row sm:items-center">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[var(--p-primary)] bg-[image:var(--p-primary-grad)] text-[var(--p-primary-ink)] shadow-[var(--p-glow)]">
        <GraduationCap className="h-5 w-5" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-x-1 text-sm font-bold text-[var(--p-ink)]">
          Get started · step {number}: {step.title}
          <InfoTip label={step.title} help={{ what: step.what, points: [`Done when: ${step.doneHint}`, 'This is the real page. Looking around changes nothing.'] }} size="xs" className="-my-1.5" />
        </p>
        <p className="mt-0.5 text-sm text-[var(--p-muted)]">
          {done
            ? 'This step is done. Look around as long as you like.'
            : waiting
              ? 'Finish the steps before this one first.'
              : viewAs
                ? `${step.what} You’re viewing as this contractor: they tap Done themselves.`
                : `${step.what} Have a look, then tap Done.`}
        </p>
        {error && (
          <p role="alert" className="mt-1 text-sm text-red-300">
            {error}
          </p>
        )}
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
        {!done && !waiting && !viewAs && step.canDo && (
          <button type="button" onClick={finish} disabled={pending} className={portalButton}>
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Done
          </button>
        )}
        <Link href={GET_STARTED} className={portalGhostButton}>
          <ArrowLeft className="h-4 w-4" /> All steps
        </Link>
      </div>
    </div>
  )
}
