'use client'

import React from 'react'
import Link from 'next/link'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { CalendarClock, ChevronLeft, ShoppingBag, Package, HardHat, ChevronRight, ExternalLink, FolderOpen, ShieldCheck, X, FileText, Mail, MessageSquareText, NotebookPen, Phone, PhoneCall, Send, Truck, UserPlus, Users } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { PAGE_SIZE, LIVE_LOG_TYPES, LIVE_RECORD_TYPES, type LiveLookupItem, type LiveLeadItem, type LiveLogItem, type LiveQuoteItem, type WorkItem } from '@/lib/agent/live/work'
import { APPLICATIONS, usd } from '@/lib/pricing/types'
import { followUpLabel } from '@/lib/portal/admin/format'
import { InfoTip } from '@/components/portal/admin/InfoTip'
import { Badge } from '@/components/portal/admin/ui'

const RECORD_LABEL = {
  customer: { title: 'Customer', icon: Users },
  warranty: { title: 'Warranty', icon: ShieldCheck },
  project: { title: 'Project', icon: FolderOpen },
  contractor: { title: 'Contractor', icon: HardHat },
  order: { title: 'Order', icon: ShoppingBag },
  saved_quote: { title: 'Saved quote', icon: FileText },
  lead_record: { title: 'Lead', icon: UserPlus },
  application: { title: 'Dealer application', icon: HardHat },
  product: { title: 'Product', icon: Package },
  followups: { title: 'My follow-ups', icon: CalendarClock },
}

export function panelTitle(w: WorkItem): string {
  if (w.kind === 'quote') return [w.saved?.number || 'Quote', w.draft.buyer.name].filter(Boolean).join(' · ')
  if (w.kind === 'log') return `Log · ${w.about.label}`
  if (w.kind === 'lead') return `Lead · ${w.name}`
  if (w.kind === 'followups') return RECORD_LABEL.followups.title
  return `${RECORD_LABEL[w.kind].title} · ${w.rows.length === 1 ? w.rows[0].title : 'Matches'}`
}

/** New and reopened panels come first, including when a quote is in progress. */
interface RecordControls {
  busy: boolean
  onSelect: (item: LiveLookupItem) => void
  onPage: (item: LiveLookupItem, page: number) => void
}

export function WorkBoard({ work, busy, onClose, onSelect, onPage }: RecordControls & {
  work: WorkItem[]
  onClose: (id: string) => void
}) {
  const reduce = useReducedMotion()
  const ordered = [...work].reverse()

  if (!work.length) {
    return (
      <div className="flex h-full min-h-[16rem] flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-adm-line bg-adm-ink/[0.015] p-6 text-center">
        <span className="grid size-12 place-items-center rounded-2xl bg-adm-ink/[0.05] text-adm-muted" aria-hidden="true">
          <NotebookPen className="size-6" />
        </span>
        <p className="max-w-sm text-[14px] leading-relaxed text-adm-muted">
          Ask Curtis to pull up a record or start a task. You can close a panel and ask him to bring it back.
        </p>
      </div>
    )
  }

  return (
    <ul className="space-y-3" aria-busy={busy}>
      <AnimatePresence initial={false}>
        {ordered.map((w) => (
          <motion.li key={w.id} className="relative [overflow-wrap:anywhere]" layout={!reduce} initial={reduce ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }}>
            {w.kind === 'quote' ? <QuoteCard item={w} /> : w.kind === 'log' ? <LogCard item={w} /> : w.kind === 'lead' ? <LeadCard item={w} /> : <RecordCard item={w} onSelect={onSelect} onPage={onPage} busy={busy} />}
            <button type="button" onClick={() => onClose(w.id)} aria-label={`Close ${panelTitle(w)}`} title="Close panel" className="absolute right-2 top-2.5 z-10 grid size-9 place-items-center rounded-lg text-adm-muted transition hover:bg-adm-ink/[0.07] hover:text-adm-ink">
              <X className="size-4" />
            </button>
          </motion.li>
        ))}
      </AnimatePresence>
    </ul>
  )
}

/** A work-board card: its colour comes from data-tone (globals.css, .adm-work). */
const CARD = 'adm-work overflow-hidden rounded-2xl'

