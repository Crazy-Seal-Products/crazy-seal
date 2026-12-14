'use client'

import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, useTransition } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'framer-motion'
import {
  BookOpen,
  CalendarRange,
  ChevronDown,
  ClipboardCheck,
  FileCheck2,
  HardHat,
  Layers,
  SlidersHorizontal,
  Warehouse,
  Calculator,
  CircleUserRound,
  ExternalLink,
  Eye,
  FolderKanban,
  FolderOpen,
  Gift,
  GraduationCap,
  History,
  House,
  LayoutDashboard,
  ListChecks,
  LogOut,
  Moon,
  PackagePlus,
  Palette,
  ShieldCheck,
  ShoppingBag,
  Sun,
  Users,
  UsersRound,
  type LucideIcon,
  type LucideProps,
} from 'lucide-react'
import type { NavGroup, NavIcon, PortalView } from '@/lib/contractor/nav'
import { PORTAL_INTRO_COOKIE, PORTAL_LIGHT_CLASS, themeStyle, type PortalTheme } from '@/lib/contractor/theme'
import { setPortalTheme } from '@/lib/contractor/theme-actions'
import { InfoTip, type Help } from './InfoTip'
import { PortalCurtis, type PortalCurtisStatus } from './curtis/PortalCurtis'
import { ProfileMenu, ProfileMenuItem, useCloseProfileMenu } from './ProfileMenu'
import { PricesProvider } from './prices'
import { ViewSwitch } from './ViewSwitch'
import { StaleViewGuard } from './StaleViewGuard'
import { TourButton, TourProvider } from '@/components/onboarding/tour'
import { navTourId, portalTourSteps } from '@/components/onboarding/portal-tour'
import { MASCOT_HEAD } from '@/components/onboarding/mascot'
import { PortalHomeScreen, PortalHomeScreenItem } from '@/components/home-screen/portal'
import { CONTRACTOR_SIGN_IN } from '@/lib/contractor/next-path'

const CS_LOGO = 'https://media.crazyseal.com/site-assets/wp-media/2019/03/CRAZY-SEAL-LOGO-1000x800-400x320.png'
const EASE = [0.16, 1, 0.3, 1] as const
const INTRO_MS = 2900
const SETTLE_MS = 900

/**
 * Crazy Curtis's face where a menu icon goes, for the Crazy Curtis item (the help page): the round
 * head the Tour button has. It stands in for a Lucide icon, so the welcome tour's list of the menu
 * shows it too; only its size classes matter.
 */
function CurtisFace({ className }: LucideProps) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={MASCOT_HEAD} alt="" className={`${className ?? ''} scale-[1.2] rounded-full bg-gradient-to-b from-[#e3f1ff] to-[#9cc8f2]`} />
}

const ICONS: Record<NavIcon, LucideIcon> = {
  dashboard: LayoutDashboard,
  home: House,
  build: PackagePlus,
  projects: FolderKanban,
  customers: Users,
  quotes: Calculator,
  catalog: BookOpen,
  portfolio: Layers,
  roofs: Warehouse,
  inspections: ClipboardCheck,
  estimates: FileCheck2,
  planning: CalendarRange,
  documents: FolderOpen,
  jobs: HardHat,
  systems: SlidersHorizontal,
  customerview: Eye,
  orders: ShoppingBag,
  warranties: ShieldCheck,
  training: GraduationCap,
  resources: FolderOpen,
  brand: Palette,
  team: UsersRound,
  activity: History,
  rewards: Gift,
  support: CurtisFace as unknown as LucideIcon,
  account: CircleUserRound,
  start: ListChecks,
}

export interface FrameViewer {
  name: string
  firstName: string
  roleLabel: string
  /** The company, or for an account on no team its business name or own name. */
  contractorName: string
  /** Null for an account on no contractor's team (the personal portal). */
  contractorId: string | null
  /** The contractor's public page address (crazyseal.com/contractor/<slug>), shown in the top bar. */
  slug: string | null
  /** "Crazy Seal contractor since 2023", or "Pro account since 2025". */
  since: string
  theme: PortalTheme
  /**
   * Set in View as. back: where Back to admin goes if the view didn't record the page it was opened from.
   * mark: the view's tag, to catch a tab whose view was replaced or ended in another tab (StaleViewGuard).
   */
  viewAs: { adminName: string; back: string; mark: string | null } | null
  /** Whose portal this is, for the once-per-session intro. */
  introKey: string
  /**
   * Crazy Curtis in the corner: whether he answers (or his box sends to the team instead), how many
   * of their requests have an unread reply, whose chat this browser tab remembers, and the account
   * (for the training progress its browser keeps).
   */
  curtis: { status: PortalCurtisStatus; unread: number; chatKey: string; proUserId: string }
  /** Sees dollar amounts (prices.view): false for a Team member without See prices. Missing means yes. */
  prices?: boolean
  /**
   * A new contractor held at Get started (src/lib/onboarding/hold.ts): the menu is Get started, Crazy
   * Curtis and Account, with no View all switch until every step is done (the layout passes the simple
   * view, so there's no tour either).
   */
  held?: boolean
}

