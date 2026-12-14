'use client'

import { useMemo, useOptimistic, useState, useTransition } from 'react'
import Link from 'next/link'
import { Ban, ChevronLeft, ChevronRight, Loader2, UserRound } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { moveProspect } from '@/lib/prospects/actions'
import { NOT_FIT_REASONS, PROSPECT_STAGES, STAGE_DOT, prospectHref, stageLabel, type ProspectStage } from '@/lib/prospects/stages'
import type { BoardColumn, ProspectRow } from '@/lib/prospects/data'
import { InfoTip } from '../InfoTip'
import { showLeadToast } from '../leads/LeadToaster'
import { FitBadge, LastChecked, placeText, staffText } from './bits'

/**
 * The Prospects board: one column per stage after Not checked (Researching, Good fit, Reached
 * out, Talking, Won, Not a fit). Drag a card to another column on a computer, or use its menu
 * (keyboard, phone). Dropping on Not a fit asks why first. The card moves at once; if the server
 * says no (someone moved it a moment ago), it goes back and says where it is.
 */
export function ProspectBoard({ columns, seeAll, now }: { columns: BoardColumn[]; seeAll: Record<string, string>; now: number }) {
  const [, start] = useTransition()
  const [moves, addMove] = useOptimistic<{ id: number; to: ProspectStage }[], { id: number; to: ProspectStage }>([], (cur, m) => [...cur.filter((x) => x.id !== m.id), m])
  const [drag, setDrag] = useState<{ id: number; from: ProspectStage } | null>(null)
  const [over, setOver] = useState<ProspectStage | null>(null)
  const [ask, setAsk] = useState<{ id: number; from: ProspectStage } | null>(null)
  const [busy, setBusy] = useState<number | null>(null)
  const [active, setActive] = useState<ProspectStage>(columns[0]?.stage ?? 'researching')

  const shown = useMemo(() => {
    if (!moves.length) return columns
    const moved = new Map(moves.map((m) => [m.id, m.to]))
    const all = columns.flatMap((c) => c.items.map((i) => ({ item: i, from: c.stage })))
    return columns.map((c) => {
      const items = all.filter(({ item, from }) => (moved.get(item.id) ?? from) === c.stage).map(({ item }) => item)
      const delta = items.length - c.items.length
      return { ...c, items, total: Math.max(0, c.total + delta) }
    })
  }, [columns, moves])
  const where = useMemo(() => new Map(shown.flatMap((c) => c.items.map((i) => [i.id, { item: i, col: c.stage }] as const))), [shown])

  const move = (id: number, to: ProspectStage, reason: string | null = null) => {
    const found = where.get(id)
    if (!found || found.col === to) return
    if (to === 'not_fit' && !reason) {
      setAsk({ id, from: found.col })
      return
    }
    const { item, col: from } = found
    setBusy(id)
    start(async () => {
      addMove({ id, to })
      const r = await moveProspect(id, to, reason, from).catch(() => ({ ok: false as const, error: 'The admin couldn’t be reached. Check your connection and try again.' }))
      setBusy(null)
      if (!r.ok) {
        showLeadToast({ tone: 'error', text: `${item.name}: ${r.error}` })
        return
      }
      showLeadToast({
        tone: 'ok',
        text: `${item.name} moved to ${stageLabel(to)}.`,
        undo:
          from === 'not_fit'
            ? undefined
            : () =>
                start(async () => {
                  const back = await moveProspect(id, from, null, to).catch(() => ({ ok: false as const, error: 'The admin couldn’t be reached.' }))
                  showLeadToast(back.ok ? { tone: 'ok', text: 'Undone.' } : { tone: 'error', text: back.error })
                }),
      })
    })
  }

  const asking = ask ? where.get(ask.id)?.item : null
  const activeIndex = Math.max(0, shown.findIndex((c) => c.stage === active))

  return (
    <div>
      {asking && ask && <WhyNotFit name={asking.name} onCancel={() => setAsk(null)} onPick={(reason) => (setAsk(null), move(ask.id, 'not_fit', reason))} />}

      {/* Phones: one column at a time. */}
      <div className="mb-2 flex items-center gap-1.5 md:hidden">
        <button
          type="button"
          aria-label="Previous column"
          disabled={activeIndex <= 0}
          onClick={() => setActive(shown[Math.max(0, activeIndex - 1)].stage)}
          className="grid h-9 w-9 shrink-0 place-items-center rounded-md border border-adm-line bg-adm-input text-adm-soft disabled:opacity-35"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
        <label className="min-w-0 flex-1">
          <span className="sr-only">Column to show</span>
          <select
            value={active}
            onChange={(e) => setActive(e.target.value as ProspectStage)}
            className="h-9 w-full rounded-md border border-adm-line bg-adm-input px-2 text-base font-medium text-adm-ink focus:border-adm-blue-bright focus:outline-none focus:ring-2 focus:ring-adm-blue-bright/25"
          >
            {shown.map((c) => (
              <option key={c.stage} value={c.stage}>
                {stageLabel(c.stage)} · {c.total.toLocaleString('en-US')}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          aria-label="Next column"
          disabled={activeIndex >= shown.length - 1}
          onClick={() => setActive(shown[Math.min(shown.length - 1, activeIndex + 1)].stage)}
          className="grid h-9 w-9 shrink-0 place-items-center rounded-md border border-adm-line bg-adm-input text-adm-soft disabled:opacity-35"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>

      <div className="-mx-1 flex gap-2 overflow-x-auto overscroll-x-contain px-1 pb-3 md:snap-x" role="list" aria-label="Prospects board">
        {shown.map((col) => {
          const meta = PROSPECT_STAGES.find((s) => s.key === col.stage)!
          const canDrop = Boolean(drag && drag.from !== col.stage)
          return (
            <section
              key={col.stage}
              role="listitem"
              aria-label={`${meta.label}: ${col.total} ${col.total === 1 ? 'company' : 'companies'}`}
              onDragOver={(e) => {
                if (!canDrop) return
                e.preventDefault()
                e.dataTransfer.dropEffect = 'move'
                if (over !== col.stage) setOver(col.stage)
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver((o) => (o === col.stage ? null : o))
              }}
              onDrop={(e) => {
                e.preventDefault()
                const id = Number(e.dataTransfer.getData('text/plain')) || drag?.id
                setOver(null)
                setDrag(null)
                if (id && canDrop) move(id, col.stage)
              }}
              className={twMerge(
                'adm-glass flex min-h-[18rem] w-full shrink-0 flex-col rounded-[10px] transition md:w-[16.5rem] md:snap-start',
                col.stage !== active && 'hidden md:flex',
                over === col.stage && 'ring-2 ring-adm-blue-bright/60',
              )}
            >
              <header className="flex items-center gap-1.5 border-b border-adm-line px-2.5 py-2">
                <span aria-hidden className={twMerge('h-2 w-2 shrink-0 rounded-full', STAGE_DOT[col.stage])} />
                <h3 className="min-w-0 truncate text-[12.5px] font-semibold text-adm-ink">{meta.label}</h3>
                <InfoTip
                  label={meta.label}
                  size="xs"
                  className="-my-1 -ml-1"
                  help={{
                    what: meta.help,
                    points: [meta.closed ? 'This column shows the companies moved here on the dates picked at the top.' : 'This column shows every company in this stage, whatever the date.'],
                  }}
                />
                <span className="ml-auto shrink-0 text-[11px] font-semibold tabular-nums text-adm-text">{col.total.toLocaleString('en-US')}</span>
              </header>
              <ul className="flex flex-1 flex-col gap-1.5 p-1.5">
                {col.items.map((item) => (
                  <Card
                    key={item.id}
                    item={item}
                    stage={col.stage}
                    busy={busy === item.id}
                    now={now}
                    onMove={(to) => move(item.id, to)}
                    onDragStart={() => setDrag({ id: item.id, from: col.stage })}
                    onDragEnd={() => {
                      setDrag(null)
                      setOver(null)
                    }}
                  />
                ))}
                {col.items.length === 0 && (
                  <li className="grid flex-1 place-items-center rounded-md border border-dashed border-adm-line px-3 py-6 text-center text-[11.5px] text-adm-faint">
                    {canDrop ? 'Drop it here' : 'Nothing here'}
                  </li>
                )}
                {col.total > col.items.length && seeAll[col.stage] && (
                  <li className="pt-1 text-center">
                    <Link href={seeAll[col.stage]} className="text-[11.5px] font-medium text-adm-blue-bright hover:underline">
                      See all {col.total.toLocaleString('en-US')} in the list
                    </Link>
                  </li>
                )}
              </ul>
            </section>
          )
        })}
      </div>
    </div>
  )
}

function Card({
  item,
  stage,
  busy,
  now,
  onMove,
  onDragStart,
  onDragEnd,
}: {
  item: ProspectRow
  stage: ProspectStage
  busy: boolean
  now: number
  onMove: (to: ProspectStage) => void
  onDragStart: () => void
  onDragEnd: () => void
}) {
  return (
    <li
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData('text/plain', String(item.id))
        e.dataTransfer.effectAllowed = 'move'
        onDragStart()
      }}
      onDragEnd={onDragEnd}
      className={twMerge(
        'group relative cursor-grab rounded-lg border border-adm-line bg-adm-input/70 p-2.5 shadow-[0_6px_16px_-12px_rgb(0_0_0/0.6)] transition hover:border-adm-blue-bright/50 active:cursor-grabbing',
        busy && 'opacity-60',
      )}
    >
      <div className="flex items-start gap-1.5">
        <Link href={prospectHref(item.id)} className="min-w-0 flex-1 text-[13px] font-semibold leading-snug text-adm-ink hover:text-adm-blue-bright hover:underline">
          {item.name}
        </Link>
        {busy && <Loader2 aria-label="Saving" className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-adm-muted" />}
      </div>
      <p className="mt-0.5 truncate text-[11.5px] text-adm-muted">
        {placeText(item.city, item.state, item.state_guessed)} · {staffText(item.employees)}
      </p>
      {item.top_contact_name && (
        <p className="mt-1 flex min-w-0 items-center gap-1 text-[11.5px] text-adm-soft">
          <UserRound aria-hidden className="h-3 w-3 shrink-0" />
          <span className="truncate">
            {item.top_contact_name}
            {item.top_contact_title ? ` · ${item.top_contact_title}` : ''}
          </span>
        </p>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-1">
        {item.do_not_contact && (
          <span className="inline-flex items-center gap-0.5 rounded bg-red-500/10 px-1.5 py-[3px] text-[10.5px] font-semibold leading-none text-adm-red ring-1 ring-inset ring-red-400/30">
            <Ban aria-hidden className="h-3 w-3" /> Do not contact
          </span>
        )}
        <FitBadge fit={item.fit} score={item.fit_score} />
        <LastChecked at={item.last_checked_at} by={item.last_checked_by} count={item.checks_count} now={now} />
      </div>
      <label className="mt-2 block">
        <span className="sr-only">Move {item.name} to</span>
        <select
          value=""
          onChange={(e) => e.target.value && onMove(e.target.value as ProspectStage)}
          className="h-7 w-full rounded-md border border-adm-line bg-adm-input px-1.5 text-base text-adm-soft focus:border-adm-blue-bright focus:outline-none sm:text-[11.5px]"
        >
          <option value="">Move to…</option>
          {PROSPECT_STAGES.filter((s) => s.key !== stage).map((s) => (
            <option key={s.key} value={s.key}>
              {s.label}
            </option>
          ))}
        </select>
      </label>
    </li>
  )
}

/** Asks why a company isn't a fit before it moves there. */
function WhyNotFit({ name, onPick, onCancel }: { name: string; onPick: (reason: string) => void; onCancel: () => void }) {
  return (
    <div role="dialog" aria-label={`Why isn’t ${name} a fit?`} className="mb-3 rounded-lg border border-red-400/40 bg-red-500/[0.06] p-3">
      <p className="text-[12.5px] font-semibold text-adm-ink">Why isn’t {name} a fit?</p>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {NOT_FIT_REASONS.map((r) => (
          <button
            key={r.key}
            type="button"
            onClick={() => onPick(r.key)}
            className="inline-flex h-8 items-center rounded-full border border-adm-line bg-adm-input px-3 text-[12px] font-medium text-adm-text transition hover:border-red-400/60 hover:text-adm-ink"
          >
            {r.label}
          </button>
        ))}
        <button type="button" onClick={onCancel} className="inline-flex h-8 items-center px-2 text-[12px] text-adm-muted hover:text-adm-ink">
          Cancel
        </button>
      </div>
    </div>
  )
}
