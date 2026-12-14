import type { Metadata } from 'next'
import React from 'react'
import Link from 'next/link'
import { ChartColumn, ExternalLink, HardHat, PhoneCall, Plus, ReceiptText, Trophy, UserCog, Users } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { getAdminSections, requirePortalAdmin } from '@/lib/portal/admin/auth'
import {
  FOLLOW_UP_DAYS,
  getRepReport,
  getRepRoster,
  ORDER_TYPES,
  repForAdmin,
  staffLogins,
  type RepReport,
  type RepStanding,
} from '@/lib/portal/admin/reps'
import { comparedWith, datesLabel, parsePeriod, periodLabel, periodParams } from '@/lib/portal/admin/ranges'
import { getRepContractors, type RepContractorRow } from '@/lib/portal/admin/dealers'
import { ago, bucketLabel, dateLong, dateShort, dayKey, legacyId, money, money0, num, pct, shopifyAdminUrl, timeOfDay } from '@/lib/portal/admin/format'
import { one, pageNum, pick, type SearchParams } from '@/lib/portal/admin/params'
import {
  Badge,
  CellLink,
  delta,
  Empty,
  FinancialBadge,
  FulfillmentBadge,
  HelpLabel,
  PageHeader,
  Pagination,
  Segmented,
  type StatCompare,
  Table,
  Tag,
  TBody,
  Td,
  Th,
  THead,
  Tr,
  hrefWith,
} from '@/components/portal/admin/ui'
import { PageBox, type BoxView } from '@/components/portal/admin/PageBox'
import { PagePanel, PanelBreakdown, PanelGrid, PanelHeading, PanelNote, PanelStat } from '@/components/portal/admin/PagePanel'
import { ColumnChart } from '@/components/portal/admin/charts'
import { SERIES } from '@/components/portal/admin/series'
import { RangeControl } from '@/components/portal/admin/RangeControl'
import { RepEditor } from '@/components/portal/admin/RepEditor'
import { OpenPortalButton } from '@/components/portal/admin/contractor-portal/OpenPortalButton'
import { BUTTON } from '@/components/portal/admin/styles'
import { TEAM_BADGE } from '@/components/portal/admin/portal-state'

export const metadata: Metadata = { title: 'Sales reps' }

const BASE = '/portal/admin/reps/'

type Links = { order: (id: string) => string; customer: (id: string) => string; external: { orders: boolean; customers: boolean } }

/** An admin page link, or the Shopify admin in a new tab for someone who can't open that section. */
function Out({ href, external, children, className }: { href: string; external: boolean; children: React.ReactNode; className?: string }) {
  if (!external) return <CellLink href={href} className={className}>{children}</CellLink>
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={`inline-flex items-center gap-1 font-medium text-adm-ink hover:text-adm-blue-bright hover:underline ${className ?? ''}`}>
      {children}
      <ExternalLink aria-label="(opens Shopify)" className="h-3 w-3 shrink-0 opacity-50" />
    </a>
  )
}

/** A report's comparisons with history behind them, each with its place in the report's list. */
type Compared = { i: number; label: string; brief: string; short: string; dates: string }

/** "vs same days last month" → "the same days last month", "vs prior 30 days" → "the 30 days before", for help notes. */
function plain(label: string) {
  const rest = label.replace(/^vs /, '')
  return rest.startsWith('same ') ? `the ${rest}` : rest.replace(/^prior (\d+) days$/, 'the $1 days before')
}

/** % changes for a panel number: one per comparison there's history for. */
function changes(list: Compared[], now: number, then: (i: number) => number | null | undefined): StatCompare[] {
  return list.map((c) => ({ delta: delta(now, then(c.i)), label: c.brief, full: c.label, dates: c.dates }))
}

/** The bars in a sales chart, for its help note. */
const BAR_WORD = { hour: 'hour', day: 'day', week: 'week (weeks start on Monday)', month: 'month' } as const
const BAR_TITLE = { hour: 'By hour', day: 'Daily', week: 'Weekly', month: 'Monthly' } as const

/** A quiet line under a table, lined up with the box's title. */
const NOTE = 'border-t border-adm-line-soft px-4 py-2.5 text-[12px] leading-snug text-adm-muted @lg:px-6'

/** What the page's parts share: the dates, the comparisons, and what's around the box. */
type Common = {
  r: RepReport
  compared: Compared[]
  label: string
  /** The dates picked and what they're compared with, for the end of the panel. */
  span: React.ReactNode
  /** The order type picked, for the panel's heading ("" for all orders). */
  typeNote: string
  hrefFor: ((name: string) => string) | null
  /** The page's filters, for the orders' pages. */
  params: Record<string, string | undefined>
  locked: boolean
  /** The rep and order type filters, in the box under its title bar. */
  toolbar: React.ReactNode
  /** The roster editor's view, for those who manage reps. */
  manage: BoxView | null
}

/**
 * The contractors a rep owns (contractors.rep_id): how far along their portal
 * is, open quotes, last order, and New quote and Open portal (View as) for
 * helping them.
 */
