import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { listJobs, type JobStatus } from '@/lib/ops/jobs'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { ago, dateTime, num } from '@/lib/portal/admin/format'
import { TOP_ROLE } from '@/lib/portal/admin/sections'
import { cronMode } from '@/lib/security/cron-auth'
import { CalendarClock } from 'lucide-react'
import { RunJobButton } from '@/components/portal/admin/RunJobButton'
import { Badge, Empty, InfoTip, PageHeader, Table, TBody, Td, Th, THead, Tr } from '@/components/portal/admin/ui'
import { BoxSection, PageBox } from '@/components/portal/admin/PageBox'
import { PagePanel, PanelGrid, PanelNote, PanelStat } from '@/components/portal/admin/PagePanel'

export const metadata: Metadata = { title: 'Scheduled jobs' }
export const dynamic = 'force-dynamic'

/** A run's result as one short line: "sent 3 · retrying 1 · dead 0". Counts and short notes only. */
function summary(result: Record<string, unknown> | null): string {
  if (!result) return '—'
  const parts: string[] = []
  const add = (prefix: string, value: unknown) => {
    if (value == null) return
    if (typeof value === 'object' && !Array.isArray(value)) {
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) add(prefix ? `${prefix} ${k}` : k, v)
      return
    }
    // A timestamp the job reports about itself adds nothing next to "Last run".
    if (prefix === 'at') return
    parts.push(`${prefix.replace(/_/g, ' ')} ${String(value)}`.trim())
  }
  add('', result)
  return parts.join(' · ').slice(0, 400) || '—'
}

/** How the last run went, as its badge says it (and the panel counts it). */
function lastRunOf(job: JobStatus): 'running' | 'ok' | 'failed' | 'none' {
  if (job.running) return 'running'
  if (job.lastStatus === 'ok') return 'ok'
  if (job.lastStatus === 'failed') return 'failed'
  return 'none'
}

const BADGE = {
  running: <Badge tone="info">Running</Badge>,
  ok: <Badge tone="good">Worked</Badge>,
  failed: <Badge tone="bad">Failed</Badge>,
  none: <Badge tone="neutral">No run recorded</Badge>,
}

function StatusBadge({ job }: { job: JobStatus }) {
  return BADGE[lastRunOf(job)]
}

/** A warning inside the box: a faint gold wash, so it stands out from the list under it. */
const WARNING = 'bg-adm-gold/[0.06]'

/** How the last run went, and (where the Next scheduled column is hidden) when the next one is due. */
function LastRun({ job }: { job: JobStatus }) {
  return (
    <>
      <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
        <StatusBadge job={job} />
        {job.lastStartedAt ? (
          <span title={dateTime(job.lastStartedAt)}>
            {ago(job.lastStartedAt)}
            {job.lastTrigger === 'manual' ? ` · by hand${job.lastRunBy ? ` (${job.lastRunBy})` : ''}` : job.lastTrigger === 'schedule' ? ' · on schedule' : ''}
          </span>
        ) : null}
      </span>
      {job.lastStatus === 'failed' && job.lastSucceededAt && <span className="mt-0.5 block text-[11.5px]">Last worked {ago(job.lastSucceededAt)}</span>}
      {job.lastResult && <span className="mt-0.5 block break-words text-[11.5px] leading-snug">{summary(job.lastResult)}</span>}
      <span className="mt-0.5 block text-[11.5px] @xl:hidden">Next {dateTime(job.nextScheduledAt)}</span>
    </>
  )
}

/**
 * The site's scheduled jobs, for Developers: when each last ran and what it
 * reported, when Vercel will start it next, and a button to run it now, in one
 * box (any setup warning on top); the panel counts how the last runs went. The
 * section is Developer-only (it sits in the Support group, which no saved
 * permission can open to another role), and the page checks the role itself
 * as well.
 */