/** A card's header: its icon in a coloured tile, a small line saying what it is, and the title. */
function CardHead({ icon: Icon, kicker, children, aside }: { icon: React.ComponentType<{ className?: string; strokeWidth?: number }>; kicker: React.ReactNode; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <header className="adm-work-head flex min-h-16 items-center gap-3 px-4 py-3.5 pr-12">
      <span aria-hidden="true" className="adm-work-icon grid size-10 shrink-0 place-items-center rounded-xl">
        <Icon className="size-5" strokeWidth={2.2} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="adm-work-kicker text-[11px] font-bold uppercase tracking-[0.08em]">{kicker}</p>
        <h3 className="mt-0.5 text-[16px] font-bold leading-snug text-adm-ink">{children}</h3>
      </div>
      {aside}
    </header>
  )
}

function RecordCard({ item, onSelect, onPage, busy }: RecordControls & { item: LiveLookupItem }) {
  const { title, icon: Icon } = RECORD_LABEL[item.kind]
  const followups = item.kind === 'followups'
  const { browse } = item
  const pages = browse ? Math.ceil(browse.total / PAGE_SIZE) : 1
  const choosing = !followups && (Boolean(browse) || item.rows.length > 1)
  return (
    <section className={CARD} data-tone={followups ? 'violet' : 'blue'} aria-label={title}>
      <CardHead
        icon={Icon}
        kicker={followups ? 'Your list' : choosing ? 'Pick one' : 'Record'}
        aside={
          (choosing || followups) && (
            <span className="rounded-full bg-adm-ink/[0.06] px-2.5 py-1 text-[12.5px] font-bold tabular-nums text-adm-ink">{(browse?.total ?? item.rows.length).toLocaleString('en-US')}</span>
          )
        }
      >
        {title}
        {choosing && ' matches'}
      </CardHead>
      {browse && pages > 1 && (
        <div className="adm-work-head flex items-center justify-between gap-2 px-3 py-1 text-sm">
          <button type="button" className="grid size-10 place-items-center rounded-lg hover:bg-adm-ink/5 disabled:opacity-30" aria-label="Previous page" disabled={busy || browse.page <= 1} onClick={() => onPage(item, browse.page - 1)}>
            <ChevronLeft className="size-4" />
          </button>
          <span className="tabular-nums text-adm-text" aria-live="polite">Page {browse.page} of {pages}</span>
          <button type="button" className="grid size-10 place-items-center rounded-lg hover:bg-adm-ink/5 disabled:opacity-30" aria-label="Next page" disabled={busy || browse.page >= pages} onClick={() => onPage(item, browse.page + 1)}>
            <ChevronRight className="size-4" />
          </button>
        </div>
      )}
      {choosing && <p className="px-4 pt-3 text-[13px] text-adm-muted">Say which one you want or tap a name for details.</p>}
      {!item.rows.length && <p className="p-4 text-[14px] text-adm-muted">No open follow-ups.</p>}
      <div className="divide-y divide-adm-line-soft">
        {item.rows.map((row, index) => {
          const heading = (
            <span className="min-w-0 flex-1">
              <span className={twMerge('block font-semibold leading-snug text-adm-ink', choosing || followups ? 'text-base' : 'text-xl')}>{row.title}</span>
              {row.subtitle && <span className="mt-1 block text-sm text-adm-muted">{followups ? `Follow up ${followUpLabel(row.subtitle)}` : row.subtitle}</span>}
            </span>
          )
          if (choosing) {
            return (
              <button
                key={row.id}
                type="button"
                onClick={() => onSelect({ ...item, browse: undefined, id: `${item.kind}-${row.id}`, rows: [row] })}
                className="group flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-adm-ink/[0.04]"
              >
                <span className="grid size-7 shrink-0 place-items-center rounded-full bg-adm-ink/[0.06] text-[12px] font-bold tabular-nums text-adm-muted group-hover:bg-adm-blue-bright/15 group-hover:text-adm-ink">{index + 1}</span>
                {heading}
                <ChevronRight className="size-4 shrink-0 text-adm-muted transition group-hover:translate-x-0.5 group-hover:text-adm-ink" />
              </button>
            )
          }
          return (
            <div key={row.id} className="@container p-4">
              {heading}
              <dl className={twMerge('mt-4 grid gap-x-5 gap-y-3', !followups && '@[30rem]:grid-cols-2')}>
                {Object.entries(row.fields ?? {}).map(([label, value]) => (
                  <div key={label} className={value.length > 56 ? 'col-span-full' : undefined}>
                    <dt className="text-[11px] font-semibold uppercase tracking-[0.06em] text-adm-muted">{label}</dt>
                    <dd className="mt-1 text-[15px] font-medium text-adm-ink">{value}</dd>
                  </div>
                ))}
              </dl>
              {row.admin_link && (
                <Link href={row.admin_link} className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-lg border border-adm-line bg-adm-input px-3 text-[13px] font-semibold text-adm-blue-bright transition hover:border-adm-blue-bright/60">
                  Open record <ChevronRight className="size-3.5" aria-hidden="true" />
                </Link>
              )}
            </div>
          )
        })}
      </div>
    </section>
  )
}

