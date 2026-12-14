import React from 'react'
import { InfoTip, type Help } from '../InfoTip'
import type { ViewId } from './sections'

/**
 * Admin > Pricing's summary, for the right-hand panel (PagePanel): how quotes are priced right
 * now, each line with its "?" and a link to the view where it changes. Styled for the panel's
 * dark green glass, like the Activity rail's sections.
 */

const VIEW_LABEL: Partial<Record<ViewId, string>> = { 'price-list': 'Price list', 'price-book': 'Price book', settings: 'Settings', tiers: 'Tiers' }

export function SummaryRow({ label, help, value, sub, view }: { label: string; help: Help; value: React.ReactNode; sub?: React.ReactNode; view: ViewId }) {
  return (
    <section className="border-b border-adm-line px-3 py-3">
      <h3 className="flex items-center gap-0.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-adm-muted">
        {label}
        <InfoTip label={label} help={help} size="xs" tone="light" className="-my-1" />
        <a href={`#${view}`} className="ml-auto text-[11.5px] normal-case tracking-normal text-adm-blue-bright hover:underline">
          {VIEW_LABEL[view]} →
        </a>
      </h3>
      <p className="mt-1 text-[22px] font-bold leading-tight tracking-[-0.01em] text-adm-ink tabular-nums">{value}</p>
      {sub && <p className="mt-0.5 text-[12px] leading-snug text-adm-soft">{sub}</p>}
    </section>
  )
}
