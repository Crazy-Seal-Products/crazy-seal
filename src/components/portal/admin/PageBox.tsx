'use client'

import React, { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import Link from 'next/link'
import { motion, useReducedMotion } from 'framer-motion'
import { twMerge } from 'tailwind-merge'
import { InfoTip, type Help } from './InfoTip'
import { OpenPagePanel } from './PagePanel'

/**
 * One box for a page's main content, like Pricing's: a blue title bar naming what you're looking
 * at, with the tabs that switch it, then the page's filters, then the list or the view. It replaces
 * a page's separate boxes and its row of tiles (those go in the right-hand panel, PagePanel.tsx).
 *
 * Two kinds of tabs:
 *  - `tabs` + `value`: links (a list's filters, ?status=…). The server renders the new list; the
 *    white pill slides over at once and the list dims until it arrives.
 *  - `views`: every view is already on the page and a tab only shows it (the address keeps it as
 *    #id, for a reload or a shared link). Hidden views stay loaded.
 *
 * Without tabs it's just the title bar and the content. Inside, BoxSection splits the content into
 * titled parts with a line between them instead of separate boxes.
 */

export type BoxTab = {
  key: string
  label: string
  href: string
  count?: number | null
  icon?: React.ReactNode
}

export type BoxView = {
  id: string
  label: string
  icon?: React.ReactNode
  /** The title bar's words while this view shows (the tab's label otherwise). */
  title?: string
  help?: Help
  meta?: React.ReactNode
  count?: number | null
  content: React.ReactNode
}

type Common = {
  /** What the box shows; for views, the view's own title wins. */
  title?: React.ReactNode
  icon?: React.ReactNode
  help?: Help
  helpLabel?: string
  meta?: React.ReactNode
  /** Buttons at the right of the title bar (white on blue: use BOX_BUTTON). */
  actions?: React.ReactNode
  /** The label of the button that opens the page's panel on screens without the rail; false for none. */
  summary?: string | false
  /** Filters and search, in a strip under the title bar. */
  toolbar?: React.ReactNode
  /** What the tabs are, for screen readers ("Quote filters"). */
  tabsLabel?: string
  className?: string
  id?: string
}

type LinkProps = Common & { tabs?: BoxTab[]; value?: string; views?: never; children?: React.ReactNode }
type ViewProps = Common & {
  views: BoxView[]
  /** The view to open on (the first otherwise); a #id in the address still wins. */
  initial?: string
  tabs?: never
  value?: never
  children?: React.ReactNode
}

/** A button for the blue title bar (`actions`). tap-target: 44px to tap on a touch screen (globals.css). */
export const BOX_BUTTON =
  'tap-target inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-white/30 bg-white/10 px-3 text-[13px] font-semibold text-white transition hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-adm-gold'

const noSubscribe = () => () => {}

// tap-target: 44px tall to tap on a touch screen, in the row's own padding (globals.css).
const TAB =
  'tap-target relative flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-3 text-[13px] font-semibold transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-adm-gold motion-reduce:transition-none @3xl:text-sm'

export function PageBox(props: LinkProps | ViewProps) {
  return props.views ? <ViewBox {...props} /> : <LinkBox {...props} />
}

function LinkBox({ tabs, value, children, ...rest }: LinkProps) {
  // The tab pressed, until the server's list for it arrives (value changes).
  const [pending, setPending] = useState<string | null>(null)
  const [seen, setSeen] = useState(value)
  if (seen !== value) {
    setSeen(value)
    setPending(null)
  }
  const on = pending ?? value
  const current = tabs?.find((t) => t.key === value)
  return (
    <Frame
      {...rest}
      title={rest.title ?? current?.label}
      tabs={
        tabs?.length ? (
          <TabRow label={rest.tabsLabel} active={on}>
            {(pill) =>
              tabs.map((t) => (
                <Link
                  key={t.key}
                  href={t.href}
                  scroll={false}
                  data-tab={t.key}
                  aria-current={t.key === value ? 'page' : undefined}
                  onClick={(e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
                    if (t.key !== value) setPending(t.key)
                  }}
                  className={twMerge(TAB, t.key === on ? 'text-primary' : 'text-blue-100 hover:bg-white/10 hover:text-white')}
                >
                  {t.key === on && pill}
                  <TabInside icon={t.icon} label={t.label} count={t.count} on={t.key === on} />
                </Link>
              ))
            }
          </TabRow>
        ) : null
      }
      bodyKey={value}
      dim={pending !== null && pending !== value}
    >
      {children}
    </Frame>
  )
}

function ViewBox({ views, initial, children, ...rest }: ViewProps) {
  const [active, setActive] = useState(initial && views.some((v) => v.id === initial) ? initial : views[0].id)
  const uid = useId()
  const known = views.map((v) => v.id).join(' ')
  // The view in the address: on load, and when a link changes it.
  useEffect(() => {
    const fromHash = () => {
      const id = decodeURIComponent(location.hash.slice(1))
      if (known.split(' ').includes(id)) setActive(id)
    }
    fromHash()
    window.addEventListener('hashchange', fromHash)
    return () => window.removeEventListener('hashchange', fromHash)
  }, [known])
  const show = (id: string) => {
    setActive(id)
    if (location.hash !== `#${id}`) history.replaceState(history.state, '', `#${id}`)
  }
  const view = views.find((v) => v.id === active) ?? views[0]
  const onKeyDown = (e: React.KeyboardEvent) => {
    const at = views.findIndex((v) => v.id === view.id)
    const next = e.key === 'ArrowRight' ? at + 1 : e.key === 'ArrowLeft' ? at - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? views.length - 1 : null
    if (next === null) return
    e.preventDefault()
    const id = views[(next + views.length) % views.length].id
    show(id)
    ;(e.currentTarget as HTMLElement).querySelector<HTMLElement>(`[data-tab="${CSS.escape(id)}"]`)?.focus()
  }
  return (
    <Frame
      {...rest}
      title={view.title ?? view.label ?? rest.title}
      help={view.help ?? rest.help}
      meta={view.meta ?? rest.meta}
      icon={view.icon ?? rest.icon}
      tabs={
        <TabRow label={rest.tabsLabel} active={view.id} role="tablist" onKeyDown={onKeyDown}>
          {(pill) =>
            views.map((v) => (
              <button
                key={v.id}
                type="button"
                role="tab"
                data-tab={v.id}
                id={`${uid}-tab-${v.id}`}
                aria-selected={v.id === view.id}
                aria-controls={`${uid}-panel-${v.id}`}
                tabIndex={v.id === view.id ? 0 : -1}
                onClick={() => show(v.id)}
                className={twMerge(TAB, v.id === view.id ? 'text-primary' : 'text-blue-100 hover:bg-white/10 hover:text-white')}
              >
                {v.id === view.id && pill}
                <TabInside icon={v.icon} label={v.label} count={v.count} on={v.id === view.id} />
              </button>
            ))
          }
        </TabRow>
      }
    >
      {views.map((v) => (
        <Pane key={v.id} show={v.id === view.id} id={`${uid}-panel-${v.id}`} role="tabpanel" aria-labelledby={`${uid}-tab-${v.id}`}>
          {v.content}
        </Pane>
      ))}
      {children}
    </Frame>
  )
}

function TabInside({ icon, label, count, on }: { icon?: React.ReactNode; label: string; count?: number | null; on: boolean }) {
  return (
    <>
      {icon && <span className="relative [&>svg]:size-4">{icon}</span>}
      <span className="relative">{label}</span>
      {count != null && (
        <span className={twMerge('relative rounded px-1.5 text-[11px] font-bold tabular-nums leading-[18px]', on ? 'bg-primary/10 text-primary' : 'bg-white/10 text-blue-100')}>
          {count.toLocaleString('en-US')}
        </span>
      )}
    </>
  )
}

/** The row of tabs: scrolls sideways on a phone (faded edges say there's more), the white pill slides between them. */
function TabRow({
  label,
  active,
  role,
  onKeyDown,
  children,
}: {
  label?: string
  active?: string
  role?: 'tablist'
  onKeyDown?: (e: React.KeyboardEvent) => void
  children: (pill: React.ReactNode) => React.ReactNode
}) {
  const reduce = useReducedMotion()
  const uid = useId()
  const row = useRef<HTMLDivElement>(null)
  // Keep the chosen tab in sight when the tabs scroll sideways.
  useEffect(() => {
    const tabs = row.current
    const tab = active ? tabs?.querySelector<HTMLElement>(`[data-tab="${CSS.escape(active)}"]`) : null
    if (!tabs || !tab || tabs.scrollWidth <= tabs.clientWidth) return
    tabs.scrollTo({ left: tab.offsetLeft - (tabs.clientWidth - tab.offsetWidth) / 2, behavior: reduce ? 'auto' : 'smooth' })
  }, [active, reduce])
  const pill = (
    <motion.span
      layoutId={`${uid}-pill`}
      aria-hidden
      className="pointer-events-none absolute inset-0 rounded-lg bg-white shadow-[0_2px_10px_-2px_rgb(0_0_0/0.35)]"
      transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 480, damping: 38 }}
    />
  )
  const Tag = role ? 'div' : 'nav'
  return (
    <Tag
      ref={row}
      role={role}
      aria-label={label}
      onKeyDown={onKeyDown}
      className="scrollbar-none flex gap-1 overflow-x-auto px-3 pb-3 pt-2.5 [mask-image:linear-gradient(to_right,transparent,#000_14px,#000_calc(100%_-_14px),transparent)] @lg:px-5 @3xl:[mask-image:none]"
    >
      {children(pill)}
    </Tag>
  )
}

