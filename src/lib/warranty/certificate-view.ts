import { createAdminClient } from '@/lib/supabase/admin'
import { moreInfoPath, verifyCertificateToken } from './certificate'
import { certificateOpens, readInfoRequest, requestAsks, reviewIsOn } from './review'

/**
 * What a certificate link (/print/warranty-certificate/<id>?t=…) shows: the certificate, a
 * "being reviewed" page while the warranty review (migration 060) hasn't approved it (or a "couldn't
 * approve it, call us" page once it's marked Not approved), or nothing.
 * Staff whose role opens Warranties may view any certificate without the link's signature, and see
 * an unapproved one as a preview.
 */

export interface CertificateRegistration {
  id: string
  name: string
  email: string
  phone: string | null
  customer_details: string | null
  order_number: string | null
  install_type: string | null
  installer_name: string | null
  installer_phone: string | null
  installer_email: string | null
  photo_urls: string[] | null
  before_photo_urls: string[] | null
  after_photo_urls: string[] | null
  created_at: string
  status: string | null
}

export type CertificateView =
  | { kind: 'not_found' }
  | { kind: 'certificate'; reg: CertificateRegistration; staffPreview: boolean }
  | { kind: 'pending'; reg: CertificateRegistration; needsMore: boolean; notApproved: boolean; asks: string[]; note: string | null; moreInfoHref: string | null }

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function certificateView(id: string, token: string | undefined | null, isStaff: () => Promise<boolean>): Promise<CertificateView> {
  if (!UUID_RE.test(id)) return { kind: 'not_found' }
  const signed = verifyCertificateToken(id, token)
  if (!signed && !(await isStaff())) return { kind: 'not_found' }

  const db = createAdminClient()
  // review_required arrives with migration 060, which is also what turns the review on.
  const reviewOn = await reviewIsOn()
  const { data } = await db
    .from('warranty_registrations')
    .select(`id, name, email, phone, customer_details, order_number, install_type, installer_name, installer_phone, installer_email, photo_urls, before_photo_urls, after_photo_urls, created_at, status${reviewOn ? ', review_required' : ''}`)
    .eq('id', id)
    .maybeSingle<CertificateRegistration & { review_required?: boolean | null }>()
  if (!data) return { kind: 'not_found' }

  if (certificateOpens(data.status, reviewOn, data.review_required)) return { kind: 'certificate', reg: data, staffPreview: false }
  // Not approved yet: staff see the certificate marked as a preview; the customer sees where it stands.
  if (await isStaff()) return { kind: 'certificate', reg: data, staffPreview: true }
  let asks: string[] = []
  let note: string | null = null
  if (data.status === 'flagged') {
    const { data: more } = await db.from('warranty_registrations').select('info_request').eq('id', id).maybeSingle<{ info_request: unknown }>()
    const request = readInfoRequest(more?.info_request)
    if (request) {
      asks = requestAsks(request)
      note = request.note
    }
  }
  return {
    kind: 'pending',
    reg: data,
    needsMore: data.status === 'flagged',
    // The team won't approve it. The page says so plainly, with no reason (the sales rep tells them).
    notApproved: data.status === 'not_approved',
    asks,
    note,
    moreInfoHref: data.status === 'flagged' ? moreInfoPath(data.id) : null,
  }
}
