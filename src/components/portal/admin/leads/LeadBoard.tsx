'use client'

import { useMemo, useOptimistic, useState, useTransition, type CSSProperties } from 'react'
import Link from 'next/link'
import { ChevronLeft, ChevronRight, CornerDownRight, DollarSign, Loader2, PhoneCall, Timer } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { assignLead, claimLead, releaseLead, setLeadStatus } from '@/lib/portal/admin/lead-actions'
import { HOT_LABEL, isClosedStatus, quoteValue, SOURCE_LABEL, type HotFlag, type OwnerRef } from '@/lib/portal/admin/lead-stages'
import type { BoardColumn, LeadItem } from '@/lib/portal/admin/leads'
import { dateTime, money0 } from '@/lib/portal/admin/format'
import type { ActionResult } from '../controls'
import { InfoTip } from '../InfoTip'
import { Badge } from '../ui'
import { CalledButton } from './CalledButton'
import { LeadOwnerControl, type OwnerPerms } from './LeadOwnerControl'
import { showLeadToast } from './LeadToaster'
import { LiveRefresh } from './LiveRefresh'
import { OwnerInitials } from './OwnerBadge'

/**
 * The Leads board, in the style of Zoho CRM's Kanban: one column per stage
 * (or per rep, with "Group by: Rep"), each headed by how many leads are
 * in it and their quotes added up. Cards show who, what, the quote, the
 * owner, how old the lead is and why it's hot.
 *
 * Moving a card: drag it to another column (on a computer), or pick from
 * its "Move to…" menu (works with the keyboard and on a phone). A move to a
 * closed stage (Won, Lost, Spam) and every change of owner can be undone for
 * a few seconds. The card moves at once; if the server says no (somebody
 * else got there first, or it isn't yours), it goes back and says why.
 *
 * On a phone one column shows at a time, picked from the menu above it; on
 * a tablet or computer the columns sit side by side and scroll sideways.
 */

type Group = 'status' | 'owner'

export interface BoardPerms extends OwnerPerms {
  /** A Sales rep: changes only their own leads and unclaimed ones. */
  limitedToOwn: boolean
}

interface Move {
  id: string
  to: string
}

const STAGE_DOT: Record<string, string> = {
  new: 'bg-adm-blue-bright',
  contacted: 'bg-sky-400',
  qualified: 'bg-violet-400',
  quoted: 'bg-adm-gold',
  won: 'bg-adm-green',
  lost: 'bg-adm-red',
  closed: 'bg-adm-muted',
  spam: 'bg-adm-faint',
}

const HOT_ICON: Record<HotFlag, typeof PhoneCall> = { call: PhoneCall, big: DollarSign, expiring: Timer }

const TYPE_BADGE = { quote: { tone: 'good', label: 'Quote' }, business: { tone: 'gold', label: 'Dealer' }, contact: { tone: 'neutral', label: 'Contact' } } as const

