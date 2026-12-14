import React from 'react'
import Link from 'next/link'
import Form from 'next/form'
import { ArrowDownRight, ArrowUpRight, ChevronLeft, ChevronRight, ExternalLink, Search } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { humanize } from '@/lib/portal/admin/format'
import { InfoTip, type Help } from './InfoTip'

export { InfoTip, type Help }

/**
 * Crazy Seal Admin building blocks. Dense on purpose: tight padding, 12–13px
 * body text, and a hairline border on every glass surface so sections read
 * as separate blocks. Colours come from the adm-* tokens in globals.css:
 * blue leads, gold marks what matters most.
 *
 * Page headers, panels, stat tiles and table headings take a `help` note: a
 * "?" beside the title that explains it in plain words (see InfoTip).
 */

/** A label with a "?" after it, for form fields, key/value rows and anywhere else a short name needs explaining. */
export function HelpLabel({ children, help, label, className }: { children: React.ReactNode; help: Help; label?: string; className?: string }) {
  return (
    <span className={twMerge('inline-flex items-center gap-0.5', className)}>
      {children}
      <InfoTip label={label ?? (typeof children === 'string' ? children : 'this')} help={help} size="xs" className="-my-1" />
    </span>
  )
}

function textOf(node: React.ReactNode, fallback: string): string {
  return typeof node === 'string' || typeof node === 'number' ? String(node) : fallback
}

export const BORDER = 'border-adm-line'
export const DIVIDE = 'divide-adm-line-soft'

/**
 * Put this class on a bar stuck to the bottom of the screen (a sticky Save bar): while it is on
 * the page, Crazy Curtis's round button in the bottom-right corner moves up above it instead of
 * covering its buttons (see src/components/curtis/CurtisPanel.tsx).
 */
export const AVOID_FEEDBACK = 'adm-avoid-feedback'
/** Right padding that keeps a full-width bottom bar's own controls clear of the feedback button, where moving it up won't do. */
export const FEEDBACK_CLEARANCE = 'pr-16'

export function Panel({
  title,
  meta,
  actions,
  children,
  className,
  bodyClassName,
  tone,
  help,
  helpLabel,
  big = false,
}: {
  title?: React.ReactNode
  meta?: React.ReactNode
  actions?: React.ReactNode
  children: React.ReactNode
  className?: string
  bodyClassName?: string
  tone?: 'sales' | 'dealers' | 'info'
  /** Plain-language note behind a "?" after the title. */
  help?: Help
  /** What the "?" is about when the title isn't plain text. */
  helpLabel?: string
  /** A larger title, easy to spot from across the page (Overview). */
  big?: boolean
}) {
  return (
    <section
      className={twMerge(
        // @container: tables pick their columns from the panel's width, not the
        // window's, so they still fit when the activity rail is open.
        'adm-glass @container relative flex min-w-0 flex-col overflow-hidden rounded-[10px]',
        className,
      )}
    >
      {tone && <span aria-hidden="true" className={twMerge('absolute inset-x-0 top-0 h-px', TONE_RULE[tone])} />}
      {(title || actions) && (
        // The title keeps its width (it truncates only when it alone is wider than the panel); the
        // grey meta takes whatever is left over (at least 3rem, or it moves under the title), and the
        // actions drop to a second line when they don't fit beside them.
        <header className={twMerge('flex min-h-9 flex-wrap items-center gap-x-2 gap-y-1 border-b px-3 py-1.5', big && 'min-h-12 gap-x-2.5 px-4 py-2', BORDER)}>
          {title && (
            <h2 className={twMerge('flex min-w-0 max-w-full shrink-0 items-center gap-2 text-[13px] font-semibold text-adm-ink', big && 'gap-2.5 text-[18px] font-bold tracking-tight')}>
              <span aria-hidden="true" className={twMerge('h-3 w-[3px] shrink-0 rounded-full', big && 'h-[18px] w-1', TONE_TICK[tone ?? 'info'])} />
              <span className={big ? 'min-w-0 leading-tight' : 'min-w-0 truncate'}>{title}</span>
              {help && <InfoTip label={helpLabel ?? textOf(title, 'this panel')} help={help} size={big ? 'md' : undefined} className="-my-1 -ml-1.5 shrink-0" />}
            </h2>
          )}
          {meta && <span className={twMerge('text-adm-muted', big ? 'text-[12.5px] leading-snug' : 'min-w-12 flex-1 basis-0 truncate text-[11.5px]')}>{meta}</span>}
          {/* tap-children: a link here ("View all") gets a 40px square to tap on a touch screen (globals.css). */}
          {actions && <div className="tap-children ml-auto flex max-w-full shrink-0 flex-wrap items-center justify-end gap-1.5 [--tap:40px]">{actions}</div>}
        </header>
      )}
      <div className={twMerge('min-w-0 flex-1', bodyClassName)}>{children}</div>
    </section>
  )
}

