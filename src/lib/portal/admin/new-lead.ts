import { createAdminClient } from '@/lib/supabase/admin'
import type { PortalAdmin } from './auth'
import { forget } from './cache'
import { claimLead } from './lead-actions'
import { LEADS_CACHE_KEY, type LeadType } from './leads'

const PROJECT_TYPE = { rv: 'RV', commercial: 'Commercial', residential: 'Residential' } as const

export type LeadInput = {
  name: string
  email: string | null
  phone: string | null
  company: string | null
  wants: LeadType
  project: keyof typeof PROJECT_TYPE | null
  zip: string | null
  details: string
}

const field = (value: unknown, max: number) =>
  typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) || null : null

export function parseLead(raw: Record<string, unknown>): LeadInput | string {
  const name = field(raw.name, 120)
  if (!name) return 'Enter the contact’s name.'
  const email = field(raw.email, 160)?.toLowerCase().replace(/\s+/g, '') ?? null
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return 'Check the email address.'
  const phone = field(raw.phone, 40)
  if (phone && phone.replace(/\D/g, '').length < 10) return 'Enter a phone number with at least 10 digits.'
  if (!email && !phone) return 'A lead needs an email or a phone number.'
  const wants = (['quote', 'business', 'contact'] as const).find((w) => w === raw.wants) ?? 'contact'
  const project = (['rv', 'commercial', 'residential'] as const).find((p) => p === raw.project) ?? null
  const details = typeof raw.details === 'string' ? raw.details.trim().slice(0, 2000) : ''
  return { name, email, phone, company: field(raw.company, 160), wants, project, zip: field(raw.zip, 10), details }
}

/** Both callers check Leads access before saving. Only the server supplies the actor and source. */
export async function insertStaffLead(actor: Pick<PortalAdmin, 'name' | 'role'>, lead: LeadInput, source: 'admin' | 'curtis_live') {
  const live = source === 'curtis_live'
  const author = `Logged by ${actor.name} (Crazy Seal)${live ? ' with Curtis Live' : ''}`
  const { data, error } = await createAdminClient()
    .from('leads')
    .insert({
      name: lead.name,
      // leads.email is NOT NULL. A phone-only contact has no email address.
      email: lead.email ?? '',
      phone: lead.phone,
      business_name: lead.company,
      location: lead.zip,
      project_type: lead.project ? PROJECT_TYPE[lead.project] : null,
      lead_type: lead.wants,
      texting_consent: false,
      message: lead.details ? `${author}: ${lead.details}` : author,
      source_page: live ? '/portal/admin/live/' : '/portal/admin/leads/new/',
    })
    .select('id, created_at')
    .single<{ id: string; created_at: string }>()
  if (error) {
    console.error('[leads] lead not added', error.message)
    return null
  }
  forget(LEADS_CACHE_KEY)
  if (lead.wants === 'business') {
    forget('applications-new')
    forget('applications-latest')
  }
  // If ownership isn't available yet the lead still exists and can be claimed later.
  if (actor.role === 'sales_rep') await claimLead(data.id).catch(() => undefined)
  return data
}