/** Shown or hidden with a short fade; hidden stays in the page (and keeps its state). */
function Pane({ show, children, ...rest }: { show: boolean; children: React.ReactNode } & Omit<React.ComponentProps<typeof motion.div>, 'children'>) {
  const reduce = useReducedMotion()
  return (
    <motion.div {...rest} hidden={!show} initial={false} animate={show ? { opacity: 1, y: 0 } : { opacity: 0, y: 6 }} transition={{ duration: reduce ? 0 : 0.2, ease: 'easeOut' }}>
      {children}
    </motion.div>
  )
}

function Frame({
  title,
  icon,
  help,
  helpLabel,
  meta,
  actions,
  summary = 'Summary',
  toolbar,
  tabs,
  className,
  id,
  bodyKey,
  dim = false,
  children,
}: Common & { tabs: React.ReactNode; bodyKey?: string; dim?: boolean; children?: React.ReactNode }) {
  const reduce = useReducedMotion()
  // The first paint comes from the server as is; later lists (a tab, a page) slide in.
  const hydrated = useSyncExternalStore(noSubscribe, () => true, () => false)
  const still = reduce || !hydrated
  const titleText = typeof title === 'string' ? title : helpLabel ?? 'this list'
  return (
    // overflow-clip, not -hidden: it rounds the corners without stopping the title bar from sticking.
    <section id={id} aria-label={typeof title === 'string' ? title : helpLabel} className={twMerge('adm-glass adm-box @container min-w-0 overflow-clip rounded-xl', className)}>
      {/* Sticks under the top bar (and the View as bar, --adm-view-bar) from sm up, but not on a phone held
          sideways: there it would cover most of the screen. */}
      <header className="top-[calc(3rem+var(--adm-view-bar,0px))] z-20 bg-primary text-white shadow-[0_12px_24px_-20px_rgb(0_0_0/0.8)] [@media(min-width:40rem)_and_(min-height:501px)]:sticky">
        <div className={twMerge('flex flex-wrap items-start gap-x-3 gap-y-2 px-4 pt-4 @lg:px-6', !tabs && 'pb-4')}>
          {icon && <span aria-hidden className="mt-1 shrink-0 text-adm-gold-bright [&>svg]:size-6">{icon}</span>}
          {/* Wide enough for the title; when it isn't, the buttons move under it rather than cutting it off. */}
          <div className="min-w-[min(100%,13rem)] flex-1">
            <h2 className="flex items-center gap-1 text-xl font-semibold leading-tight tracking-tight @lg:text-2xl">
              <motion.span key={titleText} initial={still ? false : { opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }} className="min-w-0 py-0.5 [overflow-wrap:anywhere]">
                {title}
              </motion.span>
              {help && <InfoTip label={helpLabel ?? titleText} help={help} size="md" tone="light" />}
            </h2>
            {meta && <p className="mt-0.5 text-sm text-blue-100">{meta}</p>}
          </div>
          {(actions || summary) && (
            <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 @md:justify-end">
              {actions}
              {summary && <OpenPagePanel label={summary} />}
            </div>
          )}
        </div>
        {tabs}
      </header>
      {toolbar && <div className="flex flex-wrap items-center gap-2 border-b border-adm-line bg-adm-head px-4 py-2.5 @lg:px-6">{toolbar}</div>}
      <motion.div
        key={bodyKey}
        initial={still ? false : { opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.22, ease: 'easeOut' }}
        className={twMerge('min-w-0 transition-opacity duration-200', dim && 'pointer-events-none opacity-55')}
        aria-busy={dim || undefined}
      >
        {children}
      </motion.div>
    </section>
  )
}

