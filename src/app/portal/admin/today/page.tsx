import type { Metadata } from 'next'
import { myRecentNotes, openFollowUps } from '@/lib/notes/staff-notes'
import { adminCan, requirePortalAdmin } from '@/lib/portal/admin/auth'
import { getRepRoster, repForAdmin } from '@/lib/portal/admin/reps'
import { createAdminClient } from '@/lib/supabase/admin'
import { confirmOrdersSoon } from '@/lib/quotes/confirmation'
import { getMyDay } from '@/lib/quotes/my-day'
import { quoteSendState } from '@/lib/quotes/send-state'
import type { QuoteEventRow } from '@/lib/quotes/types'
import { YourDayView } from '@/components/quotes/admin/YourDayView'

export const metadata: Metadata = { title: 'Dashboard' }

const greeting = (hour: number) => (hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening')

/**
 * The Dashboard (once "Your day"): everyone's start page since 2026-12-10,
 * first a sales rep's (the 2026-12-08 meeting's "this is what your day looks
 * like"). Curtis Live and the quote form first, then their follow-ups and
 * their quotes (expiring soon, waiting on the customer, ordered) and leads.
 * It's the first section, so everyone who has it starts here (every role does
 * by default); Overview keeps the numbers.
 */
export default async function YourDayPage() {
  const admin = await requirePortalAdmin('today')
  confirmOrdersSoon()
  const [roster, canLeads, canQuotes, followUps, recentNotes] = await Promise.all([getRepRoster(), adminCan('leads'), adminCan('quotes'), openFollowUps(admin.email, 20), myRecentNotes(admin.email, 5)])
  const rep = repForAdmin(admin, roster)
  const now = new Date().getTime()
  const day = await getMyDay(admin, rep?.id ?? null, now)

  // The send history of the quotes listed, for each one's status (sent, opened, expiring…).
  const listed = [...day.expiring, ...day.open]
  const { data: events } = listed.length
    ? await createAdminClient()
        .from('quote_events')
        .select('quote_id, kind, at, summary, data, actor')
        .in(
          'quote_id',
          listed.map((q) => q.id),
        )
        .in('kind', ['sent', 'note', 'reminder'])
    : { data: [] }
  const eventsOf = (id: string) => ((events ?? []) as (Pick<QuoteEventRow, 'kind' | 'at' | 'summary' | 'data' | 'actor'> & { quote_id: string })[]).filter((e) => e.quote_id === id)

  const storeHour = Number(new Date(now).toLocaleString('en-US', { hour: 'numeric', hour12: false, timeZone: 'America/New_York' }))
  const first = admin.name.split(' ')[0] || 'there'
  const today = new Date(now).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'America/New_York' })

  const states = Object.fromEntries([...listed, ...day.ordered].map((q) => [q.id, quoteSendState(q, eventsOf(q.id), now)]))

  return (
    <YourDayView
      greeting={greeting(storeHour)}
      first={first}
      today={today}
      now={now}
      day={day}
      states={states}
      canLeads={canLeads}
      canQuotes={canQuotes}
      followUps={followUps}
      recentNotes={recentNotes}
      unlinkedRep={!rep?.id && admin.role === 'sales_rep'}
    />
  )
}
