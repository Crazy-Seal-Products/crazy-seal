'use client'

import Link from 'next/link'
import { motion } from 'framer-motion'
import { ArrowRight, Calculator, ChevronRight, GraduationCap, LayoutGrid, LifeBuoy, Loader2, PackagePlus, Phone, ShieldCheck, ShoppingBag, type LucideIcon } from 'lucide-react'
import { InfoTip, type Help } from '@/components/contractor/InfoTip'
import { useSwitchView } from '@/components/contractor/ViewSwitch'
import { Panel, StatusPill } from '@/components/portal/ui'
import { money } from '@/components/portal/portal-styles'
import type { SimpleHomeData } from '@/lib/contractor/simple-home'

const EASE = [0.16, 1, 0.3, 1] as const

export interface SimpleHomeProps {
  firstName: string
  /** The company, or for an account on no team its business name or own name. */
  companyName: string
  data: SimpleHomeData
  /** What this person can open; a button only shows when they can. */
  can: { buildKit: boolean; quotes: boolean; orders: boolean; warranties: boolean; fileWarranty: boolean; training: boolean }
  /** A Team member: their company decides what they get, so say who to ask. */
  teamMember: boolean
  /** Their company turned their access off (they have their own account's things only). */
  accessOff: boolean
  supportPhone: string
  supportTel: string
  /** Shown first: a team's invitation waiting for an answer, or another part of the portal's card (onboarding's next step). */
  children?: React.ReactNode
}

interface Action {
  key: string
  href: string
  title: string
  text: string
  icon: LucideIcon
  badge?: string | null
  primary?: boolean
  help: Help
}