function repContractorsView({
  title,
  rows,
  canOpenPage,
  canViewAs,
  canQuote,
}: {
  title: string
  rows: RepContractorRow[]
  canOpenPage: boolean
  canViewAs: boolean
  canQuote: boolean
}): BoxView {
  const noOwner = rows.filter((c) => c.team !== 'owner').length
  return {
    id: 'contractors',
    label: 'Contractors',
    icon: <HardHat />,
    title,
    count: rows.length,
    meta: rows.length ? `${num(rows.length)} assigned${noOwner ? ` · ${num(noOwner)} without an owner on the portal` : ''}` : 'none assigned yet',
    help: 'The contractors this rep looks after, the most recent buyers first. A contractor’s rep is set on the contractor’s own page.',
    content: (
      <>
        {rows.length ? (
          <Table>
            <THead>
              <Th>Contractor</Th>
              <Th
                help={{
                  what: 'Whether they use their contractor portal (their own area of our website).',
                  points: [
                    'Owner linked: the owner has a login.',
                    'No owner yet: people on their team have logins, but nobody is the owner.',
                    'Invited: they were invited, but nobody has set a password yet.',
                    'No account: nobody is on the portal yet.',
                  ],
                }}
              >
                Portal
              </Th>
              <Th align="right" className="hidden @md:table-cell" help="Quotes (price offers) for this contractor that are still waiting: not yet ordered, lost or cancelled.">
                Open quotes
              </Th>
              <Th className="hidden @xl:table-cell">Last order</Th>
              {(canViewAs || canQuote) && (
                <Th
                  align="right"
                  help={[
                    canQuote ? 'New quote starts a new price quote for this contractor.' : '',
                    canViewAs ? 'Open portal opens their contractor portal in a new tab. What you do there is done as them.' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                >
                  Help
                </Th>
              )}
            </THead>
            <TBody>
              {rows.map((c) => (
                <Tr key={c.id}>
                  <Td className="max-w-[16rem]">
                    {canOpenPage ? (
                      <CellLink href={`/portal/admin/dealers/contractors/${c.id}/`} className="block truncate">
                        {c.name}
                      </CellLink>
                    ) : (
                      <span className="block truncate font-medium text-adm-ink">{c.name}</span>
                    )}
                    <span className="block truncate text-[11px] text-adm-muted">{[c.contact, c.email ?? c.primaryCustomerEmail].filter(Boolean).join(' · ') || '—'}</span>
                  </Td>
                  <Td title={TEAM_BADGE[c.team].title}>
                    <Badge tone={TEAM_BADGE[c.team].tone}>{TEAM_BADGE[c.team].label}</Badge>
                  </Td>
                  <Td align="right" className="hidden @md:table-cell">
                    {c.openQuotes == null ? <span className="text-adm-faint">—</span> : c.openQuotes ? <span className="font-semibold text-adm-ink">{num(c.openQuotes)}</span> : <span className="text-adm-muted">0</span>}
                  </Td>
                  <Td muted className="hidden @xl:table-cell" title={c.lastOrderAt ?? undefined}>
                    {c.lastOrderAt ? `${dateShort(c.lastOrderAt)} · ${ago(c.lastOrderAt)}` : 'No orders yet'}
                  </Td>
                  {(canViewAs || canQuote) && (
                    <Td align="right">
                      <span className="inline-flex items-center gap-1.5">
                        {canQuote && (
                          <Link href={`/portal/admin/quotes/new/?contractor=${c.id}`} title={`Build a quote for ${c.name}`} className={twMerge(BUTTON.default, 'whitespace-nowrap')}>
                            <Plus className="h-3.5 w-3.5" /> New quote
                          </Link>
                        )}
                        {canViewAs && <OpenPortalButton contractorId={c.id} name={c.name} />}
                      </span>
                    </Td>
                  )}
                </Tr>
              ))}
            </TBody>
          </Table>
        ) : (
          <Empty>No contractors are assigned to this rep yet. A contractor’s rep is set on their page, under Pricing &amp; account.</Empty>
        )}
        {rows.length > 0 && canViewAs && (
          <p className={NOTE}>
            Open portal shows their contractor portal in a new tab as their owner sees it (or the base view when nobody has a login yet), and you can work in it as them.
          </p>
        )}
      </>
    ),
  }
}

function GoalBar({ value, goal }: { value: number; goal: number }) {
  const p = goal > 0 ? value / goal : 0
  return (
    <span className="flex items-center gap-1.5">
      <span className="h-1.5 w-16 overflow-hidden rounded-full bg-adm-ink/[0.08]" role="img" aria-label={`${pct(p)} of goal`}>
        <span className="block h-full rounded-full" style={{ width: `${Math.min(100, Math.max(2, p * 100))}%`, background: p >= 1 ? 'var(--adm-chart-gold)' : 'var(--adm-chart-blue)' }} />
      </span>
      <span className="text-[11px] tabular-nums text-adm-muted">{pct(p)}</span>
    </span>
  )
}

/** The competition: every rep ranked by sales for the period, with the month's pace and goal. */
function Standings({
  rows,
  selected,
  hrefFor,
  showPace,
  compared,
}: {
  rows: RepStanding[]
  selected: string | null
  hrefFor: ((name: string) => string) | null
  showPace: boolean
  /** One Change column for each. */
  compared: Compared[]
}) {
  if (!rows.length) return <Empty>No reps on the roster yet.</Empty>
  const max = Math.max(1, ...rows.map((r) => r.sales))
  return (
    <Table>
      <THead>
        <Th>#</Th>
        <Th>Rep</Th>
        <Th align="right">Sales</Th>
        {compared.map((c, n) => (
          <Th key={c.i} align="right" className={n === 0 ? 'hidden @md:table-cell' : 'hidden @2xl:table-cell'}>
            <HelpLabel label={`Change vs ${c.short.toLowerCase()}`} help={`Their sales compared with ${plain(c.label)} (${c.dates}). “new” means they sold nothing then.`}>
              <span title={`${c.label}: ${c.dates}`}>vs {c.short.toLowerCase()}</span>
            </HelpLabel>
          </Th>
        ))}
        <Th align="right" className="hidden @lg:table-cell">Orders</Th>
        <Th align="right" className="hidden @3xl:table-cell">Avg order</Th>
        <Th align="right" className="hidden @2xl:table-cell" help="How many different customers bought from the rep in the dates picked. “new” ones were first added to Shopify in those dates.">
          Accounts
        </Th>
        <Th align="right" className="hidden @4xl:table-cell" help="Their sales from the 1st of this month to today, whatever dates are picked.">
          This month
        </Th>
        <Th align="right" className="hidden @4xl:table-cell">
          <HelpLabel label="Est. month-end" help="An estimate: this month’s sales so far, kept at the same daily pace to the end of the month. It shows after the 3rd of the month.">
            <span title="The month’s sales so far, at the same daily pace to the end of the month">Est. month-end</span>
          </HelpLabel>
        </Th>
        <Th className="hidden @5xl:table-cell" help="How much of their monthly goal they have reached this month. The bar turns gold at 100%.">
          Goal
        </Th>
      </THead>
      <TBody>
        {rows.map((r) => {
          const on = r.name === selected
          return (
            <Tr key={r.name} className={on ? 'bg-adm-gold/[0.07]' : undefined}>
              <Td className="w-8 tabular-nums">
                {r.rank === 1 && r.sales > 0 ? <Trophy aria-label="First place" className="h-3.5 w-3.5 text-adm-gold" /> : <span className="text-adm-muted">{r.rank}</span>}
              </Td>
              <Td>
                {hrefFor ? (
                  <CellLink href={hrefFor(r.name)} className={on ? 'font-semibold' : undefined}>
                    {r.name}
                  </CellLink>
                ) : (
                  <span className={on ? 'font-semibold text-adm-ink' : 'font-medium text-adm-ink'}>{r.name}</span>
                )}
                {on && hrefFor == null && <span className="ml-1.5 text-[11px] text-adm-muted">you</span>}
                {!r.active && <span className="ml-1.5 text-[11px] text-adm-faint">inactive</span>}
              </Td>
              <Td align="right">
                <span className="block font-semibold tabular-nums text-adm-ink">{money0(r.sales)}</span>
                <span className="ml-auto mt-1 block h-1 w-full max-w-[7rem] overflow-hidden rounded-full bg-adm-ink/[0.06]">
                  <span className="block h-full rounded-full" style={{ width: `${Math.max(1.5, (r.sales / max) * 100)}%`, background: on ? 'var(--adm-chart-gold)' : 'var(--adm-chart-blue)' }} />
                </span>
              </Td>
              {compared.map((c, n) => {
                const then = r.compareSales[c.i]
                const change = then == null ? null : delta(r.sales, then)
                return (
                  <Td key={c.i} align="right" className={n === 0 ? 'hidden @md:table-cell' : 'hidden @2xl:table-cell'}>
                    {change == null ? (
                      <span className="text-adm-faint">{then === 0 && r.sales > 0 ? 'new' : '—'}</span>
                    ) : (
                      <span className={change >= 0 ? 'text-adm-blue-bright' : 'text-adm-red'}>
                        {change >= 0 ? '+' : '−'}
                        {Math.abs(change * 100).toFixed(0)}%
                      </span>
                    )}
                  </Td>
                )
              })}
              <Td align="right" className="hidden @lg:table-cell">
                {num(r.orders)}
              </Td>
              <Td align="right" muted className="hidden @3xl:table-cell">
                {r.orders ? money0(r.aov) : '—'}
              </Td>
              <Td align="right" className="hidden @2xl:table-cell">
                {num(r.accounts)}
                {r.newAccounts > 0 && <span className="ml-1 text-[11px] text-adm-muted">+{r.newAccounts} new</span>}
              </Td>
              <Td align="right" className="hidden @4xl:table-cell">
                {money0(r.month.sales)}
              </Td>
              <Td align="right" muted className="hidden @4xl:table-cell">
                {showPace && r.month.projected != null ? money0(r.month.projected) : '—'}
              </Td>
              <Td className="hidden @5xl:table-cell">
                {r.month.goal ? (
                  <span className="flex flex-col gap-0.5">
                    <GoalBar value={r.month.sales} goal={r.month.goal} />
                    <span className="text-[10.5px] text-adm-faint">of {money0(r.month.goal)}</span>
                  </span>
                ) : (
                  <span className="text-adm-faint">—</span>
                )}
              </Td>
            </Tr>
          )
        })}
      </TBody>
    </Table>
  )
}

/** One rep's month so far and their goal, in the panel. These ignore the dates picked. */
function MonthStats({ month, goal, sales, projected }: { month: RepReport['month']; goal: number | null; sales: number; projected: number | null }) {
  const left = month.daysInMonth - Math.floor(month.elapsed)
  const need = goal && goal > sales && left > 0 ? (goal - sales) / left : null
  return (
    <>
      <PanelHeading help="This rep’s sales from the 1st of this month to today, and their monthly goal. These numbers ignore the dates picked at the top.">This month</PanelHeading>
      <PanelStat label="Sales so far" value={money0(sales)} sub={`${dateShort(`${month.from}T12:00:00Z`)} – day ${Math.min(month.daysInMonth, Math.ceil(month.elapsed))} of ${month.daysInMonth}`} />
      <PanelStat
        label="Estimated month-end"
        value={month.paceShown && projected != null ? money0(projected) : 'After the 3rd'}
        help="An estimate: this month’s sales so far, kept at the same daily pace to the end of the month. It shows after the 3rd."
      />
      <PanelStat
        label="Monthly goal"
        value={goal ? money0(goal) : 'None set'}
        sub={goal ? <GoalBar value={sales} goal={goal} /> : undefined}
        help="A sales target for each month. The bar shows how much of it is reached. Staff with access to Users & roles set goals on this page, under Manage reps."
      />
      {goal ? (
        <>
          <PanelStat
            label="On pace?"
            value={!month.paceShown || projected == null ? '—' : projected >= goal ? 'On pace' : `${money0(goal - projected)} short`}
            sub={!month.paceShown || projected == null ? undefined : projected >= goal ? 'for the goal' : 'at this pace'}
            help="Whether they will reach the goal by the end of the month if they keep selling at the same daily pace."
          />
          <PanelStat
            label="Needed per day"
            value={need ? money0(need) : sales >= goal ? 'Goal reached' : '—'}
            sub={need ? `for ${left} more day${left === 1 ? '' : 's'}` : undefined}
            help="How much they need to sell each day, counting today, to reach the goal by the end of the month."
          />
        </>
      ) : null}
    </>
  )
}

export default async function SalesRepsPage({ searchParams }: { searchParams: SearchParams }) {
  const admin = await requirePortalAdmin('sales_reps')
  const sp = await searchParams
  const [sections, roster] = await Promise.all([getAdminSections(), getRepRoster()])
  const me = repForAdmin(admin, roster)
  // On this page a Sales rep sees their own numbers and the standings, not another rep's breakdown.
  // Every order and customer is open to them in Orders and Customers, as every contractor is through
  // View as (a product decision of 2026-12-05: reps aren't walled off from each other's accounts).
  const locked = admin.role === 'sales_rep'
  const canManage = sections.includes('users')

  const today = dayKey(new Date())
  const period = parsePeriod(sp, { today })
  const type = pick(sp.type, ORDER_TYPES, 'all')
  const repParam = one(sp.rep)
  const asked = repParam && repParam !== 'all' ? roster.reps.find((r) => r.name.toLowerCase() === repParam.toLowerCase())?.name ?? null : null
  const selected = locked ? me?.name ?? null : repParam ? asked : me?.name ?? null

  // The selected rep's contractors (contractors.rep_id): a rep's own, or the one an admin picked.
  const selectedRep = selected ? roster.reps.find((x) => x.name === selected) ?? null : null
  const [r, logins, repContractors] = await Promise.all([
    getRepReport({ period, type, rep: selected, page: pageNum(sp.page) }),
    canManage && roster.stored ? staffLogins() : Promise.resolve([]),
    selectedRep?.id ? getRepContractors(selectedRep.id) : Promise.resolve(null),
  ])
  const label = periodLabel(r.key, r.window, today)
  // The comparisons there's saved history for: the period before, then the same days last year.
  const compared: Compared[] = r.compare.flatMap((c, i) => (c.covered ? [{ i, label: c.label, brief: c.brief, short: c.short, dates: datesLabel(c.window.from, c.window.to, today) }] : []))
  const noLastYear = r.compare.some((c) => c.kind === 'lastYear' && !c.covered)
  const versus = comparedWith(r.compare.filter((c) => c.covered), today)
  // One day (Today, or one day picked with Custom) lists times instead of dates.
  const daily = r.window.days === 1
  const dates = periodParams(period, r.window)
  const params = {
    rep: locked ? undefined : selected ?? (me || repParam === 'all' ? 'all' : undefined),
    // Month to date is the default, so its links leave the range off.
    ...(r.key === 'mtd' ? {} : dates),
    type: type === 'all' ? undefined : type,
  }
  const hrefFor = locked ? null : (name: string) => hrefWith(BASE, params, { rep: name, page: undefined })
  const links: Links = {
    order: (id) => (sections.includes('orders') ? `/portal/admin/orders/${legacyId(id)}/` : shopifyAdminUrl('orders', id)),
    customer: (id) => (sections.includes('customers') ? `/portal/admin/customers/${legacyId(id)}/` : shopifyAdminUrl('customers', id)),
    external: { orders: !sections.includes('orders'), customers: !sections.includes('customers') },
  }
  const range = daily
    ? `${r.key !== 'custom' || /^(Today|Yesterday)$/.test(label) ? `${label} · ` : ''}${dateLong(`${r.window.from}T12:00:00Z`)}`
    : `${r.key === 'custom' ? 'Custom' : label} · ${dateLong(`${r.window.from}T12:00:00Z`)} – ${dateLong(`${r.window.to}T12:00:00Z`)}`
  const typeLabel = ORDER_TYPES.find((t) => t.key === type)!.label
  // What used to sit under the title: the dates, what they're compared with, and what counts.
  const span = (
    <>
      {range}
      {versus && ` · ${versus}`}
      {type !== 'all' && ` · ${typeLabel} orders`}
      {noLastYear && ' · last year isn’t in the saved order history yet'}
      {' · orders tagged with each rep’s name in Shopify'}
    </>
  )

  const manage: BoxView | null = canManage
    ? {
        id: 'reps',
        label: 'Manage reps',
        icon: <UserCog />,
        title: 'Reps',
        meta: 'who counts as a rep, their admin login and monthly goal',
        help: 'The list of sales reps. Change a row and click Save. Use the empty last row to add a new rep.',
        content: roster.stored ? (
          <>
            <RepEditor
              reps={roster.reps.map((x) => ({ id: x.id!, name: x.name, staffEmail: x.staffEmail, monthlyGoal: x.monthlyGoal, active: x.active }))}
              logins={logins}
            />
            <p className={NOTE}>
              The order tag must match the name reps put on their orders in Shopify. A linked login opens this page on that rep’s numbers; give the person
              the Sales rep role on Users &amp; roles and they see only their own orders and accounts, plus the standings.
            </p>
          </>
        ) : (
          <Empty>
            Run <code className="text-adm-ink">supabase/migrations/025_sales_reps.sql</code> to add reps, link their logins and set goals here. Until then the
            page uses the built-in list ({roster.reps.map((x) => x.name).join(', ')}) and matches a login to a rep by first name.
          </Empty>
        ),
      }
    : null

  const common: Common = {
    r,
    compared,
    label,
    span,
    typeNote: type !== 'all' ? ` · ${typeLabel} orders` : '',
    hrefFor,
    params,
    locked,
    manage,
    toolbar: (
      <>
        {!locked && (
          <Segmented
            options={[{ key: 'all', label: 'All reps' }, ...r.standings.map((s) => ({ key: s.name, label: s.name }))]}
            value={selected ?? 'all'}
            param="rep"
            base={BASE}
            params={params}
          />
        )}
        <Segmented options={ORDER_TYPES.map((t) => ({ ...t, count: r.typeCounts[t.key] }))} value={type} param="type" base={BASE} params={params} />
      </>
    ),
  }

  return (
    <>
      <PageHeader
        title={locked ? 'My sales' : selected ? `Sales reps · ${selected}` : 'Sales reps'}
        actions={<RangeControl value={r.key} window={r.window} today={today} min={r.firstDay} base={BASE} params={params} />}
        help={{
          what: locked
            ? 'Your own sales in the dates picked at the top, and how you rank against the other reps. Your sales are the orders in Shopify (our online store system) tagged with your name.'
            : 'How much each sales rep has sold in the dates picked at the top. A rep’s sales are the orders in Shopify (our online store system) tagged with the rep’s name.',
          points: [
            ...(locked ? [] : ['Pick a rep’s name for their own numbers, customers and orders. “All reps” shows the whole team.']),
            'Pick the dates with the buttons at the top: Today, Month to date (the default), Year to date, or Custom for any dates you like.',
            'Sales are order totals after refunds, with tax and shipping. Cancelled and test orders are not counted.',
            'Dealer, Commercial, Residential and Warranty show only orders with that tag. The small number is how many orders.',
            'A % arrow compares with the same days before: yesterday for Today, the same days last month for Month to date, and the same days last year. The words next to it say which, and the dates are named at the end of the panel on the right.',
            'The numbers are in the panel on the right (the Summary button on smaller screens). The tabs in the blue title bar switch between the chart and the lists.',
          ],
        }}
      >
        {locked && !me && (
          <p role="status" className="rounded-md bg-adm-blue-bright/10 px-3 py-2 text-[12.5px] text-adm-ink ring-1 ring-inset ring-adm-blue-bright/30">
            Your login isn’t linked to a sales rep yet, so only the standings show. Ask an admin to link it on this page.
          </p>
        )}
      </PageHeader>

      {r.rep ? (
        <RepView
          {...common}
          rep={r.rep}
          links={links}
          daily={daily}
          contractors={
            repContractors &&
            repContractorsView({
              title: me && me.name === r.rep.name ? 'Your contractors' : `${r.rep.name}’s contractors`,
              rows: repContractors,
              canOpenPage: sections.includes('contractors'),
              canViewAs: sections.includes('view_as'),
              canQuote: sections.includes('quotes'),
            })
          }
        />
      ) : (
        <TeamView {...common} />
      )}
    </>
  )
}

function TeamView({ r, compared, label, span, typeNote, hrefFor, locked, toolbar, manage }: Common) {
  const t = r.team
  const leader = r.standings[0]
  const series = t.series.map((s) => ({ key: s.key, label: bucketLabel(s.key, r.bucket), value: Math.round(s.sales * 100) / 100, detail: `${s.orders} order${s.orders === 1 ? '' : 's'}` }))
  const views: BoxView[] = [
    {
      id: 'standings',
      label: 'Standings',
      icon: <Trophy />,
      title: 'Standings',
      meta: `${label} · ranked by sales`,
      help: `Every rep, ranked by sales in the dates picked. A trophy marks first place.${locked ? '' : ' Click a name to see that rep’s numbers.'}`,
      content: (
        <>
          <Standings rows={r.standings} selected={null} hrefFor={hrefFor} showPace={r.month.paceShown} compared={compared} />
          <p className={NOTE}>
            Sales are order totals after refunds, including tax and shipping, for orders tagged with the rep’s name. Estimated month-end carries this
            month’s daily pace to the last day.{compared.length > 0 && ` The % columns compare with ${compared.map((c) => plain(c.label)).join(' and ')}.`}
            {!locked && ' Pick a rep above for their orders, accounts and who to follow up with.'}
          </p>
        </>
      ),
    },
    {
      id: 'chart',
      label: 'Rep sales',
      icon: <ChartColumn />,
      title: 'Rep sales',
      meta: `${BAR_TITLE[r.bucket]} · all reps`,
      help: `Sales by all reps in the dates picked, one bar for each ${BAR_WORD[r.bucket]}. Point at a bar to see its total and number of orders.`,
      content: (
        <div className="px-2 pb-3 pt-4 @lg:px-4">
          <ColumnChart data={series} valueLabel="Sales" color={SERIES.revenue} height={260} />
        </div>
      ),
    },
    ...(manage ? [manage] : []),
  ]
  return (
    <>
      <PagePanel
        title={locked ? 'My sales' : 'Sales reps'}
        help={{
          what: 'The whole team’s numbers for the dates picked at the top.',
          points: [
            'They count orders tagged with a rep’s name in Shopify, and follow the order type picked under the blue title bar.',
            '“This month” always counts from the 1st of this month to today.',
          ],
        }}
      >
        <PanelHeading>
          {label}
          {typeNote}
        </PanelHeading>
        <PanelStat
          hero
          label="Rep sales"
          value={money0(t.sales)}
          compare={changes(compared, t.sales, (i) => t.compareSales[i])}
          sub={`${num(t.orders)} order${t.orders === 1 ? '' : 's'}`}
          help="All orders tagged with any rep’s name in the dates picked, added up. An order tagged with two reps counts once here."
        />
        <PanelGrid>
          <PanelStat compact label="Orders" value={num(t.orders)} sub={label} help="How many orders tagged with a rep’s name were placed in the dates picked." />
          <PanelStat
            compact
            label="Leader"
            value={leader && leader.sales > 0 ? leader.name : '—'}
            sub={leader && leader.sales > 0 ? `${money0(leader.sales)} · ${pct(leader.share)} of rep sales` : 'no rep sales yet'}
            help="The rep with the most sales in the dates picked. Underneath: their sales and their share of all rep sales."
          />
        </PanelGrid>
        <PanelStat label="Average order" value={t.orders ? money0(t.aov) : '—'} help="Rep sales divided by the number of orders." />
        <PanelStat
          label="This month"
          value={money0(t.month.sales)}
          sub={r.month.paceShown && t.month.projected != null ? `est. ${money0(t.month.projected)} by month-end` : 'estimate after the 3rd'}
          help="Sales by all reps from the 1st of this month to today, whatever dates are picked. Underneath: the month-end total if sales keep the same daily pace."
        />
        <PanelStat
          label="Draft orders with no rep"
          value={num(t.untagged.orders)}
          sub={t.untagged.orders ? `${money0(t.untagged.sales)} no one gets credit for` : 'every one is tagged'}
          upIsGood={false}
          help="Orders our staff made by hand in Shopify (draft orders) in the dates picked, with no rep’s name as a tag. No rep gets credit until their name is added as a tag."
        />
        <PanelBreakdown
          title="Top products"
          help="The products that brought in the most money on rep orders in the dates picked. Tax, shipping and discounts on the whole order are not included."
          rows={productRows(t.products, 8)}
          empty="Nothing in this range."
        />
        <PanelNote>{span}</PanelNote>
      </PagePanel>

      <PageBox key="team" views={views} toolbar={toolbar} tabsLabel="Parts of the report" />
    </>
  )
}

/** Products for a panel breakdown: name and units, by sales. */
function productRows(products: { key: string; label: string; sales: number; units?: number | null }[], limit: number) {
  return products.slice(0, limit).map((p) => ({
    label: (
      <>
        {p.label} <span className="text-adm-muted">· {num(p.units ?? 0)} unit{p.units === 1 ? '' : 's'}</span>
      </>
    ),
    value: p.sales,
    display: money0(p.sales),
  }))
}

function RepView({
  r,
  rep,
  links,
  compared,
  daily,
  label,
  span,
  typeNote,
  hrefFor,
  params,
  locked,
  toolbar,
  manage,
  contractors,
}: Common & {
  rep: NonNullable<RepReport['rep']>
  links: Links
  daily: boolean
  /** Their contractors' view, when they have a rep record. */
  contractors: BoxView | null
}) {
  const t = rep.totals
  const then = rep.compare
  const s = rep.standing
  const series = rep.series.map((x) => ({ key: x.key, label: bucketLabel(x.key, r.bucket), value: Math.round(x.sales * 100) / 100, detail: `${x.orders} order${x.orders === 1 ? '' : 's'}` }))
  const standingSub = !s
    ? 'not on the roster'
    : rep.above
      ? `${money0(rep.above.sales - s.sales)} behind ${rep.above.name}`
      : rep.below
        ? `${money0(s.sales - rep.below.sales)} ahead of ${rep.below.name}`
        : 'the only rep'

  const views: BoxView[] = [
    {
      id: 'sales',
      label: 'Sales',
      icon: <ChartColumn />,
      title: `${rep.name}’s sales`,
      meta: `${BAR_TITLE[r.bucket]} · ${label}`,
      help: `This rep’s sales in the dates picked, one bar for each ${BAR_WORD[r.bucket]}. Point at a bar to see its total and number of orders.`,
      content: (
        <div className="px-2 pb-3 pt-4 @lg:px-4">
          <ColumnChart data={series} valueLabel="Sales" color={SERIES.revenue} height={260} />
        </div>
      ),
    },
    ...(contractors ? [contractors] : []),
    {
      id: 'standings',
      label: 'Standings',
      icon: <Trophy />,
      title: 'Standings',
      meta: `${label} · ranked by sales`,
      help: `Every rep, ranked by sales in the dates picked. A trophy marks first place. ${
        hrefFor ? 'This rep’s row is highlighted. Click another name to see their numbers.' : 'Your row is highlighted.'
      }`,
      content: <Standings rows={r.standings} selected={rep.name} hrefFor={hrefFor} showPace={r.month.paceShown} compared={compared} />,
    },
    {
      id: 'accounts',
      label: 'Accounts',
      icon: <Users />,
      title: 'Accounts',
      count: rep.accounts.length,
      meta: `${label} · ${num(rep.accounts.length)} with orders`,
      help: {
        what: 'The customers this rep sold to in the dates picked, biggest first. The 25 biggest show.',
        points: [
          'Dealer (gold): the customer is tagged Dealer, Pro or Professional in Shopify, or the order is tagged Dealer.',
          'New (blue): the customer was first added to Shopify in these dates.',
        ],
      },
      content: (
        <>
          {rep.accounts.length ? (
            <Table>
              <THead>
                <Th>Account</Th>
                <Th className="hidden @3xl:table-cell">Contact</Th>
                <Th className="hidden @2xl:table-cell">Location</Th>
                <Th align="right">Orders</Th>
                <Th align="right">Sales</Th>
                <Th className="hidden @xl:table-cell">Last order</Th>
              </THead>
              <TBody>
                {rep.accounts.slice(0, 25).map((a) => (
                  <Tr key={a.key}>
                    <Td className="max-w-[15rem]">
                      {a.customerId ? (
                        <Out href={links.customer(a.customerId)} external={links.external.customers} className="truncate">
                          {a.name}
                        </Out>
                      ) : (
                        <span className="font-medium text-adm-ink">{a.name}</span>
                      )}
                      <span className="mt-0.5 flex flex-wrap gap-1">
                        {a.isDealer && <Badge tone="gold">Dealer</Badge>}
                        {a.isNew && <Badge tone="good">New</Badge>}
                        {a.contact && <span className="truncate text-[11px] text-adm-muted">{a.contact}</span>}
                      </span>
                    </Td>
                    <Td muted className="hidden max-w-[14rem] @3xl:table-cell">
                      {a.email ? (
                        <a href={`mailto:${a.email}`} className="block truncate hover:text-adm-ink hover:underline">
                          {a.email}
                        </a>
                      ) : null}
                      {a.phone ? (
                        <a href={`tel:${a.phone}`} className="block truncate text-[11px] hover:text-adm-ink hover:underline">
                          {a.phone}
                        </a>
                      ) : null}
                      {!a.email && !a.phone && '—'}
                    </Td>
                    <Td muted className="hidden @2xl:table-cell">
                      {a.location}
                    </Td>
                    <Td align="right">{num(a.orders)}</Td>
                    <Td align="right" className="font-semibold text-adm-ink">
                      {money0(a.sales)}
                    </Td>
                    <Td muted className="hidden @xl:table-cell">
                      {daily ? timeOfDay(a.lastOrderAt) : dateShort(a.lastOrderAt)}
                    </Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          ) : (
            <Empty>No orders in this period.</Empty>
          )}
          {rep.accounts.length > 25 && <p className={NOTE}>The 25 biggest of {num(rep.accounts.length)} accounts.</p>}
        </>
      ),
    },
    {
      id: 'follow-up',
      label: 'Follow up',
      icon: <PhoneCall />,
      title: 'Follow up',
      count: rep.followUpCount,
      meta: `accounts ${rep.name} sold to with no order from anyone in ${FOLLOW_UP_DAYS}+ days${rep.followUpCount > rep.followUps.length ? ` · top ${rep.followUps.length} of ${num(rep.followUpCount)}` : ''}`,
      help: {
        what: `Customers ${rep.name} has sold to who have not ordered from anyone in ${FOLLOW_UP_DAYS} days or more. A good list of people to call.`,
        points: [
          `Sold through ${rep.name}: everything they bought through this rep in our order history. The small number is how many orders.`,
          'Last order: their latest order with anyone, not just this rep.',
          'The biggest buyers come first. This list ignores the dates and order type picked at the top.',
        ],
      },
      content: rep.followUps.length ? (
        <Table>
          <THead>
            <Th>Account</Th>
            <Th className="hidden @2xl:table-cell">Contact</Th>
            <Th className="hidden @xl:table-cell">Location</Th>
            <Th align="right">Sold through {rep.name}</Th>
            <Th>Last order</Th>
          </THead>
          <TBody>
            {rep.followUps.map((f) => (
              <Tr key={f.key}>
                <Td className="max-w-[15rem]">
                  {f.customerId ? (
                    <Out href={links.customer(f.customerId)} external={links.external.customers} className="truncate">
                      {f.name}
                    </Out>
                  ) : (
                    <span className="font-medium text-adm-ink">{f.name}</span>
                  )}
                  {f.contact && <span className="block truncate text-[11px] text-adm-muted">{f.contact}</span>}
                </Td>
                <Td muted className="hidden max-w-[14rem] @2xl:table-cell">
                  {f.email ? (
                    <a href={`mailto:${f.email}`} className="block truncate hover:text-adm-ink hover:underline">
                      {f.email}
                    </a>
                  ) : null}
                  {f.phone ? (
                    <a href={`tel:${f.phone}`} className="block truncate text-[11px] hover:text-adm-ink hover:underline">
                      {f.phone}
                    </a>
                  ) : null}
                  {!f.email && !f.phone && '—'}
                </Td>
                <Td muted className="hidden @xl:table-cell">
                  {f.location}
                </Td>
                <Td align="right">
                  <span className="font-semibold text-adm-ink">{money0(f.repSales)}</span>
                  <span className="ml-1 text-[11px] text-adm-muted">· {num(f.repOrders)}</span>
                </Td>
                <Td muted title={f.lastOrderAt}>
                  {dateShort(f.lastOrderAt)} · {ago(f.lastOrderAt)}
                </Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      ) : (
        <Empty>Everyone {rep.name} has sold to has ordered in the last {FOLLOW_UP_DAYS} days.</Empty>
      ),
    },
    {
      id: 'orders',
      label: 'Orders',
      icon: <ReceiptText />,
      title: 'Orders',
      count: rep.orders.total,
      meta: `${label} · ${num(rep.orders.total)} order${rep.orders.total === 1 ? '' : 's'}`,
      help: {
        what: 'Every order tagged with this rep’s name in the dates picked, newest first. Click an order number to open it.',
        points: [
          'Type: the kind-of-sale tags on the order.',
          'Payment: whether it is paid. Fulfillment: whether it has shipped.',
          'Total: what the order is worth now, after refunds, with tax and shipping.',
        ],
      },
      content: (
        <>
          {rep.orders.rows.length ? (
            <Table>
              <THead>
                <Th>Order</Th>
                <Th>{daily ? 'Time' : 'Date'}</Th>
                <Th>Customer</Th>
                <Th className="hidden @4xl:table-cell">Items</Th>
                <Th className="hidden @3xl:table-cell">Type</Th>
                <Th className="hidden @md:table-cell">Payment</Th>
                <Th className="hidden @2xl:table-cell">Fulfillment</Th>
                <Th align="right">Total</Th>
              </THead>
              <TBody>
                {rep.orders.rows.map((o) => (
                  <Tr key={o.shopify_id}>
                    <Td>
                      <Out href={links.order(o.shopify_id)} external={links.external.orders}>
                        {o.name}
                      </Out>
                    </Td>
                    <Td muted>{daily ? timeOfDay(o.shopify_created_at) : dateShort(o.shopify_created_at)}</Td>
                    <Td className="max-w-[12rem] truncate">{o.customer_display_name ?? o.email ?? '—'}</Td>
                    <Td muted className="hidden max-w-[16rem] truncate @4xl:table-cell">
                      {o.items}
                      {o.units > 0 && <span className="text-adm-faint"> · {o.units} unit{o.units === 1 ? '' : 's'}</span>}
                    </Td>
                    <Td className="hidden @3xl:table-cell">
                      <span className="flex flex-wrap gap-1">{o.types.length ? o.types.map((x) => <Tag key={x}>{x}</Tag>) : <span className="text-adm-faint">—</span>}</span>
                    </Td>
                    <Td className="hidden @md:table-cell">
                      <FinancialBadge status={o.financial_status} />
                    </Td>
                    <Td className="hidden @2xl:table-cell">
                      <FulfillmentBadge status={o.fulfillment_status} />
                    </Td>
                    <Td align="right" className="font-semibold text-adm-ink">
                      {money(o.current_total_price ?? o.total_price)}
                    </Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          ) : (
            <Empty>No orders tagged {rep.name} in this period.</Empty>
          )}
          <Pagination page={rep.orders.page} pages={rep.orders.pages} total={rep.orders.total} base={BASE} params={params} noun="orders" />
        </>
      ),
    },
    ...(manage ? [manage] : []),
  ]

  return (
    <>
      <PagePanel
        title={locked ? 'My sales' : rep.name}
        help={{
          what: locked ? 'Your own numbers for the dates picked at the top.' : 'This rep’s numbers for the dates picked at the top.',
          points: [
            'They count orders tagged with the rep’s name in Shopify, and follow the order type picked under the blue title bar.',
            '“This month” always counts from the 1st of this month to today, whatever dates are picked.',
          ],
        }}
      >
        <PanelHeading>
          {label}
          {typeNote}
        </PanelHeading>
        <PanelStat
          hero
          label="Sales"
          value={money0(t.sales)}
          compare={changes(compared, t.sales, (i) => then[i]?.sales)}
          sub={`${num(t.orders)} order${t.orders === 1 ? '' : 's'}`}
          help="All orders tagged with this rep’s name in the dates picked, added up. After refunds, with tax and shipping."
        />
        <PanelGrid>
          <PanelStat
            compact
            label="Orders"
            value={num(t.orders)}
            compare={changes(compared, t.orders, (i) => then[i]?.orders)}
            sub={label}
            help="How many orders tagged with this rep’s name were placed in the dates picked."
          />
          <PanelStat
            compact
            label="Accounts"
            value={num(t.accounts)}
            sub={t.newAccounts ? `${num(t.newAccounts)} new to Shopify` : 'customers with an order'}
            help="How many different customers bought from this rep in the dates picked. “New to Shopify” ones were first added to Shopify in those dates."
          />
        </PanelGrid>
        <PanelStat
          label="Average order"
          value={t.orders ? money0(t.aov) : '—'}
          compare={changes(compared, t.aov, (i) => (then[i]?.orders ? then[i]!.aov : null))}
          help="This rep’s sales divided by their number of orders."
        />
        <PanelStat
          label="Awaiting payment"
          value={money0(t.unpaid)}
          sub={`${num(t.unpaidOrders)} order${t.unpaidOrders === 1 ? '' : 's'} · ${num(t.toShip)} to ship`}
          help="The full total of this rep’s orders in the dates picked that are not fully paid yet. Underneath: how many orders that is, and how many of their orders have not fully shipped."
        />
        <PanelStat
          label="Standing"
          value={s ? `#${s.rank} of ${r.standings.length}` : '—'}
          sub={standingSub}
          help="This rep’s place when reps are ranked by sales in the dates picked. Underneath: how far behind the rep one place up, or how far ahead if they are first."
        />
        <MonthStats month={r.month} goal={s?.month.goal ?? null} sales={s?.month.sales ?? 0} projected={s?.month.projected ?? null} />
        <PanelHeading>
          {label}
          {typeNote}
        </PanelHeading>
        <PanelBreakdown
          title="Top products"
          help="The products that brought in the most money on this rep’s orders in the dates picked. Tax, shipping and discounts on the whole order are not included."
          rows={productRows(rep.products, 6)}
          empty="Nothing in this range."
        />
        <PanelBreakdown
          title="Ship-to states"
          help="This rep’s sales in the dates picked, by the state each order is shipped to."
          rows={rep.states.slice(0, 6).map((x) => ({
            label: (
              <>
                {x.label} <span className="text-adm-muted">· {x.orders} order{x.orders === 1 ? '' : 's'}</span>
              </>
            ),
            value: x.sales,
            display: money0(x.sales),
          }))}
          empty="Nothing in this range."
        />
        <PanelNote>{span}</PanelNote>
      </PagePanel>

      {/* Page 2 and on of the orders (a reload, a shared link) open on Orders, where those pages are. */}
      <PageBox key="rep" views={views} toolbar={toolbar} tabsLabel="Parts of the report" initial={rep.orders.page > 1 ? 'orders' : undefined} />
    </>
  )
}
