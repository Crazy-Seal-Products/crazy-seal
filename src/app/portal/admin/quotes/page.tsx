import type { Metadata } from 'next'
import { sweepEndedCheckoutsSoon } from '@/lib/quotes/checkout'
import { confirmOrdersSoon } from '@/lib/quotes/confirmation'
import Link from 'next/link'
import { FileText, Plus } from 'lucide-react'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { dateShort, dateTime, money, num } from '@/lib/portal/admin/format'
import { one, pageNum, pick, type SearchParams } from '@/lib/portal/admin/params'
import { getRepRoster, repForAdmin } from '@/lib/portal/admin/reps'
import { roofSummary } from '@/lib/pricing/engine'
import { HANDOFF_LABEL } from '@/lib/pricing/types'
import { ADMIN_AUDIENCE_FILTERS, ADMIN_STATUS_FILTERS, listAdminQuotes } from '@/lib/quotes/data'
import { isExpired, QUOTE_STATUS_LABEL, type QuoteStatus } from '@/lib/quotes/types'
import { BUTTON } from '@/components/portal/admin/styles'
import { Badge, CellLink, Empty, hrefWith, InfoTip, PageHeader, Pagination, SearchBox, Segmented, Table, TBody, Td, Th, THead, Tr } from '@/components/portal/admin/ui'
import { PageBox } from '@/components/portal/admin/PageBox'
import { PagePanel, PanelGrid, PanelNote, PanelStat } from '@/components/portal/admin/PagePanel'

export const metadata: Metadata = { title: 'Quotes' }

const BASE = '/portal/admin/quotes/'
/** The title bar's words for each tab. */
const STATUS_TITLE: Record<(typeof ADMIN_STATUS_FILTERS)[number]['key'], string> = {
  active: 'Open quotes',
  needs_staff: 'Quotes that need staff',
  ordered: 'Ordered quotes',
  lost: 'Lost quotes',
  cancelled: 'Cancelled quotes',
  all: 'Every quote',
}
const STATUS_HELP = {
  what: 'Which quotes the list shows. The tabs switch it; the numbers on them count each one.',
  points: [
    'Open: the buyer can still order. This includes quotes at checkout.',
    'Needs staff: open quotes waiting for one of us to act.',
    'Ordered: paid. Lost and Cancelled: closed, but staff can reopen them.',
  ],
}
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

  const tab = (key: string) => hrefWith(BASE, params, { status: key === 'active' ? undefined : key, page: undefined })
  const rep = admin.role === 'sales_rep'

  return (
    <>
      <PageHeader
        title="Quotes"
        help={{
          what: 'Every price quote for roof materials, newest first. Click a quote to open it.',
          points: [
            'Quotes come from the quote builder on our website, from contractors in their portal, and from staff (New quote).',
            'Each price is a “live offer” that holds for a set time. After that, it must be priced again at today’s prices.',
            'Prices come from the Price list, Price book and tiers in Pricing.',
            'The buyer pays through a checkout link from Shopify (the system that runs our online store). When that order is paid, the quote turns Ordered by itself.',
            rep
              ? 'You see the quotes where you are the sales rep, plus quotes from our website that no rep has yet.'
              : 'The counts in the panel on the right change with the Everyone / Public builder / Contractors choice and the search box.',
          ],
        }}
        actions={
          <Link href={`${BASE}new/`} className={BUTTON.gold}>
            <Plus className="h-3.5 w-3.5" /> New quote
          </Link>
        }
      />

      <PagePanel
        title="Quotes"
        help={{
          what: 'How many quotes are in each state, for the choices under the title bar.',
          points: ['Press a number to list those quotes.', 'They follow Everyone / Public builder / Contractors and the search.'],
        }}
      >
        <PanelStat
          hero
          label="Needs staff"
          value={num(data.counts.needs_staff)}
          sub="Open, handed to staff"
          href={tab('needs_staff')}
          active={status === 'needs_staff'}
          help="Quotes waiting for one of us to act, usually before the buyer can pay. Reasons: freight shipping, a contractor we bill later, a failed checkout, missing details, a buyer who asked for a specialist, or an old checkout link we couldn’t close."
        />
        <PanelGrid>
          <PanelStat
            compact
            label="Open"
            value={num(data.counts.active)}
            href={tab('active')}
            active={status === 'active'}
            help="Quotes the buyer can still order: “Open” and “At checkout”. Some of them may have an offer time that has ended."
          />
          <PanelStat
            compact
            label="Ordered"
            value={num(data.counts.ordered)}
            href={tab('ordered')}
            active={status === 'ordered'}
            help="Quotes that became a paid order. This happens by itself when Shopify shows the order paid, or when staff link an order by hand."
          />
          <PanelStat compact label="Lost" value={num(data.counts.lost)} href={tab('lost')} active={status === 'lost'} help="Quotes staff closed as a lost sale, with a reason." />
          <PanelStat compact label="All" value={num(data.counts.all)} href={tab('all')} active={status === 'all'} help="Every quote, including cancelled ones." />
        </PanelGrid>
        <PanelStat
          label="Showing"
          value={num(data.total)}
          sub="With these filters and search"
          help="How many quotes match the tab, the Everyone / Public builder / Contractors choice and the search. These are the quotes in the list."
        />
        <PanelNote>{rep ? 'Your quotes, and website quotes no rep has yet.' : 'Every quote: the public builder’s, contractors’ and staff’s.'}</PanelNote>
      </PagePanel>

      <PageBox
        icon={<FileText />}
        title={STATUS_TITLE[status]}
        help={STATUS_HELP}
        helpLabel="these quotes"
        meta={`${num(data.total)} ${data.total === 1 ? 'quote' : 'quotes'}${audience === 'all' ? '' : ` · ${ADMIN_AUDIENCE_FILTERS.find((a) => a.key === audience)?.label}`}${q ? ` matching “${q}”` : ''}`}
        tabsLabel="Quote filters"
        tabs={ADMIN_STATUS_FILTERS.map((f) => ({ key: f.key, label: f.label, count: data.counts[f.key], href: tab(f.key) }))}
        value={status}
        toolbar={
          <>
            <span className="flex min-w-0 max-w-full items-center gap-1">
              <Segmented options={ADMIN_AUDIENCE_FILTERS} value={audience} param="audience" base={BASE} params={params} className="min-w-0" />
              <InfoTip
                label="who the quotes are for"
                className="shrink-0"
                help={{
                  what: 'Whose prices the quotes are at.',
                  points: ['Public builder: quotes at our public prices, including ones staff made for a customer.', 'Contractors: quotes at a contractor’s prices.'],
                }}
              />
            </span>
            <SearchBox base={BASE} params={params} value={q} placeholder="Q-1001, name, email, company, phone…" />
          </>
        }
      >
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
              <Th className="hidden @4xl:table-cell" help="The roof size, what the coating goes over (the old roof, the bare deck, or a hybrid: part of each, with how much is bare deck), the colour, and feet of seams to patch.">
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
      </PageBox>
    </>
  )
}
