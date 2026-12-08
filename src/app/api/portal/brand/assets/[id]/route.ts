import { NextRequest, NextResponse } from 'next/server'
import { portalAction } from '@/lib/contractor/guard'
import { brandOfRow, downloadName } from '@/lib/brand-studio/brand'
import { findAsset } from '@/lib/brand-studio/catalog'
import { BrochureUnavailable, PicturesUnavailable, brochurePdf, designPng, flyerPdf } from '@/lib/brand-studio/render'
import { overLimit, secondsLeftInWindow } from '@/lib/security/rate-limit'

/**
 * Contractor portal, brand studio: one piece of the marketing kit with the
 * contractor's saved brand on it (logo, colors, phone, email, website, page
 * address), as a file. Anyone on the team who can see Resources can download
 * the kit; only the owner and admins change the brand itself (saveBrand).
 *
 *   GET /api/portal/brand/assets/<id>/              PNG (the design at its size)
 *   GET /api/portal/brand/assets/<id>/?format=pdf   a flyer as a letter PDF; a brochure is always a PDF
 *   …&download=0                                    shown in the browser instead of saved (sharing fetches it this way)
 *
 * It reads and draws; it writes nothing but the rate-limit count. Drawing
 * takes a second or two (a few for a PDF), so each company gets 120 files
 * every ten minutes.
 */

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const LIMIT = { max: 120, windowSeconds: 600 }

export async function GET(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const g = await portalAction('resources.view')
  // portalAction words its refusals for saving; this route only makes files.
  if (!g.ok) return NextResponse.json({ error: g.error.replace('no company to save this to', 'no company brand to put on the kit') }, { status: 403 })
  const { id } = await ctx.params
  const asset = findAsset(id)
  if (!asset || asset.kind === 'video') return NextResponse.json({ error: 'That piece isn’t in the marketing kit.' }, { status: 404 })

  const pdf = asset.kind === 'brochure' || request.nextUrl.searchParams.get('format') === 'pdf'
  if (pdf && asset.kind !== 'brochure' && asset.kind !== 'flyer') return NextResponse.json({ error: 'Only flyers and brochures come as a PDF.' }, { status: 400 })

  const contractor = g.viewer.contractor
  if (await overLimit('brand-asset', `contractor:${contractor.id}`, LIMIT)) {
    const wait = secondsLeftInWindow(LIMIT.windowSeconds)
    return NextResponse.json({ error: `That’s a lot of downloads at once. Try again in ${Math.ceil(wait / 60)} minutes.` }, { status: 429, headers: { 'Retry-After': String(wait) } })
  }

  const brand = brandOfRow(contractor, g.viewer.contractorName)
  let body: Uint8Array
  try {
    if (asset.kind === 'brochure') body = await brochurePdf(asset, brand)
    else if (pdf) body = await flyerPdf(asset, brand)
    else body = await designPng(asset, brand)
  } catch (err) {
    console.error(`[brand-studio] ${asset.id} for contractor ${contractor.id} failed`, err)
    const message =
      err instanceof BrochureUnavailable
        ? 'Crazy Seal’s brochure can’t be reached right now. Try again in a minute.'
        : err instanceof PicturesUnavailable
          ? 'Crazy Seal’s photos can’t be reached right now. Try again in a minute.'
          : 'This file couldn’t be made. Try again.'
    return NextResponse.json({ error: message }, { status: 502 })
  }

  const name = downloadName(brand, asset.id, pdf ? 'pdf' : 'png')
  const disposition = request.nextUrl.searchParams.get('download') === '0' ? 'inline' : 'attachment'
  return new Response(Buffer.from(body), {
    headers: {
      'Content-Type': pdf ? 'application/pdf' : 'image/png',
      'Content-Disposition': `${disposition}; filename="${name}"`,
      'Content-Length': String(body.byteLength),
      'Cache-Control': 'private, no-store',
    },
  })
}
