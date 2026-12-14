import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { num } from '@/lib/portal/admin/format'
import { PageHeader } from '@/components/portal/admin/ui'
import { TalkToCurtis } from '@/components/curtis/live/TalkToCurtis'
import { NewQuoteKey } from './NewQuoteKey'

/** The task cards' columns, by how many the role gets (none left alone on a row). */
const ACTION_COLS: Record<number, string> = { 2: 'grid-cols-2', 3: 'grid-cols-1 sm:grid-cols-3', 4: 'grid-cols-2 lg:grid-cols-4' }

export function YourDayView({
  greeting, first, today, canLeads, canQuotes, followUpCount,
}: {
  greeting: string
  first: string
  today: string
  canLeads: boolean
  canQuotes: boolean
  followUpCount: number
}) {
  const actions = [
    ...(canQuotes ? [{ icon: 'quote', href: '/portal/admin/quotes/new/', label: 'Build a quote', sub: 'Price a roof project' }] : []),
    { icon: 'log', href: '/portal/admin/today/log/', label: 'Log a call', sub: 'Record call notes' },
    ...(canLeads ? [{ icon: 'lead', href: '/portal/admin/leads/new/', label: 'Add a lead', sub: 'Save a new contact' }] : []),
    { icon: 'followups', href: '/portal/admin/today/follow-ups/', label: 'My follow-ups', sub: followUpCount ? `${num(followUpCount)} open` : 'No open follow-ups' },
  ]

  return (
    <>
      {canQuotes && <NewQuoteKey />}
      <PageHeader
        title="Dashboard"
        big
        help={{
          what: 'Choose a task or talk to Curtis.',
          points: [
            ...(canQuotes ? ['Build a quote opens the quote form. You can also press N.'] : []),
            'Log a call saves your notes. Add a date to put it in My follow-ups.',
            ...(canLeads ? ['Add a lead saves a contact. Open Activity to check recent leads.'] : []),
            'Talk to Curtis opens a voice conversation. You can keep talking as you browse the admin.',
          ],
        }}
        description={`${greeting}, ${first}. It’s ${today}.`}
      />

      <section aria-label="Quick actions" className="mb-6">
        <ul className={twMerge('grid gap-3 sm:gap-4', ACTION_COLS[actions.length] ?? 'grid-cols-2 lg:grid-cols-4')}>
          {actions.map((a, i) => (
            <li key={a.icon} className="adm-card-in" style={{ '--i': i } as React.CSSProperties}>
              <Link
                href={a.href}
                aria-keyshortcuts={a.icon === 'quote' ? 'n' : undefined}
                className="adm-action flex h-full flex-col items-center justify-between gap-3 rounded-2xl px-3 py-4 text-center sm:px-4 sm:py-5"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/dashboard/${a.icon}.svg`} alt="" width="208" height="120" className="h-[72px] w-full object-contain sm:h-[92px]" />
                <span>
                  <span className="flex items-center justify-center gap-1.5 text-[16px] font-bold leading-tight tracking-tight text-adm-ink sm:text-[19px]">
                    {a.label}
                    <ArrowRight aria-hidden="true" className="adm-action-go hidden size-4 shrink-0 text-adm-blue-bright sm:inline" />
                  </span>
                  <span className="mt-1 block text-[12.5px] leading-snug text-adm-muted">{a.sub}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <TalkToCurtis />
    </>
  )
}