function QuoteCard({ item }: { item: LiveQuoteItem }) {
  const d = item.draft
  const p = item.preview
  const b = d.buyer
  const roofName = APPLICATIONS.find((a) => a.key === d.roof.application)?.label
  const status = item.status === 'sent' ? <Badge tone="good">Sent</Badge> : item.status === 'saved' ? <Badge tone="info">Saved · not sent</Badge> : <Badge tone="gold">Building</Badge>
  const total = p ? p.total : item.saved ? item.saved.total : null
  const place = [b.street, [b.city, b.state].filter(Boolean).join(', '), b.zip].filter(Boolean).join(' · ')

  return (
    <section className={CARD} data-tone={item.status === 'sent' ? 'green' : 'gold'} aria-label={item.saved ? `Quote ${item.saved.number}` : 'Quote being built'}>
      <header className="adm-work-head flex flex-wrap items-center gap-3 px-4 py-3.5 pr-12">
        <span aria-hidden="true" className="adm-work-icon grid size-10 shrink-0 place-items-center rounded-xl">
          <FileText className="size-5" strokeWidth={2.2} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="adm-work-kicker text-[11px] font-bold uppercase tracking-[0.08em]">Quote</p>
          <h3 className="mt-0.5 flex flex-wrap items-center gap-2 text-[16px] font-bold leading-snug text-adm-ink">
            {item.saved ? item.saved.number : 'New quote'}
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
          </h3>
        </div>
        {total != null && <span className="ml-auto text-right text-[24px] font-extrabold leading-none tracking-tight tabular-nums text-adm-ink">{usd(total)}</span>}
      </header>

      <div className="grid gap-x-6 gap-y-4 px-4 py-4 sm:grid-cols-2">
        <dl className="space-y-2 text-[13.5px]">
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
        <dl className="space-y-2 text-[13.5px]">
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

      {item.problem && <p className="mx-4 mb-4 rounded-xl bg-red-500/10 px-3.5 py-2.5 text-[13px] text-adm-red ring-1 ring-inset ring-red-400/30">{item.problem}</p>}

      {p && (
        <div className="adm-work-well mx-4 mb-4 rounded-xl px-3.5 py-3">
          <table className="w-full text-[13px]">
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
          <dl className="mt-2.5 space-y-1.5 border-t border-adm-line pt-2.5 text-[13px]">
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
            <div className="flex items-baseline justify-between pt-1 text-[16px] font-extrabold text-adm-ink">
              <dt>Total</dt>
              <dd className="tabular-nums">{usd(p.total)}</dd>
            </div>
          </dl>
          {p.handoff && <p className="mt-2 text-[12px] text-adm-gold-text">{p.handoff}</p>}
          {p.unavailable.length > 0 && <p className="mt-1 text-[12px] text-adm-red">Not in the store: {p.unavailable.join(', ')}. The quote goes to staff.</p>}
        </div>
      )}

      {item.status === 'draft' && item.missing.length > 0 && (
        <div className="adm-work-foot flex flex-wrap items-center gap-1.5 px-4 py-3 text-[12.5px]">
          <span className="mr-1 font-semibold text-adm-text">Still needed</span>
          {item.missing.map((m) => (
            <span key={m} className="rounded-full border border-dashed border-adm-gold/60 bg-adm-gold/10 px-2.5 py-0.5 font-medium text-adm-gold-text">
              {m}
            </span>
          ))}
        </div>
      )}

      {item.saved && (
        <footer className="adm-work-foot flex flex-wrap items-center gap-x-2 gap-y-2 px-4 py-3 text-[12.5px]">
          <Link href={item.saved.href} className={PILL}>
            Open {item.saved.number} <ExternalLink className="h-3 w-3" aria-hidden="true" />
          </Link>
          {item.saved.buyerLink && (
            <a href={item.saved.buyerLink} target="_blank" rel="noreferrer" className={PILL}>
              Buyer’s page <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
          )}
          {item.sent ? (
            <span className="ml-1 inline-flex items-center gap-1 font-medium text-adm-green">
              <Send className="h-3.5 w-3.5" aria-hidden="true" /> {item.sent.emailed ? `Emailed to ${item.sent.to}` : `Saved, but the email to ${item.sent.to} didn’t go`}
            </span>
          ) : (
            <span className="ml-1 text-adm-muted">Not sent yet. Say “send it” when you’re ready.</span>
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
    <section className={CARD} data-tone="cyan" aria-label={`${kind} logged`}>
      <CardHead icon={Icon} kicker={`${kind} logged · ${about}`}>
        {item.about.href ? (
          <Link href={item.about.href} className="hover:underline">
            {item.about.label}
          </Link>
        ) : (
          item.about.label
        )}
      </CardHead>
      <div className="grid gap-3 px-4 py-4">
        <p className="adm-work-well whitespace-pre-wrap rounded-xl px-3.5 py-2.5 text-[14px] leading-relaxed text-adm-text">{item.note}</p>
        {item.followUpOn && (
          <span className="inline-flex w-fit items-center gap-1.5 rounded-full bg-adm-gold/15 px-3 py-1 text-[12.5px] font-semibold text-adm-gold-text ring-1 ring-inset ring-adm-gold/40">
            <CalendarClock className="size-4" aria-hidden="true" /> Follow up {followUpLabel(item.followUpOn)}
          </span>
        )}
      </div>
    </section>
  )
}

function LeadCard({ item }: { item: LiveLeadItem }) {
  return (
    <section className={CARD} data-tone="green" aria-label="New lead">
      <CardHead icon={UserPlus} kicker="New lead">
        <Link href={item.href} className="hover:underline">
          {item.name}
          {item.company ? `, ${item.company}` : ''}
        </Link>
      </CardHead>
      <div className="grid gap-3 px-4 py-4">
        {(item.email || item.phone) && (
          <p className="flex flex-wrap gap-2 text-[13px] text-adm-text">
            {item.email && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-adm-ink/[0.05] px-3 py-1">
                <Mail className="size-3.5 text-adm-muted" aria-hidden="true" /> {item.email}
              </span>
            )}
            {item.phone && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-adm-ink/[0.05] px-3 py-1">
                <Phone className="size-3.5 text-adm-muted" aria-hidden="true" /> {item.phone}
              </span>
            )}
          </p>
        )}
        {item.interest && <p className="adm-work-well rounded-xl px-3.5 py-2.5 text-[14px] leading-relaxed text-adm-text">{item.interest}</p>}
        <Link href={item.href} className={twMerge(PILL, 'w-fit')}>
          Open lead <ChevronRight className="size-3.5" aria-hidden="true" />
        </Link>
      </div>
    </section>
  )
}

/** A small button-like link on a card's footer. */
const PILL = 'inline-flex h-9 items-center gap-1.5 rounded-lg border border-adm-line bg-adm-input px-3 text-[13px] font-semibold text-adm-blue-bright transition hover:border-adm-blue-bright/60'

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3">
      <dt className="w-16 shrink-0 pt-px text-[11px] font-semibold uppercase tracking-[0.06em] text-adm-muted">{label}</dt>
      <dd className="min-w-0 flex-1 break-words font-medium text-adm-ink">{children}</dd>
    </div>
  )
}

function Missing({ children }: { children: React.ReactNode }) {
  return <span className="italic text-adm-faint">{children}?</span>
}
