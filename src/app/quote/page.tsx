import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { Lock, ShieldCheck, Truck } from 'lucide-react'
import { Container } from '@/lib/design-system'
import { GlowOrb } from '@/components/motion'
import { PublicQuoteBuilder, type QuoteAccount } from '@/components/quotes/PublicQuoteBuilder'
import { HoursSeal } from '@/components/quotes/PriceLock'
import { getPortalAdmin } from '@/lib/portal/admin/auth'
import { isPublicBuilderLive } from '@/lib/pricing/builder-live'
import { clientPricing, loadPricing } from '@/lib/pricing/load'
import { getPricingSettings } from '@/lib/pricing/settings'
import { getProUser } from '@/lib/pro/auth'
import { SUPPORT_PHONE, SUPPORT_PHONE_TEL } from '@/lib/pro/config'
import { FREE_SHIPPING_OVER_TEXT } from '@/lib/shipping'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Build Your Kit & Get a Quote',
  description: `Build your Crazy Seal roofing kit, get your quote by email or from a sales rep, and lock in your price for 72 hours. Free shipping over ${FREE_SHIPPING_OVER_TEXT}.`,
}

/**
 * The public builder: build your kit one question at a time, see it priced,
 * then get the quote by email or from a sales rep (no checkout). Live only
 * when pricing_settings.public_builder_live is on (or a developer's local
 * QUOTE_MODE_PREVIEW); until then signed-in Crazy Seal staff can open it as a
 * preview and everyone else gets a 404. A visitor signed in to their Crazy
 * Seal account gets their details filled in.
 */
export default async function QuotePage() {
  const settings = await getPricingSettings()
  const preview = !(await isPublicBuilderLive())
  if (preview && !(await getPortalAdmin())) notFound()
  // The live catalog comes from Shopify; if it can't be read, say so rather than fail the page.
  const ctx = await loadPricing().catch((err) => {
    console.error('[quote builder] pricing load failed', err)
    return null
  })
  const pricing = ctx ? clientPricing(ctx, { audience: 'public' }) : null
  const user = await getProUser().catch(() => null)
  const account: QuoteAccount | null = user
    ? { name: user.display_name ?? '', email: user.email, phone: user.phone ?? '', company: user.business_name ?? '' }
    : null
  const hours = settings.offer_hours

  return (
    <Container size="xl">
      <div className="relative section-bleed overflow-hidden bg-gradient-to-b from-primary-dark via-primary to-primary-dark">
        <GlowOrb className="-left-32 top-10 h-96 w-96" color="rgb(26 123 196 / 0.5)" />
        <GlowOrb className="-right-24 top-1/4 h-96 w-96" color="rgb(245 197 66 / 0.18)" />
        <GlowOrb className="bottom-0 left-1/3 h-80 w-80" color="rgb(109 192 21 / 0.16)" />
        <div
          aria-hidden="true"
          className="hairline-grid pointer-events-none absolute inset-0 opacity-50 [mask-image:radial-gradient(ellipse_at_top,black,transparent_70%)]"
        />
        <div className="relative z-10 px-4 pb-14 pt-7 sm:px-6 sm:pb-16 sm:pt-8 lg:px-8">
          <div className="mx-auto mb-7 flex max-w-3xl animate-fade-up flex-col items-center text-center">
            <HoursSeal hours={hours} className="animate-float-slow" />
            <h1 className="mt-4 text-balance text-3xl font-extrabold leading-[1.1] tracking-tight text-white sm:text-4xl lg:text-[2.6rem]">
              Build your kit.{' '}
              <span className="block bg-gradient-to-r from-[#fff1b0] via-[#ffd95a] to-[#f5c542] bg-clip-text pb-1 text-transparent">Lock your price for {hours} hours.</span>
            </h1>
            <p className="mt-2 max-w-xl text-pretty text-[15px] leading-relaxed text-white/70 sm:text-base">A few quick questions and we price every gallon and tube for your roof.</p>
          </div>

          {pricing ? (
            <PublicQuoteBuilder pricing={pricing} preview={preview} account={account} />
          ) : (
            <p className="mx-auto max-w-2xl rounded-3xl bg-white p-8 text-center text-sm text-gray-600">
              Prices aren’t available right now. Call us at{' '}
              <a href={`tel:${SUPPORT_PHONE_TEL}`} className="font-semibold text-primary underline">
                {SUPPORT_PHONE}
              </a>{' '}
              and a sales rep will quote your roof.
            </p>
          )}

          <div className="mx-auto mt-6 flex max-w-2xl flex-wrap items-center justify-center gap-x-5 gap-y-2 text-xs font-semibold text-white/60">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-accent-light" /> 50 year warranty
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Truck className="h-3.5 w-3.5 text-accent-light" /> Free shipping over ${settings.free_shipping_over.toLocaleString('en-US')}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Lock className="h-3.5 w-3.5 text-[#ffd95a]" /> No payment to get a quote
            </span>
          </div>
        </div>
      </div>
    </Container>
  )
}
