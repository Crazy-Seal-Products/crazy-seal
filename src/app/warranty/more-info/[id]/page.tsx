import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { FileSearch, MessageCircle, Phone, ShieldCheck } from 'lucide-react'
import { createAdminClient } from '@/lib/supabase/admin'
import { certificatePath, verifyMoreInfoToken } from '@/lib/warranty/certificate'
import { readInfoRequest, requestAsks, reviewIsOn } from '@/lib/warranty/review'
import { MoreInfoForm } from '@/components/forms/WarrantyMoreInfoForm'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Add Photos to Your Warranty',
  // A signed link for one customer: nothing here for a search engine.
  robots: { index: false, follow: false },
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

interface Row {
  id: string
  name: string
  email: string
  order_number: string | null
  status: string | null
  info_request: unknown
  before_photo_urls: string[] | null
  after_photo_urls: string[] | null
}

/** "r•••@example.com". */
function maskEmail(email: string): string {
  const [user, domain] = email.split('@')
  if (!user || !domain) return 'the address on the registration'
  return `${user[0]}${'•'.repeat(Math.min(Math.max(user.length - 1, 3), 6))}@${domain}`
}

function Card({ children }: { children: React.ReactNode }) {
  return <div className="mx-auto max-w-xl rounded-3xl border border-gray-200/80 bg-white px-4 py-6 shadow-sm sm:px-8 sm:py-8">{children}</div>
}

function CallUs() {
  return (
    <a
      href="tel:+18009630131"
      className="mt-6 flex items-center justify-center gap-2 rounded-xl border border-gray-200 px-4 py-3 text-sm font-semibold text-primary transition hover:border-primary/40"
    >
      <Phone className="h-4 w-4" aria-hidden="true" />
      Questions? Call (800) 963-0131
    </a>
  )
}

/**
 * Where a warranty reviewer's "we need a little more" email leads (migration 060): what was asked
 * for, and a form for the photos and details, made for a phone. The signed link is the key; the
 * page takes additions only while the registration is waiting on them.
 */
export default async function WarrantyMoreInfoPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ t?: string }> }) {
  const { id } = await params
  const { t } = await searchParams
  if (!UUID.test(id) || !verifyMoreInfoToken(id, t)) notFound()
  if (!(await reviewIsOn())) notFound()

  const { data, error } = await createAdminClient()
    .from('warranty_registrations')
    .select('id, name, email, order_number, status, info_request, before_photo_urls, after_photo_urls')
    .eq('id', id)
    .maybeSingle<Row>()
  if (error || !data) notFound()

  const first = data.name.trim().split(/\s+/)[0] || data.name
  const order = data.order_number ? ` for order #${data.order_number.replace(/^#/, '')}` : ''
  const request = readInfoRequest(data.info_request)
  const items = request?.items ?? []

  return (
    <div className="px-4 py-4 sm:py-8">
      <div className="mx-auto mb-4 max-w-xl text-center sm:mb-6">
        <p className="mb-1 text-xs font-bold uppercase tracking-[0.2em] text-accent">50 Year Warranty</p>
        <h1 className="text-2xl font-bold text-primary sm:text-3xl">
          {data.status === 'flagged'
            ? 'Add photos and details'
            : data.status === 'approved'
              ? 'Your warranty is approved'
              : data.status === 'not_approved'
                ? 'About your warranty registration'
                : 'Thank you, we have it'}
        </h1>
      </div>

      {data.status === 'flagged' ? (
        <Card>
          <p className="text-[15px] leading-relaxed text-gray-700">
            Hi {first}. Our warranty team reviewed the registration{order} and needs a little more before it can be approved:
          </p>
          {request && (
            <ul className="mt-3 space-y-2 text-[15px] leading-relaxed text-gray-800">
              {requestAsks(request).map((a) => (
                <li key={a} className="flex gap-2.5">
                  <span aria-hidden="true" className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
                  <span>{a}</span>
                </li>
              ))}
            </ul>
          )}
          {request?.note && (
            <div className="mt-4 rounded-xl border-l-4 border-accent bg-slate-50 px-4 py-3">
              <p className="mb-1 text-[11px] font-bold uppercase tracking-widest text-gray-400">A note from our team</p>
              <p className="whitespace-pre-line text-[15px] text-gray-800">{request.note}</p>
            </div>
          )}
          <div className="mt-6 border-t border-gray-100 pt-6">
            <MoreInfoForm
              id={data.id}
              token={t!}
              maskedEmail={maskEmail(data.email)}
              orderNumber={data.order_number}
              ask={{
                before: items.includes('before_photos'),
                after: items.includes('after_photos'),
                more: items.includes('close_ups'),
                orderNumber: items.includes('order_number'),
                details: items.includes('install_details') || items.includes('other'),
              }}
              had={{ before: data.before_photo_urls?.length ?? 0, after: data.after_photo_urls?.length ?? 0 }}
            />
          </div>
          <CallUs />
        </Card>
      ) : data.status === 'approved' ? (
        <Card>
          <div className="flex items-start gap-3 rounded-xl bg-accent/[0.08] p-4 text-[15px] leading-relaxed text-gray-700">
            <ShieldCheck className="mt-0.5 h-6 w-6 shrink-0 text-accent" aria-hidden="true" />
            <p>Good news: the warranty{order} is approved. The certificate was emailed to {maskEmail(data.email)}.</p>
          </div>
          <Link
            href={certificatePath(data.id)}
            className="mt-5 flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-6 py-4 text-base font-bold text-white transition hover:brightness-110"
          >
            View the warranty certificate
          </Link>
          <CallUs />
        </Card>
      ) : data.status === 'not_approved' ? (
        // The team won't approve it. No reason here: the sales rep talks it through with them.
        <Card>
          <div className="flex items-start gap-3 rounded-xl bg-primary/[0.05] p-4 text-[15px] leading-relaxed text-gray-700">
            <MessageCircle className="mt-0.5 h-6 w-6 shrink-0 text-primary" aria-hidden="true" />
            <p>
              Hi {first}. Our warranty team reviewed the registration{order} and couldn’t approve it for the 50-year warranty, so there’s nothing more to send. If we
              haven’t talked about it yet, or you have questions, please give us a call.
            </p>
          </div>
          <CallUs />
        </Card>
      ) : (
        <Card>
          <div className="flex items-start gap-3 rounded-xl bg-primary/[0.05] p-4 text-[15px] leading-relaxed text-gray-700">
            <FileSearch className="mt-0.5 h-6 w-6 shrink-0 text-primary" aria-hidden="true" />
            <p>
              We have everything for the warranty{order}. <strong className="text-gray-900">Our warranty team is reviewing it.</strong> Once it’s approved, we’ll
              email the certificate to {maskEmail(data.email)}.
            </p>
          </div>
          <CallUs />
        </Card>
      )}
    </div>
  )
}