const TONE_RULE = {
  sales: 'bg-gradient-to-r from-transparent via-adm-blue-bright/80 to-transparent',
  dealers: 'bg-gradient-to-r from-transparent via-adm-gold/80 to-transparent',
  info: 'bg-gradient-to-r from-transparent via-adm-ink/25 to-transparent',
}

const TONE_TICK = {
  sales: 'bg-adm-blue-bright',
  dealers: 'bg-adm-gold',
  info: 'bg-adm-blue/70',
}

export function PageHeader({
  title,
  description,
  actions,
  children,
  help,
  helpLabel,
  big = false,
}: {
  title: React.ReactNode
  description?: React.ReactNode
  actions?: React.ReactNode
  children?: React.ReactNode
  /** What this page is for, behind a "?" after the title. Every admin page has one. */
  help?: Help
  /** What the "?" is about when the title isn't plain text. */
  helpLabel?: string
  /** A larger title (Overview). */
  big?: boolean
}) {
  return (
    <div className="mb-3 space-y-2.5">
      <div className={twMerge('flex flex-wrap items-end justify-between gap-x-4 gap-y-2', big && 'items-center')}>
        <div className="min-w-0">
          <h1 className={twMerge('flex items-center gap-1 text-lg font-semibold leading-tight tracking-tight text-adm-ink sm:text-xl', big && 'gap-1.5 text-[28px] font-bold sm:text-[34px]')}>
            <span className="min-w-0">{title}</span>
            {help && <InfoTip label={helpLabel ?? textOf(title, 'this page')} help={help} size="md" className="-my-1" />}
          </h1>
          {description && <p className="mt-0.5 text-[12.5px] leading-snug text-adm-muted">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-1.5">{actions}</div>}
      </div>
      {children}
    </div>
  )
}

export function BackLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="mb-1.5 inline-flex items-center gap-1 text-[12px] font-medium text-adm-muted transition hover:text-adm-ink">
      <ChevronLeft className="h-3.5 w-3.5" />
      {children}
    </Link>
  )
}

// ─── Stats ────────────────────────────────────────────────────────────────

/** Columns for a row of `n` tiles, so no tile is left alone on a row (4 → 2×2, then 4 across). */
const STAT_COLS: Record<number, string> = {
  2: 'grid-cols-2',
  3: 'grid-cols-2 sm:grid-cols-3',
  4: 'grid-cols-2 md:grid-cols-4',
  5: 'grid-cols-2 sm:grid-cols-3 xl:grid-cols-5',
  6: 'grid-cols-2 sm:grid-cols-3 xl:grid-cols-6',
  8: 'grid-cols-2 md:grid-cols-4',
}

/** How many <Stat> tiles `children` holds (through fragments), or null if anything else is in there. */
function countStats(children: React.ReactNode): number | null {
  let n = 0
  for (const child of React.Children.toArray(children)) {
    if (!React.isValidElement(child)) return null
    if (child.type === Stat) n++
    else if (child.type === React.Fragment) {
      const inner = countStats((child.props as { children?: React.ReactNode }).children)
      if (inner == null) return null
      n += inner
    } else return null
  }
  return n
}

