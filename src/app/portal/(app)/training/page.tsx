import type { Metadata } from 'next'
import { TRAINING_LABEL } from '@/lib/contractor/nav'
import { getOnboardingContent } from '@/lib/onboarding/content'
import { TrainingView } from '@/components/contractor/training/TrainingView'
import { IntroVideo } from '@/components/contractor/onboarding/IntroVideo'

export const metadata: Metadata = { title: TRAINING_LABEL }

/** Training: the welcome video (or "coming soon") on top, then the program's modules. */
export default async function TrainingPage() {
  const { video } = await getOnboardingContent()
  return <TrainingView intro={<IntroVideo video={video} />} />
}
