'use client'

import React, { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, useTransition } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useEscape } from './modal'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import {
  Archive,
  ArrowRight,
  Bot,
  CalendarClock,
  LifeBuoy,
  MailWarning,
  Sparkles,
  BadgePercent,
  Calculator,
  ChartColumn,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Eye,
  FolderOpen,
  GraduationCap,
  Images,
  Inbox,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Map as MapIcon,
  MessageCircleQuestion,
  MapPinned,
  Megaphone,
  Menu,
  Moon,
  Package,
  PanelRightClose,
  PanelRightOpen,
  RefreshCw,
  Search,
  ShoppingBag,
  ShieldCheck,
  ShoppingCart,
  Shuffle,
  Sun,
  Mic,
  Tags,
  Trophy,
  Truck,
  UserCog,
  UserRoundPlus,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { adminSignOut } from '@/lib/portal/actions'
import { syncShopifyNow } from '@/lib/portal/admin/actions'
import type { Activity } from '@/lib/portal/admin/activity'
import { ago } from '@/lib/portal/admin/format'
import type { AdminSection } from '@/lib/portal/admin/sections'
import { AccountMenu } from './AccountMenu'
import { InfoTip, type Help } from './InfoTip'
import { CurtisLauncher, type CurtisStatus } from '@/components/curtis/CurtisPanel'
import { CurtisTrayProvider } from '@/components/curtis/tray-context'
import { LIVE_NAME } from '@/lib/agent/live/config'
import { RowLinks } from './RowLinks'
import { StaffViewBar, type StaffViewing } from './StaffViewBar'
import { NAV_COOKIE, RAIL_COOKIE, THEME_COOKIE, type AdminTheme } from './prefs'
import { TourButton, TourProvider } from '@/components/onboarding/tour'
import { adminTourSteps } from '@/components/onboarding/admin-tour'
import { AdminHomeScreenPopup } from '@/components/home-screen/admin'

const LOGO = 'https://media.crazyseal.com/site-assets/wp-media/2019/03/CRAZY-SEAL-LOGO-150.png'

type Tone = 'sales' | 'marketing' | 'dealers' | 'projects' | 'site' | 'support' | 'access'

interface Item {
  href: string
  label: string
  icon: LucideIcon
  section: AdminSection
  badge?: 'openOrders' | 'newApplications' | 'newTickets' | 'myTickets' | 'myLeads'
  /** One plain line on what the page is for, listed under its category's "?". */
  help: string
}

/**
 * A sidebar category. Its heading opens and closes it (remembered in this
 * browser), wherever you are; only Sales starts open.
 */
interface Group {
  id: Tone
  label: string
  /** What the category is for, shown first in its "?" (then each page it holds, with its `help`). */
  help: string
  items: Item[]
}

/** Categories open in a browser that hasn't chosen yet. */
const DEFAULT_OPEN_GROUPS: Tone[] = ['sales']

/** What each badge counts, read out when a closed category hides it. */
const BADGE_WORDS: Record<NonNullable<Item['badge']>, string> = {
  openOrders: 'open orders',
  newApplications: 'new applications',
  newTickets: 'new tickets',
  myTickets: 'tickets with news',
  myLeads: 'leads assigned to you',
}

const OVERVIEW: Item = {
  href: '/portal/admin/',
  label: 'Overview',
  icon: LayoutDashboard,
  section: 'overview',
  help: 'How sales are doing, and the orders that still need shipping.',
}

/** Support, for every role: Crazy Curtis, filing a ticket, and the tickets you filed. Below the categories, always in view. */
const HELP: Item = {
  href: '/portal/admin/help/',
  label: 'Support',
  icon: MessageCircleQuestion,
  section: 'help',
  badge: 'myTickets',
  help: 'Ask Crazy Curtis for help, report a problem or an idea, and see the tickets you filed. The number counts tickets with news.',
}

const TODAY: Item = {
  href: '/portal/admin/today/',
  label: 'Dashboard',
  icon: Sun,
  section: 'today',
  help: 'Your start page: talk to Curtis Live, start a quote, and see your quotes, follow-ups and leads.',
}

/** Curtis Live: the Crazy Curtis who does the work while you talk. Everyone has it (his tools follow the role). */
const LIVE: Item = {
  href: '/portal/admin/live/',
  label: LIVE_NAME,
  icon: Mic,
  section: 'help',
  help: 'Talk (or type) and he builds quotes, logs calls and follow-ups, and adds leads, live.',
}

const GROUPS: Group[] = [
  {
    id: 'sales',
    label: 'Sales',
    help: 'Money coming in: orders, customers, quotes and prices.',
    items: [
      { href: '/portal/admin/orders/', label: 'Orders', icon: ShoppingBag, section: 'orders', badge: 'openOrders', help: 'All orders, online or entered by staff. The number counts ones still to ship.' },
      { href: '/portal/admin/customers/', label: 'Customers', icon: Users, section: 'customers', help: 'People who bought from us, made a store account, or joined our emails.' },
      { href: '/portal/admin/leads/', label: 'Leads', icon: Inbox, section: 'leads', badge: 'myLeads', help: 'People who may buy or work with us. Sales reps claim leads here. The number counts leads assigned to you that you haven’t opened yet.' },
      { href: '/portal/admin/reps/', label: 'Sales reps', icon: Trophy, section: 'sales_reps', help: 'Our sales people and how much each one has sold.' },
      { href: '/portal/admin/products/', label: 'Products', icon: Package, section: 'products', help: 'What we sell, and how much of each has sold.' },
      { href: '/portal/admin/history/', label: 'Sales history', icon: ChartColumn, section: 'history', help: 'Sales by day, week or month, to compare one time with another.' },
      { href: '/portal/admin/discounts/', label: 'Discounts', icon: BadgePercent, section: 'discounts', help: 'Our discount codes, and the orders and sales that used them.' },
      { href: '/portal/admin/abandoned/', label: 'Abandoned carts', icon: ShoppingCart, section: 'abandoned', help: 'Shoppers who started paying for their cart but did not finish.' },
      { href: '/portal/admin/quotes/', label: 'Quotes', icon: Calculator, section: 'quotes', help: 'Price quotes for roof materials, from first price to paid order.' },
      { href: '/portal/admin/pricing/', label: 'Pricing', icon: Tags, section: 'pricing', help: 'The prices, costs and discounts that quotes are worked out from.' },
    ],
  },
  {
    id: 'marketing',
    label: 'Marketing',
    help: 'How people find our website, and what turns them into leads and buyers.',
    items: [{ href: '/portal/admin/marketing/', label: 'Performance', icon: Megaphone, section: 'marketing', help: 'How people find our website, and what brings in leads and sales.' }],
  },
  {
    id: 'dealers',
    label: 'Contractors',
    help: 'The contractors and dealers who sell and install Crazy Seal.',
    items: [
      { href: '/portal/admin/dealers/contractors/', label: 'Contractors', icon: MapPinned, section: 'contractors', help: 'Every contractor who sells or installs Crazy Seal, with a map.' },
      { href: '/portal/admin/dealers/portal/', label: 'Portal accounts', icon: KeyRound, section: 'portal_accounts', help: 'The logins contractors use for their own side of the website.' },
      { href: '/portal/admin/dealers/view-as/', label: 'View as', icon: Eye, section: 'view_as', help: 'Work in a contractor’s portal as them, to help. Every view is logged.' },
      { href: '/portal/admin/dealers/applications/', label: 'Applications', icon: UserRoundPlus, section: 'applications', badge: 'newApplications', help: 'Businesses asking to become dealers. The number counts ones still marked New.' },
      { href: '/portal/admin/dealers/accelerator/', label: 'Training', icon: GraduationCap, section: 'accelerator', help: 'The training lessons contractors take in their portal. You edit them here.' },
    ],
  },
  {
    id: 'projects',
    label: 'Warranties & projects',
    help: 'Warranties on finished jobs, and job stories for our website.',
    items: [
      { href: '/portal/admin/warranties/', label: 'Warranties', icon: ShieldCheck, section: 'warranties', help: 'Warranty sign-ups to check and approve, plus claims and transfers.' },
      { href: '/portal/admin/projects/', label: 'Projects', icon: Images, section: 'projects', help: 'Stories of finished jobs, with photos, for our website’s Projects page.' },
    ],
  },
  {
    // Developers only (see DEVELOPER_ONLY in lib/portal/admin/sections), so other roles never see it.
    id: 'site',
    label: 'Site',
    help: 'Behind-the-scenes care of the website itself. Developers only.',
    items: [
      { href: '/portal/admin/assets/', label: 'Site assets', icon: FolderOpen, section: 'assets', help: 'The pictures, videos and files the website uses.' },
      { href: '/portal/admin/redirects/', label: 'Redirects', icon: Shuffle, section: 'redirects', help: 'Old web addresses that send visitors on to the new page.' },
      { href: '/portal/admin/sitemap/', label: 'Sitemap', icon: MapIcon, section: 'sitemap', help: 'Every page on the website, plus old addresses and where they go.' },
      { href: '/portal/admin/archive/', label: 'Form archive', icon: Archive, section: 'archive', help: 'Forms people sent on our old website, kept to look up.' },
      { href: '/portal/admin/deliveries/', label: 'Deliveries', icon: MailWarning, section: 'deliveries', help: 'Emails and updates that did not go out, plus website errors and checks.' },
    ],
  },
  {
    id: 'support',
    label: 'Support',
    help: 'Help requests, the AI helpers, and the website’s timed tasks. Developers only.',
    items: [
      { href: '/portal/admin/support/', label: 'Support inbox', icon: LifeBuoy, section: 'support', badge: 'newTickets', help: 'Help requests from customers, dealers and staff. The number counts new ones.' },
      { href: '/portal/admin/ai/', label: 'AI review', icon: Sparkles, section: 'ai_review', help: 'Chats with our AI helpers, to check and improve their answers.' },
      { href: '/portal/admin/assistant/', label: 'Assistant', icon: Bot, section: 'assistant', help: 'An AI helper for questions about customers, orders, warranties and products.' },
      { href: '/portal/admin/jobs/', label: 'Scheduled jobs', icon: CalendarClock, section: 'jobs', help: 'Tasks the website runs on its own on a timer, and how they went.' },
    ],
  },
  {
    id: 'access',
    label: 'Access',
    help: 'Who can use this admin.',
    items: [{ href: '/portal/admin/users/', label: 'Users & roles', icon: UserCog, section: 'users', help: 'Everyone who can sign in, and what each staff role can open.' }],
  },
]

/** Outside links, one compact row so the sidebar fits without scrolling. */
const QUICK_LINKS: { href: string; label: string; title: string; icon: LucideIcon; any?: AdminSection[] }[] = [
  { href: '/', label: 'Store', title: 'View the live store', icon: ShoppingBag },
  {
    href: 'https://admin.shopify.com/store/crazy-seal',
    label: 'Shopify',
    title: 'Shopify admin',
    icon: ClipboardList,
    any: ['orders', 'customers', 'products', 'discounts'],
  },
]

/** Sidebar surfaces sit on the blue glass, so they use their own blue-white tints. */
const SIDE_LINE = 'border-[rgb(120_175_240/0.18)]'

function norm(path: string | null) {
  return (path ?? '').replace(/\/+$/, '') || '/'
}

function activeHref(pathname: string): string | null {
  // Longest matching nav href wins (so /dealers/portal beats /dealers).
  let best: string | null = null
  for (const g of [...GROUPS, { items: [HELP] }]) {
    for (const item of g.items) {
      const h = norm(item.href)
      if ((pathname === h || pathname.startsWith(h + '/')) && (!best || h.length > best.length)) best = h
    }
  }
  return best
}

function crumbs(pathname: string): [string, string] {
  const active = activeHref(pathname)
  for (const g of GROUPS) {
    const item = g.items.find((i) => norm(i.href) === active)
    if (item) return [g.label, item.label]
  }
  if (pathname.startsWith('/portal/admin/today')) return ['Admin', 'Dashboard']
  if (pathname.startsWith('/portal/admin/live')) return ['Admin', LIVE_NAME]
  if (pathname.startsWith('/portal/admin/search')) return ['Admin', 'Search']
  if (pathname.startsWith('/portal/admin/help')) return ['Admin', 'Support']
  if (pathname.startsWith('/portal/admin/no-access')) return ['Admin', 'No access']
  if (pathname.startsWith('/portal/admin/viewing-as')) return ['Admin', 'View as']
  return ['Admin', 'Overview']
}

export interface AdminShellProps {
  admin: { name: string; email: string; role: string }
  /** Sections the admin's role can open; the sidebar only lists these. */
  sections: AdminSection[]
  badges: { openOrders: number; newApplications: number; newTickets: number; myTickets: number; myLeads?: number }
  sync: { lastSyncedAt: string | null; error: string | null }
  activity: Activity
  /** Activity rail shown on wide screens (remembered in a cookie). Its own button hides it; the top bar's shows it again. */
  railOpen: boolean
  /**
   * Desktop sidebar collapsed to icons (remembered in a cookie). null: this browser hasn't chosen,
   * so it is icons from 1024 to 1279px wide (to leave the page room) and full from 1280px.
   */
  navCollapsed: boolean | null
  /** Colour theme for everything except the sidebar and the activity rail (remembered in a cookie; light unless dark was picked). */
  theme: AdminTheme
  /** Whether Crazy Curtis is on for this person, or the plain ticket form is all they get (and why). */
  curtis: CurtisStatus
  /** A Developer viewing the admin as this staff member (the bar under the top bar), or null. */
  viewing?: StaffViewing | null
  children: React.ReactNode
}

function remember(name: string, value: string) {
  document.cookie = `${name}=${value}; path=/portal/admin; max-age=31536000; samesite=lax`
}

/**
 * A phone or tablet drawer's focus: onto its close button when it opens, and
 * back to the button that opened it when it closes, so keyboard and screen
 * reader users land in the drawer and find their place again after.
 */
function useDrawerFocus(open: boolean) {
  const panel = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!open) return
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    ;(panel.current?.querySelector<HTMLElement>('[data-drawer-close]') ?? panel.current)?.focus()
    return () => opener?.focus()
  }, [open])
  return panel
}

