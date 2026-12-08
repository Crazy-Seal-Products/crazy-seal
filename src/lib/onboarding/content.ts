import { cache } from 'react'
import { createAdminClient } from '@/lib/supabase/admin'
import { getPricingSettings } from '@/lib/pricing/settings'
import { defaultQuiz, normalizeIntroVideo, normalizeQuiz, type IntroVideo, type QuizQuestion } from './content-shared'

/**
 * The welcome video and the quiz's questions, from accelerator_program (065),
 * edited in Admin > Contractors > Training. Server only. Before 065, or when
 * nothing is saved: no video ("coming soon") and the built-in questions.
 */

export interface OnboardingContent {
  /** False before 065: the admin editors can't save yet. */
  available: boolean
  video: IntroVideo | null
  /** The saved questions; null means the built-in ones (defaultQuiz). */
  quiz: QuizQuestion[] | null
}

/** PostgREST / Postgres saying a column isn't there. */
const missingColumn = (error: { code?: string } | null) => error?.code === '42703' || error?.code === 'PGRST204'

export async function readOnboardingContent(): Promise<OnboardingContent> {
  const { data, error } = await createAdminClient()
    .from('accelerator_program')
    .select('intro_video, onboarding_quiz')
    .eq('id', 1)
    .maybeSingle<{ intro_video: unknown; onboarding_quiz: unknown }>()
  if (missingColumn(error) || error?.code === '42P01' || error?.code === 'PGRST205') return { available: false, video: null, quiz: null }
  if (error) {
    console.error('[onboarding] content', error.message)
    return { available: true, video: null, quiz: null }
  }
  return { available: true, video: normalizeIntroVideo(data?.intro_video), quiz: normalizeQuiz(data?.onboarding_quiz) }
}

/** Once per request (pages). */
export const getOnboardingContent = cache(readOnboardingContent)

/** The questions contractors answer: the saved ones, or the built-in ones with today's offer hours. */
export async function onboardingQuiz(content?: OnboardingContent): Promise<QuizQuestion[]> {
  const c = content ?? (await readOnboardingContent())
  if (c.quiz) return c.quiz
  const hours = await getPricingSettings()
    .then((s) => s.offer_hours)
    .catch(() => 72)
  return defaultQuiz(hours)
}
