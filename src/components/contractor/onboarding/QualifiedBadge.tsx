import { BadgeCheck } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { STORE_TZ } from '@/lib/portal/admin/format'

/** The day, as the admin shows it (Crazy Seal's time zone), whichever server renders it. */
export function qualifiedDate(at: string): string {
  return new Date(at).toLocaleDateString('en-US', { timeZone: STORE_TZ, month: 'short', day: 'numeric', year: 'numeric' })
}

/** "Qualified": the company finished getting started (or Crazy Seal marked it), so its contractor discounts apply. */
export function QualifiedBadge({ at, className }: { at?: string | null; className?: string }) {
  return (
    <span
      className={twMerge(
        'inline-flex items-center gap-1.5 rounded-full bg-emerald-400/15 px-3 py-1 text-xs font-bold text-emerald-300 ring-1 ring-emerald-300/30',
        className,
      )}
    >
      <BadgeCheck className="h-4 w-4" /> Qualified{at ? ` since ${qualifiedDate(at)}` : ''}
    </span>
  )
}
