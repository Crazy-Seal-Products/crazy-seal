import { redirect } from 'next/navigation'
import { after } from 'next/server'
import { portalSignIn } from '@/lib/contractor/guard'
import { importWebsiteLeads } from '@/lib/contractor/leads'
import { navFor, navForPersonal, navWhileHeld } from '@/lib/contractor/nav'
import { can, ROLE_INFO } from '@/lib/contractor/roles'
import { getViewerState } from '@/lib/contractor/viewer'
import { getPortalView } from '@/lib/contractor/portal-view'
import { PREVIEW_COMPANY_ID } from '@/lib/contractor/provision'
import { VIEW_AS_HOME } from '@/lib/pro/view-as'
import { refreshIfStale } from '@/lib/portal/admin/refresh'
import { cookies, headers } from 'next/headers'
import { needsWelcome, welcomeFor } from '@/lib/onboarding/intro'
import { onboardingHold } from '@/lib/onboarding/hold'
import { GET_STARTED, openWhileHeld } from '@/lib/onboarding/steps'
import { PORTAL_INTRO_COOKIE, PORTAL_THEME_COOKIE, portalThemeFor } from '@/lib/contractor/theme'
import { PortalFrame } from '@/components/contractor/PortalFrame'
import { curtisFor } from '@/lib/agent/dealer/status'
import { isDemoContractor } from '@/lib/contractor/demo'

export const dynamic = 'force-dynamic'

/**
 * The contractor portal, which replaced Pro Hub: every Pro Hub account signs
 * in here. On a contractor's team it shows that company with the navigation
 * the member's access allows (src/lib/contractor/roles.ts); an account on no
 * team gets the personal portal (orders, warranties, rewards, support,
 * training). Everyone starts on the simple portal; View all, at the top
 * right, shows every page (src/lib/contractor/portal-view.ts). Signed-out
 * visitors go to sign in. On a team: first the welcome video (once per
 * person), then, for a new contractor, Get started until every step is done
 * (src/lib/onboarding/hold.ts), with a menu of only what they can open.
 */
export default async function ContractorPortalLayout({ children }: { children: React.ReactNode }) {
  const state = await getViewerState()
  if (state.status === 'signed_out') redirect(await portalSignIn())
  // Top up the Shopify copy after the response when no instance has in the last ten minutes: the
  // portal's Orders page and a contractor's order-count discount both read it.
  after(() => refreshIfStale().catch((err) => console.error('[portal] refresh', err)))
  const jar = await cookies()
  // The look each person picked on Account or with the sun and moon button (light by default).
  const theme = portalThemeFor(jar.get(PORTAL_THEME_COOKIE)?.value)
  // The branded intro plays once per browser session for each portal opened (a sign-in, or a View as).
  const playedFor = jar.get(PORTAL_INTRO_COOKIE)?.value
  const introFor = (key: string) => ({ introKey: key, playIntro: playedFor !== key })

  if (state.status === 'personal') {
    const { account } = state
    const intro = introFor(`${account.proUserId}${account.viewAs ? ':view' : ''}`)
    const curtis = await curtisFor(account)
    const view = await getPortalView(account, null)
    return (
      <PortalFrame
        nav={navForPersonal(view)}
        view={view}
        playIntro={intro.playIntro}
        viewer={{
          name: account.name,
          firstName: account.firstName,
          roleLabel: 'Pro account',
          contractorName: account.user.business_name?.trim() || account.name,
          contractorId: null,
          slug: null,
          since: account.user.created_at ? `Pro account since ${new Date(account.user.created_at).getFullYear()}` : 'Pro account',
          theme,
          viewAs: account.viewAs ? { adminName: account.viewAs.adminName, back: VIEW_AS_HOME, mark: account.viewAs.mark } : null,
          introKey: intro.introKey,
          curtis,
        }}
      >
        {children}
      </PortalFrame>
    )
  }

  const { viewer } = state
  const asked = (await headers()).get('x-cs-portal-path')
  // Each person on a team watches a quarter of the welcome video before the rest of the portal (src/lib/onboarding/intro.ts).
  if (await needsWelcome(viewer)) redirect(welcomeFor(asked))
  // Then a new contractor finishes Get started before the rest. Each page's guard checks it too: this
  // layout doesn't run again when they move between pages.
  const held = await onboardingHold(viewer)
  if (held && asked && !openWhileHeld(asked)) redirect(GET_STARTED)
  // Quote requests from the contractor's Crazy Seal page become customers and projects. Not on a View as
  // page load (opening a view changes nothing by itself); the contractor's next visit does it.
  if (!viewer.viewAs && can(viewer, 'projects.view')) await importWebsiteLeads(viewer.contractor.id)

  const intro = introFor(`${viewer.contractor.id}:${viewer.proUserId}${viewer.viewAs ? ':view' : ''}`)
  const curtis = await curtisFor(viewer)
  const view = await getPortalView(viewer, viewer.contractor.id)
  return (
    <PortalFrame
      nav={held ? navWhileHeld(viewer) : navFor(viewer, view)}
      view={held ? 'simple' : view}
      playIntro={intro.playIntro}
      viewer={{
        name: viewer.name,
        firstName: viewer.firstName,
        roleLabel: ROLE_INFO[viewer.role].label,
        contractorName: viewer.contractorName,
        contractorId: viewer.contractor.id,
        slug: viewer.contractor.is_listed ? viewer.contractor.slug : null,
        since: `Crazy Seal contractor since ${new Date(viewer.contractor.created_at).getFullYear()}`,
        theme,
        viewAs: viewer.viewAs
          ? {
              adminName: viewer.viewAs.adminName,
              // The stand-in company of an account on no team has no admin page, nor has a New contractor demo.
              back:
                viewer.contractor.id === PREVIEW_COMPANY_ID || isDemoContractor(viewer.contractor)
                  ? VIEW_AS_HOME
                  : `/portal/admin/dealers/contractors/${viewer.contractor.id}/`,
              mark: viewer.viewAs.mark,
            }
          : null,
        introKey: intro.introKey,
        curtis,
        prices: can(viewer, 'prices.view'),
        held,
      }}
    >
      {children}
    </PortalFrame>
  )
}