export function StatGrid({
  children,
  className,
  count,
}: {
  children: React.ReactNode
  className?: string
  /** How many tiles, to pick columns that leave none alone on a row. Counted from the <Stat> children when left out. */
  count?: number
}) {
  const n = count ?? countStats(children)
  const cols = (n != null && STAT_COLS[n]) || 'grid-cols-2 md:grid-cols-3 xl:grid-cols-6'
  return <div className={twMerge('grid gap-2', cols, className)}>{children}</div>
}

/** One % change on a stat tile, and what it compares with. */
export interface StatCompare {
  /** Fractional change, e.g. 0.12 for +12%; null when there's nothing to compare with. */
  delta: number | null
  /** Shown beside the change: "vs last month". */
  label: string
  /** The whole of it, shown on hover and read out with the change: "vs same days last month". */
  full?: string
  /** The dates compared with, shown on hover and read out with the change: "Nov 1 – Nov 8". */
  dates?: string
}

export function Stat({
  label,
  value,
  delta,
  deltaLabel,
  compare,
  sub,
  tone = 'sales',
  upIsGood = true,
  hero = false,
  help,
  big = false,
}: {
  label: string
  value: React.ReactNode
  /** fractional change, e.g. 0.12 for +12% */
  delta?: number | null
  deltaLabel?: string
  /** Several changes, one line each (the period before, then last year). Used instead of `delta`. */
  compare?: StatCompare[]
  sub?: React.ReactNode
  tone?: 'sales' | 'dealers' | 'info'
  upIsGood?: boolean
  /** The page's headline number: deeper blue tile, gold value. */
  hero?: boolean
  /** How this number is worked out, in plain words, behind a "?" after the label. */
  help?: Help
  /** A larger label and number, easy to spot from across the page (Overview). */
  big?: boolean
}) {
  const rows = (compare ?? [{ delta: delta ?? null, label: deltaLabel ?? '' }]).filter(
    (c): c is StatCompare & { delta: number } => c.delta != null && Number.isFinite(c.delta),
  )
  return (
    <div className={twMerge('adm-glass relative overflow-hidden rounded-[10px] px-3 py-2.5', big && '@container py-3', hero && 'adm-hero')}>
      <span aria-hidden="true" className={twMerge('absolute inset-x-0 top-0 h-px', hero ? TONE_RULE.dealers : TONE_RULE[tone])} />
      {/* Label and sub-line take up to two lines on a narrow tile rather than cutting off; the value's
          line is tall enough for commas and descenders (the margins make up the difference). */}
      <div className="flex items-center gap-0.5">
        <p className={twMerge('line-clamp-2 min-w-0 text-[11px] font-medium', big && 'text-[15px] font-semibold leading-tight', hero ? 'text-adm-hero-text' : big ? 'text-adm-soft' : 'text-adm-muted')}>{label}</p>
        {help && <InfoTip label={label} help={help} size={big ? 'sm' : 'xs'} className={twMerge('-my-1', hero && 'text-adm-hero-soft')} />}
      </div>
      <p className={twMerge('mt-0.5 truncate text-[20px] font-semibold leading-[1.2] tracking-tight tabular-nums', big && 'mt-1 text-[clamp(18px,16cqi,26px)] font-bold', hero ? 'text-adm-hero-ink' : 'text-adm-ink')}>
        {value}
      </p>
      {rows.length ? (
        <ul className="mt-1 space-y-1">
          {rows.map((c) => (
            <DeltaLine key={c.label} c={c} hero={hero} upIsGood={upIsGood} />
          ))}
        </ul>
      ) : (
        <div className="mt-1 flex min-h-[14px] items-center text-[11px] leading-none">
          {sub && <span className={twMerge('line-clamp-2 min-w-0 leading-[1.3]', hero ? 'text-adm-hero-soft' : 'text-adm-muted')}>{sub}</span>}
        </div>
      )}
    </div>
  )
}

