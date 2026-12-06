'use client'

import React, { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Check } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { BORDER, hrefWith } from './ui'

const DAY = /^\d{4}-\d{2}-\d{2}$/

const field =
  'h-[26px] rounded bg-transparent px-1 text-[12px] font-medium tabular-nums text-adm-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-adm-blue-bright/40'

/**
 * Picks a Custom range's dates: a From and a To date field and Apply, which
 * sets the `from` and `to` search params (keeping the rest, back to page 1).
 * From can't be after To, and neither after today (store time, from the
 * server). Remount it with a key of the two dates so a new URL resets it.
 */
export function CustomRangePicker({
  from,
  to,
  today,
  min,
  base,
  params,
  className,
}: {
  /** The range shown now, YYYY-MM-DD. */
  from: string
  to: string
  today: string
  /** First day with data, if earlier days are empty. */
  min?: string | null
  base: string
  /** The page's other params, without `from` and `to`. */
  params: Record<string, string | undefined>
  className?: string
}) {
  const router = useRouter()
  const [start, setStart] = useState(from)
  const [end, setEnd] = useState(to)
  const valid = DAY.test(start) && DAY.test(end) && start <= end && end <= today
  const changed = start !== from || end !== to

  function apply(e: React.FormEvent) {
    e.preventDefault()
    if (!valid) return
    router.push(hrefWith(base, params, { from: start, to: end, page: undefined }), { scroll: false })
  }

  return (
    <form onSubmit={apply} aria-label="Custom dates" className={twMerge('flex flex-wrap items-center gap-1 rounded-md border bg-adm-input p-0.5 pl-1.5', BORDER, className)}>
      <label className="flex items-center gap-1 text-[11px] font-medium text-adm-muted">
        From
        <input type="date" value={start} min={min ?? undefined} max={end && end <= today ? end : today} onChange={(e) => setStart(e.target.value)} className={field} />
      </label>
      <label className="flex items-center gap-1 text-[11px] font-medium text-adm-muted">
        to
        <input type="date" value={end} min={start || min || undefined} max={today} onChange={(e) => setEnd(e.target.value)} className={field} />
      </label>
      <button
        type="submit"
        disabled={!valid || !changed}
        title={!valid ? 'Pick a From date on or before the To date, no later than today' : undefined}
        className="inline-flex h-[26px] items-center gap-1 rounded bg-adm-blue px-2.5 text-[12px] font-semibold text-white transition hover:brightness-110 disabled:cursor-default disabled:opacity-40"
      >
        <Check className="h-3.5 w-3.5" /> Apply
      </button>
    </form>
  )
}