type Phase = 'intro' | 'settling' | 'ready'

function normalize(path: string | null): string {
  if (!path) return '/portal/'
  return path.endsWith('/') ? path : `${path}/`
}

/**
 * The menu link for this page: the longest one the address starts with, so a Roofs page lights only its own
 * link (/portal/roofs/inspections/ is Inspections, not Roof assets too), and a page under one (a roof's
 * record, a quote) lights the link it belongs to.
 */
function activeHref(pathname: string, hrefs: readonly string[]): string | null {
  let best: string | null = null
  for (const href of hrefs) {
    const match = href === '/portal/' ? pathname === '/portal/' : pathname.startsWith(href)
    if (match && (!best || href.length > best.length)) best = href
  }
  return best
}

function initials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase())
      .join('') || '•'
  )
}

/** The contractor's name as their brand: a monogram and wordmark, shared between the intro and the sidebar corner. */
function BrandMark({ name, theme, size }: { name: string; theme: PortalTheme; size: 'hero' | 'corner' }) {
  const hero = size === 'hero'
  return (
    <motion.div layoutId="portal-brand" className={hero ? 'flex flex-col items-center gap-5 text-center' : 'flex items-center gap-3'} transition={{ type: 'spring', stiffness: 70, damping: 16, mass: 0.9 }}>
      <motion.span
        layoutId="portal-brand-mark"
        className={`grid shrink-0 place-items-center font-black ${hero ? 'h-24 w-24 rounded-[1.75rem] text-3xl' : 'h-11 w-11 rounded-2xl text-sm'}`}
        style={{
          background: `linear-gradient(145deg, ${theme.primary}, ${theme.primaryDeep})`,
          color: theme.primaryInk,
          boxShadow: `0 18px 40px -16px ${theme.primary}, 0 0 0 1px rgba(255,255,255,0.12) inset`,
        }}
      >
        {initials(name)}
      </motion.span>
      <motion.span layoutId="portal-brand-name" className="min-w-0">
        <span
          className={`block font-extrabold leading-tight ${hero ? 'text-[clamp(2.2rem,6vw,4.5rem)] tracking-tight' : 'text-[15px]'}`}
          style={{
            backgroundImage: `linear-gradient(180deg, #FFFFFF 30%, ${theme.accent})`,
            WebkitBackgroundClip: 'text',
            backgroundClip: 'text',
            color: 'transparent',
          }}
        >
          {name}
        </span>
      </motion.span>
    </motion.div>
  )
}

/**
 * Whether this person has opened this portal in this browser before (per login and company, the
 * intro's key): the intro says "Welcome" the first time, "Welcome back" after. The server can't tell
 * (signing in stamps last_login_at before the portal loads), and so a real new contractor's first day
 * and a New contractor demo read the same. Starts as "back" (the server's render), then the browser's
 * answer, before the line fades in.
 */
/** Each portal's answer, read once per page load (so it holds while the intro plays, after it's marked). */
const firstVisits = new Map<string, boolean>()
const noFirstVisitChanges = () => () => {}

function firstVisitHere(introKey: string): boolean {
  const known = firstVisits.get(introKey)
  if (known !== undefined) return known
  const key = `cs_portal_been_here_v1:${introKey}`
  let first = false
  try {
    // Someone who closed the welcome tour here (before this key existed) has been here: "Welcome back".
    first = window.localStorage.getItem(key) === null && window.localStorage.getItem(`cs_tour_v1:portal:${introKey}`) === null
    if (first) window.localStorage.setItem(key, new Date().toISOString())
  } catch {
    // Storage blocked: "Welcome back", as before.
  }
  firstVisits.set(introKey, first)
  return first
}

function useFirstVisit(introKey: string): boolean {
  return useSyncExternalStore(noFirstVisitChanges, () => firstVisitHere(introKey), () => false)
}