export function AdminShell({ admin, sections, badges, sync, activity, railOpen, navCollapsed, theme: initialTheme, curtis, viewing, children }: AdminShellProps) {
  const pathname = norm(usePathname())
  const [drawerPath, setDrawerPath] = useState<string | null>(null)
  const [activityPath, setActivityPath] = useState<string | null>(null)
  const [rail, setRail] = useState(railOpen)
  const [collapsed, setCollapsed] = useState<boolean | null>(navCollapsed)
  const [theme, setTheme] = useState(initialTheme)
  const hasActivity = sections.includes('orders') || sections.includes('applications')
  const drawerOpen = drawerPath === pathname
  const activityOpen = activityPath === pathname
  const menuPanel = useDrawerFocus(drawerOpen)
  const activityPanel = useDrawerFocus(activityOpen)
  // Escape closes whichever drawer is open, like the tour and the admin's pop-ups.
  useEscape(() => {
    setDrawerPath(null)
    setActivityPath(null)
  })

  const toggleRail = () => {
    const next = !rail
    setRail(next)
    remember(RAIL_COOKIE, next ? '1' : '0')
  }
  const setNav = (next: boolean) => {
    setCollapsed(next)
    remember(NAV_COOKIE, next ? '1' : '0')
  }
  const toggleTheme = () => {
    const next = theme === 'light' ? 'dark' : 'light'
    setTheme(next)
    remember(THEME_COOKIE, next)
  }

  // The welcome tour: opens by itself on a first visit to Overview; the Tour button in the top bar replays it.
  const firstName = admin.name.split(' ')[0] || 'there'
  const tourSteps = useMemo(
    () =>
      adminTourSteps({
        firstName,
        groups: GROUPS.filter((g) => g.items.some((i) => sections.includes(i.section))).map((g) => ({
          label: g.label,
          help: g.help,
          icon: g.items.find((i) => sections.includes(i.section))?.icon,
        })),
        sales: sections.includes('orders') || sections.includes('customers'),
        overview: sections.includes('overview'),
        activity: hasActivity,
      }),
    [firstName, sections, hasActivity],
  )

  return (
    <TourProvider
      id="admin"
      userKey={admin.email}
      steps={tourSteps}
      home={sections.includes('overview') ? '/portal/admin/' : null}
      autoStart
      // A phone's menu or Activity drawer would sit over what the tour points at: closed when it opens.
      onOpen={() => {
        setDrawerPath(null)
        setActivityPath(null)
      }}
    >
    {/* Crazy Curtis's tray and video recorder outlive the page, so a screen recording carries on across pages. */}
    <CurtisTrayProvider>
    <div data-theme={theme} className="cs-admin min-h-screen bg-adm-bg text-adm-ink">
      <div aria-hidden="true" className="adm-aurora pointer-events-none fixed inset-0" />

      <div className="relative flex min-h-screen">
        <aside
          data-tour="admin-sidebar"
          className={twMerge(
            'adm-sidebar sticky top-0 z-40 hidden h-screen shrink-0 border-r transition-[width] duration-200 lg:flex',
            collapsed === null ? 'w-[68px] xl:w-[240px]' : collapsed ? 'w-[68px]' : 'w-[240px]',
          )}
        >
          {collapsed === null ? (
            // Not chosen yet: icons below 1280px, full above (CSS picks; no flash on load). Using
            // either button saves that choice for every width.
            <>
              <div className="flex h-full w-full min-w-0 xl:hidden">
                <Sidebar pathname={pathname} admin={admin} sections={sections} badges={badges} collapsed />
              </div>
              <div className="hidden h-full w-full min-w-0 xl:flex">
                <Sidebar pathname={pathname} admin={admin} sections={sections} badges={badges} collapsed={false} />
              </div>
              <NavToggle collapsed onClick={() => setNav(false)} className="xl:hidden" />
              <NavToggle collapsed={false} onClick={() => setNav(true)} className="hidden xl:grid" />
            </>
          ) : (
            <>
              <Sidebar pathname={pathname} admin={admin} sections={sections} badges={badges} collapsed={collapsed} />
              <NavToggle collapsed={collapsed} onClick={() => setNav(!collapsed)} />
            </>
          )}
        </aside>

        <AnimatePresence>
          {drawerOpen && (
            <motion.div className="fixed inset-0 z-50 lg:hidden" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
              <button aria-label="Close menu" className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => setDrawerPath(null)} />
              <motion.aside
                ref={menuPanel}
                role="dialog"
                aria-modal="true"
                aria-label="Menu"
                tabIndex={-1}
                initial={{ x: '-100%' }}
                animate={{ x: 0 }}
                exit={{ x: '-100%' }}
                transition={{ type: 'spring', stiffness: 340, damping: 36 }}
                className="adm-sidebar absolute inset-y-0 left-0 flex w-[260px] max-w-[85vw] border-r shadow-2xl"
              >
                <Sidebar pathname={pathname} admin={admin} sections={sections} badges={badges} collapsed={false} />
                <button
                  data-drawer-close
                  onClick={() => setDrawerPath(null)}
                  className="absolute right-3 top-5 grid h-8 w-8 place-items-center rounded-full bg-white/10"
                  aria-label="Close menu"
                >
                  <X className="h-4 w-4" />
                </button>
              </motion.aside>
            </motion.div>
          )}
        </AnimatePresence>

        <div className="flex min-w-0 flex-1 flex-col">
          <TopBar
            pathname={pathname}
            sections={sections}
            hasActivity={hasActivity}
            sync={sync}
            rail={rail}
            theme={theme}
            onMenu={() => setDrawerPath(pathname)}
            onToggleRail={toggleRail}
            onToggleTheme={toggleTheme}
            onOpenActivity={() => setActivityPath(pathname)}
          />
          {viewing && <StaffViewBar viewing={viewing} />}
          <main id="adm-main" className="flex-1 px-3 py-3 sm:px-4 lg:px-5 lg:py-4">
            <RowLinks root="#adm-main" />
            <div className="mx-auto w-full max-w-[1500px]">{children}</div>
          </main>
          {/* Same centred width as the page; the email may break before its @. The bottom padding lets the
              page scroll its last row (and, on phones, this line) up clear of the round feedback button. */}
          <footer className="px-3 pb-20 text-[11px] text-adm-faint sm:px-4 sm:pb-12 lg:px-5">
            <p className="mx-auto w-full max-w-[1500px]">
              Crazy Seal Admin · Shopify data via Supabase copy · <EmailText email={admin.email} />
            </p>
          </footer>
        </div>

        {rail && hasActivity && (
          <aside data-tour="admin-activity" aria-label="Activity" className="adm-activity sticky top-0 hidden h-screen w-[264px] shrink-0 border-l min-[1440px]:block">
            <ActivityRail activity={activity} sections={sections} close={{ label: 'Hide activity', icon: PanelRightClose, onClick: toggleRail }} />
          </aside>
        )}

        {/* Crazy Curtis: the round seal button in the corner (data-tour="admin-feedback" is on it, for the tour).
            Not on Curtis Live's own page, where he'd sit over the conversation. */}
        {!pathname.startsWith('/portal/admin/live') && <CurtisLauncher firstName={admin.name.split(' ')[0]} email={admin.email} pageLabel={crumbs(pathname).join(' › ')} status={curtis} unreadTickets={badges.myTickets} />}
        {/* "Add the admin to your home screen" once in a while (on a computer, "to your phone"), and the steps a ?home-screen=1 link asks for (src/lib/home-screen/settings.ts). */}
        <AdminHomeScreenPopup userKey={admin.email} />

        <AnimatePresence>
          {activityOpen && (
            <motion.div className="fixed inset-0 z-50 min-[1440px]:hidden" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
              <button aria-label="Close activity" className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => setActivityPath(null)} />
              <motion.aside
                ref={activityPanel}
                role="dialog"
                aria-modal="true"
                aria-label="Activity"
                tabIndex={-1}
                initial={{ x: '100%' }}
                animate={{ x: 0 }}
                exit={{ x: '100%' }}
                transition={{ type: 'spring', stiffness: 340, damping: 36 }}
                className="adm-activity absolute inset-y-0 right-0 w-[290px] max-w-[88vw] border-l shadow-2xl"
              >
                <ActivityRail
                  activity={activity}
                  sections={sections}
                  close={{ label: 'Close activity', icon: X, onClick: () => setActivityPath(null) }}
                  onNavigate={() => setActivityPath(null)}
                />
              </motion.aside>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
    </CurtisTrayProvider>
    </TourProvider>
  )
}

