import type { Metadata } from 'next'
import Link from 'next/link'
import { ArrowRight, ArrowUpRight, Plus, RefreshCw } from 'lucide-react'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { syncContractorsFromShopify } from '@/lib/portal/admin/contractor-actions'
import { getContractorList, type ContractorListRow } from '@/lib/portal/admin/dealers'
import { getRepRoster, repForAdmin } from '@/lib/portal/admin/reps'
import { getCoverage, customerName } from '@/lib/portal/admin/sales'
import { dateShort, money0, num, pct } from '@/lib/portal/admin/format'
import { one, pick, type SearchParams } from '@/lib/portal/admin/params'
import { ActionButton } from '@/components/portal/admin/controls'
import { BarList } from '@/components/portal/admin/BarList'
import { ContractorsBoard, type OnboardingBadge } from '@/components/portal/admin/ContractorsBoard'
import { onboardingSummaries } from '@/lib/onboarding/data'
import { SERIES } from '@/components/portal/admin/series'
import { BUTTON } from '@/components/portal/admin/styles'
import {
  CellLink,
  InfoTip,
  PageHeader,
  Panel,
  SearchBox,
  Segmented,
  Stat,
  StatGrid,
  Table,
  TBody,
  Td,
  Th,
  THead,
  Toolbar,
  Tr,
} from '@/components/portal/admin/ui'

export const metadata: Metadata = { title: 'Contractors' }

const BASE = '/portal/admin/dealers/contractors/'

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'account', label: 'On the Pro Hub' },
  { key: 'noaccount', label: 'No account' },
  { key: 'recent', label: 'Ordered in 90 days' },
  { key: 'lapsed', label: 'No recent orders' },
  { key: 'shopify', label: 'From Shopify' },
  { key: 'nomatch', label: 'No Shopify match' },
  { key: 'hidden', label: 'Hidden' },
  { key: 'unmapped', label: 'Not on the map' },
  { key: 'qualified', label: 'Qualified' },
  { key: 'unqualified', label: 'Not qualified' },
] as const

const TYPES = [
  { key: 'all', label: 'All types' },
  { key: 'rv', label: 'RV' },
  { key: 'commercial', label: 'Commercial' },
] as const

const SORTS = [
  { key: 'lifetime', label: 'Lifetime spend' },
  { key: 'history', label: 'Spend in history' },
  { key: 'recent', label: '90 days' },
  { key: 'last', label: 'Last order' },
  { key: 'name', label: 'Name' },
] as const

/** For a login linked to a sales rep: their own contractors (contractors.rep_id) or everyone. */
const SCOPES = [
  { key: 'mine', label: 'My contractors' },
  { key: 'all', label: 'All' },
] as const

type Filter = (typeof FILTERS)[number]['key']
type Sort = (typeof SORTS)[number]['key']

const test = (f: Filter, d: ContractorListRow) =>
  f === 'account'
    ? d.portal !== 'none'
    : f === 'noaccount'
      ? d.portal === 'none'
      : f === 'recent'
        ? d.recentOrders > 0
        : f === 'lapsed'
          ? d.recentOrders === 0
          : f === 'shopify'
            ? d.origin === 'shopify'
            : f === 'nomatch'
              ? d.customerCount === 0
              : f === 'hidden'
                ? !d.isListed
                : f === 'unmapped'
                  ? d.lat === null
                  : true

const SORT: Record<Sort, (a: ContractorListRow, b: ContractorListRow) => number> = {
  lifetime: (a, b) => b.lifetime - a.lifetime,
  history: (a, b) => b.historySales - a.historySales,
  recent: (a, b) => b.recentSales - a.recentSales,
  last: (a, b) => (b.lastOrderAt ?? '').localeCompare(a.lastOrderAt ?? ''),
  name: () => 0,
}

