import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { ShieldCheck } from 'lucide-react'
import { createAdminClient } from '@/lib/supabase/admin'
import { getAdminSections } from '@/lib/portal/admin/auth'
import { moreInfoPath, verifyCertificateToken } from '@/lib/warranty/certificate'
import { NEW_TPO_CLAUSE } from '@/lib/warranty/new-tpo'
import { certificateOpens, readInfoRequest, requestAsks, reviewIsOn } from '@/lib/warranty/review'
import { PrintButton } from './PrintButton'
import { PendingReview } from './PendingReview'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Warranty Certificate | Crazy Seal',
  robots: { index: false, follow: false },
}

interface PageProps {
  params: Promise<{ id: string }>
  searchParams: Promise<{ t?: string }>
}

interface Registration {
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

/**
 * Admins whose role can open Warranties may view any certificate without a
 * token. Other roles (Sales reps, say) need the customer's link like anyone else.
 */
async function isStaffRequest(): Promise<boolean> {
  try {
    return (await getAdminSections()).includes('warranties')
  } catch {
    return false
  }
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString('en-US', {
    month: 'long', day: 'numeric', year: 'numeric',
  })
}

function Field({ label, value }: { label: string; value: string | null | undefined }) {
  if (!value) return null
  return (
    <div>
      <p className="text-[10px] font-bold uppercase tracking-widest text-gray-400 mb-0.5">{label}</p>
      <p className="text-sm text-gray-900 whitespace-pre-wrap">{value}</p>
    </div>
  )
}

function PhotoGroup({ label, urls }: { label: string; urls: string[] | null }) {
  if (!urls?.length) return null
  return (
    <div>
      <p className="text-[10px] font-bold uppercase tracking-widest text-gray-400 mb-2">{label}</p>
      <div className="grid grid-cols-2 gap-2">
        {urls.map((url, i) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={url}
            src={url}
            alt={`${label} photo ${i + 1}`}
            className="w-full aspect-square object-cover rounded border border-gray-200"
          />
        ))}
      </div>
    </div>
  )
}

