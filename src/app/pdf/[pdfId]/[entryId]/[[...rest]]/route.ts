import { NextRequest, NextResponse } from 'next/server'

/**
 * Legacy Gravity PDF links, e.g. /pdf/5ee8e8d1cf096/17879/ — sent in every
 * old warranty confirmation email. The second segment is the Gravity Forms
 * entry number (gf_entry_id on warranty_registrations).
 *
 * These used to look the entry up and redirect to its signed certificate.
 * Entry numbers run 1, 2, 3…, so anyone could walk through every imported
 * registration and read each customer's name, email, phone, order number and
 * photos. Now the link never opens a certificate and never looks anything up:
 * it goes to /warranty/certificate/, where the customer types the email the
 * warranty was registered with and the certificate link is emailed to that
 * address (src/lib/warranty/certificate-request.ts). Every number, real or
 * not, lands on the same page.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ pdfId: string; entryId: string; rest?: string[] }> }
) {
  const { entryId } = await params
  const target = new URL('/warranty/certificate/', request.url)
  // Carried along so the email only has that registration's certificate, not checked here.
  if (/^[1-9]\d{0,9}$/.test(entryId)) target.searchParams.set('entry', entryId)
  return NextResponse.redirect(target, 302)
}
