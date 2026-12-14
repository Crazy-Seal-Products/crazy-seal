'use client'

import React from 'react'
import Link from 'next/link'
import { motion } from 'framer-motion'
import { AlertTriangle, ArrowRightLeft, ArrowUpRight, Camera, FolderKanban, ShieldCheck, type LucideIcon } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import type { PortalClaim, PortalRegistration, PortalTransfer } from '@/lib/contractor/warranties'
import { shortDate } from '@/lib/contractor/dates'
import { REGISTRATION_STATUS_HELP, registrationStatusLabel } from '@/lib/contractor/warranty-status'
import { EASE_OUT_EXPO } from '@/components/motion'
import { HelpLabel, InfoTip, Panel, StatusPill, ViewHeader, type Help } from '@/components/portal/ui'
import { portalButton, portalGhostButton } from '@/components/portal/portal-styles'

/** A registration's pill color; its words come from registrationStatusLabel. Needs more info is orange so it stands out. */
const REG_PILL: Record<string, string> = {
  submitted: 'processing',
  resubmitted: 'processing',
  approved: 'registered',
  flagged: 'denied',
  not_approved: 'draft',
}

/** Transfers have their own statuses (TRANSFER_STATUSES in lib/portal/admin/warranty.ts); processed is done. */
const TRANSFER_STATUS: Record<string, { pill: string; label: string }> = {
  submitted: { pill: 'processing', label: 'Submitted' },
  processed: { pill: 'registered', label: 'Transferred' },
  denied: { pill: 'draft', label: 'Denied' },
  approved: { pill: 'registered', label: 'Transferred' },
}

const CLAIM_STATUS: Record<string, { pill: string; label: string }> = {
  submitted: { pill: 'processing', label: 'Submitted' },
  in_review: { pill: 'shipped', label: 'In review' },
  resolved: { pill: 'won', label: 'Resolved' },
  denied: { pill: 'draft', label: 'Denied' },
}

/** The "?" notes on this page. */
const HELP = {
  register: 'Opens the form to register a finished roof. Have ready: the owner’s name, email and phone, the order number, and before and after photos.',
  claim: 'Opens the form to tell Crazy Seal about a problem with a Crazy Seal roof you installed.',
  registrations: 'Each finished roof registered for its 50 year warranty. A job can have only one.',
  owner: 'The roof or RV owner (your customer) the warranty is for, and their email. The certificate is in their name.',
  order: 'The number of the Crazy Seal order the products for this roof came from.',
  project: 'The job in your portal it belongs to, if it’s tied to one. Tap it to open the job.',
  filed: 'The day it was saved, and who on your team saved it.',
  regStatus: REGISTRATION_STATUS_HELP,
  certificate: {
    what: 'The owner’s 50 year warranty certificate, the same one we email them once Crazy Seal approves the warranty.',
    points: [
      'View: it’s approved. Tap to open the certificate, print it or share the link.',
      'Add photos: Crazy Seal needs more photos or details first. Tap to send them, from your phone if you like.',
      'After approval: Crazy Seal is still reviewing it. The certificate shows here once it’s approved.',
      'Doesn’t qualify: Crazy Seal’s team found it doesn’t qualify, so there’s no certificate. Ask Crazy Seal through Crazy Curtis, in the menu, to find out more.',
    ],
  },
  claims: 'Problems reported on Crazy Seal roofs. “Open” counts the claims that are Submitted or In review.',
  claimName: 'The owner the claim is for, and what’s wrong, as written when it was filed.',
  claimStatus: {
    what: 'Where the claim is at. Your customer gets an email each time Crazy Seal moves it on.',
    points: [
      'Submitted: Crazy Seal has it, but hasn’t started on it yet.',
      'In review: Crazy Seal is looking into it.',
      'Resolved: Crazy Seal has dealt with it.',
      'Denied: Crazy Seal can’t cover it under the warranty.',
    ],
  },
  transfers:
    'When a Crazy Seal roof is sold, the new owner can ask us to move the warranty into their name, on the Crazy Seal website. These are the ones for your orders or your email.',
  transferStatus: {
    what: 'Where the move is at.',
    points: [
      'Submitted: asked for, not done yet.',
      'Transferred: done. The warranty is in the new owner’s name.',
      'Denied: Crazy Seal didn’t move it.',
    ],
  },
} satisfies Record<string, Help>

