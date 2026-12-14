import type { Metadata } from 'next'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { portalSignIn } from '@/lib/contractor/guard'
import { PORTAL_LIGHT_CLASS, PORTAL_THEME_COOKIE, portalThemeFor, themeStyle } from '@/lib/contractor/theme'
import { getViewerState } from '@/lib/contractor/viewer'
import { getOnboardingContent } from '@/lib/onboarding/content'
import { portalVideo } from '@/lib/onboarding/content-shared'
import { afterWelcome, introApplies, readIntroView, welcomeFrame } from '@/lib/onboarding/intro'
import { GET_STARTED } from '@/lib/onboarding/steps'
import { WelcomeIntro } from '@/components/contractor/onboarding/WelcomeIntro'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = { title: 'Welcome' }

/**
 * The welcome page: the welcome video, before Get started and the rest of
 * the portal (src/lib/onboarding/intro.ts). Its own full page, outside the
 * portal's frame on purpose, so there's no menu to leave by; the portal's
 * layout sends each person on a contractor's team here until they've watched
 * a quarter of it. Continue goes to Get started for a new contractor, otherwise
 * to the portal. Anyone else (no video yet, an account on no team) goes on.
 * In the portal's look: the light look's white pages, or the dark ones.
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
  // The light look keeps a navy menu beside white pages; this page has no menu, so it's all white.
  const look = theme.content ?? theme
  return (
    <div className={`min-h-screen font-sans antialiased ${theme.content ? PORTAL_LIGHT_CLASS : ''}`} style={themeStyle(look)}>
      <WelcomeIntro
        video={video}
        firstName={viewer.firstName}
        contractorName={viewer.contractorName}
        next={next}
        toGetStarted={next.startsWith(GET_STARTED)}
        done={Boolean(view?.doneAt)}
        watched={view?.outcome === 'watched'}
        frame={welcomeFrame(viewer)}
      />
    </div>
  )
}