function IntroOverlay({ viewer }: { viewer: FrameViewer }) {
  const t = viewer.theme
  const first = useFirstVisit(viewer.introKey)
  return (
    <motion.div
      className="fixed inset-0 z-[70] flex flex-col items-center justify-center overflow-hidden"
      style={{ backgroundColor: t.surface, backgroundImage: t.backdrop }}
      exit={{ opacity: 0, transition: { duration: 0.7, ease: EASE, delay: 0.15 } }}
    >
      <motion.div
        aria-hidden
        className="absolute h-[70vmin] w-[70vmin] rounded-full blur-[110px]"
        style={{ background: `radial-gradient(circle, ${t.primary}, ${t.accent}55 60%, transparent 70%)` }}
        initial={{ scale: 0.3, opacity: 0 }}
        animate={{ scale: [0.3, 1.15, 1], opacity: [0, 0.6, 0.38] }}
        transition={{ duration: 2.2, ease: EASE }}
      />
      {[0, 0.8].map((delay) => (
        <motion.div
          key={delay}
          aria-hidden
          className="absolute h-[44vmin] w-[44vmin] rounded-full border"
          style={{ borderColor: `${t.accent}66` }}
          initial={{ scale: 0.6, opacity: 0 }}
          animate={{ scale: [0.6, 1.7], opacity: [0.8, 0] }}
          transition={{ duration: 2.4, ease: 'easeOut', repeat: Infinity, repeatDelay: 0.2, delay }}
        />
      ))}
      <motion.div animate={{ y: [0, -14, 0] }} transition={{ duration: 3, ease: 'easeInOut', repeat: Infinity }} className="relative px-6">
        <motion.div
          initial={{ opacity: 0, scale: 0.6, filter: 'blur(18px)' }}
          animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }}
          transition={{ duration: 1.3, ease: EASE }}
          className="drop-shadow-[0_30px_60px_rgba(0,0,0,0.5)]"
        >
          <BrandMark name={viewer.contractorName} theme={t} size="hero" />
        </motion.div>
      </motion.div>
      <motion.p
        className="relative mt-10 text-center text-sm font-medium uppercase"
        style={{ color: t.muted }}
        initial={{ opacity: 0, y: 12, letterSpacing: '0.8em' }}
        animate={{ opacity: 1, y: 0, letterSpacing: '0.4em' }}
        transition={{ duration: 1.1, ease: EASE, delay: 0.6 }}
      >
        {first ? 'Welcome' : 'Welcome back'}, {viewer.firstName}
      </motion.p>
      <motion.p
        className="absolute bottom-10 flex items-center gap-2 text-[11px] tracking-[0.25em]"
        style={{ color: t.muted }}
        initial={{ opacity: 0 }}
        animate={{ opacity: 0.85 }}
        transition={{ delay: 1.1 }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={CS_LOGO} alt="" className="h-5 w-auto" /> POWERED BY CRAZY SEAL
      </motion.p>
    </motion.div>
  )
}

/**
 * The contractor portal's frame, rebuilt from Thermo's partner portal in
 * Crazy Seal's colors: a branded intro on the first visit of a session (the
 * contractor's name glows in, then floats into the sidebar corner), a sidebar
 * whose menu items slide in with a highlight that springs to the active page,
 * a slim top bar with the company's page address, the View as banner for
 * Crazy Seal staff, and the feedback button on every page.
 */
