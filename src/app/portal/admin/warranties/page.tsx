import React from 'react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { ArrowLeftRight, ChevronDown, ShieldAlert, ShieldCheck, Star } from 'lucide-react'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import {
  CLAIM_STATUSES,
  getClaims,
  getRegistrations,
  getTransfers,
  photosOf,
  REGISTRATION_STATUSES,
  STATUS_FILTERS,
  statusOf,
  TRANSFER_STATUSES,
} from '@/lib/portal/admin/warranty'
import { saveClaim, saveClaimDetails, saveTransfer, saveTransferDetails } from '@/lib/portal/admin/warranty-actions'
import { jobTypeOf } from '@/lib/warranty/classification'
import { dateShort, dateTime, dayKey, num, pct } from '@/lib/portal/admin/format'
import { one, pageNum, pick, type SearchParams } from '@/lib/portal/admin/params'
import { parsePeriod, periodLabel, periodParams } from '@/lib/portal/admin/ranges'
import { RangeControl } from '@/components/portal/admin/RangeControl'
import { Badge, CellLink, Empty, hrefWith, InfoTip, PageHeader, Pagination, SearchBox, Segmented, Table, TBody, Td, Th, THead, Tr } from '@/components/portal/admin/ui'
import { PageBox } from '@/components/portal/admin/PageBox'
import { PagePanel, PanelNote, PanelStat } from '@/components/portal/admin/PagePanel'
import { DetailsForm, ReviewLauncher, StatusNotesForm } from '@/components/portal/admin/warranty-client'

export const metadata: Metadata = { title: 'Warranties' }

const BASE = '/portal/admin/warranties/'
const TABS = [
  { key: 'registrations', label: 'Registrations' },
  { key: 'claims', label: 'Claims' },
  { key: 'transfers', label: 'Transfers' },
] as const
type Tab = (typeof TABS)[number]['key']
const INSTALL_FILTERS = [
  { key: 'all', label: 'Any installer' },
  { key: 'contractor', label: 'Dealer / contractor' },
  { key: 'diy', label: 'DIY' },
] as const

/** The title bar's words and icon for each tab. */
const TAB_TITLE: Record<Tab, string> = { registrations: 'Warranty registrations', claims: 'Warranty claims', transfers: 'Warranty transfers' }
const TAB_ICON: Record<Tab, React.ReactNode> = { registrations: <ShieldCheck />, claims: <ShieldAlert />, transfers: <ArrowLeftRight /> }
const REGISTRATIONS_HELP = {
  what: 'The registrations that match your filters, newest first. Click a name to open one.',
  points: [
    'To review a registration, open it: Approve (the customer gets their certificate by email), Ask for more (they get an email with a link to add it), or Doesn’t qualify with the reason. Or press “Review photos on this page” to go through them one by one.',
    'Job type (RV, Commercial, Non-RV) is worked out from the form, so nobody has to pick it.',
  ],
}
const CLAIMS_HELP = {
  what: 'People who say the product failed and ask us to fix it under the warranty. Click a row to see the details and photos.',
  points: [
    'When you change the status to In review, Resolved or Denied and save, the customer gets a short email about it.',
    'Resolution notes are only for staff. They are never emailed.',
    '“Edit details” fixes their contact details, order number or what failed. It doesn’t email anyone.',
  ],
}
const TRANSFERS_HELP = {
  what: 'New owners who ask for the warranty to be put in their name. Click a row to see the details.',
  points: [
    'Set the status to Processed when the transfer is done, or Denied if not. Then click Save.',
    'Transfer notes start with anything the new owner wrote on the form. Saving doesn’t email anyone.',
  ],
}

type Tone = React.ComponentProps<typeof Badge>['tone']
const REGISTRATION_TONE: Record<string, Tone> = { submitted: 'warn', resubmitted: 'gold', flagged: 'info', approved: 'good', not_approved: 'bad' }
const CLAIM_TONE: Record<string, Tone> = { submitted: 'warn', in_review: 'gold', resolved: 'good', denied: 'bad' }
const TRANSFER_TONE: Record<string, Tone> = { submitted: 'warn', processed: 'good', denied: 'bad' }

