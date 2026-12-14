'use client'

import React, { createContext, useContext, useEffect, useLayoutEffect } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { ArrowDownRight, ArrowUpRight, ChevronRight, PanelRightOpen, type LucideIcon } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { InfoTip, type Help } from './InfoTip'

/**
 * Page panels: a page can fill the right-hand panel (the Activity rail on wide screens, the
 * Activity drawer on smaller ones) with its own summary, in place of the usual activity, for
 * as long as that page is open. The page renders <PagePanel>; AdminShell shows it. The
 * Dashboard keeps the Activity; almost every other page puts the small numbers that used to
 * sit in tiles across its top here instead (PanelStat, PanelGrid, PanelBreakdown, PanelNote).
 */

/** Set before the browser paints, so moving between pages never flashes the Activity first. */
const useBeforePaint = typeof window === 'undefined' ? useEffect : useLayoutEffect

export type PagePanelContent = {
  path: string
  title: string
  help: Help
  body: React.ReactNode
  /** The next page is still loading (loading.tsx): a placeholder, not the Activity, until it says what goes here. */
  pending?: boolean
}

type PagePanelApi = {
  /** Show this content in the panel, or clear it (only if it is still the given page's). */
  set: (content: PagePanelContent) => void
  clear: (path: string) => void
  /** Open the panel: the rail on wide screens, the drawer on smaller ones. */
  open: () => void
}

export const PagePanelContext = createContext<PagePanelApi | null>(null)

/** Puts `children` in the right-hand panel while this page is open. Renders nothing where it sits. */
export function PagePanel({ title, help, children }: { title: string; help: Help; children: React.ReactNode }) {
  const api = useContext(PagePanelContext)
  const path = usePathname()
  useBeforePaint(() => {
    if (!api) return
    api.set({ path, title, help, body: children })
  }, [api, path, title, help, children])
  useBeforePaint(() => {
    if (!api) return
    return () => api.clear(path)
  }, [api, path])
  return null
}

/** For loading.tsx: holds the panel's place with a placeholder while the next page loads (it takes over, or clears it). */
export function PagePanelPending() {
  const api = useContext(PagePanelContext)
  const path = usePathname()
  useBeforePaint(() => {
    if (!api) return
    api.set({ path, title: '', help: '', body: null, pending: true })
    return () => api.clear(path)
  }, [api, path])
  return null
}

/**
 * A plain, labelled button that opens the page's panel. For screens too narrow for the rail
 * (under 1440px), where the panel is a drawer and the top bar's icon is easy to miss.
 */
export function OpenPagePanel({ label, className }: { label: string; className?: string }) {
  const api = useContext(PagePanelContext)
  if (!api) return null
  return (
    <button
      type="button"
      onClick={api.open}
      className={twMerge(
        'tap-target inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-white/30 bg-white/10 px-3 text-[13px] font-semibold text-white transition hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-adm-gold min-[1440px]:hidden',
        className,
      )}
      aria-label={`Show ${label.toLowerCase()}`}
    >
      <PanelRightOpen aria-hidden className="size-4" />
      <span className="max-[359px]:sr-only">{label}</span>
    </button>
  )
}

/**
 * The panel itself, in AdminShell's rail and drawer: the page's title with its "?", the close
 * button, then the page's content. Following a link in it closes the drawer (`onNavigate`).
 */
export function PagePanelView({
  content,
  close,
  onNavigate,
}: {
  content: PagePanelContent
  close: { label: string; icon: LucideIcon; onClick: () => void }
  onNavigate?: () => void
}) {
  const CloseIcon = close.icon
  return (
    <div className="scrollbar-none flex h-full flex-col overflow-y-auto">
      <div className="flex h-12 shrink-0 items-center gap-1 border-b border-adm-line px-3">
        <h2 className="text-[15px] font-bold tracking-[-0.01em] text-adm-ink">{content.title}</h2>
        <InfoTip label={content.title} tone="light" help={content.help} />
        <button
          type="button"
          data-drawer-close
          onClick={close.onClick}
          className="tap-target ml-auto grid h-7 w-7 place-items-center rounded-md border border-adm-line text-adm-soft transition hover:bg-white/10 hover:text-adm-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-adm-gold"
          aria-label={close.label}
          title={close.label}
        >
          <CloseIcon className="h-3.5 w-3.5" />
        </button>
      </div>
      <div onClick={onNavigate ? (e) => (e.target as HTMLElement).closest('a') && onNavigate() : undefined}>{content.body}</div>
    </div>
  )
}

