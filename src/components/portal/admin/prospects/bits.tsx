import type React from 'react'
import { twMerge } from 'tailwind-merge'
import { ago, dateTime } from '@/lib/portal/admin/format'
import { checkedLabel, findingLabel, fitLabel, fitReasonLabel, freshness, isGoodReason, stageLabel, STAGE_DOT, systemLabel, type Findings, type ProspectStage } from '@/lib/prospects/stages'

/**
 * Small pieces the Prospects pages share: the fit badge, the "last checked" chip, a stage with its
 * dot, and the reasons behind a fit guess. No hooks, so server pages and client parts both use them.
 */

const FIT_TONE = {
  strong: 'bg-adm-green/12 text-adm-green ring-adm-green/35',
  possible: 'bg-adm-gold/10 text-adm-gold-text ring-adm-gold/40',
  unlikely: 'bg-adm-ink/[0.05] text-adm-muted ring-adm-ink/15',
} as const

/** "Strong · 62": the fit guess and its score. */
export function FitBadge({ fit, score, className }: { fit: string; score?: number; className?: string }) {
  const tone = FIT_TONE[fit as keyof typeof FIT_TONE] ?? FIT_TONE.unlikely
  return (
    <span
      title={score != null ? `Fit guess ${score} out of 100` : undefined}
      className={twMerge('inline-flex items-center gap-1 whitespace-nowrap rounded px-1.5 py-[3px] text-[10.5px] font-semibold leading-none ring-1 ring-inset', tone, className)}
    >
      {fitLabel(fit)}
      {score != null && <span className="tabular-nums opacity-75">{score}</span>}
    </span>
  )
}

const FRESH_TONE = {
  never: 'text-adm-faint ring-adm-ink/12 bg-transparent',
  fresh: 'text-adm-green ring-adm-green/30 bg-adm-green/10',
  aging: 'text-adm-warn ring-amber-400/35 bg-amber-400/10',
  stale: 'text-adm-red ring-red-400/30 bg-red-500/10',
} as const

/** "Checked 3d ago · Ann": green up to 90 days, amber up to a year, red after; grey if never. Hover for the exact time. */
export function LastChecked({ at, by, count, className, now }: { at: string | null; by?: string | null; count?: number; className?: string; now?: number }) {
  const f = freshness(at, now)
  const title = at ? `Last checked ${dateTime(at)}${by ? ` by ${by}` : ''}${count && count > 1 ? ` (${count} checks in all)` : ''}` : 'Nobody has checked this company yet'
  return (
    <span title={title} className={twMerge('inline-flex items-center gap-1 whitespace-nowrap rounded px-1.5 py-[3px] text-[10.5px] font-medium leading-none ring-1 ring-inset', FRESH_TONE[f], className)}>
      <span aria-hidden className={twMerge('h-1.5 w-1.5 rounded-full', f === 'never' ? 'border border-dashed border-adm-faint' : 'bg-current')} />
      {at ? (
        <>
          {f === 'stale' ? 'Stale · ' : ''}
          {ago(at, now)}
          {by ? ` · ${firstName(by)}` : ''}
        </>
      ) : (
        'Never checked'
      )}
      <span className="sr-only">. {title}</span>
    </span>
  )
}

function firstName(name: string): string {
  return name.includes('@') ? name.split('@')[0] : name.split(' ')[0]
}

/** A stage's name with its coloured dot. */
export function StagePill({ stage, className }: { stage: string; className?: string }) {
  return (
    <span className={twMerge('inline-flex items-center gap-1.5 whitespace-nowrap text-[12px] font-medium text-adm-text', className)}>
      <span aria-hidden className={twMerge('h-2 w-2 shrink-0 rounded-full', STAGE_DOT[stage as ProspectStage] ?? 'bg-adm-muted')} />
      {stageLabel(stage)}
    </span>
  )
}

/** The reasons behind a fit guess, good ones first, as small chips. */
export function ReasonChips({ reasons, max = 3, className }: { reasons: string[]; max?: number; className?: string }) {
  const shown = reasons.slice(0, max)
  if (!shown.length) return null
  return (
    <span className={twMerge('flex flex-wrap gap-1', className)}>
      {shown.map((r) => (
        <span
          key={r}
          className={twMerge(
            'inline-flex items-center whitespace-nowrap rounded px-1.5 py-[2px] text-[10.5px] leading-tight ring-1 ring-inset',
            isGoodReason(r) ? 'bg-adm-blue-bright/[0.08] text-adm-text ring-adm-blue-bright/20' : 'bg-red-500/[0.06] text-adm-soft ring-red-400/20',
          )}
        >
          {isGoodReason(r) ? '+ ' : '− '}
          {fitReasonLabel(r)}
        </span>
      ))}
      {reasons.length > max && <span className="self-center text-[10.5px] text-adm-faint">+{reasons.length - max} more</span>}
    </span>
  )
}

/** "12 staff" (or "12 staff (checked)" when research corrected it), "Size unknown". */
export function staffText(n: number | null, fromResearch = false): string {
  if (n == null) return 'Size unknown'
  return `${n.toLocaleString('en-US')} staff${fromResearch ? ' (checked)' : ''}`
}

/** "Austin, TX" (with "(guessed)" when the list had no state). */
export function placeText(city: string | null, state: string | null, guessed = false): string {
  const parts = [city, state ? `${state}${guessed ? '?' : ''}` : null].filter(Boolean)
  return parts.join(', ') || 'Place unknown'
}

/** "Looked at: Website, LinkedIn page · Commercial: Yes · Flat roofs: Can't tell · TPO, EPDM". */
export function FindingLine({ checked, findings, empty = null }: { checked: string[]; findings: Findings | null | undefined; empty?: React.ReactNode }) {
  const parts: string[] = []
  const f = findings ?? {}
  if (f.commercial) parts.push(`Commercial: ${findingLabel('commercial', f.commercial)}`)
  if (f.flat) parts.push(`Flat roofs: ${findingLabel('flat', f.flat)}`)
  if (f.coatings) parts.push(`Coatings: ${findingLabel('coatings', f.coatings)}`)
  if (f.systems?.length) parts.push(f.systems.map(systemLabel).join(', '))
  if (f.website_dead) parts.push('Website down')
  if (!checked.length && !parts.length) return <>{empty}</>
  return (
    <p className="text-[11.5px] text-adm-muted">
      {checked.length > 0 && <>Looked at: {checked.map(checkedLabel).join(', ')}</>}
      {checked.length > 0 && parts.length > 0 && ' · '}
      {parts.join(' · ')}
    </p>
  )
}
