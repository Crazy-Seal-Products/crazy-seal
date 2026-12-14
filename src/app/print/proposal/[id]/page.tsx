import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { can } from '@/lib/contractor/roles'
import { requirePortal } from '@/lib/contractor/guard'
import { getContractorViewer } from '@/lib/contractor/viewer'
import { stripCosts } from '@/lib/pricing/types'
import { getPortalQuote, proposalPrefill } from '@/lib/quotes/portal'
import { normalizeProposal, proposalBreakdown, proposalMaterials } from '@/lib/quotes/proposal'
import { ProposalDocument } from '@/components/quotes/ProposalDocument'

export const dynamic = 'force-dynamic'

type Params = Promise<{ id: string }>

/** The browser's "Save as PDF" names the file after the page title. */
export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const viewer = await getContractorViewer()
  const quote = viewer && can(viewer, 'quotes.view') ? await getPortalQuote(viewer, (await params).id) : null
  const customer = quote?.proposal?.customerName
  return {
    title: { absolute: quote && viewer ? `Proposal ${quote.number}${customer ? ` - ${customer}` : ''} - ${viewer.contractorName}` : 'Proposal' },
    robots: { index: false, follow: false },
  }
}

/**
 * The contractor's proposal on a quote, to print or save as a PDF. Outside
 * the portal frame (/print skips the site's chrome), so the PDF is only the
 * document. A quote with no saved proposal shows the one the builder starts
 * from.
 */
export default async function ProposalPrintPage({ params }: { params: Params }) {
  const viewer = await requirePortal('quotes.view')
  const quote = await getPortalQuote(viewer, (await params).id)
  if (!quote) notFound()

  const proposal = normalizeProposal(quote.proposal, quote.inputs, quote.proposal ? {} : await proposalPrefill(viewer, quote))
  // The prices it was saved with, so a reprice of the quote never changes a proposal already sent.
  const priced = proposalMaterials(proposal, stripCosts(quote.lines), quote.shipping_total ?? 0)
  const c = viewer.contractor
  return (
    <ProposalDocument
      number={quote.number}
      backHref={`/portal/quotes/${quote.id}/`}
      inputs={quote.inputs}
      proposal={proposal}
      breakdown={proposalBreakdown(priced.lines, priced.freight, proposal)}
      issued={quote.proposal ? new Date(proposal.updatedAt) : new Date()}
      preparedBy={viewer.name}
      contractor={{
        name: viewer.contractorName,
        tagline: c.tagline,
        logoUrl: c.logo_url,
        colorPrimary: c.color_primary,
        colorAccent: c.color_accent,
        phone: c.phone,
        email: c.email,
        street: c.street,
        city: c.city,
        state: c.state,
        zip: c.zip,
      }}
    />
  )
}