function DeltaLine({ c, hero, upIsGood }: { c: StatCompare & { delta: number }; hero: boolean; upIsGood: boolean }) {
  const up = c.delta >= 0
  const good = up === upIsGood
  const amount = `${Math.abs(c.delta * 100).toFixed(0)}%`
  return (
    <li className="flex min-h-[14px] items-center gap-1.5 text-[11px] leading-none" title={c.dates ? `${(c.full ?? c.label).replace(/^vs /, 'Compared with ')}: ${c.dates}` : undefined}>
      <span
        aria-hidden="true"
        className={twMerge(
          'inline-flex shrink-0 items-center gap-0.5 rounded px-1 py-0.5 font-semibold',
          good ? (hero ? 'bg-adm-hero-ink/12 text-adm-hero-ink' : 'bg-adm-blue-bright/15 text-adm-blue-bright') : 'bg-red-500/15 text-adm-red',
        )}
      >
        {up ? <ArrowUpRight className="h-3 w-3" /> : <ArrowDownRight className="h-3 w-3" />}
        {amount}
      </span>
      <span aria-hidden="true" className={twMerge('line-clamp-2 min-w-0 leading-[1.3]', hero ? 'text-adm-hero-soft' : 'text-adm-muted')}>
        {c.label}
      </span>
      <span className="sr-only">
        {up ? 'Up' : 'Down'} {amount} {c.full ?? c.label}
        {c.dates ? ` (${c.dates})` : ''}
      </span>
    </li>
  )
}

export function delta(current: number, previous: number | null | undefined): number | null {
  if (previous == null || previous === 0) return null
  return (current - previous) / previous
}

// ─── Tables ───────────────────────────────────────────────────────────────

/**
 * A table wider than its panel scrolls sideways; the edge with more to see fades out, so it's
 * clear there is more (right at the start, both in the middle, left at the end). Scroll-driven:
 * only while the table can scroll, and only where the browser supports it (elsewhere: no fade,
 * as before). The fade is a mask, so it works on any panel colour and doesn't block clicks.
 */
const SCROLL_FADE_CSS = `
@keyframes adm-scroll-fade {
  0% { mask-image: linear-gradient(to left, transparent, #000 2rem); }
  2%, 98% { mask-image: linear-gradient(to right, transparent, #000 2rem, #000 calc(100% - 2rem), transparent); }
  100% { mask-image: linear-gradient(to right, transparent, #000 2rem); }
}
@supports (animation-timeline: scroll()) {
  .adm-scroll-fade {
    animation: adm-scroll-fade linear both;
    animation-timeline: scroll(self inline);
  }
}`

export function Table({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <>
      {/* React hoists this into <head> once, however many tables are on the page. */}
      <style href="adm-scroll-fade" precedence="medium">
        {SCROLL_FADE_CSS}
      </style>
      <div className="adm-scroll-fade overflow-x-auto">
        <table className={twMerge('w-full border-collapse text-left text-[12.5px] text-adm-text', className)}>{children}</table>
      </div>
    </>
  )
}

export function THead({ children }: { children: React.ReactNode }) {
  return (
    <thead>
      <tr className={twMerge('border-b bg-adm-head text-[10.5px] uppercase tracking-[0.08em] text-adm-muted', BORDER)}>{children}</tr>
    </thead>
  )
}

export function Th({
  children,
  className,
  align,
  help,
}: {
  children?: React.ReactNode
  className?: string
  align?: 'right' | 'center'
  /** What the column means, behind a "?" after its heading. For headings a newcomer wouldn't know. */
  help?: Help
}) {
  return (
    <th
      scope="col"
      className={twMerge('whitespace-nowrap px-3 py-1.5 font-semibold', align === 'right' && 'text-right', align === 'center' && 'text-center', className)}
    >
      {help ? (
        <span className="inline-flex items-center gap-0.5">
          {children}
          <InfoTip label={textOf(children, 'this column')} help={help} size="xs" className="-my-1" />
        </span>
      ) : (
        children
      )}
    </th>
  )
}