/** Expands or collapses the desktop sidebar. Sits on the sidebar's edge, level with the top bar. */
function NavToggle({ collapsed, onClick, className }: { collapsed: boolean; onClick: () => void; className?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
      aria-expanded={!collapsed}
      title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
      className={twMerge(
        'absolute -right-3 top-3 grid h-6 w-6 place-items-center rounded-full border border-[rgb(120_175_240/0.45)] bg-[#174a86] text-[#dbe6f3] shadow-[0_2px_10px_-2px_rgb(0_0_0/0.6)] transition hover:bg-[#2f80d8] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-adm-gold',
        className,
      )}
    >
      {collapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronLeft className="h-3.5 w-3.5" />}
    </button>
  )
}

/** An email that may wrap before its @ (and nowhere else unless it must). */
function EmailText({ email }: { email: string }) {
  const at = email.indexOf('@')
  if (at <= 0) return <span className="[overflow-wrap:anywhere]">{email}</span>
  return (
    <span className="[overflow-wrap:anywhere]">
      {email.slice(0, at)}
      <wbr />
      {email.slice(at)}
    </span>
  )
}

/**
 * Fits without scrolling on desktop: rows shrink from 34px towards 25px as
 * the window gets shorter (flex shrink outside a category, a vh-based height
 * inside one), and category headings shrink from 34px to 28px. Only below
 * that does the nav scroll (and in the mobile drawer). Overview is the
 * biggest link. Each category folds open and closed; only Sales starts open.
 */