/*
 * Below xl (lg for the shorter transfers table) each table row is a card: a small grid with the name and its status
 * on top and the rest under it, so the status is always on screen. The head row becomes a strip of the column names,
 * keeping their "?" notes. The class names are written out for each breakpoint so Tailwind finds them.
 */
const LAYOUT = {
  xl: {
    table: 'block w-full text-left text-sm text-[var(--p-ink)] xl:table',
    head: 'block xl:table-header-group',
    headRow: 'flex flex-wrap items-center gap-x-4 gap-y-1.5 border-b border-[var(--p-line)] bg-white/[0.03] px-5 py-3 xl:table-row xl:bg-transparent xl:p-0',
    lead: 'w-full p-0 text-left text-xs font-normal text-[var(--p-muted)] xl:hidden',
    th: 'block p-0 text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--p-muted)] xl:table-cell xl:px-3 xl:pb-3 xl:pt-4 xl:first:pl-5 xl:last:pr-5',
    thRight: 'xl:text-right',
    body: 'block xl:table-row-group',
    cell: 'block xl:table-cell xl:px-3 xl:py-3.5 xl:first:pl-5 xl:last:pr-5',
    label: 'mr-1.5 font-sans text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--p-muted)] xl:hidden',
    by: 'ml-1 text-xs text-[var(--p-muted)] xl:ml-0 xl:block',
    nowrap: 'xl:whitespace-nowrap',
  },
  lg: {
    table: 'block w-full text-left text-sm text-[var(--p-ink)] lg:table',
    head: 'block lg:table-header-group',
    headRow: 'flex flex-wrap items-center gap-x-4 gap-y-1.5 border-b border-[var(--p-line)] bg-white/[0.03] px-5 py-3 lg:table-row lg:bg-transparent lg:p-0',
    lead: 'w-full p-0 text-left text-xs font-normal text-[var(--p-muted)] lg:hidden',
    th: 'block p-0 text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--p-muted)] lg:table-cell lg:px-3 lg:pb-3 lg:pt-4 lg:first:pl-5 lg:last:pr-5',
    thRight: 'lg:text-right',
    body: 'block lg:table-row-group',
    cell: 'block lg:table-cell lg:px-3 lg:py-3.5 lg:first:pl-5 lg:last:pr-5',
    label: 'mr-1.5 font-sans text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--p-muted)] lg:hidden',
    by: 'ml-1 text-xs text-[var(--p-muted)] lg:ml-0 lg:block',
    nowrap: 'lg:whitespace-nowrap',
  },
}
const XL = LAYOUT.xl
const LG = LAYOUT.lg

/** Registrations and claims as cards: name and status on top; order, project and filed under them (in one line from sm). */
const CARD_XL = 'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 px-5 py-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] xl:table-row xl:p-0'
/** Transfers as cards: new owner and status on top; order and requested under them. */
const CARD_LG = 'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 px-5 py-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] lg:table-row lg:p-0'

function ProjectLink({ project }: { project: { id: string; name: string } | null }) {
  if (!project) return <span className="text-[var(--p-muted)] opacity-60">—</span>
  return (
    <Link
      href={`/portal/projects/${project.id}/`}
      className="inline-flex max-w-[14rem] items-center gap-1.5 rounded-full bg-white/[0.05] px-2.5 py-1 text-xs font-semibold text-[var(--p-ink)] ring-1 ring-white/10 transition hover:-translate-y-0.5 hover:ring-[var(--p-primary)]"
    >
      <FolderKanban className="h-3.5 w-3.5 shrink-0 text-[var(--p-accent)]" />
      <span className="truncate">{project.name}</span>
    </Link>
  )
}