export default async function AdminJobsPage() {
  const admin = await requirePortalAdmin('jobs')
  if (admin.role !== TOP_ROLE) redirect('/portal/admin/no-access/?section=jobs')
  const { recorded, jobs } = await listJobs()
  const open = cronMode() === 'open'
  const count = { ok: 0, failed: 0, running: 0, none: 0 }
  for (const job of jobs) count[lastRunOf(job)]++

  return (
    <>
      <PageHeader
        title="Scheduled jobs"
        help={{
          what: 'Tasks the website does by itself on a timer, like sending emails that failed before. Vercel (the service that runs our website) starts each one.',
          points: [
            'Each row shows what a job does, how its last run went, and when it runs next.',
            'Most run once a day. Deliveries runs every 3 hours, and Shopify catch-up every 4 hours.',
            'Run now starts a job straight away. A job never runs twice at the same time.',
            'The counts of how the last runs went are in the panel on the right (the Summary button on smaller screens).',
          ],
        }}
      />

      <PagePanel
        title="Scheduled jobs"
        help={{
          what: 'How each job’s last run went, counted.',
          points: ['The same as the badges in the Last run column.', 'Worked out each time you open this page.'],
        }}
      >
        <PanelStat
          hero
          label="Failed"
          value={num(count.failed)}
          sub={count.failed ? 'Last run hit a problem' : 'No job’s last run failed'}
          help="Jobs whose last run hit a problem, or was cut off before it finished. The small line in the job’s row shows what the run reported."
        />
        <PanelGrid>
          <PanelStat compact label="Worked" value={num(count.ok)} help="Jobs whose last run went fine." />
          <PanelStat compact label="Running" value={num(count.running)} help="Jobs working right now." />
          <PanelStat compact label="No record" value={num(count.none)} sub="No run recorded" help="Jobs that haven’t run since we started keeping records." />
          <PanelStat compact label="All jobs" value={num(jobs.length)} help="Every scheduled job the website has." />
        </PanelGrid>
        <PanelNote>
          Vercel starts each job on its timer. Times on this page are in the store’s time zone.
          {recorded ? '' : ' Runs aren’t being recorded yet, so these counts can’t show how they went.'}
        </PanelNote>
      </PagePanel>

      <PageBox
        icon={<CalendarClock />}
        title="Jobs"
        meta={`${num(jobs.length)} ${jobs.length === 1 ? 'job' : 'jobs'} · times are shown in the store’s time zone`}
        helpLabel="these jobs"
        help={{
          what: 'Each job, what it does, and its last run.',
          points: [
            'Worked: the last run went fine. Failed: it hit a problem. Running: it is working now. No run recorded: it hasn’t run since we started keeping records.',
            '“On schedule” means the timer started it. “By hand” means someone clicked Run now.',
            'The small line under the status shows what the last run did, like how many emails it sent.',
          ],
        }}
      >
        {open && (
          <BoxSection
            title="CRON_SECRET is not set"
            meta="The jobs are running in open mode"
            helpLabel="this warning"
            help="A secret password setting is missing. It proves a job was really started by Vercel (the service that hosts our website). The jobs still run, but a developer should add it."
            className={WARNING}
          >
            <p className="text-[12.5px] leading-relaxed text-adm-text">
              Without it the site can’t tell Vercel’s scheduled call from anyone else’s, so it accepts any call but runs each job only in the hour of each scheduled time (and up to 75 minutes after it,
              since Vercel can start a job late), once each time: any other call does nothing. Set CRON_SECRET in Vercel (Settings → Environment Variables) and redeploy to make the jobs answer to Vercel only.
            </p>
          </BoxSection>
        )}
        {!recorded && (
          <BoxSection
            title="Runs are not being recorded yet"
            meta="Database migration 046_scheduled_jobs.sql hasn’t been applied"
            helpLabel="this warning"
            help="Our database isn’t ready to keep a record of each run yet. The jobs still run, but this page can’t show how they went. A developer needs to fix it."
            className={WARNING}
          >
            <p className="text-[12.5px] leading-relaxed text-adm-text">
              The jobs still run, and Run now works, but this page can’t show their last run until the migration is applied
              {open ? ', and each job is kept to one run at a time by each server on its own rather than in the database' : ''}.
            </p>
          </BoxSection>
        )}
        <BoxSection flush>
          {jobs.length ? (
            <Table>
              <THead>
                <Th>Job</Th>
                <Th className="hidden @md:table-cell">Last run</Th>
                <Th className="hidden @xl:table-cell">Next scheduled</Th>
                <Th align="right">
                  <InfoTip
                    label="Run now"
                    size="xs"
                    className="-my-1"
                    help="Starts the job straight away, without waiting for its time. It does real work, like sending emails, and that can’t be undone."
                  />
                </Th>
              </THead>
              <TBody>
                {jobs.map((job) => (
                  <Tr key={job.name}>
                    <Td className="whitespace-normal align-top @md:w-[34%] @md:min-w-[11rem]">
                      <span className="block font-medium text-adm-text">{job.title}</span>
                      <span className="block text-[11.5px] leading-snug text-adm-muted">{job.what}</span>
                      {/* Narrow panels hide the Last run column: show it under the job instead. */}
                      <span className="mt-1.5 block text-adm-muted @md:hidden">
                        <LastRun job={job} />
                      </span>
                    </Td>
                    <Td muted className="hidden whitespace-normal align-top @md:table-cell">
                      <LastRun job={job} />
                    </Td>
                    <Td muted className="hidden align-top @xl:table-cell">
                      {dateTime(job.nextScheduledAt)}
                    </Td>
                    <Td align="right" className="align-top">
                      <RunJobButton job={job.name} title={job.title} />
                    </Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          ) : (
            <Empty>No scheduled jobs.</Empty>
          )}
        </BoxSection>
      </PageBox>
    </>
  )
}
