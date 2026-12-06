import Link from 'next/link'
import { ArrowRight, ArrowUpRight } from 'lucide-react'
import { Container, LinkButton, SectionHeading } from '@/lib/design-system'
import { ApplicationIcon } from '@/components/applications/applicationIcons'
import { APPLICATIONS, FAMILIES, type ApplicationFamily } from '@/lib/applications/config'

/**
 * "Browse specific applications" band for the four hub pages — links each
 * hub down to its niche application pages (barns, box trucks, ...).
 *
 * Cards sit in a centered, wrapping row (three across on desktop), so a hub
 * with two or seven guides stays balanced instead of leaving a gap on the right.
 * A guide with a `cardImage` gets a photo header; the rest keep the compact
 * icon card.
 */
export function FamilyApplicationsBand({ family }: { family: ApplicationFamily }) {
  const familyConfig = FAMILIES[family]
  const apps = APPLICATIONS.filter((a) => a.family === family)
  if (apps.length === 0) return null

  return (
    <Container size="xl" className="sm:pt-4 md:pt-8">
      <div className="section-bleed relative overflow-hidden bg-white border-y sm:border border-gray-200/80 px-5 py-8 sm:px-6 md:p-8 lg:p-12">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-2/3 bg-gradient-to-t from-primary/[0.035] to-transparent"
        />
        <div className="relative">
          <SectionHeading
            eyebrow="Get Specific"
            heading={`Guides for Specific ${familyConfig.label} Applications`}
            subheading="Every roof has its own failure points. Pick yours for a guide written for it."
          />
          <div className="mx-auto flex max-w-6xl flex-wrap justify-center gap-5 lg:gap-6">
            {apps.map(({ slug, label, cardBlurb, cardImage }) => (
              <Link
                key={slug}
                href={`/${slug}`}
                className="group relative flex w-full flex-col overflow-hidden rounded-3xl bg-white ring-1 ring-primary/[0.08] shadow-[0_1px_2px_rgba(0,32,67,0.04),0_18px_40px_-24px_rgba(0,32,67,0.35)] transition-all duration-500 hover:-translate-y-1.5 hover:shadow-[0_2px_4px_rgba(0,32,67,0.05),0_28px_50px_-24px_rgba(0,32,67,0.45)] hover:ring-accent/30 sm:w-[calc(50%-0.625rem)] lg:w-[calc(33.333%-1rem)]"
              >
                {cardImage && (
                  <div className="relative aspect-[16/10] overflow-hidden bg-primary/10">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={cardImage}
                      alt={`${label} roof sealed with Crazy Seal`}
                      loading="lazy"
                      className="absolute inset-0 h-full w-full object-cover transition-transform duration-700 ease-out group-hover:scale-105"
                    />
                    <div
                      aria-hidden="true"
                      className="absolute inset-0 bg-gradient-to-t from-primary-dark/45 via-transparent to-transparent"
                    />
                    <OpenBadge className="absolute right-4 top-4 bg-white/90 shadow-md backdrop-blur-sm" />
                  </div>
                )}
                <div className={cardImage ? 'relative flex flex-1 flex-col px-6 pb-6 pt-10' : 'flex flex-1 flex-col p-6'}>
                  {cardImage ? (
                    <IconChip slug={slug} className="absolute -top-6 left-6 ring-4 ring-white" />
                  ) : (
                    <div className="mb-4 flex items-start justify-between gap-3">
                      <IconChip slug={slug} />
                      <OpenBadge className="bg-primary/[0.06]" />
                    </div>
                  )}
                  <h3 className="text-xl font-extrabold text-primary mb-1.5">{label}</h3>
                  <p className="text-sm text-gray-500 leading-relaxed mb-5">{cardBlurb}</p>
                  <span className="mt-auto inline-flex items-center gap-1.5 text-sm font-bold text-accent-dark">
                    Read the Guide
                    <ArrowRight className="w-4 h-4 transition-transform duration-300 group-hover:translate-x-1" />
                  </span>
                </div>
              </Link>
            ))}
          </div>
          <div className="flex justify-center pt-10">
            <LinkButton href="/applications" variant="gold" size="lg" className="px-8 font-bold">
              See Every Application
              <ArrowRight className="w-4 h-4" />
            </LinkButton>
          </div>
        </div>
      </div>
    </Container>
  )
}

function IconChip({ slug, className = '' }: { slug: string; className?: string }) {
  return (
    <span
      className={`grid h-12 w-12 place-items-center rounded-xl bg-gradient-to-br from-accent-light to-accent-dark text-white shadow-glow-accent transition-transform duration-500 group-hover:-rotate-6 ${className}`}
    >
      <ApplicationIcon slug={slug} className="h-5 w-5" />
    </span>
  )
}

function OpenBadge({ className = '' }: { className?: string }) {
  return (
    <span
      className={`grid h-9 w-9 shrink-0 place-items-center rounded-full text-primary transition-all duration-300 group-hover:rotate-45 group-hover:bg-accent group-hover:text-white ${className}`}
    >
      <ArrowUpRight className="h-4 w-4" />
    </span>
  )
}
