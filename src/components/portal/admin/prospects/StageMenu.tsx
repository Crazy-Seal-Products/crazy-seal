'use client'

import { useState, useTransition } from 'react'
import { Loader2 } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { moveProspect } from '@/lib/prospects/actions'
import { NOT_FIT_REASONS, PROSPECT_STAGES, STAGE_DOT, stageLabel, type ProspectStage } from '@/lib/prospects/stages'
import { InfoTip } from '../InfoTip'
import { showLeadToast } from '../leads/LeadToaster'

/**
 * "Move to…": puts a company in another stage. Not a fit asks why first. If someone else moved it
 * a moment ago, nothing changes and it says where it is now.
 */
export function StageMenu({
  id,
  name,
  stage,
  className,
  onMoving,
  tone = 'default',
}: {
  id: number
  name: string
  stage: ProspectStage
  className?: string
  onMoving?: (to: ProspectStage | null) => void
  /** 'light' on a blue title bar. */
  tone?: 'default' | 'light'
}) {
  const [pending, start] = useTransition()
  const [asking, setAsking] = useState(false)
  const [reason, setReason] = useState('')

  const go = (to: ProspectStage, why: string | null) => {
    onMoving?.(to)
    start(async () => {
      let r
      try {
        r = await moveProspect(id, to, why, stage)
      } catch {
        r = { ok: false as const, error: 'The admin couldn’t be reached. Check your connection and try again.' }
      }
      onMoving?.(null)
      if (!r.ok) {
        showLeadToast({ tone: 'error', text: `${name}: ${r.error}` })
        return
      }
      setAsking(false)
      setReason('')
      // Undo puts it back where it was (not back into Not a fit: that needs its reason again).
      const undo =
        stage === 'not_fit'
          ? undefined
          : () =>
              start(async () => {
                const back = await moveProspect(id, stage, null, to).catch(() => ({ ok: false as const, error: 'The admin couldn’t be reached.' }))
                showLeadToast(back.ok ? { tone: 'ok', text: 'Undone.' } : { tone: 'error', text: back.error })
              })
      showLeadToast({ tone: 'ok', text: `${name} moved to ${stageLabel(to)}.`, undo })
    })
  }

  const select = 'h-8 rounded-md border border-adm-line bg-adm-input px-2 text-base text-adm-ink focus:border-adm-blue-bright focus:outline-none focus:ring-2 focus:ring-adm-blue-bright/25 sm:text-[12px]'

  return (
    <span className={twMerge('inline-flex flex-wrap items-center gap-1.5', className)}>
      <label className="relative inline-flex items-center">
        <span className="sr-only">Move {name} to another stage</span>
        <span aria-hidden className={twMerge('pointer-events-none absolute left-2.5 h-2 w-2 rounded-full', STAGE_DOT[stage])} />
        <select
          value={asking ? 'not_fit' : stage}
          disabled={pending}
          onChange={(e) => {
            const to = e.target.value as ProspectStage
            if (to === stage) return setAsking(false)
            if (to === 'not_fit') return setAsking(true)
            setAsking(false)
            go(to, null)
          }}
          className={twMerge(select, 'h-9 pl-6 font-medium')}
        >
          {PROSPECT_STAGES.map((s) => (
            <option key={s.key} value={s.key}>
              {s.key === stage ? s.label : `Move to ${s.label}`}
            </option>
          ))}
        </select>
      </label>
      {asking && (
        <span className="inline-flex items-center gap-1.5">
          <label>
            <span className="sr-only">Why isn’t it a fit?</span>
            <select value={reason} onChange={(e) => setReason(e.target.value)} className={select} autoFocus>
              <option value="">Why not a fit?</option>
              {NOT_FIT_REASONS.map((r) => (
                <option key={r.key} value={r.key}>
                  {r.label}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            disabled={!reason || pending}
            onClick={() => go('not_fit', reason)}
            className="inline-flex h-8 items-center rounded-md border border-red-400/40 px-2.5 text-[12px] font-medium text-adm-red transition hover:bg-red-500/10 disabled:opacity-50"
          >
            Move
          </button>
          <button type="button" onClick={() => setAsking(false)} className={twMerge('h-8 px-1.5 text-[12px]', tone === 'light' ? 'text-blue-100 hover:text-white' : 'text-adm-muted hover:text-adm-ink')}>
            Cancel
          </button>
        </span>
      )}
      <InfoTip
        label="Stage"
        tone={tone === 'light' ? 'light' : undefined}
        size="xs"
        help={{
          what: 'Where this company is in the flow. Pick another stage to move it; it’s written in its Research log with your name.',
          points: [
            'Saving research moves it for you while it’s being checked (Researching, Good fit, Not a fit).',
            'Move it yourself once you contact them: Reached out, then Talking when they answer, then Won when they join.',
            'Not a fit asks why. Someone else’s move a moment earlier is never overwritten: you’re told where it is now.',
          ],
        }}
      />
      {pending && <Loader2 aria-label="Saving" className={twMerge('h-3.5 w-3.5 animate-spin', tone === 'light' ? 'text-blue-100' : 'text-adm-muted')} />}
    </span>
  )
}