const STATUS_HELP =
  'To review: nobody has checked it yet. Needs more info: we asked the customer for more, and are waiting for it. Resubmitted: they sent it, so it’s ready to check again. Approved: it qualifies, and the customer has their certificate. Doesn’t qualify: it doesn’t, and the registration’s staff notes say why.'

/** A link in the right-hand panel's small lines. */
const PANEL_LINK = 'font-medium text-adm-blue-bright underline-offset-2 hover:underline'

function orderLabel(order: string | null) {
  return order ? `Order #${order.replace(/^#/, '')}` : null
}

/** Label/value pairs in two tight columns; empty values are skipped. */
function Facts({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1 text-[12px]">
      {rows
        .filter(([, v]) => v != null && v !== '')
        .map(([k, v]) => (
          <React.Fragment key={k}>
            <dt className="text-adm-muted">{k}</dt>
            <dd className="min-w-0 truncate text-adm-text">{v}</dd>
          </React.Fragment>
        ))}
    </dl>
  )
}

/**
 * One claim or transfer: a single compact line (status, who, what, photos,
 * date) that opens in place to the full record and its forms. The whole line
 * is the toggle.
 */
function CaseRow({
  id,
  selected,
  status,
  statuses,
  tones,
  title,
  sub,
  summary,
  photos,
  at,
  side,
  children,
}: {
  id: string
  selected: boolean
  status: string
  statuses: readonly { key: string; label: string }[]
  tones: Record<string, Tone>
  title: string
  sub: string
  summary: string | null
  photos?: string[]
  at: string
  side: React.ReactNode
  children: React.ReactNode
}) {
  const label = statuses.find((x) => x.key === status)?.label ?? status
  return (
    <details id={`case-${id}`} open={selected} className="group/case scroll-mt-16 border-b border-adm-line-soft last:border-b-0 open:bg-adm-ink/[0.025]">
      <summary className="grid cursor-pointer list-none grid-cols-[5.75rem_minmax(0,1fr)_auto_auto] items-center gap-x-3 px-3 py-2 transition-colors hover:bg-adm-blue-bright/[0.06] @3xl:grid-cols-[5.75rem_minmax(9rem,15rem)_minmax(0,1fr)_4.5rem_4.5rem_auto] [&::-webkit-details-marker]:hidden">
        <span>
          <Badge tone={tones[status] ?? 'neutral'}>{label}</Badge>
        </span>
        <span className="min-w-0">
          <span className="block truncate text-[12.5px] font-semibold text-adm-ink">{title}</span>
          <span className="block truncate text-[11px] text-adm-muted">{sub}</span>
        </span>
        <span className="hidden truncate text-[12px] text-adm-muted @3xl:block">{summary}</span>
        <span className="hidden items-center @3xl:flex">
          {photos?.slice(0, 3).map((src, i) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={src} src={src} alt="" loading="lazy" className={`h-6 w-6 rounded-md object-cover ring-2 ring-adm-bg ${i ? '-ml-2' : ''}`} />
          ))}
          {(photos?.length ?? 0) > 3 && <span className="ml-1 text-[11px] text-adm-muted">+{photos!.length - 3}</span>}
        </span>
        <span className="text-right text-[11.5px] tabular-nums text-adm-muted" title={dateTime(at)}>
          {dateShort(at)}
        </span>
        <ChevronDown aria-hidden="true" className="h-4 w-4 text-adm-faint transition-transform group-open/case:rotate-180" />
      </summary>
      <div className="grid gap-4 px-3 pb-3 pt-1 @3xl:grid-cols-[minmax(0,1fr)_19rem]">
        <div className="min-w-0 space-y-3">{children}</div>
        <div className="space-y-2.5 rounded-lg border border-adm-line bg-adm-input/60 p-3">{side}</div>
      </div>
    </details>
  )
}

/**
 * Warranty forms in one box: registrations (filters and search in the strip under the title bar;
 * the date bar at the top right of the page, as on the other pages), claims and transfers are its
 * tabs. The numbers that sat in tiles on top are in the right-hand panel (PagePanel).
 */
