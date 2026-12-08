'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import { ArrowRight, CheckCircle2, PlayCircle } from 'lucide-react'
import { currentModule, moduleMinutes, moduleProgress, programProgress } from '@/lib/portal/modules'
import { TRAINING_LABEL } from '@/lib/contractor/nav'
import { InfoTip, Panel, ProgressBar, ViewHeader, type Help } from '@/components/portal/ui'
import { portalButton } from '@/components/portal/portal-styles'
import { useTraining } from './TrainingProvider'

const PAGE_HELP: Help = {
  what: 'Crazy Seal’s training: short videos, checklists and quick quizzes, in modules (groups of lessons).',
  points: [
    'Tap a module to open its lessons, then do them in order or jump to any one.',
    'Your progress is saved in this web browser only, so another phone or computer starts at zero.',
    'The Start or Resume button opens the first module you haven’t finished.',
  ],
}

const PROGRESS_HELP = 'How many lessons you’ve finished, out of every lesson in every module. A tick in a module’s circle means you finished all its lessons.'

/**
 * Training (the Accelerator Program's modules), as a plain list in the
 * portal's Thermo look: one row per module with its lessons, time and this
 * person's progress, and a Resume button. Progress is kept in their browser.
 */
/** `intro`: the welcome video's spot, under the page's title. */
export function TrainingView({ intro = null }: { intro?: ReactNode } = {}) {
  const { program, modules, completed } = useTraining()

  if (!modules.length) {
    return (
      <>
        <ViewHeader kicker={TRAINING_LABEL} title={program.title} description={program.description} help={PAGE_HELP} helpLabel={TRAINING_LABEL} />
        {intro && <div className="mb-5">{intro}</div>}
        <Panel>
          <p className="py-8 text-center text-sm text-[var(--p-muted)]">No modules are published yet. Check back soon.</p>
        </Panel>
      </>
    )
  }

  const progress = programProgress(modules, completed)
  const current = currentModule(modules, completed)
  const done = progress.pct === 100

  return (
    <>
      <ViewHeader kicker={TRAINING_LABEL} title={program.title} description={program.description} help={PAGE_HELP} helpLabel={TRAINING_LABEL}>
        {!done && (
          <Link href={`/portal/training/${current.slug}/`} className={portalButton}>
            <PlayCircle className="h-4 w-4" /> {progress.done ? 'Resume' : 'Start'}: Module {current.number}
          </Link>
        )}
      </ViewHeader>

      {intro && <div className="mb-5">{intro}</div>}

      <Panel>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <p className="flex items-center gap-0.5 text-[11px] font-semibold uppercase tracking-[0.25em] text-[var(--p-primary)]">
            Your progress
            <InfoTip label="Your progress" help={PROGRESS_HELP} size="xs" className="-my-1.5" />
          </p>
          <p className="text-sm text-[var(--p-muted)]">
            {progress.done} of {progress.total} lessons · {progress.pct}%
          </p>
        </div>
        <ProgressBar pct={progress.pct} />

        <ul className="mt-6 divide-y divide-white/[0.06]">
          {modules.map((m) => {
            const p = moduleProgress(m, completed)
            const complete = p.pct === 100
            return (
              <li key={m.slug}>
                <Link href={`/portal/training/${m.slug}/`} className="group flex items-center gap-4 py-4">
                  <span
                    className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-sm font-bold tabular-nums"
                    style={
                      complete
                        ? { background: 'var(--p-primary)', color: 'var(--p-primary-ink)' }
                        : { background: 'rgba(255,255,255,0.06)', color: 'var(--p-muted)' }
                    }
                  >
                    {complete ? <CheckCircle2 className="h-4 w-4" /> : m.number}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold text-[var(--p-ink)]">{m.title}</span>
                    <span className="mt-0.5 block truncate text-sm text-[var(--p-muted)]">{m.summary}</span>
                  </span>
                  <span className="hidden w-40 shrink-0 sm:block">
                    <span className="flex justify-between text-xs text-[var(--p-muted)]">
                      <span>
                        {m.lessons.length} lessons · {moduleMinutes(m)} min
                      </span>
                      <span className="tabular-nums">
                        {p.done}/{p.total}
                      </span>
                    </span>
                    <ProgressBar pct={p.pct} className="mt-1.5" delay={0} />
                  </span>
                  <ArrowRight className="h-4 w-4 shrink-0 text-[var(--p-muted)] transition group-hover:translate-x-0.5 group-hover:text-[var(--p-ink)]" />
                </Link>
              </li>
            )
          })}
        </ul>
      </Panel>
    </>
  )
}
