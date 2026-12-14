import type { Metadata } from 'next'
import Link from 'next/link'
import { Images, Plus } from 'lucide-react'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { getAllProjects } from '@/lib/portal/admin/projects'
import { setProjectPublished } from '@/lib/portal/admin/project-actions'
import { categoryLabel, PROJECT_CATEGORIES } from '@/lib/projects'
import { dateShort, num } from '@/lib/portal/admin/format'
import { one, type SearchParams } from '@/lib/portal/admin/params'
import { Badge, CellLink, Empty, hrefWith, PageHeader, SearchBox, Segmented, Table, TBody, Td, Th, THead, Tr } from '@/components/portal/admin/ui'
import { PageBox } from '@/components/portal/admin/PageBox'
import { PagePanel, PanelGrid, PanelStat } from '@/components/portal/admin/PagePanel'
import { ActionButton } from '@/components/portal/admin/controls'
import { BUTTON } from '@/components/portal/admin/styles'

export const metadata: Metadata = { title: 'Projects' }

const BASE = '/portal/admin/projects/'
const CATEGORY_FILTERS = [{ key: 'all', label: 'All' }, ...PROJECT_CATEGORIES.map((c) => ({ key: c.slug, label: c.label }))]
const VISIBILITY = [
  { key: 'all', label: 'Any' },
  { key: 'published', label: 'Published' },
  { key: 'hidden', label: 'Hidden' },
] as const