function plural(n: number, one: string, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`
}

/**
 * The simple portal's Home: big buttons for the few things most contractors
 * do (build a kit and save it as a quote, order it, follow warranties, get
 * help), the newest quotes to pick up where they left off, and a way to View
 * all. Laid out for a phone first: one button per row, each easy to hit with a
 * thumb; two or four across on bigger screens.
 */
export function SimpleHome({ firstName, companyName, data, can, teamMember, accessOff, supportPhone, supportTel, children }: SimpleHomeProps) {
  const actions: Action[] = []
  if (can.buildKit) {
    actions.push({
      key: 'build',
      href: '/portal/quotes/new/',
      title: 'Build a kit',
      text: 'Tell us about the roof and get your price for the materials. Save it as a quote.',
      icon: PackagePlus,
      primary: true,
      help: {
        what: 'Prices the Crazy Seal materials for one roof.',
        points: ['Answer a few questions about the roof: its size and what it’s made of.', 'You see your price right away, with your discount.', 'Tap Save to keep it as a quote. You can change it or order it later from My quotes.'],
      },
    })
  }
  if (can.quotes) {
    const open = data.quotes?.open ?? null
    actions.push({
      key: 'quotes',
      href: '/portal/quotes/',
      title: 'My quotes',
      text: 'Open a saved quote to change it, make a proposal, or order it.',
      icon: Calculator,
      badge: open === null ? null : open ? `${plural(open, 'open quote')}` : 'No open quotes',
      help: {
        what: 'Every quote you saved, newest first.',
        points: [
          'Open a quote to change the roof or the products, or to print a proposal for your customer.',
          can.orders ? 'To order, open the quote and tap Place order.' : 'Your company’s owner, or someone they allow, places the order.',
          'An open quote holds its price for a set time. After that you can refresh it at today’s price.',
        ],
      },
    })
  }
  if (can.orders) {
    const way = data.orders?.onTheWay ?? null
    actions.push({
      key: 'orders',
      href: '/portal/orders/',
      title: 'Orders',
      text: 'What you bought from Crazy Seal: paid, packed and shipped.',
      icon: ShoppingBag,
      badge: way === null ? null : way ? `${plural(way, 'order')} on the way` : data.orders?.total ? 'All delivered' : 'No orders yet',
      help: {
        what: 'Your orders with Crazy Seal and where each one is.',
        points: [
          'Each order shows whether it’s paid and whether it has shipped.',
          can.quotes ? 'To order, open a saved quote in My quotes and tap Place order.' : 'To order, open the quote from its job and tap Place order.',
        ],
      },
    })
  }
  if (can.warranties) {
    const waiting = data.warranties?.waiting ?? null
    actions.push({
      key: 'warranties',
      href: '/portal/warranties/',
      title: 'Warranties',
      text: can.fileWarranty ? 'File a warranty for a finished roof, and see where each one stands.' : 'See where each of your company’s warranties stands.',
      icon: ShieldCheck,
      badge: waiting ? `${plural(waiting, 'warranty', 'warranties')} waiting for review` : null,
      help: {
        what: 'The warranties for the roofs you finished.',
        points: [
          ...(can.fileWarranty ? ['Tap Register a warranty on the next page when a roof is done. Pick the order the materials came from.'] : []),
          'Each warranty shows where it stands: waiting for Crazy Seal’s review, approved, or needing something from you.',
        ],
      },
    })
  }
  if (can.training) {
    actions.push({
      key: 'training',
      href: '/portal/training/',
      title: 'Learn how',
      text: 'Short lessons: building a kit, ordering, putting on Crazy Seal and filing warranties.',
      icon: GraduationCap,
      help: { what: 'Crazy Seal’s training for contractors.', points: ['Watch a lesson whenever you have a few minutes. Most questions are answered there.', 'Still stuck? Tap Get help.'] },
    })
  }
  actions.push({
    key: 'help',
    href: '/portal/support/',
    title: 'Get help',
    text: 'Ask Crazy Seal a question, and see the answers to your past ones.',
    icon: LifeBuoy,
    help: { what: 'Help from Crazy Seal.', points: ['Ask a question in writing. Our answer shows up here and in your email.', `Rather talk? Call ${supportPhone}.`] },
  })

  const core = can.buildKit || can.quotes || can.orders || can.warranties

  return (
    <div className="space-y-6">
      {children}

      <motion.header initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease: EASE }}>
        <p className="text-[11px] font-semibold uppercase tracking-[0.28em] text-[var(--p-kicker)]">{companyName}</p>
        <h1 className="mt-2 flex items-center gap-1 text-2xl font-extrabold tracking-tight text-[var(--p-ink)] md:text-3xl">
          <span>Hi {firstName}. What do you need?</span>
          <InfoTip
            label="This page"
            className="-my-1"
            help={{
              what: 'Your home page, with a big button for each thing you do most.',
              points: [
                'Tap a button to go there. Tap Home in the menu to come back.',
                'Want every page, like jobs, customers and resources? Tap View all at the top. Tap Simple to come back. Your portal remembers which one you picked.',
                `Stuck? Tap a ? to read what something means, or call ${supportPhone}.`,
              ],
            }}
          />
        </h1>
      </motion.header>

      {accessOff && (
        <p role="status" className="rounded-2xl border border-[var(--p-line)] bg-[var(--p-raised)] p-4 text-sm text-[var(--p-ink)]">
          Your company turned off your access to its portal. You can still see your own orders and warranties here. To get back in, ask your company’s owner.
        </p>
      )}

      {teamMember && !core && (
        <p role="status" className="rounded-2xl border border-[var(--p-line)] bg-[var(--p-raised)] p-4 text-sm text-[var(--p-ink)]">
          Your company hasn’t turned on quotes, orders or warranties for you. Ask your company’s owner if you need them. Anything else they gave you is under View all, at the top.
        </p>
      )}

      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-label="What you can do">
        {actions.map((a, i) => (
          <ActionCard key={a.key} action={a} index={i} />
        ))}
      </ul>

      {data.quotes && data.quotes.recent.length > 0 && (
        <Panel delay={0.15}>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <h2 className="flex items-center gap-1 text-lg font-bold text-[var(--p-ink)]">
              Pick up where you left off
              <InfoTip
                label="Your newest quotes"
                className="-my-1.5"
                help={{
                  what: `Your ${data.quotes.recent.length} newest quotes. Tap one to open it.`,
                  points: [
                    'The amount is your Crazy Seal price for the materials, after your discount. No tax and no labor.',
                    'Open: the price is held, so you can order it. Ordered: the materials are bought. Price expired: open it to refresh the price.',
                  ],
                }}
              />
            </h2>
            <Link href="/portal/quotes/" className="inline-flex items-center gap-1 text-sm font-semibold text-[var(--p-primary)] hover:underline">
              All my quotes <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
          <ul className="mt-3 divide-y divide-[var(--p-line)]">
            {data.quotes.recent.map((q) => (
              <li key={q.id}>
                <Link href={`/portal/quotes/${q.id}/`} className="-mx-2 flex min-h-14 items-center gap-3 rounded-xl px-2 py-3 transition hover:bg-[color-mix(in_srgb,var(--p-ink)_5%,transparent)]">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold text-[var(--p-ink)]">{q.name}</span>
                    <span className="block font-mono text-xs text-[var(--p-muted)]">{q.number}</span>
                  </span>
                  <span className="hidden text-right text-sm font-semibold tabular-nums text-[var(--p-ink)] min-[380px]:block">{money(q.total)}</span>
                  <StatusPill status={q.pill} label={q.label} />
                  <ChevronRight className="h-4 w-4 shrink-0 text-[var(--p-muted)]" />
                </Link>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <div className="flex flex-col gap-3 rounded-3xl border border-dashed border-[var(--p-line)] p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 text-sm text-[var(--p-muted)]">
          <p className="font-semibold text-[var(--p-ink)]">Want every page?</p>
          <p className="mt-0.5">
            {teamMember
              ? 'View all shows every other page your company gave you, plus resources and rewards. Simple brings you back here.'
              : 'View all shows jobs, customers, resources and the rest of your portal. Simple brings you back here.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href={`tel:${supportTel}`}
            className="inline-flex min-h-11 items-center gap-2 rounded-full border border-[var(--p-line)] px-4 text-sm font-semibold text-[var(--p-ink)] transition hover:bg-[color-mix(in_srgb,var(--p-ink)_5%,transparent)]"
          >
            <Phone className="h-4 w-4" /> {supportPhone}
          </a>
          <ViewAllButton />
        </div>
      </div>
    </div>
  )
}

function ActionCard({ action: a, index }: { action: Action; index: number }) {
  const Icon = a.icon
  return (
    <motion.li className="relative" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease: EASE, delay: 0.05 + index * 0.05 }}>
      <Link
        href={a.href}
        className="group flex h-full min-h-[7.5rem] items-start gap-4 rounded-3xl border p-5 pr-12 transition duration-300 hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--p-primary)]"
        style={
          a.primary
            ? { background: 'var(--p-primary-grad)', borderColor: 'transparent', color: 'var(--p-primary-ink)', boxShadow: 'var(--p-glow)' }
            : { background: 'var(--p-panel)', borderColor: 'var(--p-line)', boxShadow: 'var(--p-shadow)' }
        }
      >
        <span
          className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl"
          style={a.primary ? { background: 'rgba(255,255,255,0.18)', color: 'var(--p-primary-ink)' } : { background: 'color-mix(in srgb, var(--p-primary) 14%, transparent)', color: 'var(--p-primary)' }}
        >
          <Icon className="h-6 w-6" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5 text-lg font-bold" style={{ color: a.primary ? 'var(--p-primary-ink)' : 'var(--p-ink)' }}>
            {a.title}
            <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
          </span>
          <span className="mt-1 block text-sm leading-snug" style={{ color: a.primary ? 'var(--p-primary-ink)' : 'var(--p-muted)', opacity: a.primary ? 0.9 : 1 }}>
            {a.text}
          </span>
          {a.badge && (
            <span
              className="mt-2.5 inline-block rounded-full px-2.5 py-1 text-xs font-semibold"
              style={a.primary ? { background: 'rgba(255,255,255,0.2)', color: 'var(--p-primary-ink)' } : { background: 'color-mix(in srgb, var(--p-accent) 16%, transparent)', color: 'var(--p-ink)' }}
            >
              {a.badge}
            </span>
          )}
        </span>
      </Link>
      {/* The "?" sits beside the button, never inside it, so tapping it doesn't open the page. */}
      <span className={a.primary ? '[--p-muted:var(--p-primary-ink)]' : undefined}>
        <InfoTip label={a.title} help={a.help} className="absolute right-3 top-3" />
      </span>
    </motion.li>
  )
}

function ViewAllButton() {
  const { pending, error, switchTo } = useSwitchView('simple')
  return (
    <span className="inline-flex flex-col items-start gap-1">
      <button
        type="button"
        disabled={pending}
        onClick={() => switchTo('full')}
        className="inline-flex min-h-11 items-center gap-2 rounded-full border border-[var(--p-line)] px-4 text-sm font-semibold text-[var(--p-ink)] transition hover:bg-[color-mix(in_srgb,var(--p-ink)_5%,transparent)] disabled:opacity-60"
      >
        {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <LayoutGrid className="h-4 w-4" />} View all
      </button>
      {error && (
        <span role="alert" className="text-xs text-red-300">
          {error}
        </span>
      )}
    </span>
  )
}
