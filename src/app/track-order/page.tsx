import type { Metadata } from 'next'
import { Truck } from 'lucide-react'
import { Container, LinkButton, SectionHeading } from '@/lib/design-system'
import { TrackOrderForm } from '@/components/orders/TrackOrderForm'
import { SeparateBoxesNotice } from '@/components/orders/SeparateBoxesNotice'
import { parseOrderNumber } from '@/lib/orders/lookup'
import { SUPPORT_PHONE, SUPPORT_PHONE_TEL } from '@/lib/pro/config'

export const metadata: Metadata = {
  title: 'Track Your Order',
  description: 'See where your Crazy Seal order is: every box, its tracking number and when it should arrive.',
}

/**
 * "Track your order": the order number and the email on the order open the
 * order's own page (/order-status/<id>/), with every box and its tracking.
 * ?order=7173 fills the order number in (the link pasted into Shopify's order
 * emails), so the customer only types their email.
 */
export default async function TrackOrderPage({ searchParams }: { searchParams: Promise<{ order?: string | string[] }> }) {
  const { order } = await searchParams
  const orderNumber = parseOrderNumber(typeof order === 'string' ? order : null)
  return (
    <>
      <Container size="xl">
        <div className="relative overflow-hidden rounded-3xl bg-primary">
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_20%_50%,rgba(18,95,151,0.5),transparent_60%)]" />
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_80%_20%,rgba(91,164,17,0.1),transparent_40%)]" />
          <div className="relative z-10 px-4 py-6 text-center sm:py-10 md:px-6 md:py-14 lg:px-8">
            <Truck className="mx-auto mb-4 h-10 w-10 text-highlight" aria-hidden="true" />
            <p className="mb-2 text-xs font-bold uppercase tracking-[0.2em] text-accent">Order status</p>
            <h1 className="text-2xl font-bold text-white sm:text-3xl lg:text-4xl xl:text-5xl">Track Your Order</h1>
            <p className="mx-auto mt-4 max-w-2xl text-base text-white/80 sm:text-lg">
              Enter your order number and the email you ordered with to see every box, its tracking number and when it should arrive.
            </p>
          </div>
        </div>
      </Container>

      <Container size="xl" className="pt-4 md:pt-8">
        <div className="rounded-3xl border border-gray-200/80 bg-white px-4 py-6 md:p-6 lg:p-8">
          <div className="mx-auto max-w-xl">
            <SectionHeading heading="Find My Order" subheading="For your privacy, the order number and email have to match the same order." />
            <div className="mt-6">
              <TrackOrderForm defaultOrder={orderNumber ? String(orderNumber) : undefined} />
            </div>
          </div>
        </div>
      </Container>

      <Container size="xl" className="pt-4 md:pt-8">
        <div className="mx-auto max-w-3xl">
          <SeparateBoxesNotice />
        </div>
      </Container>

      <Container size="xl" className="pt-4 md:pt-8">
        <div className="rounded-3xl border border-gray-200/80 bg-white px-4 py-6 text-center md:p-6 lg:p-8">
          <SectionHeading heading="Can’t Find It?" subheading="Ordered by phone, or used a different email? We can look it up for you." />
          <div className="mt-6 flex flex-col items-center justify-center gap-4 sm:flex-row">
            <LinkButton href={`tel:+1${SUPPORT_PHONE_TEL}`} variant="accent" size="lg">
              Call {SUPPORT_PHONE}
            </LinkButton>
            <LinkButton href="/contact/" variant="outline" size="lg">
              Contact Us
            </LinkButton>
          </div>
        </div>
      </Container>
    </>
  )
}
