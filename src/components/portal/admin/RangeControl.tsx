'use client'

import React, { useEffect, useRef, useState, useTransition } from 'react'
import Link, { useLinkStatus } from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { CalendarDays, X } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { RANGES, shortDatesLabel, type RangeKey } from '@/lib/portal/admin/ranges'
import { DateRangePicker } from './DateRangePicker'
import { InfoTip, type Help } from './InfoTip'
import { BORDER, hrefWith, SEGMENTS, segmentClass } from './ui'

/** A little less padding on a phone, so all four buttons and the "?" fit on one row. */
const TIGHT = 'relative overflow-hidden gap-1 px-1.5 sm:gap-1.5 sm:px-2.5'

/** What the "?" beside the dates says, unless a page has its own words. */
const DEFAULT_HELP: Help = {
  what: 'Pick which days the numbers cover.',
  points: [
    'Today: today so far.',
    'Month to date: from the 1st of this month to today.',
    'Year to date: from January 1 to today.',
    'Custom: any dates you like. Pick them on the calendar, or type them, then press Apply.',
    'Copy the page’s web address to share exactly these dates.',
  ],
}

/**
 * Every admin page's date filter: Today · Month to date · Year to date ·
 * Custom. The first three are links; Custom opens the date picker and, once
 * applied, shows the dates it covers. The page's URL holds the choice
 * (`range`, plus `from` and `to` for Custom), so a link always opens the same
 * view; the other params are kept, back to page 1.
 *
 * `clearable` is for the pages that list every date until dates are picked
 * (Orders, Sales history): no button is on then, and an "All dates" button
 * clears the dates again.
 */
export function RangeControl({
  value,
  window: shown,
  today,
  min,
  base,
  params,
  clearable = false,
  help = DEFAULT_HELP,
  className,
}: {
  /** The range on now; `all` means no date filter (only with `clearable`). */
  value: RangeKey | 'all'
  /** The dates on screen now, YYYY-MM-DD: Custom's label, and where the picker opens. */
  window: { from: string; to: string }
  /** Today in store time, from the server (so the browser's clock and time zone don't matter). */
  today: string
  /** The first day with data; the picker can't go earlier. */
  min?: string | null
  base: string
  /** The page's other params. Its range, from, to, day and page are replaced. */
  params: Record<string, string | undefined>
  clearable?: boolean
  help?: Help
  className?: string
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [pending, startTransition] = useTransition()
  // What was just clicked, shown as on while its page loads. Set only when the click really navigates here (not
  // a click that opens a new tab), and forgotten as soon as the page's address or dates change (the new page,
  // Back, or another link that got there first), so it can never light a range the page isn't showing.
  const search = useSearchParams()
  const now = `${value}:${shown.from}:${shown.to}:${search.toString()}`
  const [chosen, setChosen] = useState<{ at: string; key: RangeKey | 'all'; from?: string; to?: string } | null>(null)
  const [seen, setSeen] = useState(now)
  if (seen !== now) {
    setSeen(now)
    setChosen(null)
  }
  // A link elsewhere (the sidebar, say) or Back can overtake the click and land on this same address, which
  // wouldn't change `now`: drop the remembered click as soon as either happens.
  useEffect(() => {
    if (!chosen) return
    const drop = (e: Event) => {
      const t = e.target instanceof Element ? e.target : null
      if (e.type === 'click' && (!t?.closest('a[href]') || t.closest('[data-range-control]'))) return
      setChosen(null)
    }
    document.addEventListener('click', drop, true)
    window.addEventListener('popstate', drop)
    return () => {
      document.removeEventListener('click', drop, true)
      window.removeEventListener('popstate', drop)
    }
  }, [chosen])
  const live = chosen && chosen.at === now ? chosen : null
  const active = live?.key ?? value
  const customDates = live?.key === 'custom' ? { from: live.from!, to: live.to! } : value === 'custom' ? shown : null
  const trigger = useRef<HTMLButtonElement>(null)

  const keep = { ...params, range: undefined, from: undefined, to: undefined, day: undefined, page: undefined }
  const href = (key: RangeKey) => hrefWith(base, keep, { range: key })

  function apply(from: string, to: string) {
    setOpen(false)
    setChosen({ at: now, key: 'custom', from, to })
    startTransition(() => router.push(hrefWith(base, keep, { range: 'custom', from, to }), { scroll: false }))
  }

  return (
    <div data-range-control="" className={twMerge('flex max-w-full items-center gap-1', className)}>
      <nav aria-label="Dates" className={SEGMENTS}>
        {RANGES.filter((r) => r.key !== 'custom').map((r) => (
          <Link
            key={r.key}
            href={href(r.key)}
            scroll={false}
            aria-current={active === r.key ? 'page' : undefined}
            onNavigate={() => setChosen({ at: now, key: r.key })}
            className={twMerge(segmentClass(active === r.key), TIGHT)}
          >
            {r.label}
            <LinkPending />
          </Link>
        ))}
        <button
          ref={trigger}
          type="button"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-current={active === 'custom' ? 'true' : undefined}
          aria-label={customDates ? `Custom dates: ${shortDatesLabel(customDates.from, customDates.to, today)}. Change` : 'Custom dates'}
          onClick={() => setOpen((o) => !o)}
          className={twMerge(segmentClass(active === 'custom'), TIGHT, open && active !== 'custom' && 'bg-adm-ink/[0.06] text-adm-ink')}
        >
          <CalendarDays aria-hidden="true" className={twMerge('h-3.5 w-3.5 shrink-0 opacity-80', customDates && 'hidden sm:block')} />
          {customDates ? shortDatesLabel(customDates.from, customDates.to, today) : 'Custom'}
          <Shimmer on={pending} />
        </button>
      </nav>
      {clearable && active !== 'all' && (
        <Link
          href={hrefWith(base, keep, {})}
          scroll={false}
          onNavigate={() => setChosen({ at: now, key: 'all' })}
          title="Show every date again"
          className={twMerge(
            'relative inline-flex h-[30px] shrink-0 items-center gap-1 overflow-hidden rounded-md border bg-adm-input px-2 text-[12px] font-medium text-adm-soft transition hover:text-adm-ink',
            BORDER,
          )}
        >
          <X aria-hidden="true" className="h-3.5 w-3.5" />
          All dates
          <LinkPending />
        </Link>
      )}
      <InfoTip label="the dates" help={help} className="shrink-0" />
      {open && (
        <DateRangePicker
          anchor={trigger}
          from={(customDates ?? shown).from}
          to={(customDates ?? shown).to}
          today={today}
          min={min}
          onApply={apply}
          onCancel={() => setOpen(false)}
        />
      )}
    </div>
  )
}

/** A light sweeping across a range button while its page loads. */
function Shimmer({ on }: { on: boolean }) {
  return (
    <span aria-hidden="true" className={twMerge('pointer-events-none absolute inset-0 overflow-hidden rounded transition-opacity', on ? 'opacity-100' : 'opacity-0')}>
      {on && <span className="adm-shimmer absolute inset-0 bg-gradient-to-r from-transparent via-white/40 to-transparent" />}
    </span>
  )
}

function LinkPending() {
  const { pending } = useLinkStatus()
  return <Shimmer on={pending} />
}
