import type { Metadata } from 'next'
import Link from 'next/link'
import { ArrowRight, Calculator, Home, Mail, Package, Phone, ShoppingCart } from 'lucide-react'
import { Container } from '@/lib/design-system'
import { NotFoundGate } from '@/components/layout/NotFoundGate'
import { isPublicBuilderLive } from '@/lib/pricing/builder-live'
import { QUOTE_HREF } from '@/lib/store-mode'
import { SUPPORT_PHONE, SUPPORT_PHONE_TEL } from '@/lib/pro/config'

// The tab title (a <title> in the page loses to the layout's). Private areas show it too, over
// their unchanged plain 404, instead of the home page's title.
export const metadata: Metadata = {
  title: 'Page not found',
}

/**
 * The site's 404: unknown addresses and notFound() on public pages, inside the site header and
 * footer. The admin, portal and other private areas keep Next's plain 404 (see NotFoundGate).
 * A Server Component with plain links: Next sends the root not-found with every route.
 */
export default async function NotFound() {
  // Store or quote builder: the shop link follows the header's (Kit Builder, or Get a quote).
  const builderLive = await isPublicBuilderLive()

  const links = [
    { href: '/', icon: Home, title: 'Home', desc: 'Start again from the home page.' },
    builderLive
      ? { href: QUOTE_HREF, icon: Calculator, title: 'Get a quote', desc: 'Price a roof kit for your project.' }
      : { href: '/kit-builder', icon: ShoppingCart, title: 'Kit Builder', desc: 'Build and order a roof kit.' },
    { href: '/products', icon: Package, title: 'Products', desc: 'The membrane, caulk, tape and more.' },
    { href: '/contact', icon: Mail, title: 'Contact', desc: 'Send us a message and we will help.' },
  ]

  return (
    <NotFoundGate>
      <Container size="md" className="pt-4 sm:pt-0">
        <div className="relative overflow-hidden rounded-[1.75rem] bg-white shadow-card ring-1 ring-primary/[0.07]">
          {/* Hero band */}
          <div className="relative overflow-hidden bg-primary px-6 py-10 text-center md:px-12 md:py-14">
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-[radial-gradient(110%_80%_at_0%_0%,rgb(26_123_196/0.45),transparent_55%),radial-gradient(80%_70%_at_100%_100%,rgb(91_164_17/0.22),transparent_60%)]"
            />
            <div
              aria-hidden="true"
              className="hairline-grid pointer-events-none absolute inset-0 opacity-50 [mask-image:radial-gradient(ellipse_at_center,black,transparent_75%)]"
            />
            <div className="relative flex flex-col items-center">
              <p className="mb-3 text-xs font-bold uppercase tracking-[0.22em] text-highlight">Error 404</p>
              <h1 className="mb-4 text-3xl font-extrabold tracking-tight text-white sm:text-4xl lg:text-5xl">
                We couldn&apos;t find that page
              </h1>
              <p className="mx-auto max-w-lg text-base leading-relaxed text-white/75 sm:text-lg">
                The address may have a typo, or the page has moved. One of these will get you back on track.
              </p>
            </div>
          </div>

          <div className="flex flex-col items-center px-4 py-8 sm:px-6 md:px-12 md:py-10">
            <div className="grid w-full max-w-2xl grid-cols-1 gap-4 sm:grid-cols-2">
              {links.map((link) => (
                <Link
                  key={link.href}
                  href={link.href}
                  className="group flex min-w-0 items-start gap-4 rounded-3xl bg-gradient-to-b from-slate-50 to-white p-5 text-left shadow-sm ring-1 ring-primary/[0.08] transition-all duration-500 hover:-translate-y-1 hover:shadow-xl"
                >
                  <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-accent-light to-accent-dark text-white shadow-glow-accent transition-transform duration-500 group-hover:-rotate-6">
                    <link.icon className="h-5 w-5" />
                  </span>
                  <span className="min-w-0">
                    <span className="mb-1 flex items-center gap-1 font-bold text-primary">
                      {link.title}
                      <ArrowRight className="h-4 w-4 shrink-0 transition-transform duration-300 group-hover:translate-x-1" />
                    </span>
                    <span className="block text-sm leading-relaxed text-gray-500">{link.desc}</span>
                  </span>
                </Link>
              ))}
            </div>

            <a
              href={`tel:${SUPPORT_PHONE_TEL}`}
              className="group mt-6 flex w-full max-w-sm items-center gap-4 rounded-2xl bg-gradient-to-r from-primary/[0.04] via-white to-accent/[0.06] px-5 py-4 text-left ring-1 ring-primary/10 transition-all duration-300 hover:-translate-y-0.5 hover:shadow-lg"
            >
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-primary-light to-primary text-white shadow-glow-primary transition-transform duration-500 group-hover:-rotate-6">
                <Phone className="h-5 w-5" />
              </span>
              <span className="min-w-0">
                <span className="block text-sm text-gray-500">Rather talk to someone?</span>
                <span className="block whitespace-nowrap text-lg font-extrabold text-primary">{SUPPORT_PHONE}</span>
              </span>
            </a>
          </div>
        </div>
      </Container>
    </NotFoundGate>
  )
}
