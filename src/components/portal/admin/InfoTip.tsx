'use client'

import React from 'react'
import { HelpTip, type Help, type HelpSkin } from '@/components/help/HelpTip'
import { AdminPortal } from './modal'

export type { Help }

type Size = 'xs' | 'sm' | 'md'
/** `light`: on the blue sidebar or the green activity rail, where the usual grey wouldn't show. */
type Tone = 'default' | 'light'

const ICON: Record<Size, string> = { xs: 'h-3.5 w-3.5', sm: 'h-[15px] w-[15px]', md: 'h-[18px] w-[18px]' }
// At least 24px to tap on a touch screen; the smallest stays compact where a mouse points at it.
const HIT: Record<Size, string> = { xs: 'h-5 w-5 pointer-coarse:h-6 pointer-coarse:w-6', sm: 'h-6 w-6', md: 'h-7 w-7' }
const TONE: Record<Tone, string> = {
  default: 'text-adm-muted hover:text-adm-blue-bright aria-expanded:text-adm-blue-bright',
  light: 'text-white/60 hover:text-white aria-expanded:text-white',
}

/** The admin's note: its glass panel, re-themed in <body> by AdminPortal. */
const NOTE = {
  note: 'adm-glass z-[70] w-[min(21rem,calc(100vw-1rem))] rounded-lg px-3.5 py-3 text-[13px] leading-relaxed text-adm-text shadow-2xl',
  heading: 'mb-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-adm-muted',
  lead: 'text-adm-ink',
  bullet: 'mt-[9px] bg-adm-blue-bright',
  mount: (note: React.ReactNode) => <AdminPortal>{note}</AdminPortal>,
} satisfies Omit<HelpSkin, 'trigger' | 'icon'>

/**
 * The admin's "?": plain-language help for one thing on an admin page,
 * written for someone on their first day who has never used Shopify or a
 * website admin. See HelpTip for how it behaves.
 */
export function InfoTip({
  label,
  help,
  size = 'sm',
  tone = 'default',
  className,
}: {
  /** What the "?" is about, e.g. "Orders". Read out as "About Orders". */
  label: string
  help: Help
  size?: Size
  tone?: Tone
  className?: string
}) {
  const skin: HelpSkin = {
    ...NOTE,
    trigger: `focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-adm-blue-bright/60 ${HIT[size]} ${TONE[tone]}`,
    icon: ICON[size],
  }
  return <HelpTip label={label} help={help} skin={skin} className={className} />
}