function Sidebar({
  pathname,
  admin,
  sections,
  badges,
  collapsed,
}: {
  pathname: string
  admin: AdminShellProps['admin']
  sections: AdminSection[]
  badges: AdminShellProps['badges']
  collapsed: boolean
}) {
  const active = activeHref(pathname)
  const can = (section: AdminSection) => sections.includes(section)
  const groups = GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => can(i.section)) })).filter((g) => g.items.length)
  const links = QUICK_LINKS.filter((l) => !l.any || l.any.some(can))
  const openGroups = useOpenGroups()

  return (
    <div className="flex h-full w-full min-w-0 flex-col">
      <Link
        href={can('today') ? '/portal/admin/today/' : '/portal/admin/'}
        title="Crazy Seal Admin"
        className={twMerge('flex shrink-0 items-center gap-2.5', collapsed ? 'h-12 justify-center px-2' : 'h-14 px-4')}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={LOGO} alt="" className={twMerge('w-auto shrink-0 drop-shadow-[0_2px_12px_rgb(108_182_255/0.35)]', collapsed ? 'h-9' : 'h-10')} />
        {collapsed ? (
          <span className="sr-only">Crazy Seal Admin</span>
        ) : (
          <span className="leading-none">
            <span className="block text-[18px] font-bold tracking-[-0.02em] text-white font-[family-name:var(--font-display)]">Crazy Seal</span>
            <span className="mt-1 block text-[10px] font-semibold uppercase tracking-[0.34em] text-[#9fb6d3]">Admin</span>
          </span>
        )}
      </Link>

      <nav className={twMerge('scrollbar-none flex min-h-0 flex-1 flex-col overflow-y-auto pb-2', collapsed ? 'px-2' : 'px-3')} aria-label="Admin">
        {can('today') && <NavLink item={TODAY} on={pathname === '/portal/admin/today'} collapsed={collapsed} big />}
        {can('help') && <NavLink item={LIVE} on={pathname === '/portal/admin/live'} collapsed={collapsed} />}
        {can('overview') && <NavLink item={OVERVIEW} on={pathname === '/portal/admin'} collapsed={collapsed} big />}

        {groups.map((g, gi) => {
          const links = g.items.map((item) => (
            <NavLink
              key={item.href}
              item={item}
              on={norm(item.href) === active}
              collapsed={collapsed}
              count={item.badge ? (badges[item.badge] ?? 0) : 0}
              countTone={item.badge === 'openOrders' ? 'blue' : 'gold'}
            />
          ))
          // Icon-only sidebar: no heading to click, so each category just lists its icons under a divider.
          if (collapsed) {
            return (
              <React.Fragment key={g.id}>
                <GroupDivider label={g.label} />
                {links}
              </React.Fragment>
            )
          }
          // What the closed heading shows so nothing waiting gets hidden.
          const waiting = g.items.flatMap((i) => (i.badge && (badges[i.badge] ?? 0) > 0 ? [{ badge: i.badge, count: badges[i.badge] ?? 0 }] : []))
          return (
            <FoldingGroup
              key={g.id}
              label={g.label}
              help={{ what: g.help, points: g.items.map((i) => `${i.label}: ${i.help}`) }}
              tour={gi === 0 ? 'admin-fold' : undefined}
              open={openGroups.ids.includes(g.id)}
              onToggle={(next) => openGroups.set(g.id, next)}
              hasActive={g.items.some((i) => norm(i.href) === active)}
              waiting={{
                count: waiting.reduce((n, w) => n + w.count, 0),
                tone: waiting.some((w) => w.badge !== 'openOrders') ? 'gold' : 'blue',
                words: waiting.map((w) => `${w.count} ${BADGE_WORDS[w.badge]}`).join(', '),
              }}
            >
              {links}
            </FoldingGroup>
          )
        })}

        {can('help') && (
          <>
            {collapsed ? <GroupDivider label="Help" /> : <div aria-hidden="true" className={twMerge('mx-1 my-1.5 border-t', SIDE_LINE)} />}
            <div data-tour="admin-support" className="contents">
              <NavLink item={HELP} on={norm(HELP.href) === active} collapsed={collapsed} count={badges.myTickets} />
            </div>
          </>
        )}

        {collapsed && links.length > 0 && <GroupDivider label="Links" />}
        {collapsed && links.map((l) => <QuickLink key={l.href} link={l} collapsed />)}
      </nav>

      {!collapsed && links.length > 0 && (
        <div className="grid shrink-0 gap-1 px-3 pb-2" style={{ gridTemplateColumns: `repeat(${links.length}, minmax(0, 1fr))` }}>
          {links.map((l) => (
            <QuickLink key={l.href} link={l} collapsed={false} />
          ))}
        </div>
      )}

      <div className={twMerge('flex shrink-0 items-center gap-2 border-t py-2', SIDE_LINE, collapsed ? 'justify-center px-2' : 'px-3')}>
        <AccountMenu admin={admin} compact={collapsed} />
        {!collapsed && (
          <form action={adminSignOut}>
            <button
              className="grid h-8 w-8 place-items-center rounded-full text-[#9fb6d3] transition hover:bg-white/10 hover:text-white"
              aria-label="Sign out"
              title="Sign out"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </form>
        )}
      </div>
    </div>
  )
}

