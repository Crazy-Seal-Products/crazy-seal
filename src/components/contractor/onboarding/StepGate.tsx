import Link from 'next/link'
import { ArrowRight, Lock } from 'lucide-react'
import { Panel } from '@/components/portal/ui'
import { portalButton, portalGhostButton } from '@/components/portal/portal-styles'
import { GET_STARTED } from '@/lib/onboarding/steps'
import type { OnboardingView } from '@/lib/onboarding/view'

/**
 * On a practice screen opened too early (the steps go in order): what to do
 * first, with its button. Also "getting started isn't on yet" before 065.
 */
export function StepGate({ view }: { view: OnboardingView }) {
  if (!view.available) {
    return (
      <Panel>
        <p className="text-sm text-[var(--p-muted)]">Getting started isn’t switched on yet. Check back soon, or ask Crazy Seal in Support.</p>
      </Panel>
    )
  }
  const first = view.steps.find((s) => s.key === view.next)
  return (
    <Panel>
      <p className="flex items-start gap-2 text-sm text-[var(--p-ink)]">
        <Lock className="mt-0.5 h-4 w-4 shrink-0 text-[var(--p-accent)]" />
        <span>The steps go in order, so this one opens after the step before it.{first ? ` First: ${first.title.toLowerCase()}.` : ''}</span>
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        {first?.canDo && (
          <Link href={first.href} className={portalButton}>
            {first.title} <ArrowRight className="h-4 w-4" />
          </Link>
        )}
        <Link href={GET_STARTED} className={portalGhostButton}>
          All steps
        </Link>
      </div>
    </Panel>
  )
}
