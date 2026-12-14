import type { Metadata } from 'next'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { portalSignIn } from '@/lib/contractor/guard'
import { PORTAL_THEME_COOKIE, portalThemeFor, themeStyle } from '@/lib/contractor/theme'
import { getViewerState } from '@/lib/contractor/viewer'
import { getOnboardingContent } from '@/lib/onboarding/content'
import { portalVideo } from '@/lib/onboarding/content-shared'
import { afterWelcome, introApplies, readIntroView, welcomeFrame } from '@/lib/onboarding/intro'
import { WelcomeIntro } from '@/components/contractor/onboarding/WelcomeIntro'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = { title: 'Welcome' }

/**
 * The welcome page: the welcome video, before the rest of the portal
 * (src/lib/onboarding/intro.ts). Outside the portal's frame on purpose, so
 * there's no menu to leave by; the portal's layout sends each person on a
 * contractor's team here until they've watched half of it. Anyone else (no
 * video yet, an account on no team) goes on to the portal.
 */
export default async function WelcomePage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const state = await getViewerState()
  if (state.status === 'signed_out') redirect(await portalSignIn())
  if (state.status !== 'ok') redirect('/portal/')
  const { viewer } = state
  const [content, sp] = await Promise.all([getOnboardingContent(), searchParams])
  const video = portalVideo(content.video)
  const next = await afterWelcome(viewer, typeof sp.next === 'string' ? sp.next : null)
  if (!video) redirect(next)
  const view = introApplies(viewer) ? await readIntroView(viewer.proUserId) : null
  const theme = portalThemeFor((await cookies()).get(PORTAL_THEME_COOKIE)?.value)
  return (
    <div className="min-h-screen font-sans antialiased" style={themeStyle(theme)}>
      <WelcomeIntro
        video={video}
        firstName={viewer.firstName}
        contractorName={viewer.contractorName}
        next={next}
        done={Boolean(view?.doneAt)}
        watched={view?.outcome === 'watched'}
        frame={welcomeFrame(viewer)}
      />
    </div>
  )
}
