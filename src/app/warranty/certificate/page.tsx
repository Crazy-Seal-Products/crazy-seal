import type { Metadata } from 'next'
import { ShieldCheck } from 'lucide-react'
import { Container, LinkButton, SectionHeading } from '@/lib/design-system'
import { CertificateRequestForm } from '@/components/forms/CertificateRequestForm'

export const metadata: Metadata = {
  title: 'Get Your Warranty Certificate',
  description: 'Have your Crazy Seal 50 year warranty certificate emailed to the address it was registered with.',
  // Reached from links in old confirmation emails; nothing here for a search engine.
  robots: { index: false, follow: true },
}

/**
 * Where the old /pdf/<feed>/<entry>/ certificate links land. Those opened a
 * certificate for whatever entry number was in the URL; this page emails the
 * certificate link to the address the warranty was registered with instead
 * (src/lib/warranty/certificate-request.ts).
 */
export default async function WarrantyCertificatePage({ searchParams }: { searchParams: Promise<{ entry?: string }> }) {
  const { entry } = await searchParams
  const entryId = entry && /^[1-9]\d{0,9}$/.test(entry) ? entry : undefined

  return (
    <>
      <Container size="xl">
        <div className="relative overflow-hidden rounded-3xl bg-primary">
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_20%_50%,rgba(18,95,151,0.5),transparent_60%)]" />
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_80%_20%,rgba(91,164,17,0.1),transparent_40%)]" />
          <div className="relative z-10 px-4 py-6 text-center sm:py-10 md:px-6 md:py-14 lg:px-8">
            <ShieldCheck className="mx-auto mb-4 h-10 w-10 text-highlight" aria-hidden="true" />
            <p className="mb-2 text-xs font-bold uppercase tracking-[0.2em] text-accent">50 Year Warranty</p>
            <h1 className="text-2xl font-bold text-white sm:text-3xl lg:text-4xl xl:text-5xl">Get Your Warranty Certificate</h1>
            <p className="mx-auto mt-4 max-w-2xl text-base text-white/80 sm:text-lg">
              Enter the email address your warranty was registered with and we’ll send your certificate link there.
            </p>
          </div>
        </div>
      </Container>

      <Container size="xl" className="pt-4 md:pt-8">
        <div className="rounded-3xl border border-gray-200/80 bg-white px-4 py-6 md:p-6 lg:p-8">
          <div className="mx-auto max-w-xl">
            <SectionHeading
              heading="We’ll Email It to You"
              subheading="For your privacy, certificates are only sent to the email address on the registration. Links from older Crazy Seal emails now bring you here."
            />
            <div className="mt-6">
              <CertificateRequestForm entry={entryId} />
            </div>
          </div>
        </div>
      </Container>

      <Container size="xl" className="pt-4 md:pt-8">
        <div className="rounded-3xl border border-gray-200/80 bg-white px-4 py-6 text-center md:p-6 lg:p-8">
          <SectionHeading
            heading="Register, Transfer or File a Claim"
            subheading="Haven’t registered yet, bought a roof that already has Crazy Seal, or need to report a problem?"
          />
          <div className="mt-6 flex flex-col items-center justify-center gap-4 sm:flex-row">
            <LinkButton href="/warranty/" variant="accent" size="lg">
              Go to the Warranty Page
            </LinkButton>
            <LinkButton href="tel:+18009630131" variant="outline" size="lg">
              Call (800) 963-0131
            </LinkButton>
          </div>
        </div>
      </Container>
    </>
  )
}
