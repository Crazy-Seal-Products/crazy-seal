import type { NextRequest } from 'next/server'
import { scheduledRun } from '@/lib/security/cron-auth'

/**
 * Daily, from Vercel Cron (vercel.json): sends again each contractor quote request from the last
 * two weeks that neither the contractor nor Crazy Seal's lead inbox received
 * (resendUnsentQuotes in lib/contractors/quote).
 *
 * The job is safe to call twice: it only touches requests nobody was told about and tries
 * each at most once an hour.
 *
 * Who may start it, and how often, is decided in one place for every job:
 * scheduledRun (src/lib/security/cron-auth.ts) and the job list (src/lib/ops/jobs.ts).
 */
export const maxDuration = 120

export const GET = (request: NextRequest) => scheduledRun(request, 'contractor-quotes')
