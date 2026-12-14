'use client'

import { useMemo, useState, useSyncExternalStore } from 'react'
import Link from 'next/link'
import { motion } from 'framer-motion'
import { ArrowUpRight, ChevronDown, GraduationCap, FolderOpen, Globe, Link2, Mail, Palette, Printer, Sparkles, type LucideIcon } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { EASE_OUT_EXPO } from '@/components/motion'
import { Panel, PanelTitle } from '@/components/portal/ui'
import { KIND_LABEL, assetsFor, FORMATS, type StudioAsset } from '@/lib/brand-studio/catalog'
import type { StudioBrand } from '@/lib/brand-studio/brand'
import { SEGMENT_LABEL, type Segment } from '@/lib/contractors/types'
import { DesignPreview } from './DesignPreview'
import { HELP } from './help'

// Nudges put away on this browser: kept in localStorage, and in memory where that's blocked.
const putAway = new Set<string>()
const nudgeListeners = new Set<() => void>()

/** Whether this nudge was put away ("Keep navy", "Hide"), and the way to put it away. */
/** `legacy`: the key a nudge was put away under before it was per company (by name), still honoured. */
function useNudge(key: string, legacy?: string): [boolean, () => void] {
  const hidden = useSyncExternalStore(
    (cb) => {
      nudgeListeners.add(cb)
      return () => nudgeListeners.delete(cb)
    },
    () => {
      if (putAway.has(key)) return true
      try {
        return window.localStorage.getItem(key) === '1' || (legacy !== undefined && window.localStorage.getItem(legacy) === '1')
      } catch {
        return false
      }
    },
    () => false,
  )
  const hide = () => {
    putAway.add(key)
    try {
      window.localStorage.setItem(key, '1')
    } catch {
      // Private browsing or blocked storage: hidden until the page reloads.
    }
    nudgeListeners.forEach((l) => l())
  }
  return [hidden, hide]
}

export interface KitLinks {
  /** Their public page, when Crazy Seal lists it. */
  page: string | null
  /** The portal's Customer view, when their role has it. */
  customerView: string | null
  /** The training's marketing module (or the training home), when their role has it. */
  training: string | null
  /** Resources, when their role has it. */
  resources: string | null
}