/** The icon-only sidebar's stand-in for a category heading: a line, with the name for screen readers. */
function GroupDivider({ label }: { label: string }) {
  return (
    <p className={twMerge('mx-2 my-1 shrink-0 border-t', SIDE_LINE)}>
      <span className="sr-only">{label}</span>
    </p>
  )
}

/**
 * Remembers which sidebar categories are open in this browser, as a JSON list of group ids. v2
 * (2026-12-06): everyone started again with only Sales open, when categories stopped staying open
 * on their own pages.
 */
const OPEN_GROUPS_KEY = 'cs_admin_open_groups_v2'
const openGroupsListeners = new Set<() => void>()
/** Stands in for localStorage when the browser blocks it, so folding still works on this page. */
let openGroupsFallback: string | null = null

function openGroupsSnapshot(): string | null {
  if (openGroupsFallback !== null) return openGroupsFallback
  try {
    return window.localStorage.getItem(OPEN_GROUPS_KEY)
  } catch {
    return null
  }
}

function subscribeOpenGroups(onChange: () => void) {
  openGroupsListeners.add(onChange)
  // Folding in another tab.
  const onStorage = (e: StorageEvent) => {
    if (e.key === OPEN_GROUPS_KEY) onChange()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    openGroupsListeners.delete(onChange)
    window.removeEventListener('storage', onStorage)
  }
}

function parseOpenGroups(raw: string | null): string[] {
  if (raw === null) return DEFAULT_OPEN_GROUPS
  try {
    const v: unknown = JSON.parse(raw)
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : DEFAULT_OPEN_GROUPS
  } catch {
    return DEFAULT_OPEN_GROUPS
  }
}

function setGroupOpen(id: string, open: boolean) {
  const rest = parseOpenGroups(openGroupsSnapshot()).filter((g) => g !== id)
  const value = JSON.stringify(open ? [...rest, id] : rest)
  try {
    window.localStorage.setItem(OPEN_GROUPS_KEY, value)
    openGroupsFallback = null
  } catch {
    openGroupsFallback = value
  }
  openGroupsListeners.forEach((l) => l())
}

/**
 * The categories open in this browser. The server can't see localStorage, so
 * it and the hydrating render use the defaults (only Sales open); React then
 * swaps in the stored list, so the two renders always agree.
 */
function useOpenGroups() {
  const raw = useSyncExternalStore(subscribeOpenGroups, openGroupsSnapshot, () => null)
  const ids = useMemo(() => parseOpenGroups(raw), [raw])
  return { ids, set: setGroupOpen }
}

/**
 * A sidebar category whose heading opens and closes it, also while one of its
 * pages is the current one (the heading is then white with a gold dot, so a
 * closed category still shows where you are). While closed, the heading
 * shows the total of any badges inside so nothing waiting gets hidden.
 */
