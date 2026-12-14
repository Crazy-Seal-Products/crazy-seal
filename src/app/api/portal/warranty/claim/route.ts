import { after, NextRequest, NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import { logActivity } from '@/lib/contractor/activity'
import { accountAction } from '@/lib/contractor/guard'
import { linkWarrantyMedia } from '@/lib/contractor/media'
import { emailAddress, tooManyPhotos } from '@/lib/forms/input'
import { flush, saveWithJobs } from '@/lib/outbox'
import { overLimit } from '@/lib/security/rate-limit'
import { sameOrigin } from '@/lib/security/origin'
import { receivedJobs } from '@/lib/warranty/notify'
import { viewerProject, photoUrls, projectRegistration } from '@/lib/contractor/warranties'
import { registrationFor } from '@/lib/warranty/match'
import { demoRefusal } from '@/lib/contractor/demo'

/**
 * Contractor portal: file a warranty claim for a job, on behalf of its owner.
 * Filed for the contractor and, when given, one of their projects; it's tied
 * to that project's registration, or else to the newest registration whose
 * order number matches with or without its "#" (the public claim form only
 * takes the exact order number). Staff in View as file it as the account they view.
 */

/** Warranty registrations and claims one account can file in a day (each emails an address the account typed). */
const PORTAL_WARRANTY_DAILY_CAP = 40

const str = (v: unknown, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const g = await accountAction('warranties.edit')
  if (!g.ok) return NextResponse.json({ error: g.error }, { status: 403 })
  // A View as demo (src/lib/contractor/demo.ts) files nothing: no warranty for Crazy Seal to review, no emails.
  const demo = demoRefusal({ contractor: g.viewer?.contractor, email: g.account.email })
  if (demo) return NextResponse.json({ error: demo }, { status: 403 })
  // viewer: the contractor team member, or null for an account on no team (filing for its own orders).
  const { account, viewer } = g

  try {
    const body = await request.json().catch(() => null)
    const name = str(body?.name, 120)
    // Exactly one address: the confirmation is emailed to it.
    const email = emailAddress(body?.email) ?? ''
    const phone = str(body?.phone, 40)
    const orderNumber = str(body?.order_number, 40)
    const description = str(body?.failure_description, 4000)
    const photos = photoUrls(body?.photo_urls, 30, viewer?.contractor.id ?? null)
    if (tooManyPhotos(body?.photo_urls)) return NextResponse.json({ error: 'Could not save the claim. Try again.' }, { status: 400 })

    if (!name || !email) return NextResponse.json({ error: 'Add the owner’s name and a valid email.' }, { status: 400 })
    if (!description) return NextResponse.json({ error: 'Describe the problem.' }, { status: 400 })

    // Each claim emails the owner's address, which the contractor types: a daily cap per account
    // keeps a signed-in account from being used to mail strangers (shared with registrations).
    if (await overLimit('portal-warranty-mail', `account:${account.hasAccount ? account.proUserId : account.email}`, { max: PORTAL_WARRANTY_DAILY_CAP, windowSeconds: 86_400 })) {
      return NextResponse.json({ error: 'Could not save the claim. Try again.' }, { status: 429 })
    }

    const project = body?.project_id && viewer ? await viewerProject(viewer, body.project_id) : null
    if (body?.project_id && !project) return NextResponse.json({ error: 'That project isn’t one of yours. Refresh the page.' }, { status: 400 })

    let registrationId = project ? ((await projectRegistration(project.id))?.id ?? null) : null
    // Otherwise the company's own registration for that order number, or the owner's
    // (lib/warranty/match); never another company's.
    if (!registrationId && orderNumber) registrationId = await registrationFor({ orderNumber, ownerEmail: email, contractorId: viewer?.contractor.id ?? null })

    // The claim and the staff copy and owner's confirmation are saved together (one transaction),
    // before the response; the emails go through the outbox, so a failed one is retried.
    const result = await saveWithJobs(
      'warranty_claims',
      {
        name,
        email,
        phone: phone || null,
        order_number: orderNumber || null,
        failure_description: description,
        photo_urls: photos,
        warranty_registration_id: registrationId,
        project_id: project?.id ?? null,
        contractor_id: viewer?.contractor.id ?? null,
        filed_by_pro_user_id: account.hasAccount ? account.proUserId : null,
        source: 'portal',
      },
      (id) =>
        receivedJobs('warranty_claims', id, {
          kind: 'claim',
          name,
          email,
          fields: {
            'Filed via': 'Contractor portal',
            Contractor: viewer?.contractorName,
            'Filed by': account.email || account.name,
            Project: project?.name,
            Phone: phone,
            'Order Number': orderNumber,
            'Issue Description': description,
            'Matched Registration': registrationId ? 'Yes' : 'No match found',
          },
          photo_urls: photos,
        }),
    )
    if (result.error) {
      console.error('[portal/warranty/claim] insert', result.error)
      return NextResponse.json({ error: 'Could not save the claim. Try again.' }, { status: 500 })
    }
    const { saved: claim, queued } = result
    // The project's gallery claim photos that went with it now belong to this claim.
    if (project && viewer) await linkWarrantyMedia({ contractorId: viewer.contractor.id, projectId: project.id, urls: photos, claimId: claim.id })

    if (viewer) await logActivity(viewer, {
      entity: project ? 'projects' : 'warranties',
      entityId: project?.id ?? claim.id,
      action: 'create',
      summary: `${account.firstName} filed a warranty claim for ${name}${project ? ` (${project.name})` : ''}`,
    })
    revalidatePath('/portal/warranties/')
    if (project) revalidatePath(`/portal/projects/${project.id}/`)

    after(() => flush(queued))

    return NextResponse.json({ success: true, id: claim.id })
  } catch (err) {
    console.error('[portal/warranty/claim]', err)
    return NextResponse.json({ error: 'Something went wrong. Try again.' }, { status: 500 })
  }
}
