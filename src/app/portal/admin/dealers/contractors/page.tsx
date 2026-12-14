import type { Metadata } from 'next'
import Link from 'next/link'
import { ArrowUpRight, Gauge, MapPinned, Plus, RefreshCw } from 'lucide-react'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { syncContractorsFromShopify } from '@/lib/portal/admin/contractor-actions'
import { emptySummary, getPipelineSummaries, openCount } from '@/lib/portal/admin/contractor-pipeline'
import { getContractorList } from '@/lib/portal/admin/dealers'
import { idleDays, latest, QUIET_DAYS } from '@/lib/contractor/pipeline-shared'
import { getRepRoster, repForAdmin } from '@/lib/portal/admin/reps'
import { getCoverage, customerName } from '@/lib/portal/admin/sales'
import { dateShort, dayKey, money0, num, pct } from '@/lib/portal/admin/format'
import { one, pick, type SearchParams } from '@/lib/portal/admin/params'
import { datesLabel, parsePeriod, periodLabel, periodParams } from '@/lib/portal/admin/ranges'
import { ActionButton } from '@/components/portal/admin/controls'
import { ContractorsBoard, type ContractorBoardRow, type OnboardingBadge } from '@/components/portal/admin/ContractorsBoard'
import { onboardingSummaries } from '@/lib/onboarding/data'
import { RangeControl } from '@/components/portal/admin/RangeControl'
import { BoxSection, PageBox } from '@/components/portal/admin/PageBox'
import { PagePanel, PanelHeading, PanelNote, PanelStat } from '@/components/portal/admin/PagePanel'
import { BUTTON } from '@/components/portal/admin/styles'
import { CellLink, hrefWith, InfoTip, PageHeader, SearchBox, Segmented } from '@/components/portal/admin/ui'

export const metadata: Metadata = { title: 'Contractors' }

const BASE = '/portal/admin/dealers/contractors/'

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'account', label: 'On the Pro Hub' },
  { key: 'noaccount', label: 'No account' },
  { key: 'pipeline', label: 'Open leads or quotes' },
  { key: 'quiet', label: 'Gone quiet' },
  { key: 'qualified', label: 'Qualified' },
  { key: 'unqualified', label: 'Not qualified' },
] as const

/** The title bar's words for each tab. */
const FILTER_TITLE: Record<(typeof FILTERS)[number]['key'], string> = {
  all: 'Every contractor',
  account: 'Contractors on the Pro Hub',
  noaccount: 'Contractors with no account',
  pipeline: 'Contractors with open leads or quotes',
  quiet: 'Contractors gone quiet',
  qualified: 'Qualified contractors',
  unqualified: 'Contractors not qualified yet',
}

const TYPES = [
  { key: 'all', label: 'All types' },
  { key: 'rv', label: 'RV' },
  { key: 'commercial', label: 'Commercial' },
] as const

/** For a login linked to a sales rep: their own contractors (contractors.rep_id) or everyone. */
const SCOPES = [
  { key: 'mine', label: 'My contractors' },
  { key: 'all', label: 'All' },
] as const

type Filter = (typeof FILTERS)[number]['key']

/** `qualified`: the ids of contractors who finished getting started or were marked Qualified (065). */
const test = (f: Filter, d: ContractorBoardRow, qualified: ReadonlySet<string>) =>
  f === 'qualified'
    ? qualified.has(d.id)
    : f === 'unqualified'
      ? !qualified.has(d.id)
      : f === 'pipeline'
    ? d.pipeline.open > 0
    : f === 'quiet'
      ? d.pipeline.quiet
      : f === 'account'
        ? d.portal !== 'none'
        : f === 'noaccount'
          ? d.portal === 'none'
          : true

/**
 * Active: they have signed in to the Pro Hub at least once (a login set up but never used doesn't count)
 * and have spent money with us. They lead the list.
 */
const isActive = (d: ContractorBoardRow) => (d.portal === 'active' || d.portal === 'idle') && d.lifetime > 0

/** Active contractors first, then the rest; biggest lifetime spend first within each. */
const activeFirst = (a: ContractorBoardRow, b: ContractorBoardRow) => Number(isActive(b)) - Number(isActive(a)) || b.lifetime - a.lifetime

