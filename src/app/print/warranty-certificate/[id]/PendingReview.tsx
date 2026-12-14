import Link from 'next/link'
import { Camera, FileSearch, MessageCircle, Phone } from 'lucide-react'

/** "r•••@example.com": enough to recognise the address without showing it whole to whoever has the link. */
function maskEmail(email: string): string {
  const [user, domain] = email.split('@')
  if (!user || !domain) return 'the address on the registration'
  return `${user[0]}${'•'.repeat(Math.min(Math.max(user.length - 1, 3), 6))}@${domain}`
}

/**
 * What a certificate link shows while the warranty is under review (migration 060): that the team
 * is reviewing it, and, when the reviewer asked for more, what and where to add it. No time is
 * given: the meeting chose "once the team reviews it" over a stated time. Once the team has marked
 * it Doesn't qualify (not_approved): that it couldn't be approved, and to call. No reason: the sales rep explains it.
 */
export function PendingReview({
  name,
  email,
  orderNumber,
  needsMore,
  notApproved = false,
  asks,
  note,
  moreInfoHref,
}: {
  name: string
  email: string
  orderNumber: string | null
  needsMore: boolean
  notApproved?: boolean
  asks: string[]
  note: string | null
  moreInfoHref: string | null
}) {
  const first = name.trim().split(/\s+/)[0] || name
  const order = orderNumber ? ` for order #${orderNumber.replace(/^#/, '')}` : ''
  return (
    <div className="min-h-screen bg-gray-100 px-4 py-6 sm:py-10">
      <div className="mx-auto max-w-xl overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-lg">
        <div className="bg-[#003365] px-6 py-7 text-center text-white sm:px-8">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="https://media.crazyseal.com/site-assets/wp-media/2019/03/CRAZY-SEAL-LOGO-150.png" alt="Crazy Seal" className="mx-auto mb-4 h-12" />
          <p className="mb-1 text-[11px] font-semibold uppercase tracking-[0.25em] text-blue-200">50-Year Warranty</p>
          <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">
            {notApproved ? 'About your warranty registration' : needsMore ? 'We need a little more' : 'Your warranty is being reviewed'}
          </h1>
        </div>

        <div className="space-y-5 px-6 py-7 text-[15px] leading-relaxed text-gray-700 sm:px-8">
          {notApproved ? (
            <div className="flex items-start gap-3 rounded-xl bg-[#003365]/[0.05] p-4">
              <MessageCircle className="mt-0.5 h-6 w-6 shrink-0 text-[#003365]" aria-hidden="true" />
              <p>
                Thanks, {first}. Our warranty team reviewed the registration{order} and couldn’t approve it for the 50-year warranty. If we haven’t talked about it yet, or
                you have questions, please give us a call.
              </p>
            </div>
          ) : needsMore ? (
            <>
              <p>
                Thanks, {first}. Our warranty team reviewed the registration{order} and needs a little more before it can be approved:
              </p>
              {asks.length > 0 && (
                <ul className="space-y-2">
                  {asks.map((a) => (
                    <li key={a} className="flex gap-2.5">
                      <span aria-hidden="true" className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#5BA411]" />
                      <span>{a}</span>
                    </li>
                  ))}
                </ul>
              )}
              {note && (
                <div className="rounded-lg border-l-4 border-[#5BA411] bg-gray-50 px-4 py-3">
                  <p className="mb-1 text-[11px] font-bold uppercase tracking-widest text-gray-400">A note from our team</p>
                  <p className="whitespace-pre-line text-gray-800">{note}</p>
                </div>
              )}
              {moreInfoHref && (
                <Link
                  href={moreInfoHref}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#5BA411] px-6 py-4 text-base font-bold text-white shadow-[0_8px_22px_-10px_rgb(91_164_17/0.8)] transition hover:brightness-105"
                >
                  <Camera className="h-5 w-5" aria-hidden="true" />
                  Add photos and details
                </Link>
              )}
              <p className="text-sm text-gray-500">Once it’s sent, our team reviews the warranty again. When it’s approved, this link shows the certificate.</p>
            </>
          ) : (
            <>
              <div className="flex items-start gap-3 rounded-xl bg-[#003365]/[0.05] p-4">
                <FileSearch className="mt-0.5 h-6 w-6 shrink-0 text-[#003365]" aria-hidden="true" />
                <p>
                  We received {first}’s warranty registration{order}. <strong className="text-gray-900">Our warranty team is reviewing it.</strong>
                </p>
              </div>
              <p>
                Once the team has reviewed it, we’ll email the warranty certificate to <strong className="text-gray-900">{maskEmail(email)}</strong>. If we need anything
                else, like more photos, we’ll email to say exactly what to send.
              </p>
              <p className="text-sm text-gray-500">When it’s approved, this link shows the certificate, so you can keep it.</p>
            </>
          )}
          <a
            href="tel:+18009630131"
            className="flex items-center justify-center gap-2 rounded-xl border border-gray-200 px-4 py-3 text-sm font-semibold text-[#003365] transition hover:border-[#003365]/40"
          >
            <Phone className="h-4 w-4" aria-hidden="true" />
            Questions? Call (800) 963-0131
          </a>
        </div>
      </div>
    </div>
  )
}
