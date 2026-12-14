import type { Metadata } from 'next'
import Link from 'next/link'
import { ArrowUpRight, Clapperboard, GraduationCap, ListOrdered, Settings2 } from 'lucide-react'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { getAcceleratorAdmin } from '@/lib/portal/admin/accelerator'
import { toPortalModule } from '@/lib/portal/accelerator'
import { moduleMinutes } from '@/lib/portal/modules'
import { ago, num } from '@/lib/portal/admin/format'
import { Badge, PageHeader } from '@/components/portal/admin/ui'
import { PageBox } from '@/components/portal/admin/PageBox'
import { PagePanel, PanelGrid, PanelStat } from '@/components/portal/admin/PagePanel'
import { BUTTON } from '@/components/portal/admin/styles'
import { AddModuleButton } from '@/components/portal/admin/accelerator/AddModuleButton'
import { ModuleRowControls } from '@/components/portal/admin/accelerator/ModuleRowControls'
import { ProgramForm } from '@/components/portal/admin/accelerator/ProgramForm'
import { MODULE_ICON_META } from '@/components/portal/admin/accelerator/icons'
import { IntroVideoForm } from '@/components/portal/admin/onboarding/IntroVideoForm'
import { getOnboardingContent } from '@/lib/onboarding/content'

export const metadata: Metadata = { title: 'Training' }

const BASE = '/portal/admin/dealers/accelerator/'

