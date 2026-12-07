import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getPortalAdmin } from '@/lib/portal/admin/auth'
import { adminPage, endViewAs, VIEW_AS_HOME } from '@/lib/pro/view-as'
import { CROSS_ORIGIN, sameOrigin } from '@/lib/security/origin'

const CONTRACTOR_PAGE = /^\/portal\/admin\/dealers\/contractors\/([0-9a-f-]{36})\/?$/i

/**
 * A contractor's admin page only while the contractor is still there. A View as
 * of an account on no team shows a stand-in company with an id no contractor
 * has, and a contractor can be deleted while someone is viewing it: either way
 * its page would be a 404.
 */
async function stillThere(path: string): Promise<boolean> {
  const id = CONTRACTOR_PAGE.exec(path.split('?')[0])?.[1]
  if (!id) return true
  const { data, error } = await createAdminClient().from('contractors').select('id').eq('id', id).maybeSingle()
  return !error && Boolean(data)
}

/**
 * Leaves View as and returns to the admin: to the page the view was opened
 * from (with its search or filter), else the page the portal asked for (the
 * contractor being viewed), else the View as list. Someone no longer signed in
 * to the admin goes to the list, which sends them to sign in.
 */
export async function POST(request: NextRequest) {
  const url = new URL(request.url)
  if (!sameOrigin(request)) return NextResponse.json({ error: CROSS_ORIGIN }, { status: 403 })

  const form = await request.formData().catch(() => null)
  const openedFrom = await endViewAs()
  const signedIn = Boolean(await getPortalAdmin())
  let to = VIEW_AS_HOME
  for (const page of signedIn ? [openedFrom, adminPage(form?.get('back'))] : []) {
    if (page && (await stillThere(page))) {
      to = page
      break
    }
  }
  return NextResponse.redirect(new URL(to, url), 303)
}