/**
 * There's no choice of order: the list leads with active contractors (signed in and money spent),
 * biggest spenders first, and the two pipeline tabs put the work to chase first (the biggest open
 * quotes; the longest quiet).
 */
const ORDER: Record<Filter, (a: ContractorBoardRow, b: ContractorBoardRow) => number> = {
  all: activeFirst,
  account: activeFirst,
  noaccount: activeFirst,
  pipeline: (a, b) => b.pipeline.openQuoteValue - a.pipeline.openQuoteValue || b.pipeline.open - a.pipeline.open,
  quiet: (a, b) => (b.pipeline.idle ?? -1) - (a.pipeline.idle ?? -1),
  qualified: activeFirst,
  unqualified: activeFirst,
}

export default async function AdminContractorsPage({ searchParams }: { searchParams: SearchParams }) {
  const admin = await requirePortalAdmin('contractors')
  const sp = await searchParams
  const q = one(sp.q)?.toLowerCase()
  const filter = pick(sp.filter, FILTERS, 'all')
  const type = pick(sp.type, TYPES, 'all')
  // Gone quiet: open leads or quotes and no activity for QUIET_DAYS (14), the same rule as the record's warnings.
  // A fixed rule, not a choice of days: the admin's dates are the four ranges of RangeControl, and this isn't a date range.
  const quietDays = QUIET_DAYS
  const today = dayKey(new Date())
  // The dates set each contractor's spend in them (the panel's number and the list's column).
  const period = parsePeriod(sp, { today })
  const [{ contractors: records, summary: s, pending, window: w, firstDay }, coverage, roster, pipelines] = await Promise.all([
    getContractorList(period),
    getCoverage(),
    getRepRoster(),
    // The pipeline columns are extra: if they can't load, the list still shows, with a note.
    getPipelineSummaries().catch((err: unknown) => {
      console.error('[contractors] pipeline summaries', err)
      return null
    }),
  ])
  // Getting started (065): Qualified, or steps done. Empty before 065 is applied, or if it can't be read.
  const onboarding = await onboardingSummaries(records.map((d) => d.id)).catch((err) => {
    console.error('[contractors] onboarding', err)
    return { available: false, byId: new Map<string, { qualifiedAt: string | null; steps: number }>() }
  })
  const qualified = new Set([...onboarding.byId].filter(([, o]) => o.qualifiedAt).map(([id]) => id))
  const badges: Record<string, OnboardingBadge> = {}
  for (const [id, o] of onboarding.byId) if (o.qualifiedAt || o.steps) badges[id] = { qualified: Boolean(o.qualifiedAt), steps: o.steps }
  const since = coverage.first ? dateShort(coverage.first) : 'the start of the history'
  // "Month to date", or Custom's dates; in full, "Month to date, Dec 1 – Dec 13".
  const rangeLabel = periodLabel(period.key, w, today)
  const rangeFull = period.key === 'custom' ? rangeLabel : `${rangeLabel}, ${datesLabel(w.from, w.to, today)}`
  // Month to date is the default, so the links leave it off.
  const dates = period.key === 'mtd' ? {} : periodParams(period, w)
  // Each contractor's open leads and quotes, and when their team last did anything (their portal, or an order).
  const now = new Date().getTime()
  const contractors: ContractorBoardRow[] = records.map((d) => {
    const p = pipelines?.byContractor.get(d.id) ?? emptySummary()
    const lastActivityAt = latest(p.lastActivityAt, d.lastOrderAt)
    const open = openCount(p)
    const idle = idleDays({ open, lastActivityAt, oldestOpenAt: p.oldestOpenAt }, now)
    return { ...d, pipeline: { ...p, lastActivityAt, open, idle, quiet: idle !== null && idle >= quietDays } }
  })

  // A login linked to a sales rep opens on their own contractors; others see everyone.
  const myRepId = repForAdmin(admin, roster)?.id ?? null
  const scope = myRepId ? pick(sp.scope, SCOPES, 'mine') : 'all'
  const scoped = scope === 'mine' ? contractors.filter((d) => d.repId === myRepId) : contractors

  const searched = scoped.filter(
    (d) =>
      (type === 'all' || d.segment === type) &&
      (!q || [d.name, d.contact, d.email, d.city, d.state, d.zip, d.slug, d.repName, ...d.reps].some((v) => v?.toLowerCase().includes(q))),
  )
  // Names are already in order; ties keep it.
  const rows = searched.filter((d) => test(filter, d, qualified)).sort((a, b) => ORDER[filter](a, b) || a.name.localeCompare(b.name))
  const params = {
    q: one(sp.q),
    scope: myRepId && scope === 'all' ? 'all' : undefined,
    filter: filter === 'all' ? undefined : filter,
    type: type === 'all' ? undefined : type,
    ...dates,
  }
  // A contractor's page opens on the same dates.
  const dateQuery = new URLSearchParams(dates).toString()
  const tab = (key: string) => hrefWith(BASE, params, { filter: key === 'all' ? undefined : key })
  const typeLabel = TYPES.find((t) => t.key === type)?.label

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
            'The “Leads”, “Quotes” and “Last activity” columns show who has work going and who has gone quiet. The “Gone quiet” tab lists the ones to call.',
            '“Month to date” is their spending in the dates picked at the top right; “Lifetime” is everything since 2019. Open a contractor for the rest.',
          ],
        }}
        actions={
          <>
            <span className="flex items-center gap-0.5">
              <Link href="/portal/admin/dealers/contractors/demand/" className={BUTTON.default}>
                <Gauge className="h-3.5 w-3.5" /> Demand for Thermo
              </Link>
              <InfoTip
                label="Demand for Thermo"
                help="Every contractor’s open quotes added up by product and gallons, with when they’re likely to order, so Thermo can plan stock. You can download it as a spreadsheet (CSV)."
              />
            </span>
            <a href="/contractor/" target="_blank" rel="noopener noreferrer" className={BUTTON.default}>
              Public finder <ArrowUpRight className="h-3.5 w-3.5 opacity-70" />
            </a>
            <Link href="/portal/admin/dealers/contractors/new/" className={BUTTON.gold}>
              <Plus className="h-3.5 w-3.5" /> Add contractor
            </Link>
            <RangeControl
              value={period.key}
              window={w}
              today={today}
              min={firstDay}
              base={BASE}
              params={params}
              help={{
                what: 'Pick the dates. They change the contractors’ spend in those dates (in the panel on the right) and the matching column in the list.',
                points: [
                  'Month to date: from the 1st of this month to today. Today and Year to date work the same way.',
                  'Custom: any dates you like. Pick them on the calendar, or type them, then press Apply.',
                  'Lifetime spend always counts everything.',
                ],
              }}
            />
          </>
        }
      />

      <PagePanel
        title="Contractors"
        help={{
          what: 'What contractors spend, next to what all our customers spend, and how many contractors are on the Pro Hub, linked to Shopify, or have work open.',
          points: [
            'Press On the Pro Hub, Open leads or quotes, or Gone quiet to list those contractors.',
            `“${rangeLabel}” follows the dates at the top right. The rest count every date.`,
            'These count every contractor. The tabs, the choices above the list and the search don’t change them.',
          ],
        }}
      >
        <PanelHeading
          label="Contractor spending vs. all sales"
          help={{
            what: 'What contractors spent, next to what all customers spent: in their lifetime, and in the dates picked at the top right. The % is the contractors’ share: their part of all sales.',
            points: ['Order totals include tax and shipping, minus refunds. Cancelled and test orders are left out.'],
          }}
        >
          Spending vs. all sales
        </PanelHeading>
        <PanelStat
          hero
          label="Contractor lifetime spend"
          value={money0(s.lifetime)}
          sub={`${pct(s.lifetimeShare)} of ${money0(s.allLifetime)}, all customer sales since 2019`}
          help="What contractors have spent with us since 2019. It adds up Shopify’s own total for each customer record linked to a contractor. The % is their share of what all customers spent."
        />
        <PanelStat
          label={rangeLabel}
          value={money0(s.rangeSales)}
          sub={`${num(s.orderedInRange)} ${s.orderedInRange === 1 ? 'contractor' : 'contractors'} ordered · ${pct(s.rangeShare)} of ${money0(s.allRange)}`}
          help={`Contractors’ orders in the dates picked at the top right (${rangeFull}). Totals include tax and shipping, minus refunds. Cancelled and test orders are left out. Below: how many contractors ordered, and their share of all sales in those dates.`}
        />
        <PanelHeading>The contractors</PanelHeading>
        <PanelStat
          label="Contractors"
          value={num(s.count)}
          sub={`${num(s.listed)} listed publicly · ${num(s.fromShopify)} from Shopify`}
          help="Every contractor in the list, hidden ones too. Below: how many show on our public website, and how many were added from Shopify’s dealer list."
        />
        <PanelStat
          label="Active contractors"
          value={num(contractors.filter(isActive).length)}
          sub="signed in and money spent · first in the list"
          help={{
            what: 'Contractors who have signed in to the Pro Hub at least once and have spent money with us (lifetime spend above $0). The list shows them first, biggest spenders first.',
            points: [
              'A login we set up for them that they never used doesn’t count: they have to have signed in.',
              'Not the same as “Active” in the Pro Hub column, which means they signed in within the last 30 days.',
            ],
          }}
        />
        <PanelStat
          label="On the Pro Hub"
          value={num(s.onPortal)}
          sub={`${num(s.noAccount)} with no account`}
          href={tab('account')}
          active={filter === 'account'}
          help="Contractors who have a Pro Hub login: the account they sign in with on our website. It counts logins they have never used, too."
        />
        <PanelStat
          label="Linked to Shopify"
          value={num(s.withShopify)}
          sub={`${num(s.count - s.withShopify)} with no Shopify match`}
          help="Contractors with at least one Shopify customer record linked to them. We only see a contractor’s spending through these links."
        />
        {onboarding.available && (
          <PanelStat
            label="Qualified"
            value={num(qualified.size)}
            sub="finished getting started, or marked Qualified"
            href={tab('qualified')}
            active={filter === 'qualified'}
            help="Contractors who finished the getting-started steps in their portal, or whom staff marked Qualified on their page. Discounts that need Qualified (set on the Pricing page) apply to them."
          />
        )}
        <PanelHeading>Leads and quotes</PanelHeading>
        <PanelStat
          label="Open leads or quotes"
          value={num(contractors.filter((d) => d.pipeline.open > 0).length)}
          sub={`${money0(contractors.reduce((t, d) => t + d.pipeline.openQuoteValue, 0))} in open quotes`}
          href={tab('pipeline')}
          active={filter === 'pipeline'}
          help="Contractors with leads nobody has priced, or Crazy Seal quotes that aren’t ordered yet. Below: what all those open quotes add up to."
        />
        <PanelStat
          label="Gone quiet"
          value={num(contractors.filter((d) => d.pipeline.quiet).length)}
          sub={`open work, no activity in ${quietDays} days`}
          href={tab('quiet')}
          active={filter === 'quiet'}
          help={`Contractors with open leads or quotes where nobody on their team has done anything in their portal, or ordered, for ${quietDays} days or more. These are the ones to call.`}
        />
        <PanelNote>
          Lifetime is Shopify’s total for each linked customer, back to 2019. The order history kept here starts {since}, so the dates can’t reach further
          back than that. A contractor’s spending counts every order from their linked customers.{' '}
          <Link href="/portal/admin/history/" className="font-medium text-adm-blue-bright hover:underline">
            Sales history →
          </Link>
        </PanelNote>
      </PagePanel>

      <PageBox
        icon={<MapPinned />}
        title={FILTER_TITLE[filter]}
        help={{
          what: 'Tabs that narrow the list. The number on each tab is how many contractors it has.',
          points: [
            '“On the Pro Hub”: they have a login to our website. “No account”: they don’t.',
            '“Open leads or quotes”: they have leads nobody has priced, or quotes that aren’t ordered yet.',
            `“Gone quiet”: they have open leads or quotes, but nobody on their team has done anything in their portal, or ordered, for ${QUIET_DAYS} days or more. The count starts from their oldest open lead or quote if that came in later.`,
            'The list starts with active contractors (they have signed in to the Pro Hub at least once and have spent money with us), biggest spenders first, then everyone else by lifetime spend. “Open leads or quotes” puts the biggest open quotes first, and “Gone quiet” the longest quiet.',
            '“Qualified”: they finished getting started in their portal, or someone marked them Qualified. “Not qualified”: everyone else. Under a name, “Getting started” means they have done some of the steps.',
            'Open a contractor for the rest: where they came from, their Shopify links, whether they’re listed and on the map, and all their orders.',
          ],
        }}
        helpLabel="Filter tabs"
        meta={`${num(rows.length)} ${rows.length === 1 ? 'contractor' : 'contractors'}${scope === 'mine' ? ' · yours' : ''}${type === 'all' ? '' : ` · ${typeLabel}`}${q ? ` matching “${one(sp.q)}”` : ''}`}
        tabsLabel="Contractor filters"
        tabs={FILTERS.filter((f) => onboarding.available || (f.key !== 'qualified' && f.key !== 'unqualified')).map((f) => ({
          key: f.key,
          label: f.label,
          count: searched.filter((d) => test(f.key, d, qualified)).length,
          href: tab(f.key),
        }))}
        value={filter}
        toolbar={
          <>
            {myRepId && (
              <Segmented
                options={SCOPES.map((o) => ({ ...o, count: o.key === 'mine' ? contractors.filter((d) => d.repId === myRepId).length : contractors.length }))}
                value={scope}
                param="scope"
                base={BASE}
                params={params}
              />
            )}
            <Segmented options={TYPES} value={type} param="type" base={BASE} params={params} />
            <SearchBox base={BASE} params={params} value={one(sp.q)} placeholder="Contractor, city, state, ZIP, rep…" />
          </>
        }
      >
        {(pending.adds > 0 || pending.links > 0) && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-adm-line bg-adm-blue-bright/10 px-4 py-2.5 text-[12.5px] text-adm-ink @lg:px-6">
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

        {!pipelines && (
          <p className="border-b border-adm-line bg-amber-400/[0.06] px-4 py-2.5 text-[12.5px] text-adm-ink @lg:px-6">
            Open leads, open quotes and last activity couldn’t load just now, so those columns and the Gone quiet tab are empty. Reload the page in a minute.
          </p>
        )}

        {/* Keyed so a new filter, search or dates start the list back at the top. */}
        <ContractorsBoard
          key={`${scope}:${filter}:${type}:${q ?? ''}:${w.from}:${w.to}`}
          rows={rows}
          range={{ label: rangeLabel, full: rangeFull, query: dateQuery }}
          quietDays={quietDays}
          referralsReady={pipelines?.referralsReady ?? false}
          onboarding={badges}
          empty={scope === 'mine' && !scoped.length ? 'No contractors are assigned to you yet. A contractor’s rep is set on their page, under Pricing & account.' : undefined}
        />

        {/* Matches for staff to check, after the list: looking a contractor up comes first. */}
        {pending.ambiguous.length > 0 && (
          <BoxSection
            title="Shopify customers to link by hand"
            meta="the sync links by itself only on a verified email"
            help="Shopify customer records that might belong to a contractor, but the match isn’t sure enough to link by itself. Open the right contractor’s page and link the customer there."
            flush
          >
            <p className="border-b border-adm-line-soft px-4 pb-2 text-[12px] leading-snug text-adm-muted @lg:px-6">
              A link shows that customer’s orders in the contractor’s portal and counts them toward their discount, so these are yours to check: they match
              on a phone, a company name or a name (which a buyer or a contractor can set to anything), on an email Shopify hasn’t verified, or they match
              more than one contractor.
            </p>
            <ul className="divide-y divide-adm-line-soft text-[12.5px]">
              {pending.ambiguous.map(({ customer, contractors: matches, how }) => (
                <li key={customer.shopify_id} className="flex flex-wrap items-center gap-x-2 gap-y-1 px-4 py-2 @lg:px-6">
                  <CellLink href={`/portal/admin/customers/${customer.legacy_resource_id ?? customer.shopify_id.split('/').pop()}/`}>{customerName(customer)}</CellLink>
                  <span className="text-adm-muted">
                    {customer.email ?? 'no email'} · same {how === 'email' ? 'email (not verified by Shopify)' : how === 'company' ? 'company name' : how} as
                  </span>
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
          </BoxSection>
        )}
      </PageBox>
    </>
  )
}