export default async function AdminContractorsPage({ searchParams }: { searchParams: SearchParams }) {
  const admin = await requirePortalAdmin('contractors')
  const sp = await searchParams
  const q = one(sp.q)?.toLowerCase()
  const filter = pick(sp.filter, FILTERS, 'all')
  const type = pick(sp.type, TYPES, 'all')
  const sort = pick(sp.sort, SORTS, 'lifetime')
  const [{ contractors, summary: s, reps, pending, recentDays }, coverage, roster] = await Promise.all([getContractorList(), getCoverage(), getRepRoster()])
  // Getting started (065): Qualified, or steps done. Empty before 065 is applied, or if it can't be read.
  const onboarding = await onboardingSummaries(contractors.map((d) => d.id)).catch((err) => {
    console.error('[contractors] onboarding', err)
    return { available: false, byId: new Map<string, { qualifiedAt: string | null; steps: number }>() }
  })
  const isQualified = (id: string) => Boolean(onboarding.byId.get(id)?.qualifiedAt)
  const badges: Record<string, OnboardingBadge> = {}
  for (const [id, o] of onboarding.byId) if (o.qualifiedAt || o.steps) badges[id] = { qualified: Boolean(o.qualifiedAt), steps: o.steps }
  const since = coverage.first ? dateShort(coverage.first) : 'the start of the history'

  // A login linked to a sales rep opens on their own contractors; others see everyone.
  const myRepId = repForAdmin(admin, roster)?.id ?? null
  const scope = myRepId ? pick(sp.scope, SCOPES, 'mine') : 'all'
  const scoped = scope === 'mine' ? contractors.filter((d) => d.repId === myRepId) : contractors

  const searched = scoped.filter(
    (d) =>
      (type === 'all' || d.segment === type) &&
      (!q || [d.name, d.contact, d.email, d.city, d.state, d.zip, d.slug, d.repName, ...d.reps].some((v) => v?.toLowerCase().includes(q))),
  )
  // Names are already in order; the spending sorts keep that order for ties.
  const rows = searched
    .filter((d) => (filter === 'qualified' ? isQualified(d.id) : filter === 'unqualified' ? !isQualified(d.id) : test(filter, d)))
    .sort((a, b) => SORT[sort](a, b) || a.name.localeCompare(b.name))
  const params = {
    q: one(sp.q),
    scope: myRepId && scope === 'all' ? 'all' : undefined,
    filter: filter === 'all' ? undefined : filter,
    type: type === 'all' ? undefined : type,
    sort: sort === 'lifetime' ? undefined : sort,
  }
  const compare: [string, number, number][] = [
    ['Lifetime, from Shopify (since 2019)', s.lifetime, s.allLifetime],
    [`In the order history here (since ${since})`, s.historySales, s.allHistory],
    [`Last ${recentDays} days`, s.recentSales, s.allRecent],
    [`Orders tagged “Dealer” (since ${since})`, s.dealerOrderSales, s.allHistory],
  ]

  return (
    <>
      <PageHeader
        title="Contractors"
        help={{
          what: 'Every contractor who sells or installs Crazy Seal, in one list. Click a name to open one.',
          points: [
            'The list joins our dealer list, contractors added here, and Shopify customers marked Dealer, Pro or Professional. (Shopify is the system that runs our online store.)',
            'Their spending comes from their orders in Shopify.',
            '“Listed” contractors get their own page on our website, with a form for quote requests, and a pin on the public contractor map.',
            'If a contractor has a Pro Hub login on our website, it is linked to them here.',
          ],
        }}
        actions={
          <>
            <a href="/contractor/" target="_blank" rel="noopener noreferrer" className={BUTTON.default}>
              Public finder <ArrowUpRight className="h-3.5 w-3.5 opacity-70" />
            </a>
            <Link href="/portal/admin/dealers/contractors/new/" className={BUTTON.gold}>
              <Plus className="h-3.5 w-3.5" /> Add contractor
            </Link>
          </>
        }
      >
        <StatGrid>
          <Stat
            label="Contractors"
            value={num(s.count)}
            sub={`${num(s.listed)} listed publicly · ${num(s.fromShopify)} from Shopify`}
            tone="dealers"
            help="Every contractor in the list, hidden ones too. Below: how many show on our public website, and how many were added from Shopify’s dealer list."
          />
          <Stat
            hero
            label="Contractor lifetime spend"
            value={money0(s.lifetime)}
            sub={`${pct(s.lifetimeShare)} of all customer sales since 2019`}
            help="What contractors have spent with us since 2019. It adds up Shopify’s own total for each customer record linked to a contractor. The % is their share of what all customers spent."
          />
          <Stat
            label={`Contractor spend since ${since}`}
            value={money0(s.historySales)}
            sub={`${pct(s.historyShare)} of sales in the history`}
            tone="dealers"
            help={`Contractors’ orders since ${since}, when our order history starts. Totals include tax and shipping, minus refunds. Cancelled and test orders are left out.`}
          />
          <Stat
            label={`Last ${recentDays} days`}
            value={money0(s.recentSales)}
            sub={`${num(s.orderedRecently)} ${s.orderedRecently === 1 ? 'contractor' : 'contractors'} ordered · ${pct(s.recentShare)} of sales`}
            help={`Contractors’ orders in the last ${recentDays} days, added up the same way. Below: how many contractors ordered, and their share of all sales.`}
          />
          <Stat
            label="On the Pro Hub"
            value={num(s.onPortal)}
            sub={`${num(s.noAccount)} with no account`}
            tone="info"
            help="Contractors who have a Pro Hub login: the account they sign in with on our website. It counts logins they have never used, too."
          />
          <Stat
            label="Linked to Shopify"
            value={num(s.withShopify)}
            sub={`${num(s.count - s.withShopify)} with no Shopify match`}
            tone="info"
            help="Contractors with at least one Shopify customer record linked to them. We only see a contractor’s spending through these links."
          />
        </StatGrid>
      </PageHeader>

      {(pending.adds > 0 || pending.links > 0) && (
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-adm-line bg-adm-blue-bright/10 px-3 py-2 text-[12.5px] text-adm-ink">
          <span>
            Shopify has{' '}
            {[
              pending.adds > 0 && `${num(pending.adds)} dealer${pending.adds === 1 ? '' : 's'} who aren’t contractors yet`,
              pending.links > 0 && `${num(pending.links)} customer record${pending.links === 1 ? '' : 's'} that match a contractor`,
            ]
              .filter(Boolean)
              .join(' and ')}
            . New contractors come in hidden until you list them.
          </span>
          <span className="flex items-center gap-0.5">
            <ActionButton action={syncContractorsFromShopify} tone="gold">
              <RefreshCw className="h-3.5 w-3.5" /> Add and link
            </ActionButton>
            <InfoTip
              label="Add and link"
              help={{
                what: 'Brings Shopify’s dealers into this list. Nobody gets an email.',
                points: [
                  'Dealers who aren’t contractors yet are added as new contractors, hidden from the public.',
                  'Customer records are linked to a contractor only when the email matches and Shopify has checked that email.',
                  'Weaker matches are listed below for you to link by hand. You can undo a link with Unlink on the contractor’s page.',
                ],
              }}
            />
          </span>
        </div>
      )}

      <div className="mb-2 grid gap-2 lg:grid-cols-2">
        <Panel
          title="Contractor spending vs. all sales"
          tone="dealers"
          help={{
            what: 'What contractors spent, next to what all customers spent, for four time spans. “Share” is the contractors’ part of all sales.',
            points: [
              'Order totals include tax and shipping, minus refunds. Cancelled and test orders are left out.',
              'The “Dealer” row counts every order our sales team marked “Dealer”, from any customer, not only linked contractors.',
            ],
          }}
          actions={
            <Link href="/portal/admin/history/" className="inline-flex items-center gap-1 text-[11.5px] font-medium text-adm-muted hover:text-adm-ink">
              Sales history <ArrowRight className="h-3 w-3" />
            </Link>
          }
        >
          <Table>
            <THead>
              <Th>Period</Th>
              <Th align="right">Contractors</Th>
              <Th align="right" className="hidden @md:table-cell">
                All sales
              </Th>
              <Th align="right">Share</Th>
            </THead>
            <TBody>
              {compare.map(([label, theirs, all]) => (
                <Tr key={label}>
                  <Td className="whitespace-normal">{label}</Td>
                  <Td align="right" className="font-semibold text-adm-ink">
                    {money0(theirs)}
                  </Td>
                  <Td align="right" muted className="hidden @md:table-cell">
                    {money0(all)}
                  </Td>
                  <Td align="right">{pct(all ? theirs / all : 0)}</Td>
                </Tr>
              ))}
            </TBody>
          </Table>
          <p className="border-t border-adm-line-soft px-3 py-2 text-[12px] leading-snug text-adm-muted">
            Lifetime is Shopify’s total for each linked customer, back to 2019. The order history kept here starts {since}, so the other rows are orders
            since then. A contractor’s spending counts every order from their linked customers, tagged “Dealer” or not.
          </p>
        </Panel>
        <Panel
          title="Orders tagged “Dealer”, by sales rep"
          meta={`since ${since}`}
          tone="dealers"
          help={`Sales from orders our team marked “Dealer” in Shopify since ${since}, split by the sales rep named on each order. “No rep tag” means no rep was named. An order that names two reps counts for both.`}
        >
          <BarList rows={reps.map((r) => ({ key: r.key, label: r.label, value: r.sales, meta: `${num(r.orders)} ${r.orders === 1 ? 'order' : 'orders'}` }))} color={SERIES.volume} limit={6} empty="No orders tagged Dealer yet." />
        </Panel>
      </div>

      {pending.ambiguous.length > 0 && (
        <Panel
          title="Shopify customers to link by hand"
          meta="the sync links by itself only on a verified email"
          tone="dealers"
          className="mb-2"
          help="Shopify customer records that might belong to a contractor, but the match isn’t sure enough to link by itself. Open the right contractor’s page and link the customer there."
        >
          <p className="border-b border-adm-line-soft px-3 py-2 text-[12px] leading-snug text-adm-muted">
            A link shows that customer’s orders in the contractor’s portal and counts them toward their discount, so these are yours to check: they match on
            a phone, a company name or a name (which a buyer or a contractor can set to anything), on an email Shopify hasn’t verified, or they match more
            than one contractor.
          </p>
          <ul className="divide-y divide-adm-line-soft text-[12.5px]">
            {pending.ambiguous.map(({ customer, contractors: matches, how }) => (
              <li key={customer.shopify_id} className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2">
                <CellLink href={`/portal/admin/customers/${customer.legacy_resource_id ?? customer.shopify_id.split('/').pop()}/`}>{customerName(customer)}</CellLink>
                <span className="text-adm-muted">
                  {customer.email ?? 'no email'} · same {how === 'email' ? 'email (not verified by Shopify)' : how === 'company' ? 'company name' : how} as</span>
                {matches.map((m, i) => (
                  <span key={m.id}>
                    <CellLink href={`/portal/admin/dealers/contractors/${m.id}/`}>{m.name}</CellLink>
                    {m.contact && <span className="text-adm-muted"> ({m.contact})</span>}
                    {i < matches.length - 1 && <span className="text-adm-muted"> or</span>}
                  </span>
                ))}
                <span className="text-[11.5px] text-adm-faint">Link them on the right contractor’s page.</span>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <Toolbar className="mb-2">
        {myRepId && (
          <Segmented
            options={SCOPES.map((o) => ({ ...o, count: o.key === 'mine' ? contractors.filter((d) => d.repId === myRepId).length : contractors.length }))}
            value={scope}
            param="scope"
            base={BASE}
            params={params}
          />
        )}
        <div className="flex min-w-0 max-w-full items-center gap-0.5">
          <Segmented
            options={FILTERS.filter((f) => onboarding.available || (f.key !== 'qualified' && f.key !== 'unqualified')).map((f) => ({
              ...f,
              count: searched.filter((d) => (f.key === 'qualified' ? isQualified(d.id) : f.key === 'unqualified' ? !isQualified(d.id) : test(f.key, d))).length,
            }))}
            value={filter}
            param="filter"
            base={BASE}
            params={params}
          />
          <InfoTip
            label="Filter tabs"
            help={{
              what: 'Tabs that narrow the list. The number on each tab is how many contractors it has.',
              points: [
                '“On the Pro Hub”: they have a login to our website. “No account”: they don’t.',
                `“Ordered in 90 days” and “No recent orders” look at orders from the last ${recentDays} days.`,
                '“From Shopify”: added from Shopify’s dealer list. “No Shopify match”: no Shopify customer is linked, so we can’t see their spending.',
                '“Hidden”: not shown to the public. “Not on the map”: their ZIP is missing, or we don’t know it.',
                '“Qualified”: they finished getting started in their portal, or someone marked them Qualified. “Not qualified”: everyone else.',
              ],
            }}
          />
        </div>
        <Segmented options={TYPES} value={type} param="type" base={BASE} params={params} />
        <div className="flex min-w-0 max-w-full items-center gap-0.5">
          <Segmented options={SORTS} value={sort} param="sort" base={BASE} params={params} />
          <InfoTip
            label="Sort order"
            help={`How the list is ordered. “Lifetime spend” uses Shopify’s totals back to 2019. “Spend in history” counts orders since ${since}. “90 days” counts the last ${recentDays} days.`}
          />
        </div>
        <SearchBox base={BASE} params={params} value={one(sp.q)} placeholder="Contractor, city, state, ZIP, rep…" />
      </Toolbar>

      {/* Keyed so a new filter, sort or search starts the list back at the top. */}
      <ContractorsBoard
        key={`${scope}:${filter}:${type}:${sort}:${q ?? ''}`}
        rows={rows}
        since={since}
        onboarding={badges}
        empty={scope === 'mine' && !scoped.length ? 'No contractors are assigned to you yet. A contractor’s rep is set on their page, under Pricing & account.' : undefined}
      />
    </>
  )
}
