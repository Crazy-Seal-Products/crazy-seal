import type { LucideIcon } from 'lucide-react'
import { MASCOT_NAME } from './mascot'
import type { TourStep } from './types'

/**
 * The admin's welcome tour: what a new staff member needs to know on day one.
 * Written like the admin's "?" notes, for the most basic user: short
 * sentences, everyday words. Steps for things the person's role can't open
 * are left out, and the home page's steps only show on Overview.
 */
export function adminTourSteps({
  firstName,
  groups,
  sales,
  overview,
  activity,
}: {
  firstName: string
  /** The sidebar categories this person can open, with what each is for. */
  groups: { label: string; help: string; icon?: LucideIcon }[]
  /** Can open orders or customers: the top bar has Search and the Synced button. */
  sales: boolean
  /** Can open Overview, the admin's home page with the numbers and charts. */
  overview: boolean
  /** Has the Activity column (orders to ship, open leads, dealer applications). */
  activity: boolean
}): TourStep[] {
  const steps: TourStep[] = [
    {
      id: 'welcome',
      kind: 'welcome',
      kicker: 'Welcome to the Crazy Seal admin',
      title: `Hi ${firstName}! I’m ${MASCOT_NAME}.`,
      body: 'This is the staff side of our website. It’s where we look after orders, customers, contractors and the website itself. Let me show you the parts you need to know.',
      duration: 'About a minute',
      pose: 'wave',
    },
    {
      id: 'menu',
      target: ['[data-tour="admin-sidebar"]', '[data-tour="admin-menu"]'],
      title: 'Your menu',
      body: 'Every part of the admin is in here, sorted into groups. A number or a dot beside a page means things are waiting for you, like orders to ship.',
      items: groups.map((g) => ({ label: g.label, text: g.help, icon: g.icon })),
    },
  ]

  // The full-width sidebar's group names fold (not the icon-only one, or a closed phone menu: then it's skipped).
  if (groups[0]) {
    steps.push({
      id: 'fold',
      target: ['[data-tour="admin-fold"]'],
      optional: true,
      title: 'Fold up the menu',
      body: `Click a group’s arrow to fold its pages away, and click it again to open it. ${overview && groups[0].label === 'Sales' ? 'The name of the first group, Overview / Sales, opens the Overview page and its list together.' : 'Clicking a group’s name does the same.'} Keep open only what you use: the admin remembers it in this browser. A gold dot beside a folded group means the page you’re on is inside.`,
    })
  }

  if (sales) {
    steps.push(
      {
        id: 'search',
        target: ['[data-tour="admin-search"]'],
        optional: true,
        title: 'Find anything fast',
        body: 'Type an order number, a name, an email, a phone number or a company to find an order or a customer.',
      },
      {
        id: 'sync',
        target: ['[data-tour="admin-sync"]'],
        optional: true,
        title: 'The Synced button',
        body: 'Our online store runs on Shopify. This admin keeps its own copy of the orders so pages load fast. It updates by itself, but click here to grab the newest orders right now.',
      },
    )
  }

  if (overview) {
    steps.push(
      {
        id: 'dates',
        target: ['[data-tour="admin-range"]'],
        optional: true,
        title: 'Pick your dates',
        body: 'Choose which days the numbers cover: today, this month so far, this year so far, or any dates you like with Custom.',
      },
      {
        id: 'stats',
        target: ['[data-tour="admin-stats"]'],
        optional: true,
        title: 'Your key numbers',
        body: 'Sales, orders, the average order and more, for the dates you picked. The small % numbers compare them with the same days before (last month, or yesterday) and with the same days last year. Blue is better, red is worse.',
      },
      {
        id: 'charts',
        target: ['[data-tour="admin-charts"]'],
        optional: true,
        title: 'Charts and what needs shipping',
        body: 'The bar chart shows sales over time: point at a bar to see its numbers. Beside it: where the sales came from, and the orders we still need to ship.',
      },
    )
  }

  if (activity) {
    steps.push({
      id: 'activity',
      target: ['[data-tour="admin-activity"]', '[data-tour="admin-activity-toggle"]'],
      title: 'The Activity column',
      body: 'Check recent orders, open leads and dealer applications here, depending on your access. On a smaller screen, this button opens it.',
    })
  }

  steps.push(
    {
      id: 'help',
      target: ['[data-tour="admin-help"]'],
      pose: 'thumbs',
      title: 'Stuck? Look for the ?',
      body: 'Every page, number and button has a little ?. Point at it or tap it to read what it means, in plain words.',
    },
    {
      id: 'feedback',
      target: ['[data-tour="admin-feedback"]'],
      title: 'Ask me anything',
      body: `That’s me in the corner! Click it to chat with ${MASCOT_NAME}: ask how to do something, have me look up an order or a quote, or tell me what’s wrong and I’ll file a ticket for the developers. Your tickets are under Support in the menu.`,
    },
    {
      id: 'finish',
      kind: 'finish',
      target: ['[data-tour="tour-replay"]'],
      pose: 'celebrate',
      title: 'You’re all set!',
      body: 'That’s the tour. Click the seal button, up here, any time to see it again.',
    },
  )

  return steps
}