export default async function AdminAcceleratorPage() {
  await requirePortalAdmin('accelerator')
  const [{ program, modules }, onboarding] = await Promise.all([getAcceleratorAdmin(), getOnboardingContent()])

  let number = 0
  const rows = modules.map((row) => {
    const mod = toPortalModule(row, row.is_published ? ++number : 0)
    return { row, mod, minutes: moduleMinutes(mod) }
  })
  const live = rows.filter((r) => r.row.is_published)
  const drafts = rows.length - live.length
  const lessons = live.reduce((n, r) => n + r.mod.lessons.length, 0)
  const videos = live.reduce((n, r) => n + r.mod.lessons.filter((l) => l.kind === 'video').length, 0)
  const minutes = live.reduce((n, r) => n + r.minutes, 0)
  const lastEdit = [...modules.map((m) => ({ at: m.updated_at, by: m.updated_by })), { at: program.updated_at, by: program.updated_by }]
    .filter((e) => e.at)
    .sort((a, b) => b.at!.localeCompare(a.at!))[0]

  return (
    <>
      <PageHeader
        title="Training"
        help={{
          what: 'The training course contractors take under Training in their portal. You change its lessons here.',
          points: [
            'A module is a group of lessons on one topic, like marketing.',
            'Drafts are hidden from contractors. Publish a module to show it.',
            'Changes show in the portal as soon as you save.',
            'Contractors’ progress is saved for each lesson, so editing a lesson keeps their progress.',
          ],
        }}
        actions={
          <>
            <a href="/business-accelerator-program/" target="_blank" rel="noopener noreferrer" className={BUTTON.default}>
              Public program page <ArrowUpRight className="h-3.5 w-3.5 opacity-70" />
            </a>
            <AddModuleButton />
          </>
        }
      />

      <PagePanel
        title="Training"
        help={{
          what: 'The training course at a glance: what contractors can see now, how long it takes, and the last change.',
          points: ['Lessons and time count only published modules.'],
        }}
      >
        <PanelStat
          hero
          label="Published modules"
          value={num(live.length)}
          sub={drafts ? `Plus ${drafts} draft${drafts === 1 ? '' : 's'}` : 'No drafts'}
          help="Modules contractors can see now. Drafts are hidden until you publish them."
        />
        <PanelGrid>
          <PanelStat compact label="Lessons" value={num(lessons)} sub={`${num(videos)} videos`} help="Lessons in the published modules. Below: how many of them are videos." />
          <PanelStat
            compact
            label="Total time"
            value={`${(minutes / 60).toFixed(1)} hrs`}
            sub="Every lesson, start to finish"
            help="The minutes set on each lesson in the published modules, added up. It’s our estimate, not time anyone really spent."
          />
        </PanelGrid>
        <PanelStat label="Last edit" value={lastEdit ? ago(lastEdit.at) : '—'} sub={lastEdit?.by ?? undefined} help="When someone last saved a change to the training, and who." />
      </PagePanel>

      <PageBox
        icon={<GraduationCap />}
        tabsLabel="Training parts"
        views={[
          {
            id: 'modules',
            label: 'Modules',
            icon: <ListOrdered />,
            count: rows.length,
            meta: 'In the order contractors take them',
            help: {
              what: 'Every module, in the order contractors take them. Click a title or Edit to change its lessons.',
              points: [
                '“Live” modules show in the portal. “Draft” ones are hidden. Click the switch to change it.',
                'Use the arrows to change the order. At least one module must stay live.',
              ],
            },
            content: (
              <ol className="divide-y divide-adm-line-soft">
                {rows.map(({ row, mod, minutes }, i) => {
                  const Icon = MODULE_ICON_META[mod.icon].icon
                  const href = `${BASE}${row.slug}/`
                  return (
                    // On phones the switch, arrows and Edit wrap under the title instead of squeezing it.
                    <li key={row.id} data-row="" className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2.5 @lg:px-6">
                      <span
                        className={
                          row.is_published
                            ? 'grid h-7 w-7 shrink-0 place-items-center rounded-full bg-adm-gold/15 text-[12px] font-bold text-adm-gold-text ring-1 ring-inset ring-adm-gold/40'
                            : 'grid h-7 w-7 shrink-0 place-items-center rounded-full bg-adm-ink/[0.05] text-adm-muted ring-1 ring-inset ring-adm-ink/15'
                        }
                        title={row.is_published ? `Module ${mod.number}` : 'Draft'}
                      >
                        {row.is_published ? mod.number : <Icon className="h-3.5 w-3.5" />}
                      </span>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={mod.thumbnail} alt="" className="hidden h-11 w-[72px] shrink-0 rounded-md object-cover ring-1 ring-adm-line sm:block" />
                      <div className="min-w-0 flex-1 basis-40">
                        <Link href={href} data-row-link="" className="flex items-center gap-2 text-[13px] font-semibold text-adm-ink hover:underline">
                          <span className="truncate">{row.title}</span>
                          {!row.is_published && <Badge tone="warn">Draft</Badge>}
                        </Link>
                        <p className="truncate text-[11.5px] text-adm-muted">
                          {row.eyebrow} · {mod.lessons.length} lesson{mod.lessons.length === 1 ? '' : 's'} · {minutes} min
                          <span className="hidden @2xl:inline">
                            {' · '}edited {ago(row.updated_at)}
                            {row.updated_by && ` by ${row.updated_by}`}
                          </span>
                        </p>
                      </div>
                      <div className="ml-auto flex shrink-0 items-center gap-3">
                        <ModuleRowControls slug={row.slug} published={row.is_published} first={i === 0} last={i === rows.length - 1} />
                        <Link href={href} className={BUTTON.default}>
                          Edit
                        </Link>
                      </div>
                    </li>
                  )
                })}
              </ol>
            ),
          },
          {
            id: 'program',
            label: 'Program details',
            icon: <Settings2 />,
            meta: 'Top of the portal’s Training page',
            help: 'The name, headline and short intro that contractors see at the top of the Training page in their portal.',
            content: (
              <div className="max-w-2xl @lg:px-3">
                <ProgramForm initial={{ name: program.name, title: program.title, description: program.description }} />
                {program.updated_at && (
                  <p className="border-t border-adm-line px-3 py-2 text-[11px] text-adm-faint">
                    Saved {ago(program.updated_at)}
                    {program.updated_by && ` by ${program.updated_by}`}
                  </p>
                )}
              </div>
            ),
          },
          {
            id: 'welcome',
            label: 'Welcome video',
            icon: <Clapperboard />,
            meta: onboarding.video ? 'Live in the portal' : 'Contractors see “coming soon”',
            help: {
              what: 'The “Welcome to the Crazy Seal dealer portal” video. Everyone on a contractor’s team watches at least half of it, once, on a welcome page before their portal opens.',
              points: [
                'Upload the video file (MP4 or WebM), then press Save. It shows at once. YouTube and Vimeo links can’t be used: the portal counts how much of it each person played.',
                'Skipping ahead doesn’t count. If someone’s phone can’t play it, they can carry on and watch it later.',
                'Watching half of it also finishes the first getting-started step for their company. It’s at the top of Training too.',
                'Until there’s a video, contractors see “Intro video coming soon” with Crazy Curtis, get no welcome page, and watching it isn’t one of their steps.',
                'Staff in View as can open the welcome page; nothing they watch counts.',
              ],
            },
            content: (
              <div className="max-w-xl @lg:px-3">
                <IntroVideoForm initial={onboarding.video} available={onboarding.available} />
                {onboarding.video?.updatedAt && (
                  <p className="border-t border-adm-line px-3 py-2 text-[11px] text-adm-faint">
                    Saved {ago(onboarding.video.updatedAt)}
                    {onboarding.video.updatedBy && ` by ${onboarding.video.updatedBy}`}
                  </p>
                )}
              </div>
            ),
          },
        ]}
      />
    </>
  )
}
