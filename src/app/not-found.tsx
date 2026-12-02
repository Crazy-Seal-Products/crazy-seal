import type { Metadata } from 'next'
import { Compass } from 'lucide-react'
import { Container, LinkButton } from '@/lib/design-system'

export const metadata: Metadata = {
  title: 'Page Not Found',
  robots: { index: false, follow: true },
}

const PLACES = [
  { href: '/kit-builder/', label: 'Build your kit', desc: 'Answer a few questions and get the right Crazy Seal kit for your roof.' },
  { href: '/contractor/', label: 'Find a contractor', desc: 'Certified installers near you, for RVs and commercial roofs.' },
  { href: '/installation/', label: 'How to install', desc: 'Step-by-step guides and videos for every roof type.' },
  { href: '/warranty/', label: 'Warranty', desc: 'Register your 50 year warranty, transfer it or file a claim.' },
]

/**
 * The site's 404, for any address that doesn't exist (it used to be
 * Next.js's unstyled default). Rendered inside the root layout, so the
 * public site's header and footer are around it.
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
              The link may be old or mistyped. The roof you came to fix is still fixable: start from one of the pages below.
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
          <h2 className="text-center text-2xl font-bold text-primary sm:text-3xl">Popular Pages</h2>
          <ul className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2 md:gap-6 lg:grid-cols-4">
            {PLACES.map((place) => (
              <li key={place.href}>
                <a
                  href={place.href}
                  className="block h-full overflow-hidden rounded-2xl border border-gray-200/80 bg-gray-50 px-4 py-4 transition hover:border-accent/60 hover:bg-white hover:shadow-md"
                >
                  <span className="block text-base font-semibold text-primary">{place.label}</span>
                  <span className="mt-1 block text-sm text-gray-600">{place.desc}</span>
                </a>
              </li>
            ))}
          </ul>
          <p className="mt-6 text-center text-sm text-gray-500 md:text-base">
            Or call us at <a href="tel:+18009630131" className="font-semibold text-primary underline underline-offset-2">(800) 963-0131</a>, Monday to Friday, 9 AM to 6 PM Eastern.
          </p>
        </div>
      </Container>
    </>
  )
}