function Badge({ icon: Icon, tone }: { icon: LucideIcon; tone: 'good' | 'active' | 'quiet' | 'warn' }) {
  return (
    <span
      className={twMerge(
        'grid h-9 w-9 shrink-0 place-items-center rounded-xl ring-1',
        tone === 'good' && 'bg-[var(--p-primary)] bg-[image:var(--p-primary-grad)] text-[var(--p-primary-ink)] shadow-[var(--p-glow)] ring-white/20',
        tone === 'active' && 'bg-[color-mix(in_oklab,var(--p-accent)_14%,transparent)] text-[var(--p-accent)] ring-[color-mix(in_oklab,var(--p-accent)_30%,transparent)]',
        tone === 'quiet' && 'bg-white/[0.05] text-[var(--p-muted)] ring-white/10',
        tone === 'warn' && 'bg-[rgba(255,106,61,0.12)] text-[#ff8a66] ring-[rgba(255,106,61,0.25)]',
      )}
    >
      <Icon className="h-4 w-4" />
    </span>
  )
}

function Section({
  title,
  count,
  delay,
  children,
  empty,
  help,
  helpLabel,
}: {
  title: string
  count: number
  delay: number
  children: React.ReactNode
  empty: React.ReactNode
  /** What the list is, behind a "?" after its title. */
  help?: Help
  helpLabel?: string
}) {
  return (
    <Panel className="mt-5 overflow-hidden !p-0 first:mt-0" delay={delay}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--p-line)] px-5 py-4">
        <h2 className="flex items-center gap-1 text-base font-bold text-[var(--p-ink)] md:text-lg">
          {title}
          {help && <InfoTip label={helpLabel ?? title} help={help} className="-my-1.5" />}
        </h2>
        <span className="rounded-full bg-white/[0.06] px-2.5 py-0.5 text-xs font-semibold tabular-nums text-[var(--p-muted)] ring-1 ring-white/10">{count}</span>
      </div>
      {count ? <div className="overflow-x-auto">{children}</div> : empty}
    </Panel>
  )
}

function Row({ index, className, children }: { index: number; className: string; children: React.ReactNode }) {
  return (
    <motion.tr
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.45, ease: EASE_OUT_EXPO, delay: 0.1 + Math.min(index, 12) * 0.035 }}
      className={twMerge('border-t border-white/[0.05] align-top transition-colors first:border-t-0 hover:bg-white/[0.03]', className)}
    >
      {children}
    </motion.tr>
  )
}

function EmptyNote({ children }: { children: React.ReactNode }) {
  return <p className="m-5 rounded-2xl border border-dashed border-[var(--p-line)] p-6 text-center text-sm text-[var(--p-muted)]">{children}</p>
}

