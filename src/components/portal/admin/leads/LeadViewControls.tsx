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
    'flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded px-2.5 py-1 text-[12px] font-medium transition',
    on
      ? 'bg-gradient-to-b from-adm-gold-bright to-adm-gold font-semibold text-adm-gold-ink shadow-[0_1px_8px_-2px_rgb(245_197_66/0.5)]'
      : 'text-adm-soft hover:text-adm-ink',
  )

/**
 * Board or List, and on the board, Group by Stage or Owner. Each choice is
 * remembered for the person (saveLeadView) and then opened. Plain links
 * underneath, so they still work before the page's JavaScript loads (they
 * just aren't remembered then).
 */
export function LeadViewControls({
  view,
  group,
  grouping = true,
  hrefs,
}: {
  view: 'board' | 'list'
  group: 'status' | 'owner'
  /** Offer Group by (not before migration 058, when leads have no owners). */
  grouping?: boolean
  hrefs: { board: string; list: string; status: string; owner: string }
}) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [shown, setShown] = useOptimistic({ view, group }, (cur, patch: Partial<{ view: 'board' | 'list'; group: 'status' | 'owner' }>) => ({ ...cur, ...patch }))

  const go = (patch: { view?: 'board' | 'list'; group?: 'status' | 'owner' }, href: string) => (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    e.preventDefault()
    const next = { view: patch.view ?? view, group: patch.group ?? group }
    start(async () => {
      setShown(patch)
      await saveLeadView(next.view, next.group)
      router.push(href, { scroll: false })
    })
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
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
            points: ['We remember which one you picked, on any computer you sign in on.'],
          }}
        />
      </span>
      {shown.view === 'board' && grouping && (
        <span className="inline-flex items-center gap-1">
          <span className="text-[11.5px] font-medium text-adm-muted">Group by</span>
          <nav aria-label="Group the board by" className={SEG}>
            <Link href={hrefs.status} scroll={false} onClick={go({ group: 'status' }, hrefs.status)} aria-current={shown.group === 'status' ? 'page' : undefined} className={segItem(shown.group === 'status')}>
              Stage
            </Link>
            <Link href={hrefs.owner} scroll={false} onClick={go({ group: 'owner' }, hrefs.owner)} aria-current={shown.group === 'owner' ? 'page' : undefined} className={segItem(shown.group === 'owner')}>
              Owner
            </Link>
          </nav>
          <InfoTip
            label="Group by"
            help={{
              what: 'How the board makes its columns.',
              points: [
                'Stage: a column for each step, from New to Won. Drag a card to move the lead to another step.',
                'Owner: a column for Unclaimed and one for each sales rep. Reps drag a card from Unclaimed to their own column to claim it; admins drag cards to assign them.',
              ],
            }}
          />
        </span>
      )}
      {pending && <Loader2 aria-label="Loading" className="h-3.5 w-3.5 animate-spin text-adm-muted" />}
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
        className="h-8 max-w-[13rem] rounded-md border border-adm-line bg-adm-input px-1.5 text-base text-adm-ink focus:border-adm-blue-bright focus:outline-none focus:ring-2 focus:ring-adm-blue-bright/25 disabled:opacity-60 sm:text-[12.5px]"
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
