import type { Metadata } from 'next'
import { sweepEndedCheckoutsSoon } from '@/lib/quotes/checkout'
import { confirmOrdersSoon } from '@/lib/quotes/confirmation'
import Link from 'next/link'
import { Plus } from 'lucide-react'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { dateShort, dateTime, money, num } from '@/lib/portal/admin/format'
import { one, pageNum, pick, type SearchParams } from '@/lib/portal/admin/params'
import { getRepRoster, repForAdmin } from '@/lib/portal/admin/reps'
import { roofSummary } from '@/lib/pricing/engine'
import { HANDOFF_LABEL } from '@/lib/pricing/types'
import { ADMIN_AUDIENCE_FILTERS, ADMIN_STATUS_FILTERS, listAdminQuotes } from '@/lib/quotes/data'
import { isExpired, QUOTE_STATUS_LABEL, type QuoteStatus } from '@/lib/quotes/types'
import { BUTTON } from '@/components/portal/admin/styles'
import {
  Badge,
  CellLink,
  Empty,
  InfoTip,
  PageHeader,
  Pagination,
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

export const metadata: Metadata = { title: 'Quotes' }

const BASE = '/portal/admin/quotes/'
const STATUS_TONE: Record<QuoteStatus, 'good' | 'warn' | 'bad' | 'neutral' | 'info' | 'gold'> = { open: 'info', checkout: 'gold', ordered: 'good', lost: 'bad', cancelled: 'neutral' }

/**
 * Every quote: the public builder's, contractors' and staff's. Needs staff
 * lists open quotes handed to staff (freight, terms, a failed checkout,
 * details missing or a buyer asking for a specialist). A Sales rep sees the
 * quotes whose rep is them and the website's quotes no rep has yet.
 */
export default async function AdminQuotesPage({ searchParams }: { searchParams: SearchParams }) {
  const admin = await requirePortalAdmin('quotes')
  // After the sign-in (or the quote) is read, so the page is a request-time one: closes ended
  // offers' checkouts after this response, at most once a minute per server.
  sweepEndedCheckoutsSoon()
  // And the order confirmation for any sent quote just paid whose webhook didn't arrive.
  confirmOrdersSoon()
  const sp = await searchParams
  const status = pick(sp.status, ADMIN_STATUS_FILTERS, 'active')
  const audience = pick(sp.audience, ADMIN_AUDIENCE_FILTERS, 'all')
  const q = one(sp.q)
  const page = pageNum(sp.page)
  const roster = await getRepRoster()
  const repId = admin.role === 'sales_rep' ? (repForAdmin(admin, roster)?.id ?? null) : undefined
  const data = await listAdminQuotes({ status, audience, q, page, repId })
  const reps = new Map(roster.reps.filter((r) => r.id).map((r) => [r.id as string, r.name]))
  const params = { status: status === 'active' ? undefined : status, audience: audience === 'all' ? undefined : audience, q }

  return (
    <>
      <PageHeader
        title="Quotes"
        help={{
          what: 'Every price quote for roof materials, newest first. Click a quote to open it.',
          points: [
            'Quotes come from the quote builder on our website, from contractors in their portal, and from staff (New quote).',
            'Each price is a “live offer” that holds for a set time. After that, it must be priced again at today’s prices.',
            'The buyer pays through a checkout link from Shopify (the system that runs our online store). When that order is paid, the quote turns Ordered by itself.',
            admin.role === 'sales_rep'
              ? 'You see the quotes where you are the sales rep, plus quotes from our website that no rep has yet.'
              : 'The numbers at the top change with the Everyone / Public builder / Contractors choice and the search box.',
          ],
        }}
        description={
          admin.role === 'sales_rep'
            ? 'Quotes on your accounts, and quotes from our website that no rep has yet. Prices come from the price book and tiers in Pricing.'
            : 'Material quotes from the public builder, contractors’ portals and staff. Prices come from the price book and tiers in Pricing.'
        }
        actions={
          <Link href={`${BASE}new/`} className={BUTTON.gold}>
            <Plus className="h-3.5 w-3.5" /> New quote
          </Link>
        }
      >
        <StatGrid>
          <Stat
            hero
            label="Needs staff"
            value={num(data.counts.needs_staff)}
            sub="open, handed to staff"
            help="Quotes waiting for one of us to act, usually before the buyer can pay. Reasons: freight shipping, a contractor we bill later, a failed checkout, missing details, a buyer who asked for a specialist, or an old checkout link we couldn’t close."
          />
          <Stat label="Open" value={num(data.counts.active)} help="Quotes the buyer can still order: “Open” and “At checkout”. Some of them may have an offer time that has ended." />
          <Stat
            label="Ordered"
            value={num(data.counts.ordered)}
            tone="info"
            help="Quotes that became a paid order. This happens by itself when Shopify shows the order paid, or when staff link an order by hand."
          />
          <Stat label="Lost" value={num(data.counts.lost)} tone="info" help="Quotes staff closed as a lost sale, with a reason." />
          <Stat label="All" value={num(data.counts.all)} tone="info" help="Every quote, including cancelled ones." />
          <Stat label="Showing" value={num(data.total)} sub="with these filters" tone="info" help="How many quotes match the filters and search you picked. These are the quotes in the list below." />
        </StatGrid>
        <Toolbar>
          <Segmented options={ADMIN_STATUS_FILTERS.map((s) => ({ ...s, count: data.counts[s.key] }))} value={status} param="status" base={BASE} params={params} />
          <span className="flex min-w-0 max-w-full items-center gap-1">
            <Segmented options={ADMIN_AUDIENCE_FILTERS} value={audience} param="audience" base={BASE} params={params} className="min-w-0" />
            <InfoTip
              label="these filters"
              className="shrink-0"
              help={{
                what: 'Pick which quotes to show.',
                points: [
                  'Open: the buyer can still order. This includes quotes at checkout.',
                  'Needs staff: quotes waiting for one of us to act.',
                  'Public builder: quotes at our public prices, including ones staff made for a customer. Contractors: quotes at a contractor’s prices.',
                ],
              }}
            />
          </span>
          <SearchBox base={BASE} params={params} value={q} placeholder="Q-1001, name, email, company, phone…" />
        </Toolbar>
      </PageHeader>

      <Panel>
        {data.rows.length ? (
          <Table>
            <THead>
              <Th>Created</Th>
              <Th>Quote</Th>
              <Th
                className="hidden @2xl:table-cell"
                help="Builder: a customer priced it on our website. Contractor: priced at a contractor’s discount, by them or by us. Staff: we made it for a customer."
              >
                From
              </Th>
              <Th className="hidden @4xl:table-cell" help="The roof size, what the coating goes over (the old roof or the bare deck), the colour, and feet of seams to patch.">
                Roof
              </Th>
              <Th align="right" help="The price of the materials after the discount, plus shipping when we know it. Tax is not included.">
                Total
              </Th>
              <Th
                help={{
                  what: 'Where each quote is now.',
                  points: [
                    'Open: waiting for the buyer. At checkout: the buyer has a link to pay.',
                    'Ordered: paid. Lost and Cancelled: closed, but staff can reopen them.',
                    'A yellow tag says why it needs staff. “Expired”: the offer time ran out, so the price must be refreshed before a new checkout.',
                  ],
                }}
              >
                Status
              </Th>
              <Th className="hidden @3xl:table-cell" help="The Crazy Seal sales rep this quote belongs to.">
                Rep
              </Th>
              <Th className="hidden @5xl:table-cell" help="When the buyer first opened their quote page. Staff visits don’t count.">
                Viewed
              </Th>
            </THead>
            <TBody>
              {data.rows.map((r) => {
                const stale = (r.status === 'open' || r.status === 'checkout') && isExpired(r)
                return (
                  <Tr key={r.id}>
                    <Td muted title={dateTime(r.created_at)}>
                      {dateShort(r.created_at)}
                    </Td>
                    <Td className="max-w-[16rem]">
                      <CellLink href={`${BASE}${r.id}/`} className="block truncate">
                        {r.number} · {r.company || r.name}
                      </CellLink>
                      <span className="block truncate text-[11px] text-adm-muted">{[r.company ? r.name : null, r.email].filter(Boolean).join(' · ')}</span>
                    </Td>
                    <Td className="hidden @2xl:table-cell">
                      <Badge tone={r.audience === 'contractor' ? 'gold' : 'neutral'}>{r.audience === 'contractor' ? 'Contractor' : r.source === 'admin' ? 'Staff' : 'Builder'}</Badge>
                    </Td>
                    <Td muted className="hidden max-w-[16rem] truncate @4xl:table-cell">
                      {roofSummary(r.inputs)}
                    </Td>
                    <Td align="right">{money(r.total)}</Td>
                    <Td>
                      <span className="flex flex-wrap gap-1">
                        <Badge tone={STATUS_TONE[r.status]}>{QUOTE_STATUS_LABEL[r.status]}</Badge>
                        {r.handoff && r.status === 'open' && <Badge tone="warn">{HANDOFF_LABEL[r.handoff]}</Badge>}
                        {stale && <Badge tone="neutral">Expired</Badge>}
                      </span>
                    </Td>
                    <Td muted className="hidden @3xl:table-cell">
                      {r.rep_id ? reps.get(r.rep_id) ?? '—' : '—'}
                    </Td>
                    <Td muted className="hidden @5xl:table-cell">
                      {r.viewed_at ? dateShort(r.viewed_at) : '—'}
                    </Td>
                  </Tr>
                )
              })}
            </TBody>
          </Table>
        ) : (
          <Empty>{admin.role === 'sales_rep' && repId === null ? 'Your login isn’t linked to a sales rep yet, so no quotes are yours.' : 'No quotes match.'}</Empty>
        )}
        <Pagination page={page} pages={data.pages} total={data.total} base={BASE} params={params} noun="quotes" />
      </Panel>
    </>
  )
}
