import type { Metadata } from 'next'
import Link from 'next/link'
import { Hourglass, Link2Off } from 'lucide-react'
import { Container } from '@/lib/design-system'
import { OrderStatusView } from '@/components/orders/OrderStatusView'
import { loadOrderPage } from '@/lib/orders/customer-order'
import { verifyOrderPageToken } from '@/lib/orders/links'
import { SUPPORT_PHONE, SUPPORT_PHONE_TEL } from '@/lib/pro/config'

export const dynamic = 'force-dynamic'

/** A customer's private order link: never indexed. */
export const metadata: Metadata = {
  title: 'Your order',
  robots: { index: false, follow: false, nocache: true },
}

/**
 * The customer's order page: /order-status/<Shopify's order number>/?t=<signature>.
 *
 * No login: the signature (src/lib/orders/links.ts) is the key, so the link
 * works from an email or a text and can't be made by counting up order ids.
 * A wrong or missing signature and an order that doesn't exist get the same
 * page, which says nothing about whether the order exists. The address is a
 * private path, so analytics and the tag scripts never see it
 * (src/lib/tracking/private-paths.ts).
 *
 * A signed link to a real order that isn't in our copy of Shopify yet (a
 * brand-new order: its confirmation can go out before the webhook copies it)
 * never dead-ends: the page copies that one order from Shopify, or says it's
 * still being set up, with Shopify's order status page to see it now
 * (loadOrderPage in src/lib/orders/customer-order.ts).
 */
export default async function OrderStatusPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ t?: string | string[] }> }) {
  const { id } = await params
  const { t } = await searchParams
  const token = typeof t === 'string' ? t : null
  // Nothing is looked up for a link whose signature doesn't check out.
  const page = token && verifyOrderPageToken(id, token) ? await loadOrderPage(id) : null
  if (page?.kind === 'pending') return <OrderBeingSetUp shopifyStatusUrl={page.shopifyStatusUrl} again={`/order-status/${id}/?t=${encodeURIComponent(token!)}`} />
  if (page?.kind !== 'order') return <LinkNotValid />

  return <OrderStatusView order={page.order} now={new Date().getTime()} warrantyUrl="/warranty/#warranty-form" trackUrl="/track-order/" />
}

/** A real order not in our copy yet: check back soon, or see it on Shopify's order status page now. */
function OrderBeingSetUp({ shopifyStatusUrl, again }: { shopifyStatusUrl: string | null; again: string }) {
  return (
    <Container size="md" className="py-10 sm:py-16">
      <div className="mx-auto max-w-lg rounded-3xl bg-white p-6 text-center ring-1 ring-black/[0.07] sm:p-8">
        <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-primary/10 text-primary">
          <Hourglass className="h-6 w-6" aria-hidden="true" />
        </span>
        <h1 className="mt-4 text-2xl font-extrabold text-primary">We’re still setting up your order page</h1>
        <p className="mt-2 text-sm text-gray-700">
          Check back in a few minutes.{shopifyStatusUrl ? ' Until then, you can see your order on Shopify’s order status page.' : ''}
        </p>
        <div className="mt-6 flex flex-col items-center justify-center gap-3 sm:flex-row">
          {shopifyStatusUrl ? (
            <a href={shopifyStatusUrl} rel="noopener noreferrer" className="inline-flex min-h-11 items-center rounded-xl bg-primary px-5 py-2.5 text-sm font-bold text-white hover:bg-primary-dark">
              See my order now
            </a>
          ) : null}
          <a
            href={again}
            className={
              shopifyStatusUrl
                ? 'inline-flex min-h-11 items-center rounded-xl px-5 py-2.5 text-sm font-bold text-primary ring-1 ring-primary/20 hover:bg-primary/5'
                : 'inline-flex min-h-11 items-center rounded-xl bg-primary px-5 py-2.5 text-sm font-bold text-white hover:bg-primary-dark'
            }
          >
            Check again
          </a>
        </div>
      </div>
    </Container>
  )
}

function LinkNotValid() {
  return (
    <Container size="md" className="py-10 sm:py-16">
      <div className="mx-auto max-w-lg rounded-3xl bg-white p-6 text-center ring-1 ring-black/[0.07] sm:p-8">
        <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-primary/10 text-primary">
          <Link2Off className="h-6 w-6" aria-hidden="true" />
        </span>
        <h1 className="mt-4 text-2xl font-extrabold text-primary">This order link doesn’t work</h1>
        <p className="mt-2 text-sm text-gray-700">
          It may have been cut short when it was copied. Look up your order with its number and the email you used, or call us and we’ll help.
        </p>
        <div className="mt-6 flex flex-col items-center justify-center gap-3 sm:flex-row">
          <Link href="/track-order/" className="inline-flex min-h-11 items-center rounded-xl bg-primary px-5 py-2.5 text-sm font-bold text-white hover:bg-primary-dark">
            Track my order
          </Link>
          <a href={`tel:+1${SUPPORT_PHONE_TEL}`} className="inline-flex min-h-11 items-center rounded-xl px-5 py-2.5 text-sm font-bold text-primary ring-1 ring-primary/20 hover:bg-primary/5">
            Call {SUPPORT_PHONE}
          </a>
        </div>
      </div>
    </Container>
  )
}