export function PortalFrame({
  nav,
  view,
  viewer,
  playIntro,
  children,
}: {
  nav: NavGroup[]
  /** The simple portal (one short menu, the default) or View all (every group). */
  view: PortalView
  viewer: FrameViewer
  playIntro: boolean
  children: React.ReactNode
}) {
  const pathname = normalize(usePathname())
  const t = viewer.theme
  const [phase, setPhase] = useState<Phase>(playIntro ? 'intro' : 'ready')
  const timers = useRef<number[]>([])

  const startTimers = useCallback(() => {
    timers.current.forEach(clearTimeout)
    timers.current = [window.setTimeout(() => setPhase('settling'), INTRO_MS), window.setTimeout(() => setPhase('ready'), INTRO_MS + SETTLE_MS)]
  }, [])

  useEffect(() => {
    if (playIntro) {
      // Mark it played for this browser session, so it shows once per sign-in (and once per View as).
      document.cookie = `${PORTAL_INTRO_COOKIE}=${encodeURIComponent(viewer.introKey)}; path=/portal; samesite=lax`
      startTimers()
    }
    const pending = timers.current
    return () => pending.forEach(clearTimeout)
  }, [playIntro, startTimers, viewer.introKey])

  const showContent = phase !== 'intro'
  // The main column's colors: the light look's white pages, or the sidebar's own.
  const m = t.content ?? t
  const flatNav = nav.flatMap((g) => g.items)
  const current = activeHref(
    pathname,
    flatNav.map((i) => i.href),
  )
  // Phones: the welcome tour points at each menu group's first button in the row at the top.
  const groupStarts = new Map(nav.map((g) => [g.items[0]?.href, navTourId(g.label)]))
  // The sidebar's groups this browser folded up (all open until someone folds one).
  // (Their own portal reads the folds this browser kept before they were per person; View as doesn't.)
  // (View as's intro key is its own already, ending in :view.)
  const foldScope = viewer.introKey
  const folded = useFoldedGroups(foldScope, !viewer.viewAs)
  // The tour's "fold up the menu" step points at the first group's name.
  const firstGroup = nav.find((g) => g.label)?.label ?? null
  // Menu items a shade lighter than the theme's muted grey-blue, so they read easily.
  const itemColor = `color-mix(in srgb, ${t.ink} 72%, ${t.muted})`

  // Phones and tablets: slide the row of menu buttons so this page's button is in view (Documents, Team or
  // Support start off the right edge). Only the row scrolls sideways, never the page; a button already in
  // view stays put, so the row doesn't move under the finger that just tapped it.
  const pillRow = useRef<HTMLElement>(null)
  const pillRowMoved = useRef(false)
  useEffect(() => {
    const row = pillRow.current
    const pill = row?.querySelector<HTMLElement>('[aria-current="page"]')
    if (!row || !pill || !row.clientWidth) return
    const r = row.getBoundingClientRect()
    const p = pill.getBoundingClientRect()
    const edge = 16
    if (p.left >= r.left + edge && p.right <= r.right - edge) return
    row.scrollTo({ left: row.scrollLeft + (p.left - r.left) - (row.clientWidth - p.width) / 2, behavior: pillRowMoved.current ? 'smooth' : 'auto' })
    pillRowMoved.current = true
  }, [current])

  // The welcome tour is View all's alone (the owner's word, 2026-12-14): the simple portal's only
  // introduction is the welcome video (wave2/10), so there it never opens by itself and there's no Tour
  // button. In View all it opens by itself the first time this person is on the Dashboard after the intro
  // (so the first switch to View all, from Home, starts it; from another page, it waits for Home), in View
  // as too (remembered per portal viewed, so staff see it once for each); the Tour button replays it.
  const tourSteps = useMemo(
    () =>
      portalTourSteps({
        firstName: viewer.firstName,
        contractorName: viewer.contractorName,
        company: Boolean(viewer.contractorId),
        nav,
        iconFor: (icon) => ICONS[icon],
        hasPage: Boolean(viewer.slug),
      }),
    [viewer.firstName, viewer.contractorName, viewer.contractorId, viewer.slug, nav],
  )
  const { busy: signingOut, signOut } = useSignOut()

  return (
    <TourProvider
      id="portal"
      userKey={viewer.introKey}
      steps={tourSteps}
      home={flatNav.some((i) => i.href === '/portal/') ? '/portal/' : null}
      autoStart={phase === 'ready' && view === 'full'}
    >
    <div className="min-h-screen font-sans antialiased" style={themeStyle(t)}>
      <LayoutGroup id="portal">
        <AnimatePresence>{phase === 'intro' && <IntroOverlay key="intro" viewer={viewer} />}</AnimatePresence>
        {viewer.viewAs?.mark && <StaleViewGuard mark={viewer.viewAs.mark} />}

        <div className="flex min-h-screen">
          <aside
            data-tour="portal-sidebar"
            className="sticky top-0 hidden h-screen w-[17rem] shrink-0 flex-col border-r p-5 lg:flex"
            style={{
              borderColor: t.line,
              background: `linear-gradient(180deg, ${t.raised}f2 0%, ${t.surface}f2 100%)`,
              boxShadow: '20px 0 60px -40px rgba(0,0,0,0.8)',
            }}
          >
            <div className="flex min-h-20 items-center py-3">{showContent ? <BrandMark name={viewer.contractorName} theme={t} size="corner" /> : <div className="h-11" />}</div>
            <p className="mb-2 mt-1 text-[11px]" style={{ color: t.muted, opacity: showContent ? 1 : 0 }}>
              {viewer.contractorId ? 'Contractor portal' : 'Pro portal'}
            </p>

            <nav aria-label="Portal" className="-mx-1 mt-3 flex-1 overflow-y-auto px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {nav.map((group) => {
                const id = navTourId(group.label)
                // Dashboard, the home page, is the biggest link (like Overview in the admin).
                const home = !group.label
                const links = group.items.map((item) => {
                  const Icon = ICONS[item.icon]
                  const active = item.href === current
                  const order = flatNav.indexOf(item)
                  return (
                    <motion.div
                      key={item.href}
                      initial={false}
                      animate={{ opacity: showContent ? 1 : 0, x: showContent ? 0 : -16 }}
                      transition={{ delay: phase === 'settling' ? 0.35 + order * 0.045 : 0, duration: 0.5, ease: EASE }}
                    >
                      <Link
                        href={item.href}
                        aria-current={active ? 'page' : undefined}
                        className={`relative flex w-full items-center gap-3 rounded-xl px-3 text-left transition-colors hover:bg-white/[0.06] pointer-coarse:min-h-11 ${home ? 'py-2.5 text-[17px] font-semibold' : 'py-2 text-[15px] font-medium'}`}
                        style={{ color: active ? t.primaryInk : home ? t.ink : itemColor }}
                      >
                        {active && (
                          <motion.span
                            layoutId="portal-nav-active"
                            className="absolute inset-0 rounded-xl"
                            style={{
                              background: `linear-gradient(180deg, ${t.primary}, ${t.primaryDeep})`,
                              boxShadow: `0 10px 24px -12px ${t.primary}, 0 0 0 1px rgba(255,255,255,0.14) inset`,
                            }}
                            transition={{ type: 'spring', stiffness: 380, damping: 32 }}
                          />
                        )}
                        <Icon className={`relative shrink-0 ${home ? 'h-5 w-5' : 'h-[18px] w-[18px]'}`} />
                        <span className="relative leading-snug">{item.label}</span>
                      </Link>
                    </motion.div>
                  )
                })
                if (!group.label) {
                  return (
                    <div key={id} data-tour={`nav-${id}`} className="pb-2">
                      {links}
                    </div>
                  )
                }
                return (
                  <SideGroup
                    key={id}
                    id={id}
                    label={group.label}
                    help={group.help ? { what: group.help, points: group.items.map((i) => `${i.label}: ${i.help}`) } : null}
                    folded={folded.includes(id)}
                    onFold={(fold) => setGroupFolded(foldScope, id, fold, !viewer.viewAs)}
                    hasActive={group.items.some((i) => i.href === current)}
                    visible={showContent}
                    theme={t}
                    tour={group.label === firstGroup ? 'portal-fold' : undefined}
                  >
                    {links}
                  </SideGroup>
                )
              })}
            </nav>

            <div className="mt-auto space-y-3 pt-3 transition-opacity duration-700" style={{ opacity: showContent ? 1 : 0 }}>
              <div className="rounded-2xl border p-3 text-[11px]" style={{ borderColor: t.line, background: 'rgba(255,255,255,0.03)', color: t.muted }}>
                <p className="flex items-center gap-1.5 font-semibold" style={{ color: t.ink }}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={CS_LOGO} alt="" className="h-4 w-auto" /> Powered by Crazy Seal
                </p>
                <p className="mt-1">{viewer.since}</p>
                <p className="mt-2 truncate" style={{ color: t.ink }}>
                  {viewer.name}
                </p>
                <p className="truncate">{viewer.roleLabel}</p>
              </div>
              {!viewer.viewAs && <SignOutButton color={t.muted} />}
            </div>
          </aside>

          <div className="flex min-w-0 flex-1 flex-col">
            {viewer.viewAs && <ViewAsBanner viewer={viewer} />}
            {/* The pages, on the light look's white (the sidebar keeps the navy). */}
            <div className={t.content ? `${PORTAL_LIGHT_CLASS} flex-1` : 'flex-1'} style={t.content ? themeStyle(t.content) : undefined}>
            <header
              className="sticky top-0 z-30 flex h-16 items-center gap-2 border-b px-5 backdrop-blur-xl sm:gap-3 md:px-8"
              style={{ borderColor: m.line, background: `${m.surface}b3` }}
            >
              {/* Below lg the sidebar (and its brand corner) is hidden; the name shortens with "…" to fit. */}
              <span className="min-w-0 lg:hidden">
                <BrandMarkSmall name={viewer.contractorName} theme={t} />
              </span>
              <p className="hidden min-w-0 truncate font-mono text-sm lg:block" style={{ color: m.muted }}>
                {viewer.slug ? `crazyseal.com/contractor/${viewer.slug}` : 'crazyseal.com · Pro portal'}
              </p>
              <span data-tour="portal-help" className="contents">
                <InfoTip label="This portal" help={portalHelp(viewer, view)} className="-ml-1.5" />
              </span>
              <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-2">
                {viewer.slug && (
                  <a
                    data-tour="portal-your-page"
                    href={`/contractor/${viewer.slug}/`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="tap-target hidden shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1.5 text-xs font-semibold transition hover:bg-white/5 sm:inline-flex"
                    style={{ borderColor: m.line, color: m.ink }}
                  >
                    Your page <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
                {/* Simple portal or View all: remembered for this person (src/lib/contractor/portal-view.ts). Not while held at Get started. */}
                {!viewer.held && <ViewSwitch view={view} line={m.line} color={m.ink} />}
                {view === 'full' && (
                  <TourButton
                    className="tap-target h-8 rounded-full border pl-1 pr-1 text-xs font-semibold transition hover:bg-white/5 sm:pr-3"
                    style={{ borderColor: m.line, color: m.ink }}
                  />
                )}
                <LightToggle light={Boolean(t.content)} line={m.line} color={m.muted} />
                {/* The profile menu: their account, simple or View all, and Sign out (on a phone the
                    sidebar's Sign out is hidden, so this is where it is). Other parts of the portal add
                    their own items as its children, built with ProfileMenuItem. */}
                <ProfileMenu
                  name={viewer.name}
                  roleLabel={viewer.roleLabel}
                  companyName={viewer.contractorName}
                  view={view}
                  theme={m}
                  viewAs={Boolean(viewer.viewAs)}
                  onSignOut={signOut}
                  signingOut={signingOut}
                >
                  {/* Add to home screen, where this phone or browser can (thread 13, src/components/home-screen). */}
                  <PortalHomeScreenItem viewAs={Boolean(viewer.viewAs)} Item={ProfileMenuItem} useCloseMenu={useCloseProfileMenu} />
                </ProfileMenu>
              </div>
            </header>

            {/* Mobile: Thermo's pill menu */}
            <nav
              ref={pillRow}
              aria-label="Portal sections"
              data-tour="portal-nav-mobile"
              className="flex gap-1 overflow-x-auto border-b px-4 py-2 lg:hidden"
              style={{ borderColor: m.line }}
            >
              {flatNav.map((item) => {
                const active = item.href === current
                const startsGroup = groupStarts.get(item.href)
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={active ? 'page' : undefined}
                    data-tour={startsGroup ? `nav-m-${startsGroup}` : undefined}
                    // tap-target: 44px tall to tap on a touch screen, in the row's own padding (globals.css).
                    className="tap-target shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold"
                    style={active ? { background: `linear-gradient(180deg, ${m.primary}, ${m.primaryDeep})`, color: m.primaryInk } : { color: m.muted }}
                  >
                    {item.label}
                  </Link>
                )
              })}
            </nav>

            <main data-tour={pathname === '/portal/' ? 'portal-dashboard' : undefined} className="px-5 pb-24 pt-8 md:px-8 md:pb-8">
              <motion.div
                className="mx-auto w-full max-w-7xl"
                initial={false}
                animate={{ opacity: showContent ? 1 : 0, y: showContent ? 0 : 24 }}
                transition={{ duration: 0.55, ease: EASE, delay: phase === 'settling' ? 0.45 : 0 }}
              >
                <PricesProvider show={viewer.prices !== false}>{children}</PricesProvider>
              </motion.div>
            </main>
            </div>
          </div>
        </div>
      </LayoutGroup>
      {/* Crazy Curtis: the round seal button in the corner (the welcome tour's "Ask Crazy Curtis" step points at it).
          On the light look his panel is light too (the page column's colors). */}
      <div className={t.content ? `contents ${PORTAL_LIGHT_CLASS}` : 'contents'} style={t.content ? themeStyle(t.content) : undefined}>
        <PortalCurtis
          firstName={viewer.firstName}
          chatKey={viewer.curtis.chatKey}
          proUserId={viewer.curtis.proUserId}
          pageLabel={flatNav.find((i) => i.href === current)?.label ?? 'Portal'}
          status={viewer.curtis.status}
          unread={viewer.curtis.unread}
        />
      </div>
      {/* Add to home screen: the steps the account menu or a ?home-screen=1 link asks for, and the pop-up now and then (src/lib/home-screen/settings.ts). */}
      <PortalHomeScreen userKey={viewer.introKey} theme={m} paused={phase !== 'ready'} off={Boolean(viewer.viewAs)} afterTour={view === 'full'} />
    </div>
    </TourProvider>
  )
}

