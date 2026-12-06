import { redirect } from 'next/navigation'

/** The printable proposal moved outside the portal frame, so the PDF is only the document. */
export default async function ProposalRedirect({ params }: { params: Promise<{ id: string }> }) {
  redirect(`/print/proposal/${(await params).id}/`)
}
