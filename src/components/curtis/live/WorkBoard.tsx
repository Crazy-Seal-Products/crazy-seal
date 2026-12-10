'use client'

import React from 'react'
import Link from 'next/link'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { CalendarClock, ExternalLink, FileText, Mail, MessageSquareText, NotebookPen, Phone, PhoneCall, Send, Truck, UserPlus, Users } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { LIVE_LOG_TYPES, LIVE_RECORD_TYPES, type LiveLeadItem, type LiveLogItem, type LiveQuoteItem, type WorkItem } from '@/lib/agent/live/work'
import { APPLICATIONS, usd } from '@/lib/pricing/types'
import { InfoTip } from '@/components/portal/admin/InfoTip'
import { Badge } from '@/components/portal/admin/ui'

/**
 * Curtis Live's work board: what he is building or has done in this
 * conversation, updating while the person talks. The quote being built sits
 * on top; everything else follows, newest first.
 */
export function WorkBoard({ work, busy }: { work: WorkItem[]; busy: boolean }) {
  const reduce = useReducedMotion()
  const open = [...work].reverse().find((w): w is LiveQuoteItem => w.kind === 'quote' && w.status === 'draft') ?? null
  const rest = [...work].reverse().filter((w) => w !== open)
  const ordered = open ? [open, ...rest] : rest

  if (!work.length) {
    return (
      <div className="flex h-full min-h-[16rem] flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-adm-line p-6 text-center">
        <NotebookPen className="h-7 w-7 text-adm-faint" aria-hidden="true" />
        <p className="max-w-sm text-[13.5px] leading-relaxed text-adm-muted">
          Quotes, notes and new leads show up here as Curtis Live works on them. Tell him who it’s for and about the roof, and watch the quote fill in.
        </p>
      </div>
    )
  }

  return (
    <ul className="space-y-3" aria-busy={busy}>
      <AnimatePresence initial={false}>
        {ordered.map((w) => (
          <motion.li key={w.id} layout={!reduce} initial={reduce ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }}>
            {w.kind === 'quote' ? <QuoteCard item={w} /> : w.kind === 'log' ? <LogCard item={w} /> : <LeadCard item={w} />}
          </motion.li>
        ))}
      </AnimatePresence>
    </ul>
  )
}

const CARD = 'adm-glass overflow-hidden rounded-2xl border border-adm-line'

