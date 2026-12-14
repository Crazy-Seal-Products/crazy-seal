import type { Metadata } from 'next'
import { countOpenFollowUps } from '@/lib/notes/staff-notes'
import { adminCan, requirePortalAdmin } from '@/lib/portal/admin/auth'
import { STORE_TZ, storeHour } from '@/lib/portal/admin/format'
import { confirmOrdersSoon } from '@/lib/quotes/confirmation'
import { YourDayView } from '@/components/quotes/admin/YourDayView'

export const metadata: Metadata = { title: 'Dashboard' }

export default async function DashboardPage() {
  const admin = await requirePortalAdmin('today')
  confirmOrdersSoon()
  const [canLeads, canQuotes, followUpCount] = await Promise.all([adminCan('leads'), adminCan('quotes'), countOpenFollowUps(admin.email)])
  const now = new Date()
  const hour = storeHour(now.toISOString())
  return (
    <YourDayView
      greeting={hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'}
      first={admin.name.split(' ')[0] || 'there'}
      today={now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: STORE_TZ })}
      canLeads={canLeads}
      canQuotes={canQuotes}
      followUpCount={followUpCount}
    />
  )
}
