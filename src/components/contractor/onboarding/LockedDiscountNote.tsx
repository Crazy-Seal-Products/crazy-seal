import Link from 'next/link'
import { Lock } from 'lucide-react'
import { lockedPhrase, type GatedDiscount } from '@/lib/onboarding/gate'
import { GET_STARTED } from '@/lib/onboarding/steps'

/**
 * Where a price shows (the quote builder, the catalog): which of this
 * contractor's discounts wait for Qualified, and the way to get it. Nothing
 * when nothing is locked.
 */
export function LockedDiscountNote({ locked, className = 'mb-4', practice = false }: { locked: readonly GatedDiscount[]; className?: string; practice?: boolean }) {
  if (!locked.length) return null
  return (
    <p role="status" className={`flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl bg-[color-mix(in_oklab,var(--p-accent)_10%,transparent)] px-4 py-3 text-sm text-[var(--p-ink)] ring-1 ring-[color-mix(in_oklab,var(--p-accent)_28%,transparent)] ${className}`}>
      <Lock className="h-4 w-4 shrink-0 text-[var(--p-accent)]" />
      <span className="min-w-0 flex-1">
        Prices here leave out {lockedPhrase(locked)} until your company is Qualified.{practice ? ' Finishing these steps unlocks it.' : ' Getting started takes about 15 minutes.'}
      </span>
      {!practice && (
        <Link href={GET_STARTED} className="shrink-0 font-semibold text-[var(--p-accent)] hover:underline">
          Get started
        </Link>
      )}
    </p>
  )
}
