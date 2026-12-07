import { NextRequest, NextResponse } from 'next/server'
import { adminCan, getPortalAdmin, type PortalAdmin } from '@/lib/portal/admin/auth'
import { adminPage, NO_ACCOUNT_ID, startViewAs } from '@/lib/pro/view-as'
import { logContractorActivity } from '@/lib/contractor/activity'
import { createAdminClient } from '@/lib/supabase/admin'
import { CROSS_ORIGIN, sameOrigin } from '@/lib/security/origin'

/**
 * Admin-only: open the contractor portal as a dealer. Posted from a "View
 * as" button in the admin, which opens it in a new tab. Takes a Pro Hub
 * account (pro_user_id) or a roster dealer's Shopify customer (customer_id),
 * which opens their account if they have one and the base view if not; or a
 * contractor (contractor_id), which opens their contractor portal.
 */
/** The admin page the View as button was pressed on, so Back to admin can return there. */
function openedFrom(request: NextRequest): string | null {
  try {
    const page = new URL(request.headers.get('referer') ?? '')
    // With its search, filter or page number; a query that isn't plain falls back to the page alone.
    return adminPage(page.pathname + page.search) ?? adminPage(page.pathname)
  } catch {
    return null
  }
}

/** The "Crazy Seal visits" line in a contractor's Activity: someone from Crazy Seal opened their portal. */
async function logVisit(contractorId: string, admin: PortalAdmin) {
  const first = admin.name?.split(' ')[0]
  await logContractorActivity(contractorId, {
    actorId: null,
    actorName: `${first || admin.email} (Crazy Seal)`,
    actorRole: 'crazy_seal',
    entity: 'session',
    entityId: null,
    action: 'view_as',
    summary: `${first || 'Someone'} from Crazy Seal opened the portal to help`,
  })
}

/** The company a login's portal shows in View as (any status: a view shows it either way), if any. */
async function companyOf(proUserId: string): Promise<string | null> {
  if (proUserId === NO_ACCOUNT_ID) return null
  const { data, error } = await createAdminClient().from('contractor_members').select('contractor_id').eq('pro_user_id', proUserId).maybeSingle<{ contractor_id: string }>()
  if (error) console.error('[view-as] contractor_members', error.message)
  return data?.contractor_id ?? null
}

export async function POST(request: NextRequest) {
  const url = new URL(request.url)
  if (!sameOrigin(request)) return NextResponse.json({ error: CROSS_ORIGIN }, { status: 403 })

  const admin = await getPortalAdmin()
  if (!admin) return NextResponse.redirect(new URL('/portal/login/', url), 303)
  if (!(await adminCan('view_as'))) return NextResponse.json({ error: 'Your role can’t use View as' }, { status: 403 })

  const form = await request.formData()
  const proUserId = String(form.get('pro_user_id') ?? '')
  const customerId = String(form.get('customer_id') ?? '')
  const contractorId = String(form.get('contractor_id') ?? '')
  if (contractorId) {
    const user = await startViewAs(admin, { contractorId }, openedFrom(request))
    if (!user) return NextResponse.json({ error: 'Contractor not found' }, { status: 404 })
    await logVisit(contractorId, admin)
    return NextResponse.redirect(new URL('/portal/', url), 303)
  }
  const user = await startViewAs(admin, proUserId ? { proUserId } : { customerId }, openedFrom(request))
  if (!user) {
    const error = proUserId ? 'Pro Hub account not found' : 'Dealer not found, or there’s no email on their Shopify record'
    return NextResponse.json({ error }, { status: 404 })
  }
  // A login on a contractor's team opens that company's portal: it gets the same visit line as Open portal.
  const company = await companyOf(user.id)
  if (company) await logVisit(company, admin)
  // Pro Hub is the contractor portal now: an account opens as its contractor's portal, or its personal one.
  return NextResponse.redirect(new URL('/portal/', url), 303)
}
