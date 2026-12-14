'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { logStaffNote, recordHref } from '@/lib/notes/staff-notes'
import { getAdminSections, requirePortalAdmin } from '@/lib/portal/admin/auth'
import { markLeadCalled } from '@/lib/portal/admin/lead-actions'
import { searchTerms } from '@/lib/portal/admin/search-terms'
import { createAdminClient } from '@/lib/supabase/admin'

export type CallContact = { type: 'lead' | 'customer'; id: string; name: string; detail: string }

// Use the same contact fields to suggest a match and to resolve its real label on save.
async function contacts(type: CallContact['type'], query: string, id?: string): Promise<CallContact[]> {
  const db = createAdminClient()
  if (type === 'lead') {
    const leads = db.from('leads').select('id, name, business_name, email, phone')
    const { data } = await (id ? leads.eq('id', id) : leads.or(searchTerms({ table: 'leads', columns: ['name', 'business_name', 'email', 'phone'] }, query)))
      .order('created_at', { ascending: false }).limit(3)
    return (data ?? []).map((r) => ({
      type, id: r.id, name: r.name || r.business_name || r.email || r.phone || 'Lead',
      detail: [r.business_name, r.email, r.phone].filter(Boolean).join(' · '),
    }))
  }
  const customers = db.from('shopify_customers').select('legacy_resource_id, display_name, email, phone')
    .is('deleted_at', null).not('legacy_resource_id', 'is', null)
  const { data } = await (id ? customers.eq('legacy_resource_id', id) : customers.or(searchTerms({ table: 'shopify_customers', columns: ['display_name', 'email', 'phone'] }, query)))
    .order('shopify_created_at', { ascending: false }).limit(3)
  return (data ?? []).map((r) => ({
    type, id: String(r.legacy_resource_id), name: r.display_name || r.email || r.phone || 'Customer',
    detail: [r.email, r.phone].filter(Boolean).join(' · '),
  }))
}

export async function findCallContacts(value: string): Promise<CallContact[]> {
  await requirePortalAdmin('today', { readOnly: true })
  const query = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, 100) : ''
  if (query.length < 2 || !/[\p{L}\p{N}]/u.test(query)) return []
  const allowed = await getAdminSections({ readOnly: true })
  const matches = await Promise.all([
    allowed.includes('customers') ? contacts('customer', query) : [],
    allowed.includes('leads') ? contacts('lead', query) : [],
  ])
  return matches.flat()
}

export async function saveCall(form: FormData): Promise<string> {
  const admin = await requirePortalAdmin('today')
  const field = (key: string) => String(form.get(key) ?? '').trim()
  const type = field('type') || 'other'
  const id = field('id') || null
  let name = field('name')
  const body = field('body')
  const followUpOn = field('followUpOn') || null
  if (!body || body.length > 4000) return 'Enter call notes of up to 4,000 characters.'
  if (followUpOn && (!/^\d{4}-\d{2}-\d{2}$/.test(followUpOn) || !Number.isFinite(Date.parse(followUpOn)) || !new Date(followUpOn).toISOString().startsWith(followUpOn))) {
    return 'Choose a valid follow-up date.'
  }
  if (type !== 'lead' && type !== 'customer' && type !== 'other') return 'Choose a valid contact.'
  if (type === 'other') {
    if (id || !name || name.length > 200) return 'Enter the name of the person or company you spoke with.'
  } else {
    const allowed = await getAdminSections()
    const validId = type === 'lead' ? /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i : /^\d{1,24}$/
    if (!allowed.includes(type === 'lead' ? 'leads' : 'customers') || !id || !validId.test(id)) return 'Choose a contact you can access.'
    const [record] = await contacts(type, '', id)
    if (!record) return 'Couldn’t find this contact. Choose it again or enter a name.'
    name = record.name
  }
  const result = await logStaffNote({
    kind: 'call', recordType: type, recordId: id, recordLabel: name, body, followUpOn,
    source: 'admin', author: { email: admin.email, name: admin.name },
  })
  if (!result.ok) return result.error
  if (type === 'lead' && id) await markLeadCalled(id).catch(() => undefined)
  const href = recordHref(type, id)
  if (href) revalidatePath(href)
  revalidatePath('/portal/admin/today')
  revalidatePath('/portal/admin/today/follow-ups')
  redirect('/portal/admin/today/follow-ups/')
}
