import type { CSSProperties } from 'react'
import { twMerge } from 'tailwind-merge'
import type { OwnerRef } from '@/lib/portal/admin/lead-stages'

/**
 * A lead owner's initials in a coloured circle (each person keeps their own
 * colour), with their name beside it unless `compact`. Plain module: used by
 * server pages and the board alike. The colours mix with the theme's ink, so
 * they read on the light and the dark admin.
 */

function hue(id: string): number {
  let h = 0
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0
  // Skip the gold band the admin uses for "what matters most".
  const hues = [205, 265, 330, 160, 15, 290, 185, 235]
  return hues[h % hues.length]
}

export function ownerStyle(id: string): CSSProperties {
  const h = hue(id)
  return {
    backgroundColor: `hsl(${h} 80% 55% / 0.16)`,
    color: `color-mix(in oklab, hsl(${h} 80% 55%) 55%, var(--adm-ink))`,
    boxShadow: `inset 0 0 0 1px hsl(${h} 70% 55% / 0.4)`,
  }
}

export function OwnerInitials({ owner, you, className }: { owner: OwnerRef; you?: boolean; className?: string }) {
  return (
    <span
      title={you ? `${owner.name} (you)` : owner.name}
      style={ownerStyle(owner.id)}
      className={twMerge('inline-grid h-6 w-6 shrink-0 place-items-center rounded-full text-[10px] font-bold tracking-wide', !owner.active && 'opacity-60', className)}
    >
      <span aria-hidden="true">{owner.initials}</span>
      <span className="sr-only">{you ? 'You' : owner.name}</span>
    </span>
  )
}

export function OwnerBadge({ owner, you, compact, className }: { owner: OwnerRef | null; you?: boolean; compact?: boolean; className?: string }) {
  if (!owner) return <span className={twMerge('text-[12px] text-adm-faint', className)}>Unclaimed</span>
  if (compact) return <OwnerInitials owner={owner} you={you} className={className} />
  return (
    <span className={twMerge('inline-flex min-w-0 items-center gap-1.5', className)}>
      <OwnerInitials owner={owner} you={you} />
      <span className="truncate text-[12.5px] font-medium text-adm-text">
        {you ? 'You' : owner.name}
        {!owner.active && <span className="ml-1 text-[11px] font-normal text-adm-faint">(not an active rep)</span>}
      </span>
    </span>
  )
}
