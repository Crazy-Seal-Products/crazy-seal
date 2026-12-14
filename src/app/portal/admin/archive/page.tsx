import type { Metadata } from 'next'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { Archive, Paperclip } from 'lucide-react'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { entryEmail, entryName, entrySummary, formTitle, getArchiveEntries, getArchiveOverview } from '@/lib/portal/admin/archive'
import { isWarrantyRegistrationForm } from '@/lib/warranty/legacy'
import { dateLong, dateShort, dateTime, num } from '@/lib/portal/admin/format'
import { one, pageNum, type SearchParams } from '@/lib/portal/admin/params'
import { Badge, CellLink, Empty, hrefWith, PageHeader, Pagination, SearchBox, Table, TBody, Td, Th, THead, Tr } from '@/components/portal/admin/ui'
import { PageBox } from '@/components/portal/admin/PageBox'
import { PagePanel, PanelGrid, PanelNote, PanelStat } from '@/components/portal/admin/PagePanel'
import { FormPicker } from '@/components/portal/admin/archive/FormPicker'

export const metadata: Metadata = { title: 'Form archive' }

const BASE = '/portal/admin/archive/'
const LINK = 'text-adm-blue-bright hover:underline'

function year(iso: string | null) {
  return iso ? dateLong(iso).slice(-4) : '—'
}

export default async function AdminArchivePage({ searchParams }: { searchParams: SearchParams }) {
  await requirePortalAdmin('archive')
  const sp = await searchParams
  const overview = await getArchiveOverview()
  const formParam = Number(one(sp.form))
  const form = overview.forms.find((f) => f.id === formParam) ?? null
  const q = one(sp.q)
  const page = pageNum(sp.page)
  const data = await getArchiveEntries({ form: form?.id ?? null, q, page })
  const params = { form: form ? String(form.id) : undefined, q }
  if (page > data.pages) redirect(hrefWith(BASE, params, { page: data.pages > 1 ? String(data.pages) : undefined }))

  return (
    <>
      <PageHeader
        title="Form archive"
        help={{
          what: 'Forms people sent on our old website, before this one. We keep them so you can look them up. New forms go to Leads and Warranties instead.',
          points: [
            'These are Gravity Forms entries from the old WordPress website, kept for reference.',
            'Pick one kind of form in the menu, or search by name, email, phone or order number.',
            'Click a name to see everything they wrote and any files they sent.',
            'Gold tags are warranty sign-ups. You can send their confirmation email again.',
            'The counts are in the panel on the right (the Summary button on smaller screens).',
          ],
        }}
      />

      <PagePanel
        title="Form archive"
        help={{
          what: 'How many forms the archive holds, and when they were sent.',
          points: ['These numbers count the whole archive. The menu and the search box don’t change them.', 'Press Archived entries to list every form again.'],
        }}
      >
        <PanelStat
          hero
          label="Archived entries"
          value={num(overview.total)}
          sub={`From ${num(overview.forms.length)} forms`}
          href={BASE}
          active={!form && !q}
          help="Every form saved from the old website, of every kind. The small line counts how many different forms there were."
        />
        <PanelGrid>
          <PanelStat
            compact
            label="Warranty"
            value={num(overview.warranty)}
            sub="Can resend confirmations"
            help="How many of the saved forms were warranty sign-ups. For these you can send the confirmation email again."
          />
          <PanelStat
            compact
            label="Other forms"
            value={num(overview.total - overview.warranty)}
            sub="Contact, quotes, dealers, VIP…"
            help="All the other saved forms, like contact forms, quote requests and dealer sign-ups."
          />
        </PanelGrid>
        <PanelStat
          label="Submitted"
          value={`${year(overview.oldest)}–${year(overview.newest)}`}
          sub={overview.newest ? `Last on ${dateLong(overview.newest)}` : undefined}
          help="The years of the first and the last saved form."
        />
        <PanelNote>
          New submissions are under{' '}
          <Link href="/portal/admin/leads/" className={LINK}>
            Leads
          </Link>{' '}
          and{' '}
          <Link href="/portal/admin/warranties/" className={LINK}>
            Warranties
          </Link>
          .
        </PanelNote>
      </PagePanel>

      <PageBox
        icon={<Archive />}
        title={form ? form.title : 'All forms'}
        meta={`${num(data.total)} ${data.total === 1 ? 'entry' : 'entries'}${q ? ` matching “${q}”` : ''}`}
        helpLabel="these entries"
        help={{
          what: 'The saved forms that match the menu and the search, newest first.',
          points: ['Click a name to open the whole form.', 'A paperclip counts the files someone sent with it.'],
        }}
        toolbar={
          <>
            <FormPicker forms={overview.forms} value={form?.id ?? null} total={overview.total} base={BASE} params={params} />
            <SearchBox base={BASE} params={params} value={q} placeholder="Name, email, phone, order #, entry #, note…" />
          </>
        }
      >
        {data.rows.length ? (
          <Table className="table-fixed">
            <THead>
              <Th className="w-[5.5rem]">Submitted</Th>
              <Th>Entry</Th>
              <Th className="hidden w-[11rem] @xl:table-cell">Form</Th>
              <Th className="hidden @4xl:table-cell">Details</Th>
              <Th className="hidden w-[4.5rem] @2xl:table-cell" align="right">
                Files
              </Th>
              <Th className="hidden w-[5.5rem] @3xl:table-cell" align="right">
                Entry #
              </Th>
            </THead>
            <TBody>
              {data.rows.map((r) => {
                const email = entryEmail(r)
                const files = r.file_urls?.length ?? 0
                return (
                  <Tr key={r.id}>
                    <Td muted title={r.submitted_at ? dateTime(r.submitted_at) : undefined}>
                      {dateShort(r.submitted_at)}
                    </Td>
                    <Td>
                      <CellLink href={`${BASE}${r.id}/`} className="block truncate">
                        {entryName(r)}
                      </CellLink>
                      <span className="block truncate text-[11px] text-adm-muted">
                        {email ?? 'No email'}
                        <span className="@xl:hidden"> · {formTitle(r)}</span>
                      </span>
                    </Td>
                    <Td className="hidden truncate @xl:table-cell">
                      <Badge tone={isWarrantyRegistrationForm(r.gf_form_id) ? 'gold' : 'neutral'} dot={false}>
                        {formTitle(r)}
                      </Badge>
                    </Td>
                    <Td muted className="hidden truncate @4xl:table-cell" title={entrySummary(r) || undefined}>
                      {entrySummary(r) || '—'}
                    </Td>
                    <Td align="right" muted className="hidden @2xl:table-cell">
                      {files ? (
                        <span className="inline-flex items-center gap-1">
                          <Paperclip className="h-3 w-3" />
                          {files}
                        </span>
                      ) : (
                        <span className="text-adm-faint">—</span>
                      )}
                    </Td>
                    <Td align="right" muted className="hidden @3xl:table-cell">
                      #{r.gf_entry_id}
                    </Td>
                  </Tr>
                )
              })}
            </TBody>
          </Table>
        ) : (
          <Empty>
            {overview.total === 0 ? (
              <>
                The archive is empty. Run <code className="rounded bg-adm-ink/[0.06] px-1 text-adm-soft">scripts/import-legacy-gf.mjs</code> to import Gravity Forms exports.
              </>
            ) : (
              'No entries match.'
            )}
          </Empty>
        )}
        <Pagination page={page} pages={data.pages} total={data.total} base={BASE} params={params} noun={data.total === 1 ? 'entry' : 'entries'} />
      </PageBox>
    </>
  )
}
