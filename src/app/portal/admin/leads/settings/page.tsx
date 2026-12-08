import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { assignsLeads, salesReps } from '@/lib/portal/admin/lead-owners'
import { getLeadSettings } from '@/lib/portal/admin/lead-settings'
import { dateTime } from '@/lib/portal/admin/format'
import { BackLink, PageHeader } from '@/components/portal/admin/ui'
import { LeadSettingsForm } from '@/components/portal/admin/leads/LeadSettingsForm'

export const metadata: Metadata = { title: 'Leads settings' }

export default async function LeadSettingsPage() {
  const admin = await requirePortalAdmin('leads')
  // Admins and Developers only; everyone else goes back to Leads.
  if (!assignsLeads(admin)) redirect('/portal/admin/leads/')
  const [settings, reps] = await Promise.all([getLeadSettings(), salesReps().catch(() => [])])

  return (
    <>
      <BackLink href="/portal/admin/leads/">Leads</BackLink>
      <PageHeader
        title="Leads settings"
        description={settings.updatedAt ? `Last changed ${dateTime(settings.updatedAt)}${settings.updatedBy ? ` by ${settings.updatedBy}` : ''}` : 'What makes a lead hot, and the alerts sales reps get.'}
        help={{
          what: 'Settings for the Leads page that apply to everyone.',
          points: [
            'Hot leads: the rules that make a lead stand out on the board and the list.',
            'Alerts: whether sales reps get an email when a new lead comes in, or when an admin gives them one.',
            'Only Admins and Developers can see and change these.',
          ],
        }}
      />
      <LeadSettingsForm settings={settings} repCount={reps.length} />
    </>
  )
}
