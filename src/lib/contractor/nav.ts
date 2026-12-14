// The contractor portal's navigation, in order. Two menus:
//
//   simple (everyone's default): the few things most contractors do, as the
//     2026-12-08 meeting asked: build a kit and save it as a quote, order it,
//     follow warranties, and Support. SIMPLE_NAV below.
//   full ("View all", top right): every page, adapted from Thermo's partner
//     portal (Dashboard; Sell; Operate; Company) with Crazy Seal's Grow group
//     for training, resources, rewards and the contractor's own page, and what
//     Pro Hub had (orders, warranties, rewards, support, account). NAV_GROUPS.
//
// Which one a person sees is their choice, remembered on their account
// (src/lib/contractor/portal-view.ts). The menu only decides what is listed:
// every page stays reachable by its address in either view, and each page
// checks the person's access itself (src/lib/contractor/guard.ts).
//
// Each item shows only to people with its capability (can(person, needs): a
// Team member's switches count); items marked `personal` also show to Pro Hub
// accounts that aren't on a contractor's team yet. Plain module: the client
// frame maps icon names.

import { GET_STARTED } from '@/lib/onboarding/steps'
import { can, type Capability, type Grant } from './roles'

/** The simple portal (the default) or the full one ("View all"). */
export type PortalView = 'simple' | 'full'

export type NavIcon =
  | 'dashboard'
  | 'home'
  | 'build'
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
  | 'start'

export interface NavItem {
  href: string
  label: string
  icon: NavIcon
  needs: Capability
  /**
   * A second capability the page also needs: the roof Estimates and Budget &
   * planning pages are about money, so they take See prices as well as roofs.
   */
  alsoNeeds?: Capability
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
      { href: '/portal/roofs/estimates/', label: 'Estimates', icon: 'estimates', needs: 'roofs.view', alsoNeeds: 'prices.view', help: 'Prices for your customers to repair, restore or replace a roof.' },
      { href: '/portal/roofs/planning/', label: 'Budget & planning', icon: 'planning', needs: 'roofs.view', alsoNeeds: 'prices.view', help: 'Roof work planned for the years ahead, and what it will cost.' },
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
      { href: '/portal/rewards/', label: 'Rewards', icon: 'rewards', needs: 'dashboard.view', personal: true, help: 'Your status, how close you are to a rebate, and where to ask a question.' },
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
      { href: '/portal/support/', label: 'Crazy Curtis', icon: 'support', needs: 'dashboard.view', personal: true, help: 'Help from Crazy Seal: ask a question, and see the answers to your past ones.' },
      { href: '/portal/account/', label: 'Account', icon: 'account', needs: 'dashboard.view', personal: true, help: 'Your details, your password, and how this portal looks.' },
    ],
  },
]

/**
 * The simple portal's menu, in order: one list with no groups, big enough to
 * tap on a phone. What the meeting called the big three (build a kit, order
 * it, file a warranty against that order), Training (the owner asked for it
 * here on 2026-12-09) and Support. Ordering starts from a saved quote, so My
 * quotes is where a quote is ordered; Orders follows what was bought.
 *
 * Not here, on purpose: the Pipeline and Jobs boards, Customers, Roofs,
 * Products, Grow and Company. They're for contractors who run a whole
 * operation in the portal [01:12:28], who switch to View all once and stay
 * there (the choice is remembered). Quotes saved here still land in the
 * Pipeline, so nothing is lost by starting simple.
 */
export const SIMPLE_NAV: NavItem[] = [
  { href: '/portal/', label: 'Home', icon: 'home', needs: 'dashboard.view', personal: true, help: 'Your home page, with big buttons for the things you do most.' },
  { href: '/portal/quotes/new/', label: 'Build a kit', icon: 'build', needs: 'quotes.create', help: 'Answer a few questions about the roof and get your price for the materials. Save it as a quote.' },
  { href: '/portal/quotes/', label: 'My quotes', icon: 'quotes', needs: 'quotes.view', help: 'Your saved quotes. Open one to change it, make a proposal, or order it.' },
  { href: '/portal/orders/', label: 'Orders', icon: 'orders', needs: 'orders.view', personal: true, help: 'What you bought from Crazy Seal, and whether it’s paid and shipped.' },
  { href: '/portal/warranties/', label: 'Warranties', icon: 'warranties', needs: 'warranties.view', personal: true, help: 'File a warranty for a finished roof, and see where each one stands.' },
  { href: '/portal/training/', label: TRAINING_LABEL, icon: 'training', needs: 'training.view', personal: true, help: 'Short lessons on marketing, selling, ordering and putting on Crazy Seal.' },
  { href: '/portal/support/', label: 'Crazy Curtis', icon: 'support', needs: 'dashboard.view', personal: true, help: 'Help from Crazy Seal: ask a question, and see the answers to your past ones.' },
]

/**
 * The menu for someone on a contractor's team: the simple list or every group,
 * each item only when this person's access allows it.
 */
export function navFor(who: Grant, view: PortalView = 'full'): NavGroup[] {
  if (view === 'simple') return [{ label: null, items: SIMPLE_NAV.filter((i) => allows(who, i)) }]
  return NAV_GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => allows(who, i)) })).filter((g) => g.items.length)
}

/** Whether this person's access lists the item: its capability, and its second one when it has one. */
export function allows(who: Grant, item: Pick<NavItem, 'needs' | 'alsoNeeds'>): boolean {
  return can(who, item.needs) && (!item.alsoNeeds || can(who, item.alsoNeeds))
}

/**
 * The menu while a new contractor is held at Get started (src/lib/onboarding/hold.ts): Get started,
 * Crazy Curtis for help, and Account. The rest opens when every step is done.
 */
export const HELD_NAV: NavItem[] = [
  { href: GET_STARTED, label: 'Get started', icon: 'start', needs: 'dashboard.view', help: 'Four short practice steps. When they’re done, the rest of your portal opens.' },
  { href: '/portal/support/', label: 'Crazy Curtis', icon: 'support', needs: 'dashboard.view', help: 'Help from Crazy Seal: ask a question, and see the answers to your past ones.' },
  { href: '/portal/account/', label: 'Account', icon: 'account', needs: 'dashboard.view', help: 'Your details, your password, and how this portal looks.' },
]

export function navWhileHeld(who: Grant): NavGroup[] {
  return [{ label: null, items: HELD_NAV.filter((i) => allows(who, i)) }]
}

/** The personal portal: a Pro Hub account that isn't on a contractor's team yet. */
export function navForPersonal(view: PortalView = 'full'): NavGroup[] {
  if (view === 'simple') return [{ label: null, items: SIMPLE_NAV.filter((i) => i.personal) }]
  return NAV_GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => i.personal) })).filter((g) => g.items.length)
}
