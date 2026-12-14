import { cache } from 'react'
import { createAdminClient } from '@/lib/supabase/admin'
import { normalizeIntroVideo, type IntroVideo } from './content-shared'

/**
 * The welcome video, from accelerator_program (065), edited in Admin >
 * Contractors > Training. Server only. Before 065, or when nothing is saved:
 * no video ("coming soon").
 */

export interface OnboardingContent {
  /** False before 065: the admin editor can't save yet. */
  available: boolean
  video: IntroVideo | null
  /** The read failed: pages show "coming soon", but a step won't go on without knowing whether the video is required. */
  failed?: boolean
}

/** PostgREST / Postgres saying a column isn't there. */
const missingColumn = (error: { code?: string } | null) => error?.code === '42703' || error?.code === 'PGRST204'

export async function readOnboardingContent(): Promise<OnboardingContent> {
  const { data, error } = await createAdminClient().from('accelerator_program').select('intro_video').eq('id', 1).maybeSingle<{ intro_video: unknown }>()
  if (missingColumn(error) || error?.code === '42P01' || error?.code === 'PGRST205') return { available: false, video: null }
  if (error) {
    console.error('[onboarding] content', error.message)
    return { available: true, video: null, failed: true }
  }
  return { available: true, video: normalizeIntroVideo(data?.intro_video) }
}

/** Once per request (pages). */
export const getOnboardingContent = cache(readOnboardingContent)
