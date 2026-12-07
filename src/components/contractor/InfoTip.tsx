'use client'

import React from 'react'
import { createPortal } from 'react-dom'
import { twMerge } from 'tailwind-merge'
import { HelpTip, type Help, type HelpSkin } from '@/components/help/HelpTip'

export type { Help }

type Size = 'xs' | 'sm' | 'md'

// Big enough to tap with a thumb: many contractors use the portal on a phone.
const ICON: Record<Size, string> = { xs: 'h-3.5 w-3.5', sm: 'h-4 w-4', md: 'h-5 w-5' }
const HIT: Record<Size, string> = { xs: 'h-6 w-6', sm: 'h-7 w-7', md: 'h-8 w-8' }

/** The portal theme's colours (set by the portal frame), carried onto the note so it matches the page it opened from. */
const CARRY = ['--p-raised', '--p-surface', '--p-ink', '--p-muted', '--p-line', '--p-primary', '--p-accent'] as const

const SKIN = {
  note: 'z-[90] w-[min(22rem,calc(100vw-1rem))] rounded-2xl border border-[var(--p-line,rgba(255,255,255,0.14))] bg-[var(--p-raised,#03284A)] px-4 py-3.5 font-sans text-[14px] leading-relaxed text-[var(--p-ink,#F4F8FC)] shadow-[0_24px_60px_-20px_rgba(0,0,0,0.7)]',
  heading: 'mb-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--p-muted,#93ABC4)]',
  lead: 'font-medium',
  bullet: 'mt-[10px] bg-[var(--p-primary,#6DC015)]',
  mount: (note: React.ReactNode) => createPortal(note, document.body),
  carry: CARRY,
} satisfies Omit<HelpSkin, 'trigger' | 'icon'>

/**
 * The contractor portal's "?": plain-language help for one thing on a portal
 * page, written for a contractor who isn't used to computers. Tap or point at
 * it to read the note; tap anywhere else to close it. See HelpTip.
 */
export function InfoTip({ label, help, size = 'sm', className }: { label: string; help: Help; size?: Size; className?: string }) {
  const skin: HelpSkin = {
    ...SKIN,
    trigger: twMerge(
      'text-[var(--p-muted,#93ABC4)] hover:text-[var(--p-accent,#F9EA1C)] aria-expanded:text-[var(--p-accent,#F9EA1C)]',
      'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--p-primary,#6DC015)]',
      HIT[size],
    ),
    icon: ICON[size],
  }
  return <HelpTip label={label} help={help} skin={skin} className={className} />
}

/** A short label with a "?" after it: form fields, label/value rows, column heads, filter tabs. */
export function HelpLabel({ children, help, label, className }: { children: React.ReactNode; help: Help; label?: string; className?: string }) {
  return (
    <span className={twMerge('inline-flex items-center gap-0.5', className)}>
      {children}
      <InfoTip label={label ?? textOf(children, 'this')} help={help} size="xs" className="-my-1.5" />
    </span>
  )
}

/** A node's text when it's plain text, for the "?"'s name; otherwise the fallback. */
export function textOf(node: React.ReactNode, fallback: string): string {
  return typeof node === 'string' || typeof node === 'number' ? String(node) : fallback
}
