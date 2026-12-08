import type { Metadata } from 'next'
import { requirePortal } from '@/lib/contractor/guard'
import { getOnboardingContent, onboardingQuiz } from '@/lib/onboarding/content'
import { quizForm } from '@/lib/onboarding/content-shared'
import { STEP_INFO } from '@/lib/onboarding/steps'
import { loadOnboardingView, stepNumber } from '@/lib/onboarding/view'
import { ViewHeader } from '@/components/portal/ui'
import { PracticeBanner } from '@/components/contractor/onboarding/PracticeBanner'
import { QuizView } from '@/components/contractor/onboarding/QuizView'
import { StepGate } from '@/components/contractor/onboarding/StepGate'

export const metadata: Metadata = { title: 'Quick quiz' }

/** Getting started's last step: a few questions, checked on the server. All right makes the company Qualified. */
export default async function QuizPage() {
  const viewer = await requirePortal()
  const [view, content] = await Promise.all([loadOnboardingView(viewer), getOnboardingContent()])
  const step = view.steps.find((s) => s.key === 'quiz')
  const banner = <PracticeBanner number={stepNumber(view, 'quiz')} title={STEP_INFO.quiz.title} viewAs={view.viewAs} />
  if (!view.available || !step || step.status === 'later') {
    return (
      <>
        {banner}
        <StepGate view={view} />
      </>
    )
  }
  const quiz = await onboardingQuiz(content)
  return (
    <>
      {banner}
      <ViewHeader
        kicker="Last step"
        title="Quick quiz"
        description="A few questions on what you just practiced. Get them all right and you’re done."
        help={{ what: 'A few questions on the steps you just did.', points: ['You can check your answers as often as you like.', 'All right finishes getting started.'] }}
      />
      <QuizView questions={quizForm(quiz)} done={step.status === 'done'} gatesDiscounts={view.gatesDiscounts} />
    </>
  )
}
