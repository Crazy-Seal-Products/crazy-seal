'use client'

import Link from 'next/link'
import { motion } from 'framer-motion'
import { AlertTriangle, ChevronRight, Info, ShieldCheck } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import type { WarrantyPrefill } from '@/lib/contractor/warranties'
import { InfoTip, Panel, ViewHeader, type Help } from '@/components/portal/ui'
import { portalGhostButton } from '@/components/portal/portal-styles'
import { ClaimForm, RegisterWarrantyForm, type OrderChoice, type ProjectChoice } from './WarrantyForms'

/** The page's "?": what each form is for and what happens when you save it. */
const PAGE_HELP: Record<'registration' | 'claim', Help> = {
  registration: {
    what: 'Register a finished Crazy Seal roof for its 50 year warranty. Fill in each numbered step, then tap Register this warranty.',
    points: [
      'You fill it in for the roof or RV owner (your customer). The certificate is in their name.',
      'When you save, your customer gets an email that we received it. Crazy Seal’s warranty team reviews it and emails them the certificate once it’s approved.',
      'If the team needs more photos or details, you and your customer get an email with a link to add them.',
      'Each job can have only one warranty.',
      'You can’t change it here after you save. To fix a mistake, ask Crazy Seal through Crazy Curtis, in the menu.',
    ],
  },
  claim: {
    what: 'Tell Crazy Seal about a problem with a Crazy Seal roof you installed.',
    points: [
      'When you save, Crazy Seal’s warranty team gets it, and your customer gets an email saying we got it.',
      'Your customer gets another email when Crazy Seal starts on it, and when it’s resolved or denied.',
      'You can’t change a claim here after you save. To add something, ask Crazy Seal through Crazy Curtis, in the menu.',
    ],
  },
}

/** Register a warranty or file a claim, with a switch between the two. */
export function NewWarrantyView({
  type,
  projectParam,
  orderParam,
  projectAlreadyRegistered,
  projects,
  orders,
  prefill,
  installer,
}: {
  type: 'registration' | 'claim'
  projectParam: string | null
  /** The order it was opened for (from Orders), kept when switching forms. */
  orderParam: string | null
  projectAlreadyRegistered: boolean
  projects: ProjectChoice[]
  orders: OrderChoice[]
  prefill: WarrantyPrefill | null
  installer: { name: string; phone: string; email: string }
}) {
  const query = (t: 'registration' | 'claim') => {
    const params = new URLSearchParams()
    if (t === 'claim') params.set('type', 'claim')
    if (projectParam) params.set('project', projectParam)
    else if (orderParam) params.set('order', orderParam)
    const s = params.toString()
    return `/portal/warranties/new/${s ? `?${s}` : ''}`
  }

  return (
    <>
      <nav aria-label="Breadcrumb" className="mb-5 flex items-center gap-1.5 text-xs text-[var(--p-muted)]">
        <Link href="/portal/warranties/" className="transition hover:text-[var(--p-ink)]">
          Warranties
        </Link>
        <ChevronRight className="h-3.5 w-3.5" />
        <span className="text-[var(--p-ink)]">{type === 'claim' ? 'File a claim' : 'Register a warranty'}</span>
      </nav>
      <ViewHeader
        kicker={type === 'claim' ? 'Warranty claim' : '50 year warranty'}
        title={type === 'claim' ? 'File a warranty claim' : 'Register a 50 year warranty'}
        description={
          type === 'claim'
            ? 'Tell Crazy Seal what’s wrong with a roof you installed. Photos help the warranty team answer faster.'
            : 'Register every finished roof. Crazy Seal reviews it, then emails the owner their 50 year certificate.'
        }
        help={PAGE_HELP[type]}
      >
        <div className="flex items-center gap-0.5">
          <div className="relative flex rounded-full border border-[var(--p-line)] bg-black/20 p-1 shadow-[inset_0_1px_3px_rgba(0,0,0,0.35)]">
            {(['registration', 'claim'] as const).map((t) => {
              const Icon = t === 'claim' ? AlertTriangle : ShieldCheck
              return (
                <Link
                  key={t}
                  href={query(t)}
                  aria-current={type === t ? 'page' : undefined}
                  className={twMerge(
                    'relative inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold transition-colors',
                    type === t ? 'text-[var(--p-primary-ink,#fff)]' : 'text-[var(--p-muted)] hover:text-[var(--p-ink)]',
                  )}
                >
                  {type === t && (
                    <motion.span
                      layoutId="warranty-type-pill"
                      transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                      className="absolute inset-0 rounded-full bg-[var(--p-primary)] bg-[image:var(--p-primary-grad)] shadow-[var(--p-glow)]"
                    />
                  )}
                  <Icon className="relative h-3.5 w-3.5" />
                  <span className="relative">{t === 'claim' ? 'Claim' : 'Registration'}</span>
                </Link>
              )
            })}
          </div>
          <InfoTip
            label="Registration or Claim"
            help="Registration: sign up a finished roof for its warranty. Claim: report a problem with a roof that’s already done. Tap one to switch forms."
          />
        </div>
      </ViewHeader>

      {projectAlreadyRegistered ? (
        <Panel>
          <p className="flex items-start gap-2.5 text-sm text-[var(--p-muted)]">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-[var(--p-accent)]" />
            This project already has its warranty registration (each project has one).
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Link href={query('claim')} className={portalGhostButton}>
              File a claim for it instead
            </Link>
            <Link href="/portal/warranties/" className={portalGhostButton}>
              See all warranties
            </Link>
          </div>
        </Panel>
      ) : type === 'claim' ? (
        <ClaimForm key={projectParam ?? orderParam ?? 'none'} projects={projects} orders={orders} prefill={prefill} />
      ) : (
        <RegisterWarrantyForm key={projectParam ?? orderParam ?? 'none'} projects={projects} orders={orders} prefill={prefill} installer={installer} />
      )}
    </>
  )
}
