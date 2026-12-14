import { NextResponse } from 'next/server'
import { adminCan, getPortalAdmin } from '@/lib/portal/admin/auth'
import { CLOSE_BUCKET_LABEL, getDemandLines } from '@/lib/portal/admin/contractor-pipeline'
import { QUOTE_STATE_LABEL } from '@/lib/contractor/pipeline-shared'
import { PROJECT_STAGE_LABEL } from '@/lib/contractor/types'
import { dayKey } from '@/lib/portal/admin/format'

/** RFC 4180 quoting; a cell that starts like a formula is prefixed so a spreadsheet shows it as text. */
function cell(v: unknown): string {
  let s = v === undefined || v === null ? '' : String(v)
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/**
 * Demand for Thermo as a CSV (the Download CSV button): one row per product
 * line on every open contractor quote. Staff with the Contractors section
 * only; nothing is cached.
 */
export async function GET() {
  if (!(await getPortalAdmin())) return NextResponse.json({ error: 'Sign in first' }, { status: 401 })
  if (!(await adminCan('contractors'))) return NextResponse.json({ error: 'Your role can’t open Contractors' }, { status: 403 })
  const lines = await getDemandLines()
  const head = ['Contractor', 'Quote', 'Quote status', 'Job stage', 'When', 'Expected close', 'Product', 'Size', 'Quantity', 'Gallons', 'Amount']
  const body = lines.map((l) => [
    l.contractorName,
    l.quoteNumber,
    QUOTE_STATE_LABEL[l.state],
    l.projectStage ? PROJECT_STAGE_LABEL[l.projectStage] : '',
    CLOSE_BUCKET_LABEL[l.bucket],
    l.expectedClose ? dayKey(l.expectedClose) : '',
    l.product,
    l.variant,
    l.quantity,
    l.gallons ?? '',
    l.lineTotal.toFixed(2),
  ])
  const csv = [head, ...body].map((r) => r.map(cell).join(',')).join('\r\n')
  return new NextResponse(`﻿${csv}\r\n`, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="crazy-seal-contractor-demand-${dayKey(new Date())}.csv"`,
      'Cache-Control': 'no-store',
    },
  })
}