/** The marketing kit: every piece with the contractor's brand on it, their own kind of roofs first. */
export function MarketingKit({
  brand,
  segment,
  onOpen,
  links,
  onEditBrand,
  standardColors,
  companyKey,
  legacyNudges = false,
}: {
  brand: StudioBrand
  segment: Segment
  onOpen: (asset: StudioAsset) => void
  links: KitLinks
  onEditBrand: (() => void) | null
  /** Their brand is still on the standard navy look: the kit nudges them to pick their own colors. */
  standardColors: boolean
  /** The company's own key (its id), so a nudge put away is per company, not per name. */
  companyKey?: string
  /** Also honour nudges put away by company name, as they were before (not for a New contractor demo, whose name every demo shares). */
  legacyNudges?: boolean
}) {
  const [showOthers, setShowOthers] = useState(false)
  // Every piece, posts, stories and flyers together (no kinds to pick between).
  const all = useMemo(() => assetsFor(segment), [segment])
  const mine = all.filter((a) => a.segments.includes(segment))
  const others = all.filter((a) => !a.segments.includes(segment))
  const otherSegment: Segment = segment === 'rv' ? 'commercial' : 'rv'
  // What the kit is missing that customers would look for on it.
  const missing =
    !brand.logoUrl && !brand.phone
      ? { text: 'Your kit shows your initials where your logo goes, and no phone number to call.', what: 'your logo and phone' }
      : !brand.logoUrl
        ? { text: 'Your kit shows your initials where your logo goes.', what: 'your logo' }
        : !brand.phone
          ? { text: 'Your kit has no phone number for customers to call.', what: 'your phone' }
          : null
  // Put away per company (Crazy Seal staff viewing several companies on one browser see each one's own).
  // (By its id: two companies can share a name, and each New contractor demo is a new company.)
  const [navyHidden, hideNavy] = useNudge(`brand-studio:keep-navy:${companyKey ?? brand.name}`, legacyNudges ? `brand-studio:keep-navy:${brand.name}` : undefined)
  const [websiteHidden, hideWebsite] = useNudge(`brand-studio:no-website:${companyKey ?? brand.name}`, legacyNudges ? `brand-studio:no-website:${brand.name}` : undefined)
  // One nudge at a time: what's missing first, then the standard colors, then their own website
  // (without one, the kit prints their page's address, crazyseal.com/contractor/…, or none at all
  // while their page isn't public).
  const nudge = missing ? 'missing' : standardColors && !navyHidden ? 'navy' : !brand.website && !websiteHidden ? 'website' : null

  return (
    <div className="space-y-6">
      {nudge === 'missing' && missing && (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl px-4 py-3 text-sm ring-1 ring-[color-mix(in_oklab,var(--p-primary,#6DC015)_35%,transparent)] bg-[color-mix(in_oklab,var(--p-primary,#6DC015)_10%,transparent)]">
          <Sparkles className="h-4 w-4 shrink-0 text-[var(--p-primary,#6DC015)]" />
          <span className="min-w-0 flex-1 text-[var(--p-ink,#F5F1EC)]">
            {missing.text}{' '}
            {onEditBrand ? `Add ${missing.what} in Your brand and it goes on everything.` : `Ask your company’s owner or admin to add ${missing.what} in Your brand.`}
          </span>
          {onEditBrand && (
            <button type="button" onClick={onEditBrand} className="-my-2 rounded-lg px-2 py-2.5 text-sm font-semibold text-[var(--p-primary,#6DC015)] hover:underline">
              Add {missing.what}
            </button>
          )}
        </div>
      )}
      {nudge === 'navy' && (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl px-4 py-3 text-sm ring-1 ring-[var(--p-line,rgba(255,255,255,0.1))] bg-white/[0.03]">
          <Palette className="h-4 w-4 shrink-0 text-[var(--p-primary,#6DC015)]" />
          <span className="min-w-0 flex-1 text-[var(--p-ink,#F5F1EC)]">
            Your kit uses the standard navy and yellow.{' '}
            {onEditBrand ? 'Pick your company’s colors in Your brand to make it look like yours.' : 'Ask your company’s owner or admin to pick your company’s colors in Your brand.'}
          </span>
          {onEditBrand && (
            <button type="button" onClick={onEditBrand} className="-my-2 rounded-lg px-2 py-2.5 text-sm font-semibold text-[var(--p-primary,#6DC015)] hover:underline">
              Pick your colors
            </button>
          )}
          <button type="button" onClick={hideNavy} className="-my-2 rounded-lg px-2 py-2.5 text-sm font-semibold text-[var(--p-muted,#9DA3AB)] hover:text-[var(--p-ink,#fff)]">
            Keep navy
          </button>
        </div>
      )}
      {nudge === 'website' && (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl px-4 py-3 text-sm ring-1 ring-[var(--p-line,rgba(255,255,255,0.1))] bg-white/[0.03]">
          <Link2 className="h-4 w-4 shrink-0 text-[var(--p-primary,#6DC015)]" />
          <span className="min-w-0 flex-1 text-[var(--p-ink,#F5F1EC)]">
            {brand.pageLabel ? `Your kit prints your page’s address, ${brand.pageLabel}.` : 'Your kit has no web address on it.'}{' '}
            {onEditBrand ? `Add your own website in Your brand to print ${brand.pageLabel ? 'that instead' : 'it on everything'}.` : 'Ask your company’s owner or admin to add your own website in Your brand.'}
          </span>
          {onEditBrand && (
            <button type="button" onClick={onEditBrand} className="-my-2 rounded-lg px-2 py-2.5 text-sm font-semibold text-[var(--p-primary,#6DC015)] hover:underline">
              Add your website
            </button>
          )}
          <button type="button" onClick={hideWebsite} className="-my-2 rounded-lg px-2 py-2.5 text-sm font-semibold text-[var(--p-muted,#9DA3AB)] hover:text-[var(--p-ink,#fff)]">
            Hide
          </button>
        </div>
      )}

      <Panel>
        <PanelTitle help={HELP.kit}>Your marketing kit</PanelTitle>
        <p className="-mt-3 mb-5 text-[13px] text-[var(--p-muted,#9DA3AB)]">
          Posts, stories and flyers with your logo, colors and phone on them. Tap one to download or share it.
        </p>

        <KitGrid items={mine} brand={brand} onOpen={onOpen} />

        {others.length > 0 && (
          <div className="mt-6 border-t border-[var(--p-line,rgba(255,255,255,0.08))] pt-5">
            <button
              type="button"
              aria-expanded={showOthers}
              onClick={() => setShowOthers((s) => !s)}
              className="flex items-center gap-1.5 text-sm font-semibold text-[var(--p-ink,#F5F1EC)] hover:text-[var(--p-primary,#6DC015)]"
            >
              <ChevronDown className={twMerge('h-4 w-4 transition-transform', showOthers && 'rotate-180')} />
              More for {SEGMENT_LABEL[otherSegment]} roofs ({others.length})
            </button>
            {showOthers && (
              <div className="mt-4">
                <KitGrid items={others} brand={brand} onOpen={onOpen} />
              </div>
            )}
          </div>
        )}
      </Panel>

      <Connections links={links} />
    </div>
  )
}

function KitGrid({ items, brand, onOpen }: { items: StudioAsset[]; brand: StudioBrand; onOpen: (asset: StudioAsset) => void }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:gap-4 xl:grid-cols-4">
      {items.map((asset, i) => (
        <motion.button
          key={asset.id}
          type="button"
          onClick={() => onOpen(asset)}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, delay: Math.min(i, 12) * 0.03, ease: EASE_OUT_EXPO }}
          className="group flex min-w-0 flex-col overflow-hidden rounded-2xl border border-[var(--p-line,rgba(255,255,255,0.08))] bg-white/[0.03] text-left transition duration-300 hover:-translate-y-0.5 hover:border-[var(--p-primary,#6DC015)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--p-primary,#6DC015)]"
        >
          <span className="relative grid aspect-[4/3] w-full place-items-center overflow-hidden bg-black/20 p-2.5">
            <Thumb asset={asset} brand={brand} />
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-1 p-3">
            <span className="flex flex-wrap items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--p-muted,#9DA3AB)]">
              {KIND_LABEL[asset.kind].one}
              <span aria-hidden="true">·</span>
              {asset.segments.length > 1 ? 'Any roof' : SEGMENT_LABEL[asset.segments[0]]}
            </span>
            <span className="line-clamp-2 text-sm font-semibold leading-snug text-[var(--p-ink,#F5F1EC)]">{asset.title}</span>
          </span>
        </motion.button>
      ))}
    </div>
  )
}

