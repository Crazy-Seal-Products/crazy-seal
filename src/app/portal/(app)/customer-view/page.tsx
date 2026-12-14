import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { requirePortal } from '@/lib/contractor/guard'
import { loadContractorPricing } from '@/lib/contractor/product-pricing'
import { can } from '@/lib/contractor/roles'
import { sampleProposal } from '@/lib/contractor/sample-proposal'
import { brandColors, isHex, isThemeKey, THEMES } from '@/lib/contractors/theme'
import { CustomerView } from '@/components/contractor/customer-view/CustomerView'
import { ViewHeader, type Help } from '@/components/portal/ui'
import { PracticeStepBar } from '@/components/contractor/onboarding/PracticeStepBar'

export const metadata: Metadata = { title: 'Customer view' }

/**
 * What the contractor's customers see (/portal/customer-view/): their public
 * Crazy Seal page (/contractor/<slug>/) framed as visitors get it when Crazy
 * Seal lists it, or a preview of its top in their brand when it isn't
 * listed yet; a sample of the proposal they hand customers (ProposalSheet,
 * priced by the quote engine); and their brand, with the way into Brand
 * studio. Opened from getting started (?practice=1) it's the last step, "See
 * your branding", with its Done bar on top (open while a new contractor is
 * held at Get started).
 */
export default async function CustomerViewPage({ searchParams }: { searchParams: Promise<{ practice?: string }> }) {
  const viewer = await requirePortal('catalog.view')
  const c = viewer.contractor
  const [data, h, sp] = await Promise.all([loadContractorPricing(viewer), headers(), searchParams])
  const colors = brandColors({ theme: c.theme, primary: c.color_primary, accent: c.color_accent })
  const host = h.get('x-forwarded-host') ?? h.get('host') ?? 'crazyseal.com'
  const canBrand = can(viewer, 'brand.manage')
  const help: Help = {
    what: 'What your customers see from you: your page on the Crazy Seal website, and the proposal (your written price for a job) you give them.',
    points: [
      c.is_listed ? 'The top shows your live page, as it looks on a computer or a phone.' : 'Your page isn’t public yet, so the top shows a preview of how it will look.',
      'The sample proposal shows your price with a markup, never what you pay Crazy Seal.',
      canBrand ? 'Change your logo, colors and tagline in Brand studio.' : 'Your company’s owner or an admin changes the logo, colors and tagline in Brand studio.',
      'This page is only for looking: nothing here can be changed.',
    ],
  }

  return (
    <>
      {sp.practice === '1' && <PracticeStepBar viewer={viewer} step="page" />}
      <ViewHeader
        kicker="Customer view"
        title="What your customers see"
        description="Your page and the proposal you hand customers, in your brand. Change your logo, colors and tagline in Brand studio."
        help={help}
        helpLabel="Customer view"
      />
      <CustomerView
        name={viewer.contractorName}
        segment={c.segment}
        page={{ path: `/contractor/${encodeURIComponent(c.slug)}/`, host, listed: c.is_listed }}
        brand={{
          theme: c.theme,
          themeLabel: THEMES[isThemeKey(c.theme) ? c.theme : 'seal'].label,
          primary: colors.primary,
          accent: colors.accent,
          logoUrl: c.logo_url,
          tagline: c.tagline,
          custom: isHex(c.color_primary) || isHex(c.color_accent),
        }}
        phone={c.phone}
        place={[c.city, c.state].filter(Boolean).join(', ')}
        proposal={sampleProposal(c.segment, data.pricing)}
        canBrand={canBrand}
        canQuote={can(viewer, 'quotes.view')}
      />
    </>
  )
}
