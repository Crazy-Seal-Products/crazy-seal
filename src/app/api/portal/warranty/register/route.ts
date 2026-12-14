import { after, NextRequest, NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import { logActivity } from '@/lib/contractor/activity'
import { accountAction } from '@/lib/contractor/guard'
import { linkWarrantyMedia } from '@/lib/contractor/media'
import { emailAddress, tooManyPhotos } from '@/lib/forms/input'
import { flush, saveWithJobs } from '@/lib/outbox'
import { overLimit } from '@/lib/security/rate-limit'
import { sameOrigin } from '@/lib/security/origin'
import { receivedJobs, reviewReceivedJobs } from '@/lib/warranty/notify'
import { loadPortalOrders } from '@/lib/contractor/orders'
import { viewerProject, orderNumberSet, photoUrls, projectRegistration } from '@/lib/contractor/warranties'
import { normalizeOrderNumber } from '@/lib/pro/status'
import { demoRefusal } from '@/lib/contractor/demo'
import { adminReviewUrl, certificateUrl } from '@/lib/warranty/certificate'
import { logSubmitted, MISSING_COLUMN, reviewIsOn } from '@/lib/warranty/review'

/**
 * Contractor portal: register the 50 year warranty for a job, on behalf of
 * the roof or RV owner (the certificate goes to them). Filed for the
 * contractor and, when given, one of their projects: a project has at most
 * one registration (a unique index on warranty_registrations.project_id).
 * Needs warranties.edit. Checks: before and after photos (https links),
 * consent, a valid owner email, and an order number that's one of the
 * company's orders when they have any on record. Staff in View as file it as the account they view. (The
 * Pro Hub's old /api/pro/warranty/register, which skipped the portal's role
 * check, was removed on 2026-12-05.)
 */

const str = (v: unknown, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

/** Warranty registrations and claims one account can file in a day (each emails an address the account typed). */
const PORTAL_WARRANTY_DAILY_CAP = 40

const ALREADY = 'This project already has a warranty registration. Open it from Warranties.'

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
    // Exactly one address: the certificate is emailed to it.
    const email = emailAddress(body?.email) ?? ''
    const phone = str(body?.phone, 40)
    const orderNumber = str(body?.order_number, 40)
    const projectType = str(body?.project_type, 40)
    const rvLength = str(body?.rv_length, 10)
    const squareFootage = str(body?.square_footage, 20)
    const customerDetails = str(body?.customer_details, 500)
    const installerName = str(body?.installer_name, 120) || account.name
    const installerPhone = str(body?.installer_phone, 40) || viewer?.contractor.phone || account.user.phone || ''
    const installerEmail = str(body?.installer_email, 160) || account.email
    const experienceNotes = str(body?.experience_notes, 4000)
    const contractorNotes = str(body?.contractor_notes, 4000)
    const rating = Number(body?.rating)
    const beforeUrls = photoUrls(body?.before_photo_urls, 30, viewer?.contractor.id ?? null)
    const afterUrls = photoUrls(body?.after_photo_urls, 30, viewer?.contractor.id ?? null)

    if (!name || !email) return NextResponse.json({ error: 'Add the owner’s name and a valid email.' }, { status: 400 })
    if (!orderNumber) return NextResponse.json({ error: 'Add the order number for this job’s Crazy Seal.' }, { status: 400 })
    if (!beforeUrls.length || !afterUrls.length) return NextResponse.json({ error: 'Before and after photos are required.' }, { status: 400 })
    if (tooManyPhotos(body?.before_photo_urls, body?.after_photo_urls)) return NextResponse.json({ error: 'Could not save the registration. Try again.' }, { status: 400 })
    if (body?.warranty_consent !== true) return NextResponse.json({ error: 'Warranty consent is required.' }, { status: 400 })

    // Each registration emails the owner's address, which the contractor types: a daily cap per
    // account keeps a signed-in account from being used to mail strangers.
    if (await overLimit('portal-warranty-mail', `account:${account.hasAccount ? account.proUserId : account.email}`, { max: PORTAL_WARRANTY_DAILY_CAP, windowSeconds: 86_400 })) {
      return NextResponse.json({ error: 'Could not save the registration. Try again.' }, { status: 429 })
    }

    const project = body?.project_id && viewer ? await viewerProject(viewer, body.project_id) : null
    if (body?.project_id && !project) return NextResponse.json({ error: 'That project isn’t one of yours. Refresh the page.' }, { status: 400 })
    if (project && (await projectRegistration(project.id))) return NextResponse.json({ error: ALREADY }, { status: 409 })

    // When the company (or this account) has orders on record, the job's order must be one of them.
    const { orders } = await loadPortalOrders(account.user, viewer?.contractor ?? null)
    if (orders.length) {
      const allowed = new Set(orderNumberSet(orders.map((o) => o.name)).map((n) => n.toLowerCase()))
      if (!allowed.has(orderNumber.toLowerCase()) && !allowed.has(normalizeOrderNumber(orderNumber).toLowerCase())) {
        return NextResponse.json({ error: 'That order number isn’t one of your company’s orders.' }, { status: 400 })
      }
    }

    // The registration and the staff copy and owner's email are saved together (one transaction),
    // before the response; the emails go through the outbox, so a failed one is retried.
    const row = {
      name,
      email,
      phone: phone || null,
      customer_details:
        [customerDetails, projectType ? `Project type: ${projectType}` : null, squareFootage ? `Square footage: ${squareFootage}` : null]
          .filter(Boolean)
          .join('\n') || null,
      order_number: orderNumber,
      install_type: 'contractor',
      installer_name: installerName || null,
      installer_phone: installerPhone || null,
      installer_email: installerEmail || null,
      photo_urls: [...beforeUrls, ...afterUrls],
      before_photo_urls: beforeUrls,
      after_photo_urls: afterUrls,
      rating: Number.isInteger(rating) && rating >= 1 && rating <= 5 ? rating : null,
      experience_notes: experienceNotes || null,
      contractor_notes: contractorNotes || null,
      warranty_consent: true,
      photo_display_consent: body?.photo_display_consent !== false,
      project_id: project?.id ?? null,
      contractor_id: viewer?.contractor.id ?? null,
      filed_by_pro_user_id: account.hasAccount ? account.proUserId : null,
      source: 'portal',
    }
    const staffCopy = (last: Record<string, string>) => ({
      kind: 'registration' as const,
      name,
      email,
      fields: {
        'Filed via': viewer ? 'Contractor portal' : 'Pro portal',
        Contractor: viewer?.contractorName,
        'Filed by': account.email || account.name,
        Project: project?.name,
        Phone: phone,
        'Order Number': orderNumber,
        'Project Type': projectType,
        'RV Length': rvLength ? `${rvLength} ft` : undefined,
        'Square Footage': squareFootage,
        'Customer Details': customerDetails,
        "Installer's Name": installerName,
        "Installer's Phone": installerPhone,
        "Installer's Email": installerEmail,
        'Experience Rating': Number.isInteger(rating) && rating >= 1 ? `${rating} / 5` : undefined,
        'Experience Notes': experienceNotes,
        ...last,
      },
      photo_urls: [...beforeUrls, ...afterUrls],
      before_photo_urls: beforeUrls,
      after_photo_urls: afterUrls,
    })
    // Under review: the staff copy (linking to the review) and the owner's "we received it".
    const reviewJobsFor = (id: string) =>
      reviewReceivedJobs(id, staffCopy({ 'Review it': adminReviewUrl(id) }), {
        name,
        email,
        phone: phone || null,
        order_number: orderNumber,
        project_type: projectType || null,
        rv_length: rvLength ? `${rvLength} ft` : null,
        square_footage: squareFootage || null,
        customer_details: customerDetails || null,
        install_type: 'contractor',
        installer_name: installerName || null,
        installer_phone: installerPhone || null,
        installer_email: installerEmail || null,
        rating: Number.isInteger(rating) && rating >= 1 && rating <= 5 ? rating : null,
        experience_notes: experienceNotes || null,
        contractor_notes: contractorNotes || null,
        photo_urls: [...beforeUrls, ...afterUrls],
      })
    // Before the review (migration 060): the owner's confirmation with the certificate, as before.
    const jobsFor = (id: string) => receivedJobs('warranty_registrations', id, staffCopy({ Certificate: certificateUrl(id) }), certificateUrl(id))

    let review = await reviewIsOn()
    let result = await saveWithJobs('warranty_registrations', review ? { ...row, status: 'submitted', review_required: true } : row, review ? reviewJobsFor : jobsFor)
    if (review && result.error && MISSING_COLUMN.has(result.error.code ?? '') && /review_required/.test(result.error.message)) {
      console.error('[portal/warranty/register] review columns missing (apply 060_warranty_review.sql); saved without the review, certificate sent at once as before')
      review = false
      result = await saveWithJobs('warranty_registrations', row, jobsFor)
    }
    if (result.error) {
      if (result.error.code === '23505') return NextResponse.json({ error: ALREADY }, { status: 409 })
      console.error('[portal/warranty/register] insert', result.error)
      return NextResponse.json({ error: 'Could not save the registration. Try again.' }, { status: 500 })
    }
    const { saved: registration, queued } = result

    // The project's gallery photos that went with it now belong to this registration.
    if (project && viewer) await linkWarrantyMedia({ contractorId: viewer.contractor.id, projectId: project.id, urls: [...beforeUrls, ...afterUrls], registrationId: registration.id })
    if (viewer) await logActivity(viewer, {
      entity: project ? 'projects' : 'warranties',
      entityId: project?.id ?? registration.id,
      action: 'create',
      summary: `${account.firstName} registered the 50 year warranty for ${name}${project ? ` (${project.name})` : ''}, order ${orderNumber}`,
    })
    revalidatePath('/portal/warranties/')
    if (project) revalidatePath(`/portal/projects/${project.id}/`)

    after(() => flush(queued))
    // The registration's timeline in the admin starts here: who filed it, and the emails it queued.
    if (review) after(() => logSubmitted(registration.id, 'portal', reviewJobsFor(registration.id), queued, { email: account.email || null, name: account.name || null }))

    // Under review there is no certificate to link to yet: the portal says it's being reviewed.
    if (review) return NextResponse.json({ success: true, id: registration.id, pending_review: true })
    return NextResponse.json({ success: true, id: registration.id, certificate_url: certificateUrl(registration.id) })
  } catch (err) {
    console.error('[portal/warranty/register]', err)
    return NextResponse.json({ error: 'Something went wrong. Try again.' }, { status: 500 })
  }
}