export default async function WarrantyCertificatePage({ params, searchParams }: PageProps) {
  const { id } = await params
  const { t } = await searchParams

  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
  if (!UUID_RE.test(id)) notFound()

  if (!verifyCertificateToken(id, t) && !(await isStaffRequest())) {
    notFound()
  }

  const supabase = createAdminClient()
  const { data } = await supabase
    .from('warranty_registrations')
    .select('id, name, email, phone, customer_details, order_number, install_type, installer_name, installer_phone, installer_email, photo_urls, before_photo_urls, after_photo_urls, created_at, status')
    .eq('id', id)
    .single()

  if (!data) notFound()
  const reg = data as Registration

  // Under the warranty review (migration 060) the certificate opens once Crazy Seal approves it.
  // Until then the link shows where it stands; staff see the certificate with a note that it
  // isn't approved yet.
  const approved = certificateOpens(reg.status, await reviewIsOn())
  const staff = !approved && (await isStaffRequest())
  if (!approved && !staff) {
    let asks: string[] = []
    let note: string | null = null
    if (reg.status === 'flagged') {
      const { data: more } = await supabase.from('warranty_registrations').select('info_request').eq('id', id).maybeSingle<{ info_request: unknown }>()
      const request = readInfoRequest(more?.info_request)
      if (request) {
        asks = requestAsks(request)
        note = request.note
      }
    }
    return (
      <PendingReview
        name={reg.name}
        email={reg.email}
        orderNumber={reg.order_number}
        needsMore={reg.status === 'flagged'}
        asks={asks}
        note={note}
        moreInfoHref={reg.status === 'flagged' ? moreInfoPath(reg.id) : null}
      />
    )
  }

  const certificateNumber = `CS-${reg.id.slice(0, 8).toUpperCase()}`
  const installLabel = reg.install_type === 'diy'
    ? 'Self installed (DIY)'
    : reg.install_type
      ? 'Installed by a dealer / contractor'
      : null
  const installerLine = [reg.installer_name, reg.installer_phone, reg.installer_email]
    .filter(Boolean).join(' · ') || null

  return (
    <div className="min-h-screen bg-gray-100 print:bg-white py-8 px-4 print:p-0">
      {staff && (
        <p className="max-w-3xl mx-auto mb-4 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 print:hidden">
          <strong>Staff preview.</strong> This warranty isn’t approved yet, so the customer sees a “being reviewed” page at this link instead. Approve it in
          the admin’s Warranties section to send them the certificate.
        </p>
      )}
      <div className="max-w-3xl mx-auto mb-6 flex justify-end print:hidden">
        <PrintButton />
      </div>

      <div className="max-w-3xl mx-auto bg-white shadow-lg print:shadow-none rounded-xl print:rounded-none overflow-hidden border-4 border-double border-[#003365]">
        {/* Header */}
        <div className="bg-[#003365] text-white px-8 py-8 text-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="https://media.crazyseal.com/site-assets/wp-media/2019/03/CRAZY-SEAL-LOGO-150.png"
            alt="Crazy Seal"
            className="h-14 mx-auto mb-4"
          />
          <p className="text-xs font-semibold tracking-[0.3em] text-blue-200 uppercase mb-1">
            Crazy Seal Products, Inc.
          </p>
          <h1 className="text-3xl font-extrabold tracking-tight">
            50-Year Warranty Certificate
          </h1>
        </div>

        {/* Certificate meta */}
        <div className="grid grid-cols-1 sm:grid-cols-3 border-b border-gray-200 text-center divide-y sm:divide-y-0 sm:divide-x divide-gray-200">
          <div className="px-4 py-4">
            <p className="text-[10px] font-bold uppercase tracking-widest text-gray-400 mb-0.5">Certificate No.</p>
            <p className="text-sm font-semibold text-gray-900">{certificateNumber}</p>
          </div>
          <div className="px-4 py-4">
            <p className="text-[10px] font-bold uppercase tracking-widest text-gray-400 mb-0.5">Registered On</p>
            <p className="text-sm font-semibold text-gray-900">{formatDate(reg.created_at)}</p>
          </div>
          <div className="px-4 py-4">
            <p className="text-[10px] font-bold uppercase tracking-widest text-gray-400 mb-0.5">Coverage</p>
            <p className="text-sm font-semibold text-[#5BA411]">50 Years From Purchase</p>
          </div>
        </div>

        <div className="px-8 py-8 space-y-8">
          {/* Registered to */}
          <div className="text-center">
            <div className="inline-flex items-center gap-2 text-[#5BA411] mb-2">
              <ShieldCheck className="w-6 h-6" />
            </div>
            <p className="text-xs uppercase tracking-widest text-gray-400 mb-1">This certifies that the application registered by</p>
            <p className="text-2xl font-bold text-[#003365]">{reg.name}</p>
            <p className="text-sm text-gray-500 mt-1">
              is covered by the Crazy Seal Products, Inc. 50-year warranty against defects in materials.
            </p>
          </div>

          {/* Details */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-4 bg-gray-50 print:bg-white rounded-lg print:rounded-none border border-gray-200 p-6">
            <Field label="Order Number" value={reg.order_number} />
            <Field label="Email" value={reg.email} />
            <Field label="Phone" value={reg.phone} />
            <Field label="Installation" value={installLabel} />
            {installerLine && <Field label="Installer" value={installerLine} />}
            {reg.customer_details && (
              <div className="sm:col-span-2">
                <Field label="Project Details" value={reg.customer_details} />
              </div>
            )}
          </div>

          {/* Photos */}
          {(reg.before_photo_urls?.length || reg.after_photo_urls?.length) ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <PhotoGroup label="Before" urls={reg.before_photo_urls} />
              <PhotoGroup label="After" urls={reg.after_photo_urls} />
            </div>
          ) : reg.photo_urls && reg.photo_urls.length > 0 ? (
            <div>
              <p className="text-[10px] font-bold uppercase tracking-widest text-gray-400 mb-2">
                Application Photos on File
              </p>
              <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                {reg.photo_urls.map((url, i) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    key={url}
                    src={url}
                    alt={`Application photo ${i + 1}`}
                    className="w-full aspect-square object-cover rounded border border-gray-200"
                  />
                ))}
              </div>
            </div>
          ) : null}

          {/* Coverage summary */}
          <div className="text-xs text-gray-500 leading-relaxed space-y-2">
            <p>
              This warranty is provided on behalf of Crazy Seal Products, Inc. to customers who
              submit a warranty form for our do-it-yourself roofing products. Crazy Seal Products,
              Inc. warranties its products against defects in materials for 50 years from the date
              of purchase. This warranty is transferable — new owners may submit a transfer form at{' '}
              <span className="font-medium text-gray-700">crazyseal.com/warranty-transfer</span>.
            </p>
            <p>{NEW_TPO_CLAUSE}</p>
            <p>
              Please refer to the warranty terms and conditions provided to you for detailed
              information regarding coverage, limitations, and the claims process. Claims may be
              submitted at <span className="font-medium text-gray-700">crazyseal.com/warranty</span>.
            </p>
          </div>

          {/* Signature */}
          <div className="flex items-end justify-between border-t border-gray-200 pt-6">
            <div>
              <p className="font-serif italic text-2xl text-[#003365]">Crazy Curtis</p>
              <p className="text-[10px] uppercase tracking-widest text-gray-400 mt-1">
                Mascot, Crazy Seal Products, Inc.
              </p>
            </div>
            <div className="text-right text-[10px] text-gray-400 leading-relaxed">
              <p>Crazy Seal Products, Inc.</p>
              <p>4654 E State Road 64 #204, Bradenton, FL 34208</p>
              <p>(800) 963-0131 · info@crazyseal.com</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
