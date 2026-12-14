'use client'

import { useOptimistic, useTransition, type MouseEvent } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Columns3, List, Loader2 } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { saveLeadView } from '@/lib/portal/admin/lead-actions'
import { InfoTip } from '../InfoTip'
import { BORDER } from '../ui'

/** The admin's segmented look (as Segmented in ../ui), for links that also do something on click. */
const SEG = twMerge('flex max-w-full flex-wrap gap-y-0.5 rounded-md border bg-adm-input p-0.5', BORDER)
const segItem = (on: boolean) =>
  twMerge(
    'flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded px-2.5 py-1 text-[12px] font-medium transition pointer-coarse:min-h-10',
    on
      ? 'bg-gradient-to-b from-adm-gold-bright to-adm-gold font-semibold text-adm-gold-ink shadow-[0_1px_8px_-2px_rgb(245_197_66/0.5)]'
      : 'text-adm-soft hover:text-adm-ink',
  )

type View = 'board' | 'list'
type Group = 'status' | 'owner'

/**
 * Opens a view or grouping and remembers it for the person (saveLeadView).
 * Plain links underneath, so they still work before the page's JavaScript
 * loads (they just aren't remembered then).
 */
function useLeadViewNav(view: View, group: Group) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [shown, setShown] = useOptimistic({ view, group }, (cur, patch: Partial<{ view: View; group: Group }>) => ({ ...cur, ...patch }))
  const go = (patch: { view?: View; group?: Group }, href: string) => (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    e.preventDefault()
    const next = { view: patch.view ?? view, group: patch.group ?? group }
    start(async () => {
      setShown(patch)
      await saveLeadView(next.view, next.group)
      router.push(href, { scroll: false })
    })
  }
  return { pending, shown, go }
}

/** A spinner in a slot that is always there, so nothing beside it moves while a view loads. */
function Busy({ on }: { on: boolean }) {
  return (
    <span aria-hidden={!on} className="inline-grid h-3.5 w-3.5 shrink-0 place-items-center">
      {on && <Loader2 aria-label="Loading" className="h-3.5 w-3.5 animate-spin text-adm-muted" />}
    </span>
  )
}

/**
 * Board or List, next to the date bar. It looks the same in both views, so
 * the date bar never moves; Group by is the board's own (LeadGroupControls).
 */
export function LeadViewControls({ view, group, hrefs }: { view: View; group: Group; hrefs: { board: string; list: string } }) {
  const { pending, shown, go } = useLeadViewNav(view, group)
  return (
    <span className="inline-flex items-center gap-0.5">
      <nav aria-label="Board or list" className={SEG}>
        <Link href={hrefs.board} scroll={false} onClick={go({ view: 'board' }, hrefs.board)} aria-current={shown.view === 'board' ? 'page' : undefined} className={segItem(shown.view === 'board')}>
          <Columns3 aria-hidden="true" className="h-3.5 w-3.5" /> Board
        </Link>
        <Link href={hrefs.list} scroll={false} onClick={go({ view: 'list' }, hrefs.list)} aria-current={shown.view === 'list' ? 'page' : undefined} className={segItem(shown.view === 'list')}>
          <List aria-hidden="true" className="h-3.5 w-3.5" /> List
        </Link>
      </nav>
      <InfoTip
        label="Board or List"
        help={{
          what: 'Board puts each stage in its own column, like Zoho. List shows the leads in rows, one under the other.',
          points: ['We remember which one you picked, on any computer you sign in on.', 'On the Board, “Group by” (with the filters below the box’s title) makes a column for each stage or each rep.'],
        }}
      />
      <Busy on={pending} />
    </span>
  )
}

/** On the board, in the box's filters: Group by Stage or Rep. */
export function LeadGroupControls({ group, hrefs }: { group: Group; hrefs: { status: string; owner: string } }) {
  const { pending, shown, go } = useLeadViewNav('board', group)
  return (
    <span className="inline-flex items-center gap-1">
      <span className="text-[11.5px] font-medium text-adm-muted">Group by</span>
      <nav aria-label="Group the board by" className={SEG}>
        <Link href={hrefs.status} scroll={false} onClick={go({ group: 'status' }, hrefs.status)} aria-current={shown.group === 'status' ? 'page' : undefined} className={segItem(shown.group === 'status')}>
          Stage
        </Link>
        <Link href={hrefs.owner} scroll={false} onClick={go({ group: 'owner' }, hrefs.owner)} aria-current={shown.group === 'owner' ? 'page' : undefined} className={segItem(shown.group === 'owner')}>
          Rep
        </Link>
      </nav>
      <InfoTip
        label="Group by"
        help={{
          what: 'How the board makes its columns.',
          points: [
            'Stage: a column for each step, from New to Won. Drag a card to move the lead to another step.',
            'Rep: a column for Unclaimed and one for each sales rep. Reps drag a card from Unclaimed to their own column to claim it; admins drag cards to assign them.',
          ],
        }}
      />
      <Busy on={pending} />
    </span>
  )
}

/** A dropdown filter that opens the page with its value (keeping the other filters). */
export function ParamSelect({
  label,
  options,
  value,
  hrefs,
  className,
}: {
  label: string
  options: readonly { key: string; label: string }[]
  value: string
  /** The page for each option. */
  hrefs: Record<string, string>
  className?: string
}) {
  const router = useRouter()
  const [pending, start] = useTransition()
  return (
    <label className={twMerge('inline-flex items-center gap-1.5', className)}>
      <span className="text-[11.5px] font-medium text-adm-muted">{label}</span>
      <select
        value={value}
        disabled={pending}
        onChange={(e) => {
          const href = hrefs[e.target.value]
          if (href) start(() => router.push(href, { scroll: false }))
        }}
        className="h-8 pointer-coarse:h-10 max-w-[13rem] rounded-md border border-adm-line bg-adm-input px-1.5 text-base text-adm-ink focus:border-adm-blue-bright focus:outline-none focus:ring-2 focus:ring-adm-blue-bright/25 disabled:opacity-60 sm:text-[12.5px]"
      >
        {options.map((o) => (
          <option key={o.key} value={o.key}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  )
}
