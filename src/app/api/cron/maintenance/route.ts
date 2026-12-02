import type { NextRequest } from 'next/server'
import { scheduledRun } from '@/lib/security/cron-auth'

/**
 * Daily, from Vercel Cron (vercel.json): housekeeping (runMaintenance in
 * lib/ops/maintenance): old rate-limit windows, delivered outbox rows, and
 * expired sessions and sign-in links.
 *
 * Who may start it, and how often, is decided in one place for every job:
 * scheduledRun (src/lib/security/cron-auth.ts) and the job list (src/lib/ops/jobs.ts).
 */
export const maxDuration = 120

export const GET = (request: NextRequest) => scheduledRun(request, 'maintenance')