function FoldingGroup({
  label,
  help,
  tour,
  open: chosen,
  onToggle,
  hasActive,
  waiting,
  children,
}: {
  label: string
  /** What the category holds; its "?" sits beside the heading (a button can't hold another). */
  help: Help
  /** The welcome tour's address for this heading (the first category's: "Fold up the menu"). */
  tour?: string
  open: boolean
  onToggle: (open: boolean) => void
  hasActive: boolean
  waiting: { count: number; tone: 'blue' | 'gold'; words: string }
  children: React.ReactNode
}) {
  const id = useId()
  const reduceMotion = useReducedMotion()
  // Only animate folds the admin asks for, not the swap to the remembered state after loading.
  const [animated, setAnimated] = useState(false)
  const open = chosen
  const toggle = () => {
    setAnimated(true)
    onToggle(!open)
  }
  return (
    <div className={twMerge('mt-1.5 flex shrink-0 flex-col border-t pt-1.5', SIDE_LINE)}>
      <div className="flex items-center">
      <button
        type="button"
        id={`${id}-heading`}
        data-tour={tour}
        onClick={toggle}
        aria-expanded={open}
        aria-controls={open ? `${id}-panel` : undefined}
        className={twMerge(
          'group/fold flex min-h-[clamp(28px,3.6vh,34px)] min-w-0 flex-1 items-center gap-2 rounded-lg py-0.5 pl-3 pr-2 text-left text-[15px] font-semibold tracking-[0.005em] transition-colors hover:bg-white/[0.07] hover:text-white',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-adm-gold',
          hasActive ? 'text-white' : 'text-[#e2ecf8]',
        )}
      >
        {/* A long name ("Warranties & projects") is set a touch smaller to fit on one line, and
            wraps to a second rather than being cut off when it still doesn't. */}
        <span className={twMerge('line-clamp-2 min-w-0 flex-1 leading-[1.15]', label.length > 18 && 'text-[14px] tracking-[-0.005em]')}>{label}</span>
        {hasActive && !open && (
          <span aria-hidden="true" title="You're on one of its pages" className="h-1.5 w-1.5 shrink-0 rounded-full bg-adm-gold shadow-[0_0_8px_rgb(245_197_66/0.9)]" />
        )}
        {!open && waiting.count > 0 && (
          <span
            title={waiting.words}
            className={twMerge(
              'grid h-[18px] min-w-[18px] place-items-center rounded-full px-1.5 text-[10.5px] font-bold tabular-nums',
              waiting.tone === 'gold' ? 'bg-adm-gold text-adm-gold-ink' : 'bg-[#2f80d8] text-white',
            )}
          >
            <span aria-hidden="true">{waiting.count}</span>
            <span className="sr-only">, {waiting.words}</span>
          </span>
        )}
        <ChevronDown
          aria-hidden="true"
          strokeWidth={2.2}
          className={twMerge(
            'h-4 w-4 shrink-0 transition-transform duration-200 motion-reduce:transition-none',
            open ? 'rotate-0' : '-rotate-90',
            'text-[#c9d9ec] group-hover/fold:text-white',
          )}
        />
      </button>
      <InfoTip label={label} help={help} size="xs" tone="light" />
      </div>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            key="items"
            id={`${id}-panel`}
            role="group"
            aria-labelledby={`${id}-heading`}
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: animated && !reduceMotion ? 0.18 : 0, ease: 'easeOut' }}
            className="overflow-hidden"
          >
            {/* Rows here can't flex-shrink (the panel sizes to them), so they scale with the window height instead. */}
            <div className="flex flex-col pt-0.5 [&>a]:basis-[clamp(25px,3.6vh,34px)]">{children}</div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

const ROW = 'group relative flex min-h-[25px] shrink basis-[34px] items-center rounded-lg text-[13.5px] transition'

function NavLink({
  item,
  on,
  collapsed,
  count = 0,
  countTone = 'blue',
  big = false,
}: {
  item: Item
  on: boolean
  collapsed: boolean
  count?: number
  countTone?: 'blue' | 'gold'
  /** Overview: the biggest link in the sidebar. */
  big?: boolean
}) {
  const Icon = item.icon
  return (
    <Link
      href={item.href}
      aria-current={on ? 'page' : undefined}
      aria-label={collapsed ? item.label : undefined}
      title={collapsed ? item.label : undefined}
      className={twMerge(
        ROW,
        big && 'min-h-[32px] basis-[42px] text-[18px] font-bold tracking-[-0.01em]',
        collapsed ? 'justify-center px-0' : 'gap-3 px-3',
        on
          ? 'bg-gradient-to-r from-[rgb(56_140_230/0.45)] to-[rgb(56_140_230/0.14)] font-semibold text-white shadow-[inset_0_0_0_1px_rgb(120_175_240/0.3)]'
          : 'text-[#e8f0fa] hover:bg-white/[0.07] hover:text-white',
        big && 'font-bold',
      )}
    >
      {on && (
        <span
          aria-hidden="true"
          className={twMerge('absolute inset-y-1 w-[3px] rounded-r-full bg-adm-gold shadow-[0_0_12px_rgb(245_197_66/0.85)]', collapsed ? '-left-2' : '-left-3')}
        />
      )}
      <Icon strokeWidth={big ? 2.1 : 1.9} className={twMerge('shrink-0 transition', big ? 'h-5 w-5' : 'h-[18px] w-[18px]', on ? 'text-adm-gold-bright' : 'text-[#cddcee] group-hover:text-white')} />
      {!collapsed && <span className="flex-1 truncate">{item.label}</span>}
      {count > 0 &&
        (collapsed ? (
          <span
            aria-hidden="true"
            className={twMerge('absolute right-2 top-1 h-2 w-2 rounded-full ring-2 ring-[#113766]', countTone === 'gold' ? 'bg-adm-gold' : 'bg-[#2f80d8]')}
          />
        ) : (
          <span
            className={twMerge(
              'grid h-5 min-w-5 place-items-center rounded-full px-1.5 text-[10.5px] font-bold tabular-nums',
              countTone === 'gold' ? 'bg-adm-gold text-adm-gold-ink' : 'bg-[#2f80d8] text-white',
            )}
          >
            {count}
          </span>
        ))}
    </Link>
  )
}

function QuickLink({ link, collapsed }: { link: (typeof QUICK_LINKS)[number]; collapsed: boolean }) {
  const Icon = link.icon
  return (
    <a
      href={link.href}
      target="_blank"
      rel="noopener noreferrer"
      title={link.title}
      aria-label={collapsed ? link.title : undefined}
      className={
        collapsed
          ? twMerge(ROW, 'justify-center text-[#b9cde6] hover:bg-white/[0.07] hover:text-white')
          : 'flex h-8 min-w-0 items-center justify-center gap-1 rounded-lg bg-white/[0.06] px-1 text-[11.5px] font-medium text-[#dbe6f3] shadow-[inset_0_0_0_1px_rgb(120_175_240/0.22)] transition hover:bg-white/[0.12] hover:text-white'
      }
    >
      <Icon strokeWidth={1.9} className={collapsed ? 'h-[18px] w-[18px] shrink-0' : 'h-3.5 w-3.5 shrink-0'} />
      {!collapsed && <span className="truncate">{link.label}</span>}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  )
}