/**
 * Remembers which sidebar groups this person folded up in this browser, as a JSON list of group ids
 * ("roofs", "sell"), per login and company (the intro's key): a shared computer, or staff's View as of
 * several portals (a New contractor demo among them), keeps each one's own. Every group starts open,
 * so a new group shows until someone folds it.
 */
const foldedKey = (scope: string) => `cs_portal_folded_groups_v2:${scope}`
const foldedListeners = new Set<() => void>()
/** Stands in for localStorage when the browser blocks it, so folding still works on this page. */
const foldedFallback = new Map<string, string>()

/** Before folds were per person, one list for the whole browser: someone's own portal starts from it once. */
const LEGACY_FOLDED_KEY = 'cs_portal_folded_groups_v1'

function foldedSnapshot(scope: string, legacy = false): string | null {
  const fallback = foldedFallback.get(scope)
  if (fallback !== undefined) return fallback
  try {
    return window.localStorage.getItem(foldedKey(scope)) ?? (legacy ? window.localStorage.getItem(LEGACY_FOLDED_KEY) : null)
  } catch {
    return null
  }
}

function subscribeFolded(onChange: () => void) {
  foldedListeners.add(onChange)
  // Folding in another tab.
  const onStorage = (e: StorageEvent) => {
    if (e.key?.startsWith('cs_portal_folded_groups_v2:')) onChange()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    foldedListeners.delete(onChange)
    window.removeEventListener('storage', onStorage)
  }
}

