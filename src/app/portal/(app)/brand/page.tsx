import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { requirePortal } from '@/lib/contractor/guard'
import { can } from '@/lib/contractor/roles'
import { findModule } from '@/lib/portal/modules'
import { getProgramContent } from '@/lib/portal/accelerator'
import { BrandStudio, type StudioTab } from '@/components/contractor/brand/BrandStudio'
import { isDemoContractor } from '@/lib/contractor/demo'

export const metadata: Metadata = { title: 'Brand studio' }

type Props = { searchParams: Promise<{ tab?: string | string[] }> }

/**
 * Brand studio (/portal/brand/, ?tab=kit for the marketing kit): Thermo's
 * brand editor for their logo, colors, tagline and contact details (Your
 * brand, first), and the marketing kit with their brand on it. The kit is for
 * everyone on the team who has Resources; changing the brand is for owners
 * and admins (brand.manage), as it always was. The old /portal/white-label/
 * address sends people here.
 */
export default async function BrandPage({ searchParams }: Props) {
  const viewer = await requirePortal('resources.view')
  const c = viewer.contractor
  const canManage = can(viewer, 'brand.manage')
  // Your brand first; ?tab=kit opens the marketing kit (an old ?tab=brand link still opens Your brand).
  const tab: StudioTab = (await searchParams).tab === 'kit' ? 'kit' : 'brand'

  // The training's marketing lessons, when the program has them (the home of Training otherwise).
  let training: string | null = null
  if (can(viewer, 'training.view')) {
    const marketing = findModule((await getProgramContent()).modules, 'marketing')
    training = marketing ? `/portal/training/${marketing.slug}/` : '/portal/training/'
  }
  const h = await headers()
  const host = h.get('x-forwarded-host') ?? h.get('host') ?? 'crazyseal.com'

  return (
    <BrandStudio
      initial={{
        theme: c.theme || 'seal',
        primary: c.color_primary ?? '',
        accent: c.color_accent ?? '',
        logoUrl: c.logo_url ?? '',
        tagline: c.tagline ?? '',
        phone: c.phone ?? '',
        website: c.website ?? '',
      }}
      company={{
        id: c.id,
        demo: isDemoContractor(c),
        name: viewer.contractorName,
        segment: c.segment,
        slug: c.slug,
        listed: c.is_listed,
        email: c.email,
        city: c.city,
        state: c.state,
      }}
      canManage={canManage}
      initialTab={tab}
      host={host}
      you={{ name: viewer.name, email: viewer.email }}
      links={{
        page: c.is_listed ? `/contractor/${encodeURIComponent(c.slug)}/` : null,
        customerView: can(viewer, 'catalog.view') ? '/portal/customer-view/' : null,
        training,
        resources: '/portal/resources/',
      }}
    />
  )
}