export function TBody({ children }: { children: React.ReactNode }) {
  return <tbody className={twMerge('divide-y', DIVIDE)}>{children}</tbody>
}

export function Tr({ children, className }: { children: React.ReactNode; className?: string }) {
  return <tr className={twMerge('transition-colors hover:bg-adm-ink/[0.03]', className)}>{children}</tr>
}

export function Td({
  children,
  className,
  align,
  muted,
  title,
}: {
  children?: React.ReactNode
  className?: string
  align?: 'right' | 'center'
  muted?: boolean
  title?: string
}) {
  return (
    <td
      title={title}
      className={twMerge(
        'whitespace-nowrap px-3 py-1.5 align-middle',
        align === 'right' && 'text-right tabular-nums',
        align === 'center' && 'text-center',
        muted && 'text-adm-muted',
        className,
      )}
    >
      {children}
    </td>
  )
}

/**
 * A row's name link. The first one in a table row (or `data-row` element) is
 * also where a click anywhere else on the row goes (see RowLinks).
 */
export function CellLink({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) {
  return (
    <Link href={href} data-row-link="" className={twMerge('font-semibold text-adm-ink underline-offset-2 hover:text-adm-blue-bright hover:underline', className)}>
      {children}
    </Link>
  )
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="px-3 py-6 text-center text-[12.5px] text-adm-muted">{children}</p>
}

// ─── Badges ───────────────────────────────────────────────────────────────

type BadgeTone = 'good' | 'warn' | 'bad' | 'neutral' | 'info' | 'gold'

const BADGE: Record<BadgeTone, string> = {
  good: 'bg-adm-blue-bright/12 text-adm-blue-bright ring-adm-blue-bright/30',
  warn: 'bg-amber-400/10 text-adm-warn ring-amber-400/40',
  bad: 'bg-red-500/10 text-adm-red ring-red-400/30',
  neutral: 'bg-adm-ink/[0.05] text-adm-soft ring-adm-ink/15',
  info: 'bg-adm-ink/[0.04] text-adm-text ring-adm-ink/15',
  gold: 'bg-adm-gold/10 text-adm-gold-text ring-adm-gold/45',
}

const DOT: Record<BadgeTone, string> = {
  good: 'bg-adm-blue-bright',
  warn: 'bg-amber-300',
  bad: 'bg-red-400',
  neutral: 'bg-adm-muted',
  info: 'bg-adm-soft',
  gold: 'bg-adm-gold',
}

export function Badge({ tone = 'neutral', children, dot = true }: { tone?: BadgeTone; children: React.ReactNode; dot?: boolean }) {
  return (
    <span className={twMerge('inline-flex items-center gap-1 whitespace-nowrap rounded px-1.5 py-[3px] text-[10.5px] font-semibold leading-none ring-1 ring-inset', BADGE[tone])}>
      {dot && <span aria-hidden="true" className={twMerge('h-1.5 w-1.5 rounded-full', DOT[tone])} />}
      {children}
    </span>
  )
}

const FINANCIAL_TONE: Record<string, BadgeTone> = {
  PAID: 'good',
  PARTIALLY_PAID: 'warn',
  PENDING: 'warn',
  AUTHORIZED: 'warn',
  PARTIALLY_REFUNDED: 'neutral',
  REFUNDED: 'neutral',
  VOIDED: 'bad',
  EXPIRED: 'bad',
}

const FULFILLMENT_TONE: Record<string, BadgeTone> = {
  FULFILLED: 'info',
  UNFULFILLED: 'gold',
  PARTIALLY_FULFILLED: 'gold',
  ON_HOLD: 'warn',
  IN_PROGRESS: 'gold',
  SCHEDULED: 'gold',
  RESTOCKED: 'neutral',
}

export function FinancialBadge({ status }: { status: string | null }) {
  if (!status) return <span className="text-adm-faint">—</span>
  return <Badge tone={FINANCIAL_TONE[status] ?? 'neutral'}>{humanize(status)}</Badge>
}

export function FulfillmentBadge({ status, cancelled }: { status: string | null; cancelled?: boolean }) {
  if (cancelled) return <Badge tone="bad">Cancelled</Badge>
  if (!status) return <span className="text-adm-faint">—</span>
  return <Badge tone={FULFILLMENT_TONE[status] ?? 'neutral'}>{humanize(status)}</Badge>
}

// ─── Filters ──────────────────────────────────────────────────────────────

export function Toolbar({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={twMerge('flex flex-wrap items-center gap-2', className)}>{children}</div>
}

/** The rounded strip segmented controls sit in (Segmented, RangeControl). */
export const SEGMENTS = twMerge('flex max-w-full flex-wrap gap-y-0.5 rounded-md border bg-adm-input p-0.5', BORDER)

/** One segment: gold when it's the one on. 40px tall on a touch screen, so a thumb can hit it. */
export function segmentClass(active: boolean) {
  return twMerge(
    'flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded px-2.5 py-1 text-[12px] font-medium transition pointer-coarse:min-h-10 pointer-coarse:min-w-10 pointer-coarse:justify-center',
    active
      ? 'bg-gradient-to-b from-adm-gold-bright to-adm-gold font-semibold text-adm-gold-ink shadow-[0_1px_8px_-2px_rgb(245_197_66/0.5)]'
      : 'text-adm-soft hover:text-adm-ink',
  )
}

/** Segmented links that set one search param, keeping the rest. */
export function Segmented({
  options,
  value,
  param,
  base,
  params,
  className,
}: {
  options: readonly { key: string; label: string; count?: number }[]
  value: string
  param: string
  base: string
  params: Record<string, string | undefined>
  className?: string
}) {
  return (
    // Tabs that don't fit on one row wrap onto a second rather than scrolling out of sight.
    <nav className={twMerge(SEGMENTS, className)}>
      {options.map((o) => {
        const active = o.key === value
        return (
          <Link
            key={o.key}
            href={hrefWith(base, params, { [param]: o.key, page: undefined })}
            scroll={false}
            aria-current={active ? 'page' : undefined}
            className={segmentClass(active)}
          >
            {o.label}
            {o.count != null && (
              <span className={twMerge('rounded px-1 text-[10.5px] tabular-nums', active ? 'bg-adm-gold-ink/15 text-adm-gold-ink' : 'bg-adm-ink/[0.06] text-adm-muted')}>
                {o.count.toLocaleString()}
              </span>
            )}
          </Link>
        )
      })}
    </nav>
  )
}

export function SearchBox({
  base,
  params,
  placeholder,
  value,
  className,
}: {
  base: string
  params: Record<string, string | undefined>
  placeholder: string
  value?: string
  className?: string
}) {
  // Use client navigation during a call, with a regular GET as the no-JS fallback.
  const keep = Object.entries(params).filter(([k, v]) => v && k !== 'q' && k !== 'page')
  return (
    <Form action={base} role="search" className={twMerge('relative min-w-[12rem] flex-1 sm:max-w-xs', className)}>
      {keep.map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-adm-faint" />
      <input
        type="search"
        name="q"
        defaultValue={value}
        placeholder={placeholder}
        className={twMerge(
          'h-8 w-full rounded-md border bg-adm-input pl-8 pr-2.5 text-base text-adm-ink placeholder:text-adm-faint sm:text-[12.5px] focus:border-adm-blue-bright focus:outline-none focus:ring-2 focus:ring-adm-blue-bright/25 pointer-coarse:min-h-10',
          BORDER,
        )}
      />
    </Form>
  )
}

export function Pagination({
  page,
  pages,
  total,
  base,
  params,
  noun,
  singular,
}: {
  page: number
  pages: number
  total: number
  base: string
  params: Record<string, string | undefined>
  /** What's counted, plural ("orders"). */
  noun: string
  /** The word for exactly one, when dropping the plural ending isn't it ("person"). */
  singular?: string
}) {
  const btn = (disabled: boolean) =>
    twMerge(
      'inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[12px] font-medium transition pointer-coarse:min-h-10',
      BORDER,
      disabled ? 'pointer-events-none opacity-35' : 'text-adm-soft hover:bg-adm-ink/[0.05] hover:text-adm-ink',
    )
  return (
    <div className={twMerge('flex items-center justify-between gap-2 border-t px-3 py-1.5 text-[12px] text-adm-muted', BORDER)}>
      <span>
        {total.toLocaleString()} {total === 1 ? (singular ?? singularOf(noun)) : noun}
        {pages > 1 && ` · page ${page} of ${pages}`}
      </span>
      {pages > 1 && (
        <span className="flex gap-1.5">
          <Link href={hrefWith(base, params, { page: String(page - 1) })} className={btn(page <= 1)} aria-disabled={page <= 1}>
            <ChevronLeft className="h-3.5 w-3.5" /> Prev
          </Link>
          <Link href={hrefWith(base, params, { page: String(page + 1) })} className={btn(page >= pages)} aria-disabled={page >= pages}>
            Next <ChevronRight className="h-3.5 w-3.5" />
          </Link>
        </span>
      )}
    </div>
  )
}

/** "orders" → "order", "entries" → "entry", "addresses" → "address"; anything else is left alone. */
function singularOf(noun: string): string {
  if (/ies$/i.test(noun)) return noun.slice(0, -3) + 'y'
  if (/(ss|x|ch|sh)es$/i.test(noun)) return noun.slice(0, -2)
  if (/[^s]s$/i.test(noun)) return noun.slice(0, -1)
  return noun
}

export function hrefWith(base: string, params: Record<string, string | undefined>, patch: Record<string, string | undefined>) {
  const merged = { ...params, ...patch }
  const qs = new URLSearchParams()
  for (const [k, v] of Object.entries(merged)) if (v) qs.set(k, v)
  const s = qs.toString()
  return s ? `${base}?${s}` : base
}

export function ExternalButton({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={twMerge(
        'inline-flex h-8 items-center gap-1.5 rounded-md border bg-adm-input px-2.5 text-[12px] font-medium text-adm-soft transition hover:border-adm-blue-bright/60 hover:text-adm-ink pointer-coarse:min-h-10',
        BORDER,
      )}
    >
      {children}
      <ExternalLink className="h-3.5 w-3.5 opacity-70" />
    </a>
  )
}

// ─── Key/value lists ──────────────────────────────────────────────────────

export function KV({ rows, className }: { rows: [React.ReactNode, React.ReactNode][]; className?: string }) {
  return (
    <dl className={twMerge('divide-y text-[12.5px]', DIVIDE, className)}>
      {rows.map(([k, v], i) => (
        // When label and value don't fit side by side, the value moves under the label (still on the
        // right) instead of both being squeezed; a value too long even for that (an email, a web
        // address) wraps anywhere rather than spilling out.
        <div key={i} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-3 py-1.5">
          <dt className="text-adm-muted">{k}</dt>
          <dd className="ml-auto min-w-0 text-right text-adm-text [overflow-wrap:anywhere]">{v}</dd>
        </div>
      ))}
    </dl>
  )
}

export function Tag({ children }: { children: React.ReactNode }) {
  return <span className="inline-flex rounded bg-adm-ink/[0.06] px-1.5 py-0.5 text-[10.5px] font-medium text-adm-soft ring-1 ring-inset ring-adm-ink/10">{children}</span>
}