/** Shown in the panel's place until the page has said what goes there (the first paint after a full load). */
export function PagePanelSkeleton() {
  return (
    <div aria-hidden className="flex h-full flex-col">
      <div className="flex h-12 shrink-0 items-center border-b border-adm-line px-3">
        <span className="h-3.5 w-24 animate-pulse rounded bg-white/10 motion-reduce:animate-none" />
      </div>
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="border-b border-adm-line px-3 py-3">
          <span className="block h-2.5 w-20 animate-pulse rounded bg-white/10 motion-reduce:animate-none" />
          <span className="mt-2 block h-5 w-16 animate-pulse rounded bg-white/[0.14] motion-reduce:animate-none" />
        </div>
      ))}
    </div>
  )
}

// ─── What goes in a page's panel ─────────────────────────────────────────
// Styled for the panel's dark green glass (globals.css, .adm-activity), like the Activity's own
// sections. Server pages pass these to <PagePanel> as children.

/**
 * A link from the panel. "#orders" is a plain link, so the hash change switches a PageBox to that
 * view (Next's links change the address without one); anything else is a Next link that keeps the
 * scroll where it is (a list filter).
 */
function PanelLink({ href, ...rest }: { href: string } & Omit<React.ComponentProps<'a'>, 'href'>) {
  return href.startsWith('#') ? <a href={href} {...rest} /> : <Link href={href} scroll={false} {...rest} />
}

/** A % change under a panel number, and what it compares with (the same shape as a Stat's `compare`). */
export interface PanelCompare {
  delta: number | null
  label: string
  full?: string
  dates?: string
}

/**
 * One number: its label and "?", the value, a line under it, and the changes since earlier dates.
 * With `href` the whole row is a link (a list filter: `active` marks the one showing); with `href`
 * and `link`, only a small "Link →" in the corner is (somewhere to change it).
 */