export function LeadBoard({
  group,
  columns,
  perms,
  reps,
  targets,
  seeAll,
  canOpenQuotes,
  mark,
}: {
  group: Group
  columns: BoardColumn[]
  perms: BoardPerms
  reps: OwnerRef[]
  /** The stages a card can be moved to (status board). */
  targets: { key: string; label: string }[]
  /** Per column: the list with that column's leads over every date, for "See all"; `exact` when it lists just those. */
  seeAll: Record<string, { href: string; exact: boolean }>
  canOpenQuotes: boolean
  /** What the leads looked like when the page was made (see LiveRefresh). */
  mark: string
}) {
  const [, start] = useTransition()
  const [moves, addMove] = useOptimistic<Move[], Move>([], (cur, m) => [...cur.filter((x) => x.id !== m.id), m])
  const [drag, setDrag] = useState<{ id: string; from: string } | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [active, setActive] = useState(columns[0]?.key ?? '')

  // The board as it will be once the moves in flight land.
  const shown = useMemo(() => applyMoves(columns, moves, group, reps), [columns, moves, group, reps])
  const items = useMemo(() => new Map(shown.flatMap((c) => c.items.map((i) => [i.id, { item: i, col: c.key }] as const))), [shown])
  const label = (key: string) => columns.find((c) => c.key === key)?.label ?? targets.find((t) => t.key === key)?.label ?? key
  const activeKey = shown.some((c) => c.key === active) ? active : (shown[0]?.key ?? '')

  const mayWork = (item: LeadItem) => !perms.limitedToOwn || !item.owner || item.owner.id === perms.myStaffId
  const repIds = useMemo(() => new Set(reps.filter((r) => r.active).map((r) => r.id)), [reps])

  /** Whether this person can move the card from one column to the other. */
  const allowed = (item: LeadItem, from: string, to: string): boolean => {
    if (from === to || !perms.ready && group === 'owner') return false
    if (group === 'status') return mayWork(item) && targets.some((t) => t.key === to)
    if (perms.canAssign) return to === 'unclaimed' || repIds.has(to)
    if (perms.canClaim && perms.myStaffId) return (from === 'unclaimed' && to === perms.myStaffId) || (from === perms.myStaffId && to === 'unclaimed')
    return false
  }

  /** The server call for a move, and the one that puts it back. */
  const calls = (item: LeadItem, from: string, to: string): { go: () => Promise<ActionResult>; back: () => Promise<ActionResult> } => {
    if (group === 'status') return { go: () => setLeadStatus(item.id, to), back: () => setLeadStatus(item.id, from) }
    const ownerOf = (key: string) => (key === 'unclaimed' ? null : key)
    if (perms.canAssign) return { go: () => assignLead(item.id, ownerOf(to), ownerOf(from)), back: () => assignLead(item.id, ownerOf(from), ownerOf(to)) }
    return to === 'unclaimed' ? { go: () => releaseLead(item.id), back: () => claimLead(item.id) } : { go: () => claimLead(item.id), back: () => releaseLead(item.id) }
  }

  /** Puts a move back (Undo), and says how that went. */
  const undo = (back: () => Promise<ActionResult>) => {
    start(async () => {
      const r = await back()
      showLeadToast(r.ok ? { tone: 'ok', text: 'Undone.' } : { tone: 'error', text: r.error })
    })
  }

  const move = (id: string, to: string) => {
    const found = items.get(id)
    if (!found || !allowed(found.item, found.col, to)) return
    const { item, col: from } = found
    const { go, back } = calls(item, from, to)
    // Any move to a closed stage, and every change of owner, can be undone.
    const closing = group === 'status' ? isClosedStatus(to) : true
    setBusy(id)
    start(async () => {
      addMove({ id, to })
      let r: ActionResult
      try {
        r = await go()
      } catch {
        // The connection dropped or the session ended: the card goes back where it was.
        showLeadToast({ tone: 'error', text: `${item.name} wasn’t moved: the admin couldn’t be reached. Check your connection and try again.` })
        return
      } finally {
        setBusy(null)
      }
      // A refusal comes with the board as it is now (the action re-renders it).
      if (!r.ok) {
        showLeadToast({ tone: 'error', text: r.error })
        return
      }
      const where = group === 'status' ? label(to) : to === 'unclaimed' ? 'Unclaimed' : label(to)
      showLeadToast({
        tone: 'ok',
        text: group === 'status' ? `${item.name} moved to ${where}.` : r.message ? `${item.name}: ${r.message}.` : `${item.name} moved to ${where}.`,
        undo: closing ? () => undo(back) : undefined,
      })
    })
  }

  /** Where a card can go from its "Move to…" menu. */
  const menuTargets = (item: LeadItem, from: string): { key: string; label: string }[] => {
    if (group === 'status') return targets.filter((t) => allowed(item, from, t.key))
    const all = [{ key: 'unclaimed', label: 'Unclaimed' }, ...reps.filter((r) => r.active).map((r) => ({ key: r.id, label: r.id === perms.myStaffId ? `${r.name} (you)` : r.name }))]
    return all.filter((t) => allowed(item, from, t.key))
  }

  if (!shown.length) {
    return <p className="adm-glass rounded-[10px] px-3 py-6 text-center text-[12.5px] text-adm-muted">No columns for this choice. Pick Everyone above to see every rep’s leads.</p>
  }

  // The Stage board in two rows (open steps, then closed); by rep, one row that wraps.
  const rows =
    group === 'status'
      ? [
          { key: 'open', label: 'Lead board: open steps', cols: shown.filter((c) => !c.closed) },
          { key: 'closed', label: 'Lead board: closed', cols: shown.filter((c) => c.closed) },
        ].filter((r) => r.cols.length > 0)
      : [{ key: 'reps', label: 'Lead board', cols: shown }]

  const column = (col: BoardColumn) => {
    const dropOk = drag ? (() => {
      const it = items.get(drag.id)
      return Boolean(it && allowed(it.item, drag.from, col.key))
    })() : false
    return (
      <section
        key={col.key}
        role="listitem"
        aria-label={`${col.label}: ${col.count} lead${col.count === 1 ? '' : 's'}${col.value ? `, ${money0(col.value)} in quotes` : ''}`}
        onDragOver={(e) => {
          if (!dropOk) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'move'
          if (over !== col.key) setOver(col.key)
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver((o) => (o === col.key ? null : o))
        }}
        onDrop={(e) => {
          e.preventDefault()
          const id = e.dataTransfer.getData('text/plain') || drag?.id
          setOver(null)
          setDrag(null)
          if (id && dropOk) move(id, col.key)
        }}
        className={twMerge(
          'adm-glass flex min-w-0 flex-col rounded-[10px] transition',
          col.closed ? 'min-h-[7rem]' : 'min-h-[12rem]',
          col.key !== activeKey && 'hidden md:flex',
          drag && !dropOk && 'opacity-60',
          over === col.key && 'ring-2 ring-adm-blue-bright/60',
        )}
      >
        <header className="flex items-center gap-1.5 border-b border-adm-line px-2.5 py-2">
          {group === 'status' ? (
            <span aria-hidden="true" className={twMerge('h-2 w-2 shrink-0 rounded-full', STAGE_DOT[col.key] ?? 'bg-adm-muted')} />
          ) : col.key === 'unclaimed' ? (
            <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full border border-dashed border-adm-muted" />
          ) : (
            <OwnerInitials owner={reps.find((r) => r.id === col.key) ?? { id: col.key, name: col.label, initials: col.label.slice(0, 2).toUpperCase(), active: false }} className="h-5 w-5 text-[9px]" />
          )}
          <h3 className="min-w-0 truncate text-[12.5px] font-semibold text-adm-ink">{col.label}</h3>
          <InfoTip label={col.label} help={{ what: col.help, points: ['The numbers: how many leads are in this column, and their quotes added up.'] }} size="xs" className="-my-1 -ml-1" />
          <span className="ml-auto shrink-0 text-right text-[11px] leading-tight tabular-nums text-adm-muted">
            <span className="font-semibold text-adm-text">{col.count}</span>
            {col.value > 0 && <span className="block">{money0(col.value)}</span>}
          </span>
        </header>
        <ul className="flex flex-1 flex-col gap-1.5 p-1.5">
          {col.items.map((item) => (
            <Card
              key={item.id}
              item={item}
              col={col.key}
              group={group}
              perms={perms}
              reps={reps}
              busy={busy === item.id}
              draggable={menuTargets(item, col.key).length > 0}
              targets={menuTargets(item, col.key)}
              canOpenQuotes={canOpenQuotes}
              onMove={(to) => move(item.id, to)}
              onDragStart={() => setDrag({ id: item.id, from: col.key })}
              onDragEnd={() => {
                setDrag(null)
                setOver(null)
              }}
            />
          ))}
          {col.items.length === 0 && (
            <li className="grid flex-1 place-items-center rounded-md border border-dashed border-adm-line px-3 py-6 text-center text-[11.5px] text-adm-faint">
              {drag && dropOk ? 'Drop it here' : 'Nothing here'}
            </li>
          )}
          {col.count > col.items.length && seeAll[col.key] && (
            <li className="pt-1 text-center">
              <Link href={seeAll[col.key].href} className="text-[11.5px] font-medium text-adm-blue-bright hover:underline">
                {/* Closed leads show by the dates picked, the list by every date: then it can hold more than the column. */}
                {seeAll[col.key].exact ? `See all ${col.count} in the list` : 'See them in the list'}
              </Link>
            </li>
          )}
        </ul>
      </section>
    )
  }

  return (
    <div>
      {/* Phones: one column at a time. */}
      <div className="mb-2 flex items-center gap-1.5 md:hidden">
        <button
          type="button"
          aria-label="Previous column"
          disabled={shown.findIndex((c) => c.key === activeKey) <= 0}
          onClick={() => setActive(shown[Math.max(0, shown.findIndex((c) => c.key === activeKey) - 1)].key)}
          className="grid h-9 w-9 shrink-0 place-items-center rounded-md border border-adm-line bg-adm-input text-adm-soft disabled:opacity-35"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
        <label className="min-w-0 flex-1">
          <span className="sr-only">Column to show</span>
          <select
            value={activeKey}
            onChange={(e) => setActive(e.target.value)}
            className="h-9 w-full rounded-md border border-adm-line bg-adm-input px-2 text-base font-medium text-adm-ink focus:border-adm-blue-bright focus:outline-none focus:ring-2 focus:ring-adm-blue-bright/25"
          >
            {shown.map((c) => (
              <option key={c.key} value={c.key}>
                {c.label} · {c.count}
                {c.value ? ` · ${money0(c.value)}` : ''}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          aria-label="Next column"
          disabled={shown.findIndex((c) => c.key === activeKey) >= shown.length - 1}
          onClick={() => setActive(shown[Math.min(shown.length - 1, shown.findIndex((c) => c.key === activeKey) + 1)].key)}
          className="grid h-9 w-9 shrink-0 place-items-center rounded-md border border-adm-line bg-adm-input text-adm-soft disabled:opacity-35"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>

      {/* Every column fits the box, so nothing slides sideways: on the Stage board the open steps share
          the first row and the closed ones (Won, Lost, Spam) a row below; by rep, the columns wrap. */}
      <div className="space-y-2 pb-3">
        {rows.map((row) => (
          <div
            key={row.key}
            role="list"
            aria-label={row.label}
            style={{ '--cols': row.cols.length } as CSSProperties}
            className={twMerge(
              'grid gap-2',
              row.key === 'reps' ? 'md:grid-cols-[repeat(auto-fill,minmax(13rem,1fr))]' : 'md:grid-cols-2 @3xl:grid-cols-[repeat(var(--cols),minmax(0,1fr))]',
            )}
          >
            {row.cols.map(column)}
          </div>
        ))}
      </div>

      <LiveRefresh paused={Boolean(drag) || busy !== null} mark={mark} />
    </div>
  )
}

function Card({
  item,
  col,
  group,
  perms,
  reps,
  busy,
  draggable,
  targets,
  canOpenQuotes,
  onMove,
  onDragStart,
  onDragEnd,
}: {
  item: LeadItem
  col: string
  group: Group
  perms: BoardPerms
  reps: OwnerRef[]
  busy: boolean
  draggable: boolean
  targets: { key: string; label: string }[]
  canOpenQuotes: boolean
  onMove: (to: string) => void
  onDragStart: () => void
  onDragEnd: () => void
}) {
  const t = TYPE_BADGE[item.type]
  const hot = item.hot.length > 0
  const mine = Boolean(item.owner && item.owner.id === perms.myStaffId)
  // A lost or cancelled quote: shown struck through, as it isn't in the column's total.
  const deadQuote = Boolean(item.quote && quoteValue(item.quote) === 0 && item.quote.total > 0)
  // A dealer lead's interest already starts with the business name.
  const interest = item.interest !== '—' ? item.interest : null
  const sub = [item.company && !interest?.includes(item.company) ? item.company : null, interest].filter(Boolean).join(' · ')
  return (
    <li
      draggable={draggable}
      onDragStart={(e) => {
        e.dataTransfer.setData('text/plain', item.id)
        e.dataTransfer.effectAllowed = 'move'
        onDragStart()
      }}
      onDragEnd={onDragEnd}
      className={twMerge(
        'relative rounded-lg border border-adm-line bg-adm-input/70 p-2 text-[12px] shadow-sm transition',
        draggable && 'cursor-grab active:cursor-grabbing',
        hot && 'border-l-[3px] border-l-adm-gold',
        busy && 'opacity-70',
      )}
    >
      <div className="flex items-start gap-1.5">
        <div className="min-w-0 flex-1">
          <Link href={`/portal/admin/leads/${item.id}/`} draggable={false} className="block truncate text-[12.5px] font-semibold text-adm-ink hover:text-adm-blue-bright hover:underline">
            {item.name}
          </Link>
          {sub && <p className="truncate text-[11.5px] text-adm-muted">{sub}</p>}
        </div>
        <span className="shrink-0 text-[10.5px] tabular-nums text-adm-faint" title={`Came in ${dateTime(item.createdAt)}`}>
          {item.age}
          <span className="sr-only"> old</span>
        </span>
      </div>

      {hot && (
        <p className="mt-1 flex flex-wrap items-center gap-1">
          {item.hot.map((f) => {
            const Icon = HOT_ICON[f]
            return (
              <span key={f} className="inline-flex items-center gap-0.5 rounded bg-adm-gold/12 px-1 py-0.5 text-[10px] font-semibold text-adm-gold-text ring-1 ring-inset ring-adm-gold/40">
                <Icon aria-hidden="true" className="h-3 w-3" />
                {HOT_LABEL[f]}
              </span>
            )
          })}
          {item.hot.includes('call') && (!perms.limitedToOwn || !item.owner || item.owner.id === perms.myStaffId) && perms.ready && (
            <CalledButton leadId={item.id} leadName={item.name} compact />
          )}
        </p>
      )}

      <div className="mt-1.5 flex flex-wrap items-center gap-1">
        <Badge tone={t.tone}>{t.label}</Badge>
        <span className="truncate text-[10.5px] text-adm-faint">{SOURCE_LABEL[item.source]}</span>
        {item.notice && <Badge tone="info">New for you</Badge>}
      </div>

      {item.referred && (
        <p className="mt-1 flex items-center gap-1 truncate text-[11px] text-adm-muted">
          <CornerDownRight aria-hidden="true" className="h-3 w-3 shrink-0" />
          <span className="truncate">Referred to {item.referred.name}</span>
        </p>
      )}

      <div className="mt-1.5 flex items-center gap-1.5">
        {item.quote ? (
          canOpenQuotes ? (
            <Link
              href={`/portal/admin/quotes/${item.quote.id}/`}
              draggable={false}
              className={twMerge('text-[12.5px] font-semibold tabular-nums text-adm-ink hover:text-adm-blue-bright hover:underline', deadQuote && 'font-normal text-adm-faint line-through')}
              title={deadQuote ? `Quote ${item.quote.number} was ${item.quote.status}: it doesn’t count in the column’s total` : `Quote ${item.quote.number}`}
            >
              {money0(item.quote.total)}
            </Link>
          ) : (
            <span
              className={twMerge('text-[12.5px] font-semibold tabular-nums text-adm-ink', deadQuote && 'font-normal text-adm-faint line-through')}
              title={deadQuote ? `Quote ${item.quote.number} was ${item.quote.status}: it doesn’t count in the column’s total` : `Quote ${item.quote.number}`}
            >
              {money0(item.quote.total)}
            </span>
          )
        ) : (
          <span className="text-[11px] text-adm-faint">No quote</span>
        )}
        {item.quote?.status === 'ordered' && <Badge tone="good">Ordered</Badge>}
        {item.quote?.status === 'checkout' && <Badge tone="warn">At checkout</Badge>}
        <span className="ml-auto">
          {perms.canClaim && !item.owner && !isClosedStatus(item.status) ? (
            <LeadOwnerControl leadId={item.id} leadName={item.name} owner={null} perms={perms} reps={reps} compact />
          ) : item.owner ? (
            <OwnerInitials owner={item.owner} you={mine} />
          ) : (
            <span className="text-[10.5px] text-adm-faint">Unclaimed</span>
          )}
        </span>
      </div>

      {targets.length > 0 && (
        <div className="mt-1.5 flex items-center gap-1.5">
          <select
            aria-label={`Move ${item.name} to…`}
            value=""
            disabled={busy}
            onChange={(e) => e.target.value && onMove(e.target.value)}
            className="h-8 min-w-0 flex-1 rounded-md border border-adm-line bg-adm-input px-1.5 text-base text-adm-soft focus:border-adm-blue-bright focus:outline-none focus:ring-2 focus:ring-adm-blue-bright/25 disabled:opacity-60 sm:h-7 sm:text-[11.5px]"
          >
            <option value="">{group === 'status' ? 'Move to…' : col === 'unclaimed' ? 'Give to…' : 'Move to…'}</option>
            {targets.map((t) => (
              <option key={t.key} value={t.key}>
                {t.label}
              </option>
            ))}
          </select>
          {busy && <Loader2 aria-label="Saving" className="h-3.5 w-3.5 shrink-0 animate-spin text-adm-muted" />}
        </div>
      )}
    </li>
  )
}

/** The columns with the moves in flight applied: each card taken out of its column and put at the top of its new one. */
function applyMoves(columns: BoardColumn[], moves: Move[], group: Group, reps: OwnerRef[]): BoardColumn[] {
  if (!moves.length) return columns
  const moving = new Map(moves.map((m) => [m.id, m.to]))
  const lifted = new Map<string, LeadItem>()
  const out = columns.map((c) => {
    const keep: LeadItem[] = []
    let count = c.count
    let value = c.value
    for (const i of c.items) {
      const to = moving.get(i.id)
      if (to && to !== c.key) {
        lifted.set(i.id, i)
        count--
        value -= quoteValue(i.quote)
      } else keep.push(i)
    }
    return { ...c, items: keep, count, value }
  })
  for (const [id, item] of lifted) {
    const to = moving.get(id)!
    const target = out.find((c) => c.key === to)
    if (!target) continue
    const moved: LeadItem =
      group === 'status'
        ? { ...item, status: to as LeadItem['status'] }
        : { ...item, owner: to === 'unclaimed' ? null : (reps.find((r) => r.id === to) ?? item.owner), notice: false }
    target.items = [moved, ...target.items]
    target.count++
    target.value += quoteValue(item.quote)
  }
  return out
}
