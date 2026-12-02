import type { NextRequest } from 'next/server'
import { scheduledRun } from '@/lib/security/cron-auth'

/**
 * Daily, from Vercel Cron (vercel.json): reminders, and with auto_reoffer on
 * the follow-up offer, for public builder quotes nobody has checked out
 * (runQuoteFollowups in lib/quotes/followups).
 *
 * The job is safe to call twice: each quote gets at most one reminder and
 * one offer, each claimed before it's sent and only once its time has come.
 *
 * Who may start it, and how often, is decided in one place for every job:
 * scheduledRun (src/lib/security/cron-auth.ts) and the job list (src/lib/ops/jobs.ts).
 */
export const maxDuration = 300

export const GET = (request: NextRequest) => scheduledRun(request, 'quote-followups')