export function PanelStat({
  label,
  help,
  value,
  sub,
  compare,
  upIsGood = true,
  href,
  link,
  active = false,
  hero = false,
  compact = false,
}: {
  label: string
  help?: Help
  value: React.ReactNode
  sub?: React.ReactNode
  compare?: PanelCompare[]
  upIsGood?: boolean
  href?: string
  /** The corner link's words ("Settings"); without it the whole row is the link. */
  link?: string
  /** This row's filter is the one the list is showing. */
  active?: boolean
  /** The page's headline number: gold. */
  hero?: boolean
  /** Smaller, for two side by side (PanelGrid). */
  compact?: boolean
}) {
  const whole = Boolean(href && !link)
  const changes = (compare ?? []).filter((c): c is PanelCompare & { delta: number } => c.delta != null && Number.isFinite(c.delta))
  return (
    <section
      className={twMerge(
        'group/stat relative border-b border-adm-line px-3 py-3 transition-colors duration-200',
        compact && 'border-b-0 py-2.5',
        whole && 'hover:bg-white/[0.05]',
        active && 'bg-white/[0.07]',
      )}
    >
      {active && <span aria-hidden className="absolute inset-y-2 left-0 w-[3px] rounded-r bg-adm-gold" />}
      <h3 className={twMerge('flex min-w-0 items-center gap-0.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-adm-muted', compact && 'items-start tracking-[0.08em]')}>
        {/* Two to a row, a long label takes a second line rather than being cut off. */}
        <span className={twMerge('min-w-0', compact ? 'line-clamp-2 break-words leading-[1.35]' : 'truncate')}>{label}</span>
        {help && <InfoTip label={label} help={help} size="xs" tone="light" className="relative z-10 -my-1 shrink-0" />}
        {href && link && (
          <PanelLink href={href} className="relative z-10 ml-auto shrink-0 text-[11.5px] normal-case tracking-normal text-adm-blue-bright hover:underline">
            {link} →
          </PanelLink>
        )}
        {whole && <ChevronRight aria-hidden className="ml-auto size-3.5 shrink-0 text-adm-muted opacity-0 transition group-hover/stat:opacity-100" />}
      </h3>
      <p
        className={twMerge(
          'mt-1 truncate text-[22px] font-bold leading-tight tracking-[-0.01em] text-adm-ink tabular-nums',
          compact && 'text-[18px]',
          hero && 'text-adm-gold-text',
        )}
      >
        {whole ? (
          // The link covers the whole row (its ::after); the "?" sits above it.
          <PanelLink
            href={href!}
            aria-current={active ? 'true' : undefined}
            className="after:absolute after:inset-0 after:rounded-[inherit] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-adm-gold"
          >
            <span className="sr-only">{label}: </span>
            {value}
          </PanelLink>
        ) : (
          value
        )}
      </p>
      {sub && <p className="mt-0.5 text-[12px] leading-snug text-adm-soft">{sub}</p>}
      {changes.length > 0 && (
        <ul className="mt-1.5 space-y-1">
          {changes.map((c) => {
            const up = c.delta >= 0
            const good = up === upIsGood
            const amount = `${Math.abs(c.delta * 100).toFixed(0)}%`
            return (
              <li
                key={c.label}
                className="flex items-center gap-1.5 text-[11px] leading-none"
                title={c.dates ? `${(c.full ?? c.label).replace(/^vs /, 'Compared with ')}: ${c.dates}` : undefined}
              >
                <span
                  aria-hidden
                  className={twMerge('inline-flex shrink-0 items-center gap-0.5 rounded px-1 py-0.5 font-semibold', good ? 'bg-adm-green/15 text-adm-green' : 'bg-red-500/15 text-adm-red')}
                >
                  {up ? <ArrowUpRight className="size-3" /> : <ArrowDownRight className="size-3" />}
                  {amount}
                </span>
                <span aria-hidden className="min-w-0 truncate text-adm-muted">
                  {c.label}
                </span>
                <span className="sr-only">
                  {up ? 'Up' : 'Down'} {amount} {c.full ?? c.label}
                  {c.dates ? ` (${c.dates})` : ''}
                </span>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

/** Panel numbers two to a row (give each PanelStat `compact`). */
export function PanelGrid({ children }: { children: React.ReactNode }) {
  return <div className="grid grid-cols-2 border-b border-adm-line [&>section:nth-child(odd)]:border-r [&>section]:border-adm-line [&>section:nth-child(n+3)]:border-t">{children}</div>
}

/** A small heading over a group of panel numbers ("These dates", "Every date"). */
export function PanelHeading({ children, help, label }: { children: React.ReactNode; help?: Help; label?: string }) {
  return (
    <h3 className="flex items-center gap-0.5 border-b border-adm-line bg-white/[0.03] px-3 py-1.5 text-[10.5px] font-bold uppercase tracking-[0.14em] text-adm-soft">
      {children}
      {help && <InfoTip label={label ?? (typeof children === 'string' ? children : 'this group')} help={help} size="xs" tone="light" className="-my-1" />}
    </h3>
  )
}

/** A short breakdown with bars (by type, by device, by state): each row's share of the biggest. */
export function PanelBreakdown({
  title,
  help,
  rows,
  empty = 'Nothing yet.',
}: {
  title: string
  help?: Help
  rows: { label: React.ReactNode; value: number; display?: React.ReactNode; href?: string }[]
  empty?: React.ReactNode
}) {
  const top = Math.max(1, ...rows.map((r) => r.value))
  return (
    <section className="border-b border-adm-line px-3 py-3">
      <h3 className="flex items-center gap-0.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-adm-muted">
        {title}
        {help && <InfoTip label={title} help={help} size="xs" tone="light" className="-my-1" />}
      </h3>
      {rows.length ? (
        <ul className="mt-2 space-y-2">
          {rows.map((r, i) => {
            const label = r.href ? (
              <PanelLink href={r.href} className="min-w-0 truncate hover:text-adm-ink hover:underline">
                {r.label}
              </PanelLink>
            ) : (
              <span className="min-w-0 truncate">{r.label}</span>
            )
            return (
              <li key={i}>
                <div className="flex items-baseline justify-between gap-2 text-[12.5px] text-adm-text">
                  {label}
                  <span className="shrink-0 font-semibold tabular-nums text-adm-ink">{r.display ?? r.value.toLocaleString('en-US')}</span>
                </div>
                <span aria-hidden className="mt-1 block h-1 overflow-hidden rounded-full bg-white/[0.08]">
                  <span className="block h-full rounded-full bg-adm-blue-bright/70 transition-[width] duration-500" style={{ width: `${Math.max(2, (r.value / top) * 100)}%` }} />
                </span>
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="mt-1.5 text-[12px] text-adm-muted">{empty}</p>
      )}
    </section>
  )
}

/** A quiet line at the end of the panel: what the numbers count, where they come from. */
export function PanelNote({ children }: { children: React.ReactNode }) {
  return <p className="px-3 py-3 text-[11.5px] leading-relaxed text-adm-muted">{children}</p>
}