function TopBar({
  pathname,
  sections,
  hasActivity,
  sync,
  rail,
  theme,
  onMenu,
  onToggleRail,
  onToggleTheme,
  onOpenActivity,
}: {
  pathname: string
  sections: AdminSection[]
  hasActivity: boolean
  sync: AdminShellProps['sync']
  rail: boolean
  theme: AdminTheme
  onMenu: () => void
  onToggleRail: () => void
  onToggleTheme: () => void
  onOpenActivity: () => void
}) {
  const [section, page] = crumbs(pathname)
  const sales = sections.includes('orders') || sections.includes('customers')
  const iconBtn = 'grid h-8 w-8 shrink-0 place-items-center rounded-md border border-adm-line text-adm-soft transition hover:border-adm-blue-bright/50 hover:text-adm-ink'
  return (
    <header className="sticky top-0 z-30 flex h-12 items-center gap-1.5 border-b border-adm-line bg-adm-bg/70 px-3 backdrop-blur-xl max-[359px]:gap-1 max-[359px]:px-2 sm:gap-2 sm:px-4 lg:px-5">
      <button onClick={onMenu} data-tour="admin-menu" className={twMerge(iconBtn, 'lg:hidden')} aria-label="Open menu">
        <Menu className="h-4 w-4" />
      </button>
      <p className="min-w-0 truncate text-[13px] font-semibold">
        <span className="hidden text-adm-muted sm:inline">{section} / </span>
        {page}
      </p>
      <span data-tour="admin-help" className="contents">
        <InfoTip label="This admin" help={adminHelp(sales, hasActivity)} className="-ml-1" />
      </span>

      {!sales && <span className="ml-auto" />}
      {/* Below md there's no room for the box: a button opens the Search page, which has its own. */}
      {sales && (
        <Link href="/portal/admin/search/" data-tour="admin-search" className={twMerge(iconBtn, 'ml-auto md:hidden')} aria-label="Search orders and customers" title="Search">
          <Search className="h-4 w-4" />
        </Link>
      )}
      {sales && (
      <form action="/portal/admin/search/" method="get" role="search" data-tour="admin-search" className="relative ml-auto hidden w-64 md:block">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-adm-faint" />
        <input
          type="search"
          name="q"
          placeholder="Search orders, customers…"
          aria-label="Search orders and customers"
          className="h-8 w-full rounded-md border border-adm-line bg-adm-input pl-8 pr-2.5 text-base text-adm-ink placeholder:text-adm-faint sm:text-[12.5px] focus:border-adm-blue-bright focus:outline-none focus:ring-2 focus:ring-adm-blue-bright/25"
        />
      </form>
      )}
      {sales && <SyncButton sync={sync} />}
      <TourButton className="h-8 rounded-md border border-adm-line px-1 text-[12px] font-semibold text-adm-soft transition hover:border-adm-blue-bright/50 hover:text-adm-ink sm:pr-2.5" />
      <button
        onClick={onToggleTheme}
        className={iconBtn}
        aria-label={theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme'}
        title={theme === 'light' ? 'Dark theme' : 'Light theme'}
      >
        {theme === 'light' ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
      </button>
      {/* Wide screens: the rail hides itself (its own button); this brings it back. */}
      {hasActivity && !rail && (
      <button onClick={onToggleRail} data-tour="admin-activity-toggle" className={twMerge(iconBtn, 'hidden min-[1440px]:grid')} aria-label="Show activity" title="Show activity">
        <PanelRightOpen className="h-4 w-4" />
      </button>
      )}
      {hasActivity && (
      <button onClick={onOpenActivity} data-tour="admin-activity-toggle" className={twMerge(iconBtn, 'min-[1440px]:hidden')} aria-label="Show activity" title="Activity">
        <PanelRightOpen className="h-4 w-4" />
      </button>
      )}
    </header>
  )
}

/** The top bar's "?": how the admin is laid out, for someone opening it for the first time. */
function adminHelp(sales: boolean, activity: boolean): Help {
  return {
    what: 'This is the Crazy Seal admin: the staff side of the website. It is where we look after orders, customers, contractors and the website itself.',
    points: [
      'The menu on the left lists every area. Click a heading, like Sales, to open or close it. Its ? says what is inside.',
      'A number beside a menu item counts things waiting for someone, like orders to ship.',
      ...(sales
        ? [
            'Search, at the top, finds orders and customers by order number, name, email, phone, company or product.',
            'The Synced button copies the newest orders and customers from Shopify, the system that runs our online store. It also happens on its own.',
          ]
        : []),
      ...(activity ? ['Activity, on the right, shows what is happening now: orders to ship and new dealer applications.'] : []),
      'The sun or moon button switches between a light and a dark screen.',
      'The Tour button, with the seal, walks you through the admin again.',
      'Anywhere you see a ?, point at it or tap it to read what that thing means.',
    ],
  }
}

function SyncButton({ sync }: { sync: AdminShellProps['sync'] }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [note, setNote] = useState<string | null>(null)
  const label = pending ? 'Syncing…' : sync.lastSyncedAt ? `Synced ${ago(sync.lastSyncedAt)}` : 'Not synced'

  return (
    <div data-tour="admin-sync" className="flex shrink-0 items-center gap-2">
      {note && <span className="hidden text-[11px] text-adm-muted xl:inline">{note}</span>}
      {/* Phones: just the icon (the dot on its corner), so the page name keeps its room; the words stay for screen readers and in the tooltip. */}
      <button
        onClick={() =>
          start(async () => {
            const r = await syncShopifyNow()
            setNote(r.error ? 'Sync failed — showing saved data' : `+${r.orders} orders · +${r.customers} customers${r.hasMore ? ' · more on next sync' : ''}`)
            router.refresh()
          })
        }
        disabled={pending}
        title={sync.error ? `${label}. Last sync error: ${sync.error}` : `${label}. Pull the latest orders and customers from Shopify`}
        suppressHydrationWarning
        className={twMerge(
          'relative inline-flex h-8 w-8 items-center justify-center gap-1.5 rounded-md border text-[12px] font-medium transition disabled:opacity-70 sm:w-auto sm:px-2.5',
          sync.error ? 'border-red-400/40 text-adm-red' : 'border-adm-line text-adm-soft hover:border-adm-blue-bright/50 hover:text-adm-ink',
        )}
      >
        <span aria-hidden="true" className={twMerge('absolute right-1 top-1 h-1.5 w-1.5 rounded-full sm:static', sync.error ? 'bg-red-400' : 'bg-adm-green')} />
        <RefreshCw className={twMerge('h-3.5 w-3.5', pending && 'animate-spin')} />
        <span className="sr-only whitespace-nowrap sm:not-sr-only" suppressHydrationWarning>
          {label}
        </span>
      </button>
    </div>
  )
}

function RailSection({ title, help, aside, children }: { title: string; help: Help; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="border-b border-adm-line px-3 py-2.5">
      <h3 className="mb-1.5 flex items-center gap-0.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-adm-muted">
        {title}
        <InfoTip label={title} help={help} size="xs" tone="light" className="-my-1" />
        <span className="ml-auto">{aside}</span>
      </h3>
      {children}
    </section>
  )
}

/**
 * What's happening now: orders to ship, the latest orders, dealer applications
 * and the Shopify sync, on dark green glass in both themes (.adm-activity in
 * globals.css). Its close button sits in its own header: Hide activity on wide
 * screens, Close in the drawer (which also closes when a link is followed).
 */
function ActivityRail({
  activity,
  sections,
  close,
  onNavigate: onClose,
}: {
  activity: Activity
  sections: AdminSection[]
  close: { label: string; icon: LucideIcon; onClick: () => void }
  onNavigate?: () => void
}) {
  const { toShip, latest, applications, sync } = activity
  const orders = sections.includes('orders')
  const CloseIcon = close.icon
  return (
    <div className="scrollbar-none flex h-full flex-col overflow-y-auto">
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-adm-line px-3">
        <h2 className="text-[15px] font-bold tracking-[-0.01em] text-adm-ink">Activity</h2>
        {/* A solid lime pill with a beating dot, so "live" stands out on the green. */}
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[#c4f58a] px-2 py-0.5 text-[10.5px] font-extrabold uppercase tracking-[0.12em] text-[#0b2a18] shadow-[0_0_14px_-2px_rgb(196_245_138/0.75)]">
          <span aria-hidden="true" className="relative flex h-2 w-2">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#16a34a] opacity-75 motion-reduce:animate-none" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-[#15803d]" />
          </span>
          Live
        </span>
        <InfoTip
          label="Activity"
          tone="light"
          help={{
            what: 'What is happening right now, so you can see what needs doing without opening each page.',
            points: [
              ...(orders
                ? [
                    'The gold box counts orders not fully shipped yet. Cancelled orders are left out. Click it to see them.',
                    'Latest orders are the five newest orders. Click one to open it.',
                  ]
                : []),
              ...(sections.includes('applications') ? ['Dealer applications are businesses asking to sell or install Crazy Seal.'] : []),
              'It updates each time you open a page.',
            ],
          }}
        />
        <button
          type="button"
          data-drawer-close
          onClick={close.onClick}
          className="ml-auto grid h-7 w-7 place-items-center rounded-md border border-adm-line text-adm-soft transition hover:bg-white/10 hover:text-adm-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-adm-gold"
          aria-label={close.label}
          title={close.label}
        >
          <CloseIcon className="h-3.5 w-3.5" />
        </button>
      </div>

      {orders && (
        <>
          <div className="px-3 py-2.5">
            <Link
              href="/portal/admin/orders/?tab=open&range=all"
              onClick={onClose}
              className="group flex items-center gap-2.5 rounded-lg border border-adm-gold/45 bg-gradient-to-br from-adm-gold/15 to-adm-gold/[0.04] px-2.5 py-2 transition hover:border-adm-gold/70"
            >
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-md bg-adm-gold/15 text-adm-gold-text">
                <Truck className="h-4 w-4" />
              </span>
              <span className="min-w-0 flex-1 leading-tight">
                <span className="block text-[12.5px] font-semibold text-adm-gold-text">
                  {toShip.count} {toShip.count === 1 ? 'order' : 'orders'} waiting to ship
                </span>
                <span className="block text-[11px] text-adm-soft">{toShip.oldest ? `Oldest is ${toShip.oldest}` : 'Everything has shipped'}</span>
              </span>
              <ArrowRight className="h-3.5 w-3.5 text-adm-gold-text transition group-hover:translate-x-0.5" />
            </Link>
          </div>

          <RailSection
            title="Latest orders"
            help="The five newest orders, newest first, with who placed them, the total and how long ago. A cancelled order shows $0."
            aside={
              <Link href="/portal/admin/orders/?range=all" onClick={onClose} className="normal-case tracking-normal text-adm-blue-bright hover:underline">
                All
              </Link>
            }
          >
            <ul className="space-y-0.5">
              {latest.map((o) => (
                <li key={o.key}>
                  <Link
                    href={o.legacyId ? `/portal/admin/orders/${o.legacyId}/` : '/portal/admin/orders/'}
                    onClick={onClose}
                    className="flex items-center gap-2 rounded-md px-1.5 py-1 transition hover:bg-adm-ink/[0.05]"
                  >
                    <span className="grid h-6 w-6 shrink-0 place-items-center rounded bg-adm-blue/20 text-adm-blue-bright">
                      <ShoppingCart className="h-3 w-3" />
                    </span>
                    <span className="min-w-0 flex-1 leading-tight">
                      <span className="block truncate text-[12px] font-medium">
                        {o.name} <span className="font-normal text-adm-soft">· {o.customer}</span>
                      </span>
                      <span className="block text-[10.5px] text-adm-muted">
                        {o.total} · {o.when}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </RailSection>
        </>
      )}

      {sections.includes('applications') && (
        <RailSection
          title="Dealer applications"
          help={{
            what: 'Businesses that filled in the form on our website to become a dealer. The newest three are listed here.',
            points: ['The gold number counts the ones still marked New.', 'Review applications opens the full list, where you can answer them.'],
          }}
          aside={
            applications.count > 0 ? (
              <span className="rounded bg-adm-gold px-1.5 text-[10px] font-bold leading-4 tracking-normal text-adm-gold-ink">{applications.count}</span>
            ) : undefined
          }
        >
          <ul className="mb-2 space-y-1">
            {applications.latest.map((a) => (
              <li key={a.id} className="flex items-baseline justify-between gap-2 text-[12px]">
                <span className="truncate">{a.label}</span>
                <span className="shrink-0 text-[10.5px] text-adm-muted">{a.when}</span>
              </li>
            ))}
          </ul>
          <Link
            href="/portal/admin/dealers/applications/"
            onClick={onClose}
            className="flex h-8 items-center justify-center gap-1.5 rounded-md bg-gradient-to-b from-adm-gold-bright to-adm-gold text-[12px] font-semibold text-adm-gold-ink shadow-[0_4px_14px_-6px_rgb(245_197_66/0.8)] transition hover:brightness-105"
          >
            Review applications <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </RailSection>
      )}

      {orders && (
        <RailSection
          title="Sync status"
          help={{
            what: 'This admin keeps its own copy of our Shopify orders and customers, so pages load fast. Shopify is the system that runs our online store.',
            points: [
              'Connected means the last copy worked. Sync error means it failed, and the pages show the last good copy.',
              'Last sync is how long ago new orders and customers were copied over.',
              'Orders in history is how many orders this admin has copied so far.',
              'To copy the newest ones now, click the Synced button at the top.',
            ],
          }}
        >
          <dl className="space-y-1 text-[12px]">
            <div className="flex items-center justify-between gap-2">
              <dt className="flex items-center gap-1.5">
                <span aria-hidden="true" className={twMerge('h-1.5 w-1.5 rounded-full', sync.error ? 'bg-red-400' : 'bg-adm-green')} />
                Shopify
              </dt>
              <dd className={sync.error ? 'text-adm-red' : 'text-adm-green'}>{sync.error ? 'Sync error' : 'Connected'}</dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-adm-muted">Last sync</dt>
              <dd>{sync.lastSyncedAt ? sync.when : 'Never'}</dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-adm-muted">Orders in history</dt>
              <dd className="tabular-nums">{sync.ordersInHistory.toLocaleString()}</dd>
            </div>
          </dl>
        </RailSection>
      )}
    </div>
  )
}