/** The piece fitted into the card's 4:3 box, at its own shape. */
function Thumb({ asset, brand }: { asset: StudioAsset; brand: StudioBrand }) {
  const f = FORMATS[asset.format]
  const box = 4 / 3
  const aspect = f.width / f.height
  // Wider than the box: full width; taller: as wide as its height allows.
  const width = aspect >= box ? '100%' : `${(aspect / box) * 100}%`
  return (
    <span className="block" style={{ width }}>
      <DesignPreview asset={asset} brand={brand} className="rounded-md shadow-lg" />
    </span>
  )
}

/** Where the kit leads: their page, the training's marketing module, and Crazy Seal's own materials (brochures, videos) elsewhere in the portal. */
function Connections({ links }: { links: KitLinks }) {
  const cards: { href: string; external: boolean; icon: LucideIcon; title: string; body: string; cta: string }[] = []
  if (links.page)
    cards.push({
      href: links.page,
      external: true,
      icon: Globe,
      title: 'Your customer page',
      body: 'Where customers find you on the map and ask you for a quote. Share it with your posts.',
      cta: 'Open your page',
    })
  else if (links.customerView)
    cards.push({
      href: links.customerView,
      external: false,
      icon: Globe,
      title: 'Your customer page',
      body: 'See how your page will look. Crazy Seal turns it on for the public.',
      cta: 'See how it looks',
    })
  if (links.training)
    cards.push({
      href: links.training,
      external: false,
      icon: GraduationCap,
      title: 'Learn to market',
      body: 'Short lessons on running Crazy Seal’s campaigns and ads.',
      cta: 'Start the lessons',
    })
  if (links.resources)
    cards.push({
      href: links.resources,
      external: false,
      icon: FolderOpen,
      title: 'More downloads',
      body: 'Brochures, guides, presentation pages and videos from your training.',
      cta: 'Open Resources',
    })
  // The library's marketing hub: ready-made emails, AI prompts, video and picture packs (a public page, so a new tab).
  cards.push({
    href: '/resources/marketing/',
    external: true,
    icon: Mail,
    title: 'Emails and AI prompts',
    body: 'Ready-made marketing emails, prompts to write your own ads, and the full video and picture packs.',
    cta: 'Open the library',
  })
  if (!cards.length) return null
  return (
    <Panel delay={0.08}>
      <PanelTitle help={HELP.connections}>Keep going</PanelTitle>
      <p className="-mt-3 mb-5 text-[13px] text-[var(--p-muted,#9DA3AB)]">More ways to put your brand to work.</p>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {cards.map((c) => {
          const inner = (
            <>
              <span
                aria-hidden="true"
                className="pointer-events-none absolute -right-12 -top-12 h-36 w-36 rounded-full bg-[color-mix(in_oklab,var(--p-primary,#6DC015)_16%,transparent)] opacity-50 blur-2xl transition duration-500 group-hover:opacity-100"
              />
              <span className="relative flex items-start gap-4">
                <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-[color-mix(in_oklab,var(--p-primary,#6DC015)_14%,transparent)] text-[var(--p-primary,#6DC015)] ring-1 ring-[color-mix(in_oklab,var(--p-primary,#6DC015)_26%,transparent)]">
                  <c.icon className="h-6 w-6" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-base font-semibold text-[var(--p-ink,#F5F1EC)]">{c.title}</span>
                  <span className="mt-1 block text-sm leading-relaxed text-[var(--p-muted,#9DA3AB)]">{c.body}</span>
                </span>
              </span>
              <span className="relative mt-auto flex items-center gap-1.5 pt-5 text-sm font-semibold text-[var(--p-primary,#6DC015)]">
                {c.cta}
                <ArrowUpRight className="h-4 w-4 transition duration-300 group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
              </span>
            </>
          )
          const cls =
            'group relative flex min-h-[168px] flex-col overflow-hidden rounded-2xl border border-[var(--p-line,rgba(255,255,255,0.08))] bg-white/[0.03] p-5 transition duration-300 hover:-translate-y-0.5 hover:border-[var(--p-primary,#6DC015)] hover:shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--p-primary,#6DC015)] md:p-6'
          return c.external ? (
            <a key={c.title} href={c.href} target="_blank" rel="noopener noreferrer" className={cls}>
              {inner}
            </a>
          ) : (
            <Link key={c.title} href={c.href} className={cls}>
              {inner}
            </Link>
          )
        })}
      </div>
      <p className="mt-5 flex items-center gap-1.5 text-xs text-[var(--p-muted,#9DA3AB)]">
        <Printer className="h-3.5 w-3.5" /> Flyers print on letter paper from any printer.
      </p>
    </Panel>
  )
}