/**
 * A titled part inside a PageBox, in place of a separate box: a small heading with its "?", then
 * the content, with a line above it. `flush` drops the padding (a table that runs edge to edge).
 */
export function BoxSection({
  title,
  help,
  helpLabel,
  meta,
  actions,
  flush = false,
  className,
  children,
}: {
  title?: React.ReactNode
  help?: Help
  helpLabel?: string
  meta?: React.ReactNode
  actions?: React.ReactNode
  flush?: boolean
  className?: string
  children: React.ReactNode
}) {
  return (
    <section className={twMerge('@container min-w-0 border-t border-adm-line first:border-t-0', className)}>
      {(title || actions) && (
        <header className="flex flex-wrap items-center gap-x-2 gap-y-1 px-4 pb-1 pt-4 @lg:px-6">
          {title && (
            <h3 className="flex min-w-0 items-center gap-2 text-[15px] font-bold tracking-tight text-adm-ink">
              <span aria-hidden className="h-4 w-1 shrink-0 rounded-full bg-adm-blue-bright" />
              <span className="min-w-0">{title}</span>
              {help && <InfoTip label={helpLabel ?? (typeof title === 'string' ? title : 'this part')} help={help} className="-my-1 -ml-1" />}
            </h3>
          )}
          {meta && <span className="min-w-0 text-[12.5px] text-adm-muted">{meta}</span>}
          {actions && <div className="ml-auto flex flex-wrap items-center gap-1.5">{actions}</div>}
        </header>
      )}
      <div className={twMerge('min-w-0', !flush && 'px-4 pb-4 pt-2 @lg:px-6', flush && (title || actions) && 'pt-2')}>{children}</div>
    </section>
  )
}

/** BoxSections side by side on a wide box (one under the other on a narrow one), with a line between. */
export function BoxColumns({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div
      className={twMerge(
        'grid min-w-0 border-t border-adm-line first:border-t-0 @4xl:grid-cols-2 [&>section]:border-t-0 [&>section+section]:border-t @4xl:[&>section+section]:border-l @4xl:[&>section+section]:border-t-0 [&>section]:border-adm-line',
        className,
      )}
    >
      {children}
    </div>
  )
}