/** The contractor's warranty registrations, claims and transfers (Thermo's warranties table). */
export function WarrantiesView({
  registrations,
  claims,
  transfers,
  canEdit,
}: {
  registrations: PortalRegistration[]
  claims: PortalClaim[]
  transfers: PortalTransfer[]
  canEdit: boolean
}) {
  const approved = registrations.filter((r) => r.status === 'approved').length
  const waiting = registrations.filter((r) => r.status === 'submitted' || r.status === 'resubmitted').length
  const needsMore = registrations.filter((r) => r.status === 'flagged')
  const openClaims = claims.filter((c) => c.status === 'submitted' || c.status === 'in_review').length
  const title = registrations.length
    ? `${approved} approved · ${waiting} pending review${needsMore.length ? ` · ${needsMore.length} need${needsMore.length === 1 ? 's' : ''} more info` : ''}`
    : 'Warranties'

  return (
    <>
      <ViewHeader
        kicker="50 year warranties"
        title={title}
        description="Every warranty your company has registered, and any claims. Register each finished roof: Crazy Seal reviews it, then emails the owner their certificate."
        helpLabel="the Warranties page"
        help={{
          what: 'The 50 year warranties filed for your company, by your team, or on your Crazy Seal orders, and any claims.',
          points: [
            'Register each finished roof. Your customer gets an email that we received it.',
            'Crazy Seal’s warranty team reviews each one. When it’s approved, your customer gets their certificate by email. The Status column shows where each one is.',
            'If the team needs more photos or details, the status says “Needs more info”. Tap “Add photos” to send them.',
            'If something goes wrong with a Crazy Seal roof, file a claim.',
            'The title counts approved warranties and the ones pending review, plus any that need more info from you.',
          ],
        }}
      >
        {canEdit && (
          <>
            <span className="inline-flex items-center gap-0.5">
              <Link href="/portal/warranties/new/" className={portalButton}>
                <ShieldCheck className="h-4 w-4" /> Register a warranty
              </Link>
              <InfoTip label="Register a warranty" help={HELP.register} />
            </span>
            <span className="inline-flex items-center gap-0.5">
              <Link href="/portal/warranties/new/?type=claim" className={portalGhostButton}>
                <AlertTriangle className="h-4 w-4" /> File a claim
              </Link>
              <InfoTip label="File a claim" help={HELP.claim} />
            </span>
          </>
        )}
      </ViewHeader>

      <div>
        {needsMore.length > 0 && (
          <Panel className="mb-5 ring-1 ring-[rgba(255,106,61,0.3)]" delay={0.02}>
            {/* Stacked on a phone (the button under the words), in one row from sm. */}
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <div className="flex min-w-0 flex-1 items-start gap-3">
                <Badge icon={Camera} tone="warn" />
                <p className="min-w-0 flex-1 text-sm text-[var(--p-ink)]">
                  <strong>
                    Crazy Seal needs more for {needsMore.length === 1 ? `${needsMore[0].name}’s warranty` : `${needsMore.length} warranties`}.
                  </strong>{' '}
                  <span className="text-[var(--p-muted)]">
                    {!canEdit
                      ? 'Someone on your team who can register warranties can add the photos or details the warranty team asked for.'
                      : needsMore.length === 1
                        ? 'Add the photos or details the warranty team asked for, and it goes back for review.'
                        : 'Tap “Add photos” on each one below. Once it’s sent, it goes back for review.'}
                  </span>
                </p>
              </div>
              {canEdit && needsMore.length === 1 && needsMore[0].moreInfoUrl && (
                <a href={needsMore[0].moreInfoUrl} target="_blank" rel="noopener noreferrer" className={twMerge(portalButton, 'justify-center')}>
                  <Camera className="h-4 w-4" /> Add photos
                </a>
              )}
            </div>
          </Panel>
        )}
        <Section
          title="Registrations"
          help={HELP.registrations}
          count={registrations.length}
          delay={0.05}
          empty={<EmptyNote>No warranties registered yet. Register a finished roof: Crazy Seal reviews it, then emails the owner their 50 year certificate.</EmptyNote>}
        >
          <table className={twMerge(XL.table, 'xl:min-w-[820px]')}>
            <thead className={XL.head}>
              <tr className={XL.headRow}>
                <th scope="col" className={XL.lead}>
                  Each card below shows these. Tap a ? to see what one means.
                </th>
                <th scope="col" className={XL.th}>
                  <HelpLabel help={HELP.owner}>Owner</HelpLabel>
                </th>
                <th scope="col" className={XL.th}>
                  <HelpLabel help={HELP.order}>Order</HelpLabel>
                </th>
                <th scope="col" className={XL.th}>
                  <HelpLabel help={HELP.project}>Project</HelpLabel>
                </th>
                <th scope="col" className={XL.th}>
                  <HelpLabel help={HELP.filed}>Filed</HelpLabel>
                </th>
                <th scope="col" className={XL.th}>
                  <HelpLabel help={HELP.regStatus}>Status</HelpLabel>
                </th>
                <th scope="col" className={twMerge(XL.th, XL.thRight)}>
                  <HelpLabel help={HELP.certificate}>Certificate</HelpLabel>
                </th>
              </tr>
            </thead>
            <tbody className={XL.body}>
              {registrations.map((r, i) => {
                const status = { pill: REG_PILL[r.status] ?? 'draft', label: registrationStatusLabel(r.status) }
                return (
                  <Row key={r.id} index={i} className={CARD_XL}>
                    <td className={twMerge(XL.cell, 'col-[1/2] row-start-1 sm:col-[1/4]')}>
                      <div className="flex items-center gap-3">
                        <Badge icon={ShieldCheck} tone={r.status === 'approved' ? 'good' : r.status === 'submitted' || r.status === 'resubmitted' ? 'active' : r.status === 'flagged' ? 'warn' : 'quiet'} />
                        <span className="min-w-0">
                          <span className="block truncate font-semibold">{r.name}</span>
                          {r.email && <span className="block max-w-[14rem] truncate text-xs text-[var(--p-muted)]">{r.email}</span>}
                        </span>
                      </div>
                    </td>
                    <td className={twMerge(XL.cell, 'col-[1/2] row-start-2 font-mono text-xs')}>
                      <span className={XL.label}>Order</span>
                      {r.orderNumber || <span className="text-[var(--p-muted)] opacity-60">—</span>}
                    </td>
                    <td className={twMerge(XL.cell, 'col-[1/-1] row-start-3 sm:col-[2/3] sm:row-start-2')}>
                      <span className={XL.label}>Project</span>
                      <ProjectLink project={r.project} />
                    </td>
                    <td className={twMerge(XL.cell, XL.nowrap, 'col-[1/-1] row-start-4 sm:col-[3/4] sm:row-start-2')}>
                      <span className={XL.label}>Filed</span>
                      {shortDate(r.createdAt)}
                      {r.filedBy && <span className={XL.by}>by {r.filedBy}</span>}
                    </td>
                    <td className={twMerge(XL.cell, 'col-[2/3] row-start-1 text-right sm:col-[4/5] xl:text-left')}>
                      <StatusPill status={status.pill} label={status.label} />
                    </td>
                    <td className={twMerge(XL.cell, 'col-[2/3] row-start-2 text-right sm:col-[4/5]')}>
                      {r.certificateUrl ? (
                        <a
                          href={r.certificateUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-[color-mix(in_oklab,var(--p-primary)_15%,transparent)] px-3 py-1.5 text-xs font-semibold text-[var(--p-primary)] ring-1 ring-[color-mix(in_oklab,var(--p-primary)_35%,transparent)] transition duration-300 hover:-translate-y-0.5 hover:shadow-[0_8px_20px_-10px_var(--p-primary)]"
                        >
                          View <ArrowUpRight className="h-3.5 w-3.5" />
                        </a>
                      ) : r.moreInfoUrl && canEdit ? (
                        <a
                          href={r.moreInfoUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-[rgba(255,106,61,0.12)] px-3 py-1.5 text-xs font-semibold text-[#ff8a66] ring-1 ring-[rgba(255,106,61,0.3)] transition duration-300 hover:-translate-y-0.5"
                        >
                          <Camera className="h-3.5 w-3.5" /> Add photos
                        </a>
                      ) : (
                        <span className="whitespace-nowrap text-xs text-[var(--p-muted)]">{r.moreInfoUrl ? 'Needs more info' : r.status === 'not_approved' ? 'Doesn’t qualify' : 'After approval'}</span>
                      )}
                    </td>
                  </Row>
                )
              })}
            </tbody>
          </table>
        </Section>

        <Section
          title={openClaims ? `Claims · ${openClaims} open` : 'Claims'}
          help={HELP.claims}
          helpLabel="Claims"
          count={claims.length}
          delay={0.1}
          empty={<EmptyNote>No claims. Good news.</EmptyNote>}
        >
          <table className={twMerge(XL.table, 'xl:min-w-[820px]')}>
            <thead className={XL.head}>
              <tr className={XL.headRow}>
                <th scope="col" className={XL.lead}>
                  Each card below shows these. Tap a ? to see what one means.
                </th>
                <th scope="col" className={XL.th}>
                  <HelpLabel help={HELP.claimName}>Claim</HelpLabel>
                </th>
                <th scope="col" className={XL.th}>
                  Order
                </th>
                <th scope="col" className={XL.th}>
                  Project
                </th>
                <th scope="col" className={XL.th}>
                  Filed
                </th>
                <th scope="col" className={twMerge(XL.th, XL.thRight)}>
                  <HelpLabel help={HELP.claimStatus}>Status</HelpLabel>
                </th>
              </tr>
            </thead>
            <tbody className={XL.body}>
              {claims.map((c, i) => {
                const status = CLAIM_STATUS[c.status] ?? { pill: 'draft', label: c.status }
                return (
                  <Row key={c.id} index={i} className={CARD_XL}>
                    <td className={twMerge(XL.cell, 'col-[1/2] row-start-1 sm:col-[1/4] xl:max-w-[22rem]')}>
                      <div className="flex items-start gap-3">
                        <Badge icon={AlertTriangle} tone={c.status === 'resolved' ? 'good' : c.status === 'denied' ? 'quiet' : 'warn'} />
                        <span className="min-w-0">
                          <span className="block truncate font-semibold">{c.name}</span>
                          {c.summary && <span className="mt-0.5 line-clamp-2 text-xs text-[var(--p-muted)]">{c.summary}</span>}
                        </span>
                      </div>
                    </td>
                    <td className={twMerge(XL.cell, 'col-[1/-1] row-start-2 font-mono text-xs sm:col-[1/2]')}>
                      <span className={XL.label}>Order</span>
                      {c.orderNumber || <span className="text-[var(--p-muted)] opacity-60">—</span>}
                    </td>
                    <td className={twMerge(XL.cell, 'col-[1/-1] row-start-3 sm:col-[2/3] sm:row-start-2')}>
                      <span className={XL.label}>Project</span>
                      <ProjectLink project={c.project} />
                    </td>
                    <td className={twMerge(XL.cell, XL.nowrap, 'col-[1/-1] row-start-4 sm:col-[3/4] sm:row-start-2')}>
                      <span className={XL.label}>Filed</span>
                      {shortDate(c.createdAt)}
                      {c.filedBy && <span className={XL.by}>by {c.filedBy}</span>}
                    </td>
                    <td className={twMerge(XL.cell, 'col-[2/3] row-start-1 text-right sm:col-[4/5]')}>
                      <StatusPill status={status.pill} label={status.label} />
                    </td>
                  </Row>
                )
              })}
            </tbody>
          </table>
        </Section>

        {transfers.length > 0 && (
          <Section title="Transfers" help={HELP.transfers} count={transfers.length} delay={0.15} empty={null}>
            <table className={twMerge(LG.table, 'lg:min-w-[640px]')}>
              <thead className={LG.head}>
                <tr className={LG.headRow}>
                <th scope="col" className={LG.lead}>
                  Each card below shows these. Tap a ? to see what one means.
                </th>
                  <th scope="col" className={LG.th}>
                    New owner
                  </th>
                  <th scope="col" className={LG.th}>
                    Order
                  </th>
                  <th scope="col" className={LG.th}>
                    Requested
                  </th>
                  <th scope="col" className={twMerge(LG.th, LG.thRight)}>
                    <HelpLabel help={HELP.transferStatus}>Status</HelpLabel>
                  </th>
                </tr>
              </thead>
              <tbody className={LG.body}>
                {transfers.map((t, i) => {
                  const status = TRANSFER_STATUS[t.status] ?? { pill: 'draft', label: t.status.replace(/_/g, ' ') }
                  return (
                    <Row key={t.id} index={i} className={CARD_LG}>
                      <td className={twMerge(LG.cell, 'col-[1/2] row-start-1 sm:col-[1/3]')}>
                        <div className="flex items-center gap-3">
                          <Badge icon={ArrowRightLeft} tone={t.status === 'processed' || t.status === 'approved' ? 'good' : 'active'} />
                          <span className="min-w-0">
                            <span className="block truncate font-semibold">To {t.newOwnerName}</span>
                            <span className="block max-w-[16rem] truncate text-xs text-[var(--p-muted)]">{t.newOwnerEmail}</span>
                          </span>
                        </div>
                      </td>
                      <td className={twMerge(LG.cell, 'col-[1/-1] row-start-2 font-mono text-xs sm:col-[1/2]')}>
                        <span className={LG.label}>Order</span>
                        {t.orderNumber || <span className="text-[var(--p-muted)] opacity-60">—</span>}
                      </td>
                      <td className={twMerge(LG.cell, LG.nowrap, 'col-[1/-1] row-start-3 sm:col-[2/3] sm:row-start-2')}>
                        <span className={LG.label}>Requested</span>
                        {shortDate(t.createdAt)}
                      </td>
                      <td className={twMerge(LG.cell, 'col-[2/3] row-start-1 text-right sm:col-[3/4]')}>
                        <StatusPill status={status.pill} label={status.label} />
                      </td>
                    </Row>
                  )
                })}
              </tbody>
            </table>
          </Section>
        )}
      </div>
      <p className="mt-4 px-1 text-xs text-[var(--p-muted)]">
        When you save a registration, the owner gets an email that we received it. Crazy Seal’s warranty team reviews it, and emails the owner their certificate once
        it’s approved. If the team needs more photos or details, you and the owner get an email with a link to add them. For a claim, the owner gets an email when you
        save it, and again when Crazy Seal moves it to In review, Resolved or Denied.
      </p>
    </>
  )
}