export default async function AdminWarrantiesPage({ searchParams }: { searchParams: SearchParams }) {
  await requirePortalAdmin('warranties')
  const sp = await searchParams
  const tab = pick(sp.tab, TABS, 'registrations')
  const selectedCase = one(sp.case)
  const q = one(sp.q)
  // The list starts on the ones to review. A search looks through every status unless one was
  // picked; otherwise searching for an approved registration finds nothing.
  const defaultStatus = q ? 'all' : 'submitted'
  const status = pick(sp.status, STATUS_FILTERS, defaultStatus)
  const install = pick(sp.install, INSTALL_FILTERS, 'all')
  const page = pageNum(sp.page)
  const today = dayKey(new Date())
  // The registration list starts on Month to date; the ones to review are counted (and linked) over every date.
  const period = parsePeriod(sp, { today })

  const [data, claims, transfers] = await Promise.all([getRegistrations({ status, install, q, page, period }), getClaims(), getTransfers()])
  const s = data.summary
  const dates = periodParams(period, data.window)
  const reviewAll = s.toReviewElsewhere > 0 && (
    <Link href={hrefWith(BASE, {}, { range: 'all' })} className={PANEL_LINK}>
      Show all {num(s.toReview)}
    </Link>
  )
  const openClaims = claims.filter((c) => c.status === 'submitted' || c.status === 'in_review').length
  const openTransfers = transfers.filter((t) => t.status === 'submitted').length
  const params = {
    tab: tab === 'registrations' ? undefined : tab,
    status: status === defaultStatus ? undefined : status,
    install: install === 'all' ? undefined : install,
    q,
    ...dates,
  }
  // Registrations matching the same filters and search on other dates (one still to edit, an older one searched for).
  const allDates = hrefWith(BASE, params, { range: 'all', from: undefined, to: undefined, page: undefined })
  const elsewhere = data.elsewhere > 0 && (
    <>
      {num(data.elsewhere)} more from other dates ·{' '}
      <CellLink href={allDates} className="font-medium">
        Show all
      </CellLink>
    </>
  )
  // The same, on the blue title bar.
  const elsewhereMeta = data.elsewhere > 0 && (
    <>
      {num(data.elsewhere)} more from other dates ·{' '}
      <Link href={allDates} scroll={false} className="font-semibold text-white underline underline-offset-2 hover:text-adm-gold-bright">
        Show all
      </Link>
    </>
  )
  // The tabs keep only the dates; each starts with its own filters.
  const tabHref = (key: Tab) => hrefWith(BASE, dates, { tab: key === 'registrations' ? undefined : key })
  const meta =
    tab === 'claims' ? (
      `${num(claims.length)} ${claims.length === 1 ? 'claim' : 'claims'} · ${num(openClaims)} open`
    ) : tab === 'transfers' ? (
      `${num(transfers.length)} ${transfers.length === 1 ? 'transfer' : 'transfers'} · ${num(openTransfers)} waiting`
    ) : (
      <>
        {num(data.total)} {data.total === 1 ? 'registration' : 'registrations'}
        {data.pages > 1 && ` · page ${page} of ${data.pages}`}
        {elsewhereMeta && <> · {elsewhereMeta}</>}
      </>
    )

  return (
    <>
      <PageHeader
        title="Warranties"
        help={{
          what: 'Warranty forms people send us after a roof job. Here you check them: does each job qualify for the warranty?',
          points: [
            '“Registrations” are warranty sign-ups, from crazyseal.com and the contractor portal, with the customer’s before and after photos, a star rating and a short review. Look at each one’s photos, then Approve it (the customer gets their certificate by email), Ask for more (better photos, the order number…), or mark it Doesn’t qualify and say why.',
            'A registration sent since the review began gets its certificate only once it’s approved. Older ones got theirs when they came in.',
            '“Claims” come from people who say the product failed. They ask us to fix it under the warranty.',
            '“Transfers” come from new owners, for example someone who bought the RV or the building. They ask for the warranty in their name.',
            'The Registrations list starts on Month to date: the forms sent since the 1st of this month. Pick Today, Year to date (from January 1), or Custom for any dates with the date bar at the top right. Claims and Transfers always list every date, so the bar shows only on Registrations.',
            'The numbers in the panel on the right (the Summary button on smaller screens) count every registration, whatever filters or dates you pick, except “Came in”, which counts the dates picked. “Show all” under a number lists those registrations from every date.',
            'The number on the Registrations tab counts the dates picked; Claims and Transfers count every date.',
            'When registrations from other dates match the same filters and search, the list says how many, and “Show all” lists them too.',
          ],
        }}
        actions={tab === 'registrations' ? <RangeControl value={period.key} window={data.window} today={today} min={data.firstDay} base={BASE} params={params} /> : undefined}
      />

      <PagePanel
        title="Warranties"
        help={{
          what: 'The registrations still to review, the ones waiting on the customer, how many were approved or didn’t qualify, ratings, and the claims and transfers still waiting.',
          points: ['“Came in” follows the dates picked. The rest count every registration, whatever the filters, dates or search.', '“Show all” under a number lists those registrations from every date.'],
        }}
      >
        <PanelStat
          hero
          label="Registrations to review"
          value={num(s.toReview)}
          sub={reviewAll ? <>{num(s.toReviewElsewhere)} from other dates · {reviewAll}</> : `of ${num(s.total)} registrations`}
          help="Registrations waiting on us, from every date: To review (nobody has decided yet) and Resubmitted (the customer sent what we asked for). “Show all” lists those from other dates; otherwise the small line shows how many registrations there are in all."
        />
        <PanelStat
          label="Needs more info"
          value={num(s.needsInfo)}
          sub={
            s.needsInfo > 0 ? (
              <Link href={hrefWith(BASE, {}, { status: 'flagged', range: 'all' })} className={PANEL_LINK}>
                Show all
              </Link>
            ) : (
              'waiting on the customer'
            )
          }
          help="Registrations we asked the customer for more (better photos, the order number…), from every date. They come back as Resubmitted once the customer sends it."
        />
        <PanelStat label="Came in" value={num(s.received)} sub={periodLabel(period.key, data.window, today)} help="Registrations sent to us on the dates picked." />
        <PanelStat
          label="Approved · Doesn’t qualify"
          value={`${num(s.approved)} · ${num(s.notQualified)}`}
          sub={`of ${num(s.total)} registrations`}
          help="First, registrations approved for the warranty. Then, the ones marked Doesn’t qualify (their staff notes say why). Both from every date."
        />
        <PanelStat
          label="Average rating"
          value={s.avgRating ? `${s.avgRating.toFixed(1)} / 5` : '—'}
          help="The average of the star ratings customers gave, from 1 to 5. Forms with no rating are left out."
        />
        <PanelStat
          label="Installed by a pro"
          value={pct(s.contractorShare)}
          sub="dealer or contractor"
          help="Out of all registrations, the share where a dealer or contractor did the job. The rest were done by the customer, or the form doesn’t say."
        />
        <PanelStat
          label="Open claims · transfers"
          value={`${num(openClaims)} · ${num(openTransfers)}`}
          sub={`${num(claims.length)} claims · ${num(transfers.length)} transfers`}
          help="First, claims that are Submitted or In review. Then, transfers that are still Submitted. These still need someone to act."
        />
        <PanelNote>All but “Came in” count every registration, whatever the filters and dates.</PanelNote>
      </PagePanel>

      <PageBox
        icon={TAB_ICON[tab]}
        title={TAB_TITLE[tab]}
        help={tab === 'claims' ? CLAIMS_HELP : tab === 'transfers' ? TRANSFERS_HELP : REGISTRATIONS_HELP}
        helpLabel={tab === 'claims' ? 'warranty claims' : tab === 'transfers' ? 'warranty transfers' : 'these registrations'}
        meta={meta}
        tabsLabel="Warranty forms"
        tabs={TABS.map((t) => ({
          key: t.key,
          label: t.label,
          count: t.key === 'claims' ? claims.length : t.key === 'transfers' ? transfers.length : s.received,
          href: tabHref(t.key),
        }))}
        value={tab}
        actions={
          tab === 'registrations' && data.rows.length > 0 ? (
            <span className="flex items-center gap-0.5">
              <ReviewLauncher registrations={data.rows} className="h-9 rounded-lg text-[13px]">
                {/* Shorter on a phone, so the Summary button still fits beside it. */}
                <span className="@xl:hidden">Review photos</span>
                <span className="hidden @xl:inline">Review photos on this page</span>
              </ReviewLauncher>
              <InfoTip
                label="Review photos on this page"
                tone="light"
                help={{
                  what: 'Opens a big photo viewer for the registrations on this page, one at a time.',
                  points: [
                    'Approve (or press A) saves and moves to the next one. It emails the customer their certificate, unless the registration came in before the review began (its certificate went out then).',
                    'Doesn’t qualify (or press D) asks why, then Confirm saves it and moves on. The reason is saved as a staff note on the registration. Nobody is emailed.',
                    '“Ask for more on its page” opens the registration, where you tick what’s missing and send the request.',
                    'Skip moves on without saving.',
                  ],
                }}
              />
            </span>
          ) : undefined
        }
        toolbar={
          tab === 'registrations' ? (
            <>
              <Segmented options={STATUS_FILTERS.map((f) => ({ ...f, count: data.statusCounts[f.key] }))} value={status} param="status" base={BASE} params={params} />
              <Segmented options={INSTALL_FILTERS} value={install} param="install" base={BASE} params={params} />
              <InfoTip
                label="these filters"
                help={{
                  what: 'Pick what to show. At first you see only “To review”. A search looks through every status in the dates picked unless you pick one.',
                  points: [
                    '“To review”: nobody has decided yet. “Needs more info”: we asked the customer for more. “Resubmitted”: they sent it. “Approved”: it qualifies. “Doesn’t qualify”: it doesn’t.',
                    '“DIY” (do it yourself) also shows forms that don’t say who did the job.',
                  ],
                }}
              />
              <SearchBox base={BASE} params={params} value={q} placeholder="Name, email, order #, installer…" />
            </>
          ) : undefined
        }
      >
        {tab === 'registrations' && (
          <>
            {data.rows.length ? (
              <Table>
                <THead>
                  <Th className="hidden @md:table-cell">Registered</Th>
                  <Th>Customer</Th>
                  <Th className="hidden @5xl:table-cell">Order</Th>
                  <Th className="hidden @3xl:table-cell" help="“Pro” means a dealer or contractor did the job; their name is next to it. “DIY” (do it yourself) means the customer did it.">
                    Installed by
                  </Th>
                  <Th className="hidden @6xl:table-cell">Rating</Th>
                  <Th className="hidden @5xl:table-cell" align="right" help="How many photos the customer sent. Edited photos are not counted.">
                    Photos
                  </Th>
                  <Th
                    className="hidden @2xl:table-cell"
                    help="The kind of job, worked out from the form: RV when they picked RV roof; for any other roof, Commercial when they gave a business name and Non-RV when they didn’t. Older registrations keep the type they were given before. A dash means the form doesn’t say."
                  >
                    Job
                  </Th>
                  <Th help={`${STATUS_HELP} Contractors can see this status for their own jobs.`}>Status</Th>
                </THead>
                <TBody>
                  {data.rows.map((r) => (
                    <Tr key={r.id}>
                      <Td muted title={dateTime(r.created_at)} className="hidden @md:table-cell">
                        {dateShort(r.created_at)}
                      </Td>
                      <Td className="max-w-[9rem] @sm:max-w-[12rem] @md:max-w-[10rem] @lg:max-w-[15rem]">
                        <CellLink href={`${BASE}${r.id}/`} className="block truncate">
                          {r.name || r.email}
                        </CellLink>
                        <span className="block truncate text-[11px] text-adm-muted">
                          {/* Narrow boxes hide the Registered column: the date leads this line instead. */}
                          <span className="@md:hidden" title={dateTime(r.created_at)}>
                            {dateShort(r.created_at)} ·{' '}
                          </span>
                          {r.email}
                          {r.source === 'pro_hub' && ' · via Pro Hub'}
                          {r.gf_entry_id ? ' · WordPress import' : ''}
                        </span>
                      </Td>
                      <Td muted className="hidden @5xl:table-cell">
                        {r.order_number ? `#${r.order_number.replace(/^#/, '')}` : '—'}
                      </Td>
                      <Td className="hidden max-w-[12rem] truncate @3xl:table-cell">
                        {r.install_type === 'contractor' ? (
                          <span>
                            <Badge tone="info">Pro</Badge> <span className="text-adm-muted">{r.installer_name ?? ''}</span>
                          </span>
                        ) : r.install_type === 'diy' ? (
                          <span className="text-adm-muted">DIY</span>
                        ) : (
                          <span className="text-adm-faint">—</span>
                        )}
                      </Td>
                      <Td className="hidden @6xl:table-cell">
                        {r.rating ? (
                          <span className="inline-flex items-center gap-0.5 text-adm-gold-text" aria-label={`${r.rating} out of 5`}>
                            <Star className="h-3 w-3 fill-current" />
                            {r.rating}
                          </span>
                        ) : (
                          <span className="text-adm-faint">—</span>
                        )}
                      </Td>
                      <Td align="right" muted className="hidden @5xl:table-cell">
                        {photosOf(r).length || '—'}
                      </Td>
                      <Td className="hidden @2xl:table-cell">
                        {jobTypeOf(r) ? (
                          <Badge tone="neutral" dot={false}>
                            {jobTypeOf(r)}
                          </Badge>
                        ) : (
                          <span className="text-adm-faint">—</span>
                        )}
                      </Td>
                      <Td>
                        <Badge tone={REGISTRATION_TONE[statusOf(r, data.reviewOn)] ?? 'neutral'}>{REGISTRATION_STATUSES.find((x) => x.key === statusOf(r, data.reviewOn))?.label ?? r.status}</Badge>
                      </Td>
                    </Tr>
                  ))}
                </TBody>
              </Table>
            ) : (
              <Empty>
                No registrations match{elsewhere ? ' in these dates' : ''}.{elsewhere && <> {elsewhere}</>}
              </Empty>
            )}
            <Pagination page={page} pages={data.pages} total={data.total} base={BASE} params={params} noun="registrations" />
          </>
        )}

        {tab === 'claims' &&
          (claims.length ? (
            <div>
              {claims.map((c) => {
                const photos = c.photo_urls?.filter(Boolean) ?? []
                return (
                  <CaseRow
                    key={c.id}
                    id={c.id}
                    selected={selectedCase === c.id}
                    status={c.status}
                    statuses={CLAIM_STATUSES}
                    tones={CLAIM_TONE}
                    title={c.name}
                    sub={[c.email, orderLabel(c.order_number)].filter(Boolean).join(' · ')}
                    summary={c.failure_description}
                    photos={photos}
                    at={c.created_at}
                    side={
                      <>
                        <StatusNotesForm
                          action={saveClaim.bind(null, c.id)}
                          status={c.status}
                          statuses={CLAIM_STATUSES}
                          notes={c.resolution_notes}
                          notesName="resolution_notes"
                          notesLabel="Resolution notes"
                          saveHelp="Saves the status and notes. If you changed the status to In review, Resolved or Denied, the customer gets a short email about it. The notes are never sent."
                        />
                        <DetailsForm
                          className="border-t border-adm-line-soft pt-2.5"
                          action={saveClaimDetails.bind(null, c.id)}
                          fields={[
                            { name: 'name', label: 'Name', value: c.name, required: true },
                            { name: 'email', label: 'Email', value: c.email, type: 'email', required: true },
                            { name: 'phone', label: 'Phone', value: c.phone, type: 'tel' },
                            { name: 'order_number', label: 'Order number', value: c.order_number },
                            { name: 'failure_description', label: 'What failed', value: c.failure_description, multiline: true },
                          ]}
                        />
                      </>
                    }
                  >
                    <Facts
                      rows={[
                        ['Email', <a key="e" href={`mailto:${c.email}`} className="text-adm-blue-bright hover:underline">{c.email}</a>],
                        ['Phone', c.phone ? <a key="p" href={`tel:${c.phone}`} className="text-adm-blue-bright hover:underline">{c.phone}</a> : null],
                        ['Order', orderLabel(c.order_number)],
                        ['Submitted', dateTime(c.created_at)],
                      ]}
                    />
                    {c.failure_description && (
                      <div>
                        <p className="mb-1 text-[11px] font-medium text-adm-muted">What failed</p>
                        <p className="whitespace-pre-line text-[12.5px] leading-relaxed text-adm-text">{c.failure_description}</p>
                      </div>
                    )}
                    {photos.length > 0 && (
                      <div>
                        <p className="mb-1.5 text-[11px] font-medium text-adm-muted">Photos · {photos.length}</p>
                        <div className="flex flex-wrap gap-2">
                          {photos.map((src) => (
                            <a
                              key={src}
                              href={src}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="group/ph block h-24 w-24 overflow-hidden rounded-lg ring-1 ring-inset ring-adm-line transition hover:ring-adm-blue-bright"
                            >
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img src={src} alt="" loading="lazy" className="h-full w-full object-cover transition duration-300 group-hover/ph:scale-105" />
                            </a>
                          ))}
                        </div>
                      </div>
                    )}
                  </CaseRow>
                )
              })}
            </div>
          ) : (
            <Empty>No claims yet.</Empty>
          ))}

        {tab === 'transfers' &&
          (transfers.length ? (
            <div>
              {transfers.map((t) => (
                <CaseRow
                  key={t.id}
                  id={t.id}
                  selected={selectedCase === t.id}
                  status={t.status}
                  statuses={TRANSFER_STATUSES}
                  tones={TRANSFER_TONE}
                  title={t.new_owner_name}
                  sub={[t.new_owner_email, orderLabel(t.order_number)].filter(Boolean).join(' · ')}
                  summary={t.original_owner_email ? `From ${t.original_owner_email}` : 'Original owner not given'}
                  at={t.created_at}
                  side={
                    <>
                      <StatusNotesForm
                        action={saveTransfer.bind(null, t.id)}
                        status={t.status}
                        statuses={TRANSFER_STATUSES}
                        notes={t.transfer_notes}
                        notesName="transfer_notes"
                        notesLabel="Transfer notes"
                        saveHelp="Saves the status and notes. No email is sent."
                      />
                      <DetailsForm
                        className="border-t border-adm-line-soft pt-2.5"
                        action={saveTransferDetails.bind(null, t.id)}
                        fields={[
                          { name: 'new_owner_name', label: 'New owner name', value: t.new_owner_name, required: true },
                          { name: 'new_owner_email', label: 'New owner email', value: t.new_owner_email, type: 'email', required: true },
                          { name: 'new_owner_phone', label: 'New owner phone', value: t.new_owner_phone, type: 'tel' },
                          { name: 'original_owner_email', label: 'Original owner email', value: t.original_owner_email, type: 'email' },
                          { name: 'order_number', label: 'Order number', value: t.order_number },
                        ]}
                      />
                    </>
                  }
                >
                  <Facts
                    rows={[
                      ['New owner', t.new_owner_name],
                      ['Email', <a key="e" href={`mailto:${t.new_owner_email}`} className="text-adm-blue-bright hover:underline">{t.new_owner_email}</a>],
                      ['Phone', t.new_owner_phone ? <a key="p" href={`tel:${t.new_owner_phone}`} className="text-adm-blue-bright hover:underline">{t.new_owner_phone}</a> : null],
                      ['Original owner', t.original_owner_email],
                      ['Order', orderLabel(t.order_number)],
                      ['Submitted', dateTime(t.created_at)],
                    ]}
                  />
                </CaseRow>
              ))}
            </div>
          ) : (
            <Empty>No transfers yet.</Empty>
          ))}
      </PageBox>
    </>
  )
}
