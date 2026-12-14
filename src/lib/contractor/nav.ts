// The contractor portal's navigation, in order. Adapted from Thermo's partner
// portal (Dashboard; Sell; Operate; Company) with Crazy Seal's Grow group for
// training, resources, rewards and the contractor's own page, and what Pro Hub
// had (orders, warranties, rewards, support, account). Each item shows only to
// roles with its capability; items marked `personal` also show to Pro Hub
// accounts that aren't on a contractor's team yet. Plain module: the client
// frame maps icon names.

import { can, type Capability, type ContractorRole } from './roles'

export type NavIcon =
  | 'dashboard'
  | 'projects'
  | 'customers'
  | 'quotes'
  | 'catalog'
  | 'orders'
  | 'warranties'
  | 'training'
  | 'resources'
  | 'brand'
  | 'team'
  | 'activity'
  | 'rewards'
  | 'support'
  | 'account'
  | 'portfolio'
  | 'roofs'
  | 'inspections'
  | 'estimates'
  | 'planning'
  | 'documents'
  | 'jobs'
  | 'systems'
  | 'customerview'

export interface NavItem {
  href: string
  label: string
  icon: NavIcon
  needs: Capability
  /** Also shown to accounts with no contractor (the personal portal). */
  personal?: boolean
  /** One plain line on what the page is for, listed under its menu group's "?". */
  help: string
}

export interface NavGroup {
  label: string | null
  /** What the menu group is for, shown first in its "?" (then each page in it, with its `help`). */
  help?: string
  items: NavItem[]
}

/** The training program's name in the portal (the Accelerator Program's modules). */
export const TRAINING_LABEL = 'Training'

export const NAV_GROUPS: NavGroup[] = [
  { label: null, items: [{ href: '/portal/', label: 'Dashboard', icon: 'dashboard', needs: 'dashboard.view', personal: true, help: 'Your home page: what needs doing and how your business is going.' }] },
  {
    label: 'Roofs',
    help: 'The buildings and roofs you look after: their condition, check-ups, prices and plans.',
    items: [
      { href: '/portal/roofs/portfolio/', label: 'Portfolio', icon: 'portfolio', needs: 'roofs.view', help: 'Each customer’s buildings and roofs, and how good or bad they are.' },
      { href: '/portal/roofs/', label: 'Roof assets', icon: 'roofs', needs: 'roofs.view', help: 'Every roof you look after, in one list you can sort.' },
      { href: '/portal/roofs/inspections/', label: 'Inspections', icon: 'inspections', needs: 'roofs.view', help: 'Roof check-ups: what you found, how bad it is, and what’s due.' },
      { href: '/portal/roofs/estimates/', label: 'Estimates', icon: 'estimates', needs: 'roofs.view', help: 'Prices for your customers to repair, restore or replace a roof.' },
      { href: '/portal/roofs/planning/', label: 'Budget & planning', icon: 'planning', needs: 'roofs.view', help: 'Roof work planned for the years ahead, and what it will cost.' },
      { href: '/portal/roofs/documents/', label: 'Documents', icon: 'documents', needs: 'roofs.view', help: 'Files for your buildings and roofs, like reports, photos and warranties.' },
    ],
  },
  {
    label: 'Sell',
    help: 'Winning work: your jobs, your customers and your price quotes.',
    items: [
      { href: '/portal/pipeline/', label: 'Leads & quotes', icon: 'estimates', needs: 'projects.view', help: 'Your leads, open quotes and jobs on one screen, with the next step for each.' },
      { href: '/portal/projects/', label: 'Pipeline', icon: 'projects', needs: 'projects.view', help: 'Every job from first call to finished, step by step.' },
      { href: '/portal/customers/', label: 'Customers', icon: 'customers', needs: 'customers.view', help: 'The people and businesses you work for.' },
      { href: '/portal/quotes/', label: 'Quote builder', icon: 'quotes', needs: 'quotes.view', help: 'Get Crazy Seal’s price for a roof’s materials, and make your customer’s proposal.' },
    ],
  },
  {
    label: 'Operate',
    help: 'Doing the work: your crews’ jobs, your Crazy Seal orders and warranties.',
    items: [
      { href: '/portal/jobs/', label: 'Jobs', icon: 'jobs', needs: 'projects.view', help: 'Jobs you’ve won, from ordering products to the finished roof and warranty.' },
      { href: '/portal/orders/', label: 'Orders', icon: 'orders', needs: 'orders.view', personal: true, help: 'What your company bought from Crazy Seal, and whether it’s paid and shipped.' },
      { href: '/portal/warranties/', label: 'Warranties', icon: 'warranties', needs: 'warranties.view', personal: true, help: 'Register a finished roof’s warranty, file a claim, and see past ones.' },
    ],
  },
  {
    label: 'Products',
    help: 'Crazy Seal products, which ones go together, and what your customers see.',
    items: [
      { href: '/portal/catalog/', label: 'Catalog', icon: 'catalog', needs: 'catalog.view', help: 'Crazy Seal products and your prices.' },
      { href: '/portal/systems/', label: 'Systems', icon: 'systems', needs: 'catalog.view', help: 'Which Crazy Seal products to use together for each kind of roof.' },
      { href: '/portal/customer-view/', label: 'Customer view', icon: 'customerview', needs: 'catalog.view', help: 'Your web page and a sample proposal, as your customers see them.' },
    ],
  },
  {
    label: 'Grow',
    help: 'Help to grow your business: training, sales papers, rewards and your own web page.',
    items: [
      { href: '/portal/training/', label: TRAINING_LABEL, icon: 'training', needs: 'training.view', personal: true, help: 'Short lessons on marketing, selling, ordering and putting on Crazy Seal.' },
      { href: '/portal/resources/', label: 'Resources', icon: 'resources', needs: 'resources.view', personal: true, help: 'Brochures, web pages, videos and pictures from your training, in one place.' },
      { href: '/portal/rewards/', label: 'Rewards', icon: 'rewards', needs: 'dashboard.view', personal: true, help: 'Your status, how close you are to a rebate, and who to call.' },
      { href: '/portal/brand/', label: 'Brand studio', icon: 'brand', needs: 'resources.view', help: 'Posts and flyers with your logo, colors and phone on them, and how your own page for your customers looks.' },
    ],
  },
  {
    label: 'Company',
    help: 'Your team, and a record of what everyone did.',
    items: [
      { href: '/portal/team/', label: 'Team', icon: 'team', needs: 'team.view', help: 'The people in your company who use this portal, and what each can do.' },
      { href: '/portal/activity/', label: 'Activity', icon: 'activity', needs: 'activity.view', help: 'A list of the changes your team, and Crazy Seal, made here.' },
    ],
  },
  {
    label: 'Help',
    help: 'Getting help from Crazy Seal, and your own account.',
    items: [
      { href: '/portal/support/', label: 'Support', icon: 'support', needs: 'dashboard.view', personal: true, help: 'Ask Crazy Seal for help, and see your past questions.' },
      { href: '/portal/account/', label: 'Account', icon: 'account', needs: 'dashboard.view', personal: true, help: 'Your details, your password, and how this portal looks.' },
    ],
  },
]

export function navFor(role: ContractorRole): NavGroup[] {
  return NAV_GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => can(role, i.needs)) })).filter((g) => g.items.length)
}

/** The personal portal: a Pro Hub account that isn't on a contractor's team yet. */
export function navForPersonal(): NavGroup[] {
  return NAV_GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => i.personal) })).filter((g) => g.items.length)
}