function parseFolded(raw: string | null): string[] {
  if (raw === null) return []
  try {
    const v: unknown = JSON.parse(raw)
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

function setGroupFolded(scope: string, id: string, fold: boolean, legacy = false) {
  const rest = parseFolded(foldedSnapshot(scope, legacy)).filter((g) => g !== id)
  const value = JSON.stringify(fold ? [...rest, id] : rest)
  try {
    window.localStorage.setItem(foldedKey(scope), value)
    foldedFallback.delete(scope)
  } catch {
    foldedFallback.set(scope, value)
  }
  foldedListeners.forEach((l) => l())
}

/**
 * The groups folded in this browser. The server can't see localStorage, so it and the hydrating
 * render show every group open; React then swaps in the stored list, so the two renders agree.
 */
function useFoldedGroups(scope: string, legacy: boolean): string[] {
  const raw = useSyncExternalStore(subscribeFolded, () => foldedSnapshot(scope, legacy), () => null)
  return useMemo(() => parseFolded(raw), [raw])
}

/**
 * A sidebar menu group (Roofs, Sell, …): tapping its name folds its pages away or opens them again,
 * remembered in this browser. While folded, a yellow dot beside the name says the page you're on is
 * inside. Phones and tablets use the row of buttons at the top instead, which doesn't fold.
 */
function SideGroup({
  id,
  label,
  help,
  folded,
  onFold,
  hasActive,
  visible,
  theme: t,
  tour,
  children,
}: {
  id: string
  label: string
  /** What the group holds; its "?" sits beside the name (a button can't hold another). */
  help: Help | null
  folded: boolean
  /** Fold (true) or open (false) this group, remembered for this person. */
  onFold: (fold: boolean) => void
  hasActive: boolean
  /** False during the branded intro, while the menu fades in. */
  visible: boolean
  theme: PortalTheme
  /** The welcome tour's address for this group's name, on the first group only. */
  tour?: string
  children: React.ReactNode
}) {
  const uid = useId()
  const reduce = useReducedMotion()
  // Only animate folds someone asks for, not the swap to the remembered state after loading.
  const [animated, setAnimated] = useState(false)
  const open = !folded
  return (
    <div data-tour={`nav-${id}`} className="mt-1 border-t pb-1 pt-1.5" style={{ borderColor: t.line }}>
      <div className="flex items-center transition-opacity duration-500" style={{ opacity: visible ? 1 : 0 }}>
        <button
          type="button"
          id={`${uid}-heading`}
          data-tour={tour}
          onClick={() => {
            setAnimated(true)
            onFold(open)
          }}
          aria-expanded={open}
          aria-controls={open ? `${uid}-panel` : undefined}
          title={open ? `Fold up ${label}` : `Open ${label}`}
          className="group/fold flex min-h-9 min-w-0 flex-1 items-center gap-2 rounded-lg py-1 pl-3 pr-2 pointer-coarse:min-h-11 text-left text-[15px] font-semibold tracking-[0.005em] transition-colors hover:bg-white/[0.07] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--fold-ring)]"
          style={{ color: t.ink, ['--fold-ring' as string]: t.accent }}
        >
          <span className="min-w-0 flex-1 truncate">{label}</span>
          {hasActive && folded && (
            <span
              aria-hidden="true"
              title="The page you're on is in here"
              className="h-1.5 w-1.5 shrink-0 rounded-full"
              style={{ background: t.accent, boxShadow: `0 0 8px ${t.accent}` }}
            />
          )}
          <ChevronDown
            aria-hidden="true"
            strokeWidth={2.2}
            className={`h-4 w-4 shrink-0 transition-transform duration-200 motion-reduce:transition-none ${open ? 'rotate-0' : '-rotate-90'}`}
            style={{ color: t.muted }}
          />
        </button>
        {help && <InfoTip label={label} help={help} size="xs" className="ml-0.5 pointer-coarse:ml-2" />}
      </div>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            key="items"
            id={`${uid}-panel`}
            role="group"
            aria-labelledby={`${uid}-heading`}
            // Clipped only while folding, so the active page's glow and its highlight sliding in from
            // another group aren't cut off.
            initial={{ height: 0, opacity: 0, overflow: 'hidden' }}
            animate={{ height: 'auto', opacity: 1, transitionEnd: { overflow: 'visible' } }}
            exit={{ height: 0, opacity: 0, overflow: 'hidden' }}
            transition={{ duration: animated && !reduce ? 0.2 : 0, ease: 'easeOut' }}
          >
            <div className="space-y-0.5 pt-0.5">{children}</div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

/** The top bar's "?": how the portal is laid out, for someone who doesn't use computers much. */
function portalHelp(viewer: FrameViewer, view: PortalView): Help {
  return {
    what: viewer.contractorId
      ? `This is ${viewer.contractorName}’s portal: your private part of the Crazy Seal website. Only you, your team and Crazy Seal can see it.`
      : 'This is your Pro portal: your private part of the Crazy Seal website. Only you and Crazy Seal can see it.',
    points: [
      'The menu takes you to each part. On a big screen it is on the left. On a phone or tablet it is the row of buttons at the top; slide it sideways to see more.',
      viewer.held
        ? 'First, Get started: four short practice steps. When they’re done, the rest of your portal opens. Crazy Curtis and Account are open now.'
        : view === 'simple'
          ? 'You’re in the simple portal: just the things most contractors do. Tap View all, at the top, to see every page. Tap Simple to come back. Your portal remembers which one you picked.'
          : 'You’re seeing every page (View all). Tap Simple, at the top, for just the main things. Your portal remembers which one you picked.',
      ...(view === 'full' ? ['On a big screen, tap a group’s name in the menu to fold its pages away. Tap it again to open it.'] : []),
      ...(viewer.slug ? ['Your page opens the page about your company that customers see on our website.'] : []),
      'The sun or moon button makes the screen light or dark.',
      ...(view === 'full' ? ['The Tour button, with the seal, walks you through the portal again.'] : []),
      viewer.viewAs
        ? 'The round button with the initials opens a menu: the account, and the simple portal or View all.'
        : 'The round button with your initials opens a menu: your account, the simple portal or View all, putting the portal on your phone’s home screen like an app, and Sign out.',
      viewer.viewAs
        ? 'To leave, click Back to admin in the yellow bar at the top.'
        : 'To sign out, use Sign out at the bottom of the menu on a big screen, or the round button with your initials at the top.',
      'The round button in the bottom corner sends a message to Crazy Seal, like a question or an idea.',
      'Need help? Ask Crazy Curtis: he’s in the menu.',
      'Anywhere you see a ?, tap it to read what that part means.',
    ],
  }
}

/** Top bar: switches between the light look and the navy one (Account → Look has every look). */
function LightToggle({ light, line, color }: { light: boolean; line: string; color: string }) {
  const [pending, start] = useTransition()
  const label = light ? 'Switch to dark mode' : 'Switch to light mode'
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={pending}
      onClick={() => start(async () => void (await setPortalTheme(light ? 'crazy-seal' : 'light')))}
      className="tap-target grid h-8 w-8 place-items-center rounded-full border transition hover:bg-white/5 disabled:opacity-50"
      style={{ borderColor: line, color }}
    >
      {light ? <Moon className="h-3.5 w-3.5" /> : <Sun className="h-3.5 w-3.5" />}
    </button>
  )
}

function BrandMarkSmall({ name, theme }: { name: string; theme: PortalTheme }) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      <span
        className="grid h-8 w-8 shrink-0 place-items-center rounded-xl text-[11px] font-black"
        style={{ background: `linear-gradient(145deg, ${theme.primary}, ${theme.primaryDeep})`, color: theme.primaryInk }}
      >
        {initials(name)}
      </span>
      <span className="min-w-0 max-w-[40vw] truncate text-sm font-bold">{name}</span>
    </span>
  )
}

/** Signs out and goes to the sign-in page. */
function useSignOut() {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const signOut = async () => {
    setBusy(true)
    await fetch('/api/pro/auth/logout/', { method: 'POST' }).catch(() => null)
    router.replace(CONTRACTOR_SIGN_IN)
  }
  return { busy, signOut }
}

function SignOutButton({ color }: { color: string }) {
  const { busy, signOut } = useSignOut()
  return (
    <button
      type="button"
      disabled={busy}
      onClick={signOut}
      className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-sm transition hover:bg-white/5 disabled:opacity-50 pointer-coarse:min-h-11"
      style={{ color }}
    >
      <LogOut className="h-4 w-4" /> Sign out
    </button>
  )
}

function ViewAsBanner({ viewer }: { viewer: FrameViewer }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 bg-gradient-to-r from-amber-300 to-amber-400 px-5 py-2 text-xs font-semibold text-[#1d1300] md:px-8">
      <span className="inline-flex items-center gap-2">
        <Eye className="h-4 w-4 shrink-0" />
        {viewer.viewAs?.adminName} is viewing{' '}
        {viewer.contractorId ? `${viewer.contractorName}’s portal as ${viewer.name} (${viewer.roleLabel})` : `${viewer.name}’s portal`}. Changes
        you make here are saved to their account.
      </span>
      <form action="/api/admin/view-as/exit/" method="post">
        <input type="hidden" name="back" value={viewer.viewAs?.back ?? ''} />
        <button type="submit" className="tap-target rounded-full bg-[#1d1300] px-3 py-1 text-amber-300 hover:bg-black">
          Back to admin
        </button>
      </form>
    </div>
  )
}
