import type { LucideIcon } from 'lucide-react'
import type { NavGroup, NavIcon } from '@/lib/contractor/nav'
import { MASCOT_NAME } from './mascot'
import type { TourStep } from './types'

/** The menu group's name as a data-tour address: "Roofs" → "roofs". */
export function navTourId(label: string | null): string {
  return (label ?? 'home').toLowerCase().replace(/[^a-z0-9]+/g, '-')
}

/**
 * The contractor portal's welcome tour, for View all: what the portal is for,
 * then the menu (each group of the side menu this person's access shows), the
 * Simple switch, then where to get help. Written for a roofer on a phone who
 * doesn't use computers much: roofing words, not computer words. The simple
 * portal has no tour: its only introduction is the welcome video (the owner's
 * word, 2026-12-14), so PortalFrame plays this in View all only.
 */
export function portalTourSteps({
  firstName,
  contractorName,
  company,
  nav,
  iconFor,
  hasPage,
  supportPhone,
}: {
  firstName: string
  contractorName: string
  /** On a contractor's team (not a Pro account on its own). */
  company: boolean
  nav: NavGroup[]
  iconFor: (icon: NavIcon) => LucideIcon
  /** The company has a public page on crazyseal.com (the "Your page" button). */
  hasPage: boolean
  supportPhone: string
}): TourStep[] {
  const hrefs = new Set(nav.flatMap((g) => g.items.map((i) => i.href)))
  const groups = nav.filter((g) => g.label && g.items.length)

  const steps: TourStep[] = [
    {
      id: 'welcome',
      kind: 'welcome',
      kicker: company ? `${contractorName} · Contractor portal` : 'Your Crazy Seal Pro portal',
      title: `Welcome, ${firstName}! I’m ${MASCOT_NAME}.`,
      body: company
        ? 'This is your private part of the Crazy Seal website. Run your roofing business here: price quotes, jobs, orders, warranties and training. Only you, your team and Crazy Seal can see it.'
        : 'This is your private part of the Crazy Seal website: your orders, warranties, rewards and training. Only you and Crazy Seal can see it.',
      duration: groups.length > 3 ? 'About 2 minutes' : 'About a minute',
      pose: 'wave',
    },
    {
      id: 'menu',
      target: ['[data-tour="portal-sidebar"]', '[data-tour="portal-nav-mobile"]'],
      title: 'Your menu',
      body: 'This menu takes you to every part of your portal. On a phone it’s the row of buttons at the top: slide it sideways to see more. Let’s look at each group.',
    },
    {
      id: 'view-switch',
      target: ['[data-tour="portal-view-switch"]'],
      optional: true,
      title: 'Back to simple',
      body: 'You’re seeing every page. Tap Simple for just the main things: build a kit, order it, and warranties. Tap View all to come back. Your portal remembers which one you picked.',
    },
    // Big screens only: the sidebar's group names fold (a phone's row of buttons doesn't).
    ...(groups[0]?.label
      ? [
          {
            id: 'fold',
            target: ['[data-tour="portal-fold"]'],
            optional: true,
            title: 'Fold up the menu',
            body: `Tap a group’s name, like ${groups[0].label}, to fold its pages away. Tap it again to open it. Your portal remembers this on this computer. If the page you’re on is in a folded group, a yellow dot shows beside its name.`,
          } satisfies TourStep,
        ]
      : []),
    ...groups.map(
      (g): TourStep => ({
        id: `nav-${navTourId(g.label)}`,
        target: [`[data-tour="nav-${navTourId(g.label)}"]`, `[data-tour="nav-m-${navTourId(g.label)}"]`, '[data-tour="portal-nav-mobile"]'],
        title: g.label ?? '',
        body: g.help ?? '',
        items: g.items.map((i) => ({ label: i.label, text: i.help, icon: iconFor(i.icon) })),
      }),
    ),
  ]

  if (hrefs.has('/portal/')) {
    steps.push({
      id: 'dashboard',
      target: ['[data-tour="portal-dashboard"]'],
      optional: true,
      title: 'Your Dashboard',
      body: 'Your home page. It shows what needs doing and how your business is going. Tap Dashboard in the menu to come back here any time.',
    })
  }

  if (hasPage) {
    steps.push({
      id: 'page',
      target: ['[data-tour="portal-your-page"]'],
      optional: true,
      title: 'Your page on crazyseal.com',
      body: `Opens ${contractorName}’s page on the Crazy Seal website: the one your customers see.${hrefs.has('/portal/brand/') ? ' Brand studio has posts and flyers with your logo and phone on them, and how your page looks.' : ''}`,
    })
  }

  steps.push(
    {
      id: 'help',
      target: ['[data-tour="portal-help"]'],
      pose: 'thumbs',
      title: 'Stuck? Tap the ?',
      body: 'Every page, number and button has a little ?. Tap it to read what it means, in plain words.',
    },
    {
      id: 'feedback',
      target: ['[data-tour="portal-feedback"]'],
      title: 'Ask Crazy Curtis',
      body: `Stuck? Tap Crazy Curtis, here in the corner, to ask a question or send us a ticket. He can look up your orders, warranties and jobs too. Our answers come by email, and Curtis can show them to you. Rather talk? Call ${supportPhone}.`,
    },
    {
      id: 'finish',
      kind: 'finish',
      target: ['[data-tour="tour-replay"]'],
      pose: 'celebrate',
      title: 'You’re ready to roll!',
      body: 'That’s the tour. Tap the seal button, up here, any time to see it again. Now go seal some roofs!',
    },
  )

  return steps
}
