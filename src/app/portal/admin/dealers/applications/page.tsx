import type { Metadata } from 'next'
import Link from 'next/link'
import { ArrowRight, Handshake } from 'lucide-react'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { getApplications } from '@/lib/portal/admin/dealers'
import { dateShort, dayKey, num } from '@/lib/portal/admin/format'
import { type SearchParams } from '@/lib/portal/admin/params'
import { datesLabel, parsePeriod, periodLabel } from '@/lib/portal/admin/ranges'
import { RangeControl } from '@/components/portal/admin/RangeControl'
import { applicationStatusOptions, leadStatus } from '@/lib/portal/admin/leads'
import { setLeadStatus } from '@/lib/portal/admin/lead-actions'
import { CellLink, Empty, PageHeader, Table, TBody, Td, Th, THead, Tr } from '@/components/portal/admin/ui'
import { BOX_BUTTON, PageBox } from '@/components/portal/admin/PageBox'
import { PagePanel, PanelBreakdown, PanelGrid, PanelStat } from '@/components/portal/admin/PagePanel'
import { StatusSelect } from '@/components/portal/admin/controls'

export const metadata: Metadata = { title: 'Dealer applications' }

const BASE = '/portal/admin/dealers/applications/'

export default async function AdminApplicationsPage({ searchParams }: { searchParams: SearchParams }) {
  await requirePortalAdmin('applications')
  const sp = await searchParams
  const today = dayKey(new Date())
  // The dates set the "received" count. The list always shows every form, so none waiting is ever hidden.
  const period = parsePeriod(sp, { today })
  const { rows, summary, types, window: w, firstDay } = await getApplications(period)
  const rangeLabel = periodLabel(period.key, w, today)
  const rangeFull = period.key === 'custom' ? rangeLabel : `${rangeLabel}, ${datesLabel(w.from, w.to, today)}`

  return (
    <>
      <PageHeader
        title="Dealer applications"
        help={{
          what: '“Become a dealer” forms sent from our website (crazyseal.com). Each one is a business asking to sell or install Crazy Seal.',
          points: [
            'Click a name to open the whole form and their contact details.',
            'Set the Status as you work on each one. It saves right away.',
            'The number next to Applications in the menu counts the ones still marked New.',
            'They also appear under Leads, with the rest of the website’s inquiries.',
          ],
        }}
        actions={
          <RangeControl
            value={period.key}
            window={w}
            today={today}
            min={firstDay}
            base={BASE}
            params={{}}
            help={{
              what: 'Pick the dates for how many forms came in, in the panel on the right.',
              points: [
                'Month to date: from the 1st of this month to today. Today and Year to date work the same way.',
                'Custom: any dates you like. Pick them on the calendar, or type them, then press Apply.',
                'The list always shows every form, so none waiting for review is ever hidden.',
              ],
            }}
          />
        }
      />

      <PagePanel
        title="Applications"
        help={{
          what: 'How many “Become a dealer” forms we have, how many still need a look, and what kinds of business sent them.',
          points: ['“Received” follows the dates picked at the top. The others count every form in the list.'],
        }}
      >
        <PanelStat
          hero
          label="Waiting for review"
          value={num(summary.open)}
          sub="Status: new"
          help="Forms still marked New, so nobody has changed their status yet."
        />
        <PanelGrid>
          <PanelStat compact label="Applications" value={num(summary.total)} help="All the “Become a dealer” forms in the list below." />
          <PanelStat compact label={`Received · ${rangeLabel}`} value={num(summary.inRange)} help={`Forms we received in the dates picked at the top (${rangeFull}).`} />
        </PanelGrid>
        <PanelBreakdown
          title="By business type"
          help="The kind of business picked on the form, most often first. The top one is the most common type."
          rows={types.slice(0, 8).map((t) => ({ label: t.label, value: t.count }))}
          empty="No applications yet."
        />
      </PagePanel>

      <PageBox
        icon={<Handshake />}
        title="Applications"
        help={{
          what: 'Every “Become a dealer” form, newest first.',
          points: ['Click a name to open the whole form under Leads.', 'A change to the Status saves right away.'],
        }}
        helpLabel="these applications"
        meta={`${num(rows.length)} ${rows.length === 1 ? 'application' : 'applications'} · newest first`}
        actions={
          <Link href="/portal/admin/leads/?view=list&owner=all&type=business&range=all" className={BOX_BUTTON}>
            In Leads <ArrowRight className="size-3.5" />
          </Link>
        }
      >
        {rows.length ? (
          <Table>
            <THead>
              <Th>Applicant</Th>
              <Th className="hidden @2xl:table-cell">Business type</Th>
              <Th className="hidden @3xl:table-cell">Location</Th>
              <Th
                className="hidden @4xl:table-cell"
                help="How they said they heard about us. If they didn’t say, the website or ad that first brought them to us, when we know it."
              >
                Heard via
              </Th>
              <Th className="hidden @6xl:table-cell">Message</Th>
              <Th help="Where you are with this business: New, Contacted, Qualified (a good fit), Closed or Spam. A change saves right away.">Status</Th>
              <Th className="hidden @md:table-cell">Received</Th>
            </THead>
            <TBody>
              {rows.map((r) => (
                <Tr key={r.id}>
                  <Td className="max-w-[9rem] @sm:max-w-[12rem] @lg:max-w-[15rem]">
                    <CellLink href={`/portal/admin/leads/${r.id}/`} className="block truncate">{r.business_name || r.name || 'Unnamed'}</CellLink>
                    <span className="block truncate text-[11px] text-adm-muted">
                      {/* Narrow panels hide the Received column: the date leads this line instead. */}
                      <span className="@md:hidden">{dateShort(r.created_at)} · </span>
                      {[r.business_name ? r.name : null, r.email, r.phone].filter(Boolean).join(' · ')}
                    </span>
                  </Td>
                  <Td muted className="hidden @2xl:table-cell">
                    {r.business_type ?? '—'}
                  </Td>
                  <Td muted className="hidden @3xl:table-cell">
                    {r.location ?? '—'}
                  </Td>
                  <Td muted className="hidden @4xl:table-cell">
                    {r.how_heard ?? r.first_utm_source ?? '—'}
                  </Td>
                  <Td muted className="hidden max-w-[18rem] truncate @6xl:table-cell" title={r.message ?? undefined}>
                    {r.message ?? '—'}
                  </Td>
                  <Td>
                    <StatusSelect value={leadStatus(r)} options={applicationStatusOptions(leadStatus(r))} action={setLeadStatus.bind(null, r.id)} label={`Status for ${r.business_name || r.name || 'applicant'}`} />
                  </Td>
                  <Td muted className="hidden @md:table-cell">
                    {dateShort(r.created_at)}
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        ) : (
          <Empty>No applications yet.</Empty>
        )}
      </PageBox>
    </>
  )
}
