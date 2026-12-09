import { redirect } from 'next/navigation'

/**
 * The printable proposal moved outside the portal frame, so the PDF is only the document. It stays
 * under /portal/, inside the portal's home screen app (src/app/portal/print/proposal/[id]/page.tsx).
 */
export default async function ProposalRedirect({ params }: { params: Promise<{ id: string }> }) {
  redirect(`/portal/print/proposal/${(await params).id}/`)
}
