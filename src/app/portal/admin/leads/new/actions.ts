'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { insertStaffLead, parseLead } from '@/lib/portal/admin/new-lead'

export async function addStaffLead(form: FormData): Promise<string> {
  const admin = await requirePortalAdmin('leads')
  const lead = parseLead(Object.fromEntries(form))
  if (typeof lead === 'string') return lead
  const saved = await insertStaffLead(admin, lead, 'admin')
  if (!saved) return 'The lead couldn’t be added. Try again.'
  revalidatePath('/portal/admin', 'layout')
  redirect(`/portal/admin/leads/${saved.id}/`)
}