function QuoteCard({ item }: { item: LiveQuoteItem }) {
  const d = item.draft
  const p = item.preview
  const b = d.buyer
  const roofName = APPLICATIONS.find((a) => a.key === d.roof.application)?.label
  const status =
    item.status === 'sent' ? (
      <Badge tone="good">Sent</Badge>
    ) : item.status === 'saved' ? (
      <Badge tone="info">Saved · not sent</Badge>
    ) : (
      <Badge tone="gold">Building</Badge>
    )
  const place = [b.street, [b.city, b.state].filter(Boolean).join(', '), b.zip].filter(Boolean).join(' · ')

  return (
    <section className={CARD} aria-label={item.saved ? `Quote ${item.saved.number}` : 'Quote being built'}>
      <header className="flex flex-wrap items-center gap-2 border-b border-adm-line px-4 py-3">
        <FileText className="h-4 w-4 text-adm-gold" aria-hidden="true" />
        <h3 className="text-[14px] font-semibold text-adm-ink">{item.saved ? item.saved.number : 'New quote'}</h3>
        {status}
        <InfoTip
          label="this quote"
          size="xs"
          help={{
            what: 'The quote Curtis Live is building, priced as you talk by the same pricing the quote builder uses.',
            points: [
              'Building: not saved yet. Tell him to make the quote when it’s right.',
              'Saved: it’s in Quotes, but the customer has nothing yet. Say “send it” and say yes to the card.',
              'Sent: the customer has the email with the quote, its pay link and the 72-hour price lock.',
              'To change a saved quote, open it and press Edit, or ask Curtis for a new one.',
            ],
          }}
        />
        <span className="ml-auto text-right">
          {p ? <span className="block text-[18px] font-semibold tabular-nums text-adm-ink">{usd(p.total)}</span> : item.saved ? <span className="block text-[18px] font-semibold tabular-nums text-adm-ink">{usd(item.saved.total)}</span> : null}
        </span>
      </header>

      <div className="grid gap-4 px-4 py-3 sm:grid-cols-2">
        <dl className="space-y-1.5 text-[13px]">
          <Row label="For">
            {d.audience === 'contractor' ? (
              <span className="flex items-center gap-1.5">
                <Users className="h-3.5 w-3.5 text-adm-muted" aria-hidden="true" />
                {d.contractor?.name ?? <Missing>which contractor</Missing>}
                {b.name ? <span className="text-adm-muted">· {b.name}</span> : null}
              </span>
            ) : (
              (b.name ?? <Missing>name</Missing>)
            )}
          </Row>
          {b.company && d.audience !== 'contractor' && <Row label="Company">{b.company}</Row>}
          <Row label="Email">{b.email ?? <Missing>email</Missing>}</Row>
          {b.phone && <Row label="Phone">{b.phone}</Row>}
          {place && <Row label="Ship to">{place}</Row>}
        </dl>
        <dl className="space-y-1.5 text-[13px]">
          <Row label="Roof">{roofName ?? <Missing>RV or flat roof</Missing>}</Row>
          <Row label="Over">{d.roof.installMethod ? (d.roof.installMethod === 'direct-to-deck' ? 'Bare wood decking' : 'The existing roof') : <Missing>existing roof or deck</Missing>}</Row>
          <Row label="Size">
            {d.roof.application === 'rv'
              ? d.roof.rvLengthFt != null
                ? `${d.roof.rvLengthFt} ft RV`
                : <Missing>length</Missing>
              : d.roof.sqft != null
                ? `${d.roof.sqft.toLocaleString('en-US')} sq ft`
                : <Missing>square feet</Missing>}
          </Row>
          {d.roof.application !== 'rv' && d.roof.seamsFt != null && d.roof.seamsFt > 0 && <Row label="Seams">{`${d.roof.seamsFt.toLocaleString('en-US')} ft`}</Row>}
          <Row label="Color">{d.roof.color ?? <Missing>White, Gray or Tan</Missing>}</Row>
        </dl>
      </div>

      {item.problem && <p className="mx-4 mb-3 rounded-lg bg-red-500/10 px-3 py-2 text-[12.5px] text-adm-red ring-1 ring-inset ring-red-400/30">{item.problem}</p>}

      {p && (
        <div className="border-t border-adm-line px-4 py-3">
          <table className="w-full text-[12.5px]">
            <caption className="sr-only">The kit</caption>
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-wide text-adm-faint">
                <th className="pb-1.5 font-medium">Item</th>
                <th className="pb-1.5 pl-2 text-right font-medium">Qty</th>
                <th className="hidden pb-1.5 pl-3 text-right font-medium sm:table-cell">Each</th>
                <th className="pb-1.5 pl-3 text-right font-medium">Total</th>
              </tr>
            </thead>
            <tbody>
              {p.lines.map((l, i) => (
                <tr key={i} className="border-t border-adm-line/60 align-top">
                  <td className="py-1.5 pr-2 text-adm-text">
                    {l.title}
                    <span className="block text-[11px] text-adm-faint">{l.detail}</span>
                  </td>
                  <td className="py-1.5 pl-2 text-right tabular-nums text-adm-text">{l.quantity}</td>
                  <td className="hidden py-1.5 pl-3 text-right tabular-nums text-adm-muted sm:table-cell">{usd(l.unitPrice)}</td>
                  <td className="py-1.5 pl-3 text-right tabular-nums text-adm-ink">{usd(l.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <dl className="mt-2 space-y-1 border-t border-adm-line pt-2 text-[12.5px]">
            {p.discountPct > 0 && (
              <div className="flex justify-between text-adm-green">
                <dt>
                  {p.discountName ?? 'Discount'} ({p.discountPct}%)
                </dt>
                <dd className="tabular-nums">−{usd(p.discountTotal)}</dd>
              </div>
            )}
            <div className="flex justify-between text-adm-text">
              <dt className="flex items-center gap-1.5">
                <Truck className="h-3.5 w-3.5 text-adm-muted" aria-hidden="true" /> Shipping
              </dt>
              <dd className="tabular-nums">{p.shipping === 'free' ? 'Free' : p.shippingTotal != null ? usd(p.shippingTotal) : 'Freight, priced by staff'}</dd>
            </div>
            <div className="flex justify-between text-[14px] font-semibold text-adm-ink">
              <dt>Total</dt>
              <dd className="tabular-nums">{usd(p.total)}</dd>
            </div>
          </dl>
          {p.handoff && <p className="mt-2 text-[12px] text-adm-gold-text">{p.handoff}</p>}
          {p.unavailable.length > 0 && <p className="mt-1 text-[12px] text-adm-red">Not in the store: {p.unavailable.join(', ')}. The quote goes to staff.</p>}
        </div>
      )}

      {item.status === 'draft' && item.missing.length > 0 && (
        <div className="border-t border-adm-line px-4 py-2.5 text-[12.5px] text-adm-muted">
          <span className="font-medium text-adm-text">Still needed: </span>
          {item.missing.join(' · ')}
        </div>
      )}

      {item.saved && (
        <footer className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-adm-line px-4 py-2.5 text-[12.5px]">
          <Link href={item.saved.href} className="inline-flex items-center gap-1 font-medium text-adm-blue-bright hover:underline">
            Open {item.saved.number} <ExternalLink className="h-3 w-3" aria-hidden="true" />
          </Link>
          {item.saved.buyerLink && (
            <a href={item.saved.buyerLink} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-adm-blue-bright hover:underline">
              Buyer’s page <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
          )}
          {item.sent ? (
            <span className="inline-flex items-center gap-1 text-adm-green">
              <Send className="h-3.5 w-3.5" aria-hidden="true" /> {item.sent.emailed ? `Emailed to ${item.sent.to}` : `Saved, but the email to ${item.sent.to} didn’t go`}
            </span>
          ) : (
            <span className="text-adm-muted">Not sent yet. Say “send it” when you’re ready.</span>
          )}
        </footer>
      )}
    </section>
  )
}

const LOG_ICON: Record<LiveLogItem['type'], React.ComponentType<{ className?: string }>> = {
  call: PhoneCall,
  note: NotebookPen,
  email: Mail,
  text: MessageSquareText,
  visit: Users,
  meeting: Users,
}

function LogCard({ item }: { item: LiveLogItem }) {
  const Icon = LOG_ICON[item.type]
  const kind = LIVE_LOG_TYPES.find((t) => t.key === item.type)?.label ?? 'Note'
  const about = LIVE_RECORD_TYPES.find((t) => t.key === item.about.type)?.label ?? 'Other'
  return (
    <section className={twMerge(CARD, 'px-4 py-3')} aria-label={`${kind} logged`}>
      <div className="flex flex-wrap items-center gap-2">
        <Icon className="h-4 w-4 text-adm-blue-bright" aria-hidden="true" />
        <h3 className="text-[13.5px] font-semibold text-adm-ink">{kind} logged</h3>
        <span className="text-[12.5px] text-adm-muted">
          {about}:{' '}
          {item.about.href ? (
            <Link href={item.about.href} className="text-adm-blue-bright hover:underline">
              {item.about.label}
            </Link>
          ) : (
            item.about.label
          )}
        </span>
        {item.followUpOn && (
          <span className="ml-auto inline-flex items-center gap-1 text-[12px] font-medium text-adm-gold-text">
            <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" /> Follow up {followUpLabel(item.followUpOn)}
          </span>
        )}
      </div>
      <p className="mt-1.5 whitespace-pre-wrap text-[13px] leading-relaxed text-adm-text">{item.note}</p>
    </section>
  )
}

function LeadCard({ item }: { item: LiveLeadItem }) {
  return (
    <section className={twMerge(CARD, 'px-4 py-3')} aria-label="New lead">
      <div className="flex flex-wrap items-center gap-2">
        <UserPlus className="h-4 w-4 text-adm-green" aria-hidden="true" />
        <h3 className="text-[13.5px] font-semibold text-adm-ink">New lead</h3>
        <Link href={item.href} className="text-[13px] font-medium text-adm-blue-bright hover:underline">
          {item.name}
          {item.company ? `, ${item.company}` : ''}
        </Link>
      </div>
      <p className="mt-1 flex flex-wrap gap-x-3 text-[12.5px] text-adm-muted">
        {item.email && (
          <span className="inline-flex items-center gap-1">
            <Mail className="h-3.5 w-3.5" aria-hidden="true" /> {item.email}
          </span>
        )}
        {item.phone && (
          <span className="inline-flex items-center gap-1">
            <Phone className="h-3.5 w-3.5" aria-hidden="true" /> {item.phone}
          </span>
        )}
      </p>
      {item.interest && <p className="mt-1.5 text-[13px] leading-relaxed text-adm-text">{item.interest}</p>}
    </section>
  )
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3">
      <dt className="w-16 shrink-0 text-adm-faint">{label}</dt>
      <dd className="min-w-0 flex-1 break-words text-adm-text">{children}</dd>
    </div>
  )
}

function Missing({ children }: { children: React.ReactNode }) {
  return <span className="italic text-adm-faint">{children}?</span>
}

/** "today", "tomorrow", "Fri, Dec 12". */
export function followUpLabel(day: string, now = new Date()): string {
  const today = now.toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
  if (day === today) return 'today'
  const t = new Date(`${today}T12:00:00Z`)
  t.setUTCDate(t.getUTCDate() + 1)
  if (day === t.toISOString().slice(0, 10)) return 'tomorrow'
  const d = new Date(`${day}T12:00:00Z`)
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
}