export default async function AdminProjectsPage({ searchParams }: { searchParams: SearchParams }) {
  await requirePortalAdmin('projects')
  const sp = await searchParams
  const category = CATEGORY_FILTERS.some((c) => c.key === one(sp.category)) ? one(sp.category)! : 'all'
  const visibility = VISIBILITY.some((v) => v.key === one(sp.show)) ? one(sp.show)! : 'all'
  const q = one(sp.q)?.toLowerCase()
  const all = await getAllProjects()
  const searched = q ? all.filter((p) => [p.title, p.location, p.project_type, p.products_used, String(p.project_number ?? '')].some((v) => v?.toLowerCase().includes(q))) : all
  const byCategory = (c: string) => (p: (typeof all)[number]) => c === 'all' || p.category === c
  const byVisibility = (v: string) => (p: (typeof all)[number]) => v === 'all' || (v === 'published' ? p.published : !p.published)
  const rows = searched.filter(byCategory(category)).filter(byVisibility(visibility))
  const params = { category: category === 'all' ? undefined : category, show: visibility === 'all' ? undefined : visibility, q: one(sp.q) }
  const latest = all.reduce<string | null>((m, p) => (!m || p.created_at > m ? p.created_at : m), null)

  const published = all.filter((p) => p.published).length
  const show = (v: string) => hrefWith(BASE, params, { show: v === 'all' ? undefined : v })
  const categoryName = CATEGORY_FILTERS.find((c) => c.key === category)?.label

  return (
    <>
      <PageHeader
        title="Projects"
        help={{
          what: 'Stories of finished jobs, with photos, for the Projects page on our website (crazyseal.com/projects). Click a title to change one.',
          points: [
            '“Published” projects show on the website. “Hidden” ones don’t, but we keep them here.',
            'Published projects can also show on product pages on our website.',
            'Changes show on the website a few seconds after you save.',
            '“New project” starts a new story.',
          ],
        }}
        actions={
          <Link href={`${BASE}new/`} className={BUTTON.gold}>
            <Plus className="h-3.5 w-3.5" /> New project
          </Link>
        }
      />

      <PagePanel
        title="Projects"
        help={{
          what: 'How many projects are on our website and how many are hidden, at a glance.',
          points: ['Press Published or Hidden to list only those projects.', 'These count every project. They don’t change with the tabs or the search.'],
        }}
      >
        <PanelStat
          hero
          label="Published"
          value={num(published)}
          sub={`of ${num(all.length)} projects`}
          href={show('published')}
          active={visibility === 'published'}
          help="Projects people can see on our website now. The small line counts all projects, hidden ones too."
        />
        <PanelGrid>
          <PanelStat
            compact
            label="Hidden"
            value={num(all.length - published)}
            href={show('hidden')}
            active={visibility === 'hidden'}
            help="Projects we keep here but don’t show on the website."
          />
          <PanelStat compact label="Latest added" value={dateShort(latest)} help="The day the newest project was added here." />
        </PanelGrid>
        <PanelStat label="Most common category" value={categoryLabel(mostCommon(all.map((p) => p.category)))} help="The category with the most projects. Hidden projects count too." />
      </PagePanel>

      <PageBox
        icon={<Images />}
        title={category === 'all' ? 'Every project' : `${categoryName} projects`}
        help={{
          what: 'Which projects the list shows, by category. The number on each tab counts its projects.',
          points: ['The numbers follow the Any / Published / Hidden choice and the search.'],
        }}
        helpLabel="these projects"
        meta={`${num(rows.length)} ${rows.length === 1 ? 'project' : 'projects'}${visibility === 'all' ? '' : ` · ${visibility}`}${one(sp.q) ? ` matching “${one(sp.q)}”` : ''}`}
        tabsLabel="Project categories"
        tabs={CATEGORY_FILTERS.map((c) => ({
          key: c.key,
          label: c.label,
          count: searched.filter(byCategory(c.key)).filter(byVisibility(visibility)).length,
          href: hrefWith(BASE, params, { category: c.key === 'all' ? undefined : c.key }),
        }))}
        value={category}
        toolbar={
          <>
            <Segmented options={VISIBILITY} value={visibility} param="show" base={BASE} params={params} />
            <SearchBox base={BASE} params={params} value={one(sp.q)} placeholder="Title, number, location, product…" />
          </>
        }
      >
        {rows.length ? (
          <Table>
            <THead>
              <Th>Project</Th>
              <Th className="hidden @2xl:table-cell">Category</Th>
              <Th className="hidden @5xl:table-cell">Location</Th>
              <Th className="hidden @6xl:table-cell" align="right">Photos</Th>
              <Th className="hidden @xl:table-cell" help="“Published” means it’s on our website. Click the badge to open its page.">
                On the site
              </Th>
              <Th align="right" help="“Publish” puts it on the website. “Hide” takes it off but keeps it here. It changes at once, and you can switch it back any time.">
                Show / hide
              </Th>
            </THead>
            <TBody>
              {rows.map((p) => (
                <Tr key={p.id}>
                  <Td className="max-w-[11rem] @sm:max-w-[14rem] @xl:max-w-[20rem] @3xl:max-w-[24rem]">
                    <span className="flex items-center gap-2.5">
                      <span className="hidden h-9 w-12 shrink-0 overflow-hidden rounded border border-adm-line bg-adm-head @sm:block">
                        {p.cover_photo && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={p.cover_photo} alt="" loading="lazy" className="h-full w-full object-cover" />
                        )}
                      </span>
                      <span className="min-w-0">
                        <CellLink href={`${BASE}${p.id}/`} className="block truncate">
                          {p.title}
                        </CellLink>
                        <span className="block truncate text-[11px] text-adm-muted">
                          #{p.project_number ?? '—'} · {p.project_type || 'No type'}
                        </span>
                      </span>
                    </span>
                  </Td>
                  <Td muted className="hidden @2xl:table-cell">
                    {categoryLabel(p.category)}
                  </Td>
                  <Td muted className="hidden max-w-[12rem] truncate @5xl:table-cell">
                    {p.location || '—'}
                  </Td>
                  <Td align="right" muted className="hidden @6xl:table-cell">
                    {p.photo_urls?.length ?? 0}
                  </Td>
                  <Td className="hidden @xl:table-cell">
                    {p.published ? (
                      <a href={`/project/${p.slug}/`} target="_blank" rel="noopener noreferrer" className="hover:underline">
                        <Badge tone="good">Published</Badge>
                      </a>
                    ) : (
                      <Badge tone="neutral">Hidden</Badge>
                    )}
                  </Td>
                  <Td align="right">
                    <ActionButton action={setProjectPublished.bind(null, p.id, !p.published)} className="h-7 px-2">
                      {p.published ? 'Hide' : 'Publish'}
                    </ActionButton>
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        ) : (
          <Empty>No projects match.</Empty>
        )}
      </PageBox>
    </>
  )
}

function mostCommon(values: (string | null)[]): string | null {
  const counts = new Map<string, number>()
  for (const v of values) if (v) counts.set(v, (counts.get(v) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
}
