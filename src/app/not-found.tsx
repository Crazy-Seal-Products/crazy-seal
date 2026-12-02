import type { Metadata } from 'next'
import { Compass } from 'lucide-react'
import { Container, LinkButton } from '@/lib/design-system'

export const metadata: Metadata = {
  title: 'Page Not Found',
  robots: { index: false, follow: true },
}

// Four of the site's own pages, under the names its footer already gives them. No descriptions:
// what the site says about itself is Crazy Seal's to write.
const PLACES = [
  { href: '/kit-builder/', label: 'Kit Builder' },
  { href: '/installation/', label: 'Installation' },
  { href: '/warranty/', label: 'Warranty' },
  { href: '/faq/', label: 'FAQ' },
]

/**
 * The site's 404, for any address that doesn't exist (it used to be
 * Next.js's unstyled default). Rendered inside the root layout, so the
 * public site's header and footer are around it. Deliberately plain: it says
 * the page wasn't found and links to pages that exist, and nothing more.
 */
export default function NotFound() {
  return (
    <>
      <Container size="xl">
        <div className="relative overflow-hidden rounded-3xl bg-primary">
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_20%_50%,rgba(18,95,151,0.5),transparent_60%)]" />
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_80%_20%,rgba(91,164,17,0.1),transparent_40%)]" />
          <div className="relative z-10 px-4 py-6 text-center sm:py-10 md:px-6 md:py-14 lg:px-8 lg:py-18">
            <Compass className="mx-auto mb-4 h-10 w-10 text-highlight" aria-hidden="true" />
            <p className="mb-2 text-xs font-bold uppercase tracking-[0.2em] text-accent">Error 404</p>
            <h1 className="text-2xl font-bold text-white sm:text-3xl lg:text-4xl xl:text-5xl">
              We Can’t Find <span className="text-highlight">That Page</span>
            </h1>
            <p className="mx-auto mt-4 max-w-2xl text-base text-white/80 sm:text-lg">
              The link may be old or mistyped.
            </p>
            <div className="mt-8 flex flex-col items-center justify-center gap-4 sm:flex-row">
              <LinkButton href="/" variant="accent" size="lg">
                Go to the Home Page
              </LinkButton>
              <LinkButton href="/contact/" variant="outline-white" size="lg">
                Contact Us
              </LinkButton>
            </div>
          </div>
        </div>
      </Container>

      <Container size="xl" className="pt-4 md:pt-8">
        <div className="rounded-3xl border border-gray-200/80 bg-white px-4 py-6 md:p-6 lg:p-8">
          <ul className="grid grid-cols-2 gap-4 md:grid-cols-4 md:gap-6">
            {PLACES.map((place) => (
              <li key={place.href}>
                <a
                  href={place.href}
                  className="block h-full overflow-hidden rounded-2xl border border-gray-200/80 bg-gray-50 px-4 py-4 text-center text-base font-semibold text-primary transition hover:border-accent/60 hover:bg-white hover:shadow-md"
                >
                  {place.label}
                </a>
              </li>
            ))}
          </ul>
        </div>
      </Container>
    </>
  )
}
