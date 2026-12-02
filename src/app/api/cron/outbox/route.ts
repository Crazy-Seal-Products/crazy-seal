import type { NextRequest } from 'next/server'
import { scheduledRun } from '@/lib/security/cron-auth'

/**
 * Every three hours, from Vercel Cron (vercel.json): delivers the outbox rows
 * that are due (src/lib/outbox). These are lead, quote and warranty emails,
 * Zoho CRM pushes and Meta conversion events that failed their first try
 * after the form was sent, or never got one because the server stopped.
 *
 * Works through the queue in batches until nothing is due or about four
 * minutes have passed; the next run picks up the rest. Safe to call twice at
 * once: a row is delivered only by the run that claims it.
 *
 * The schedule is eight once-a-day entries rather than one "every N minutes"
 * line, because a Vercel Hobby project rejects any cron that runs more than
 * once a day and the plan isn't recorded in this repo. On a Pro plan they can
 * be replaced with a single every-ten-minutes line. Retries don't wait for this job
 * alone: every form submission and every admin page view also delivers a few
 * rows that are due (flush in src/lib/outbox, the admin layout).
 *
 * Who may start it, and how often, is decided in one place for every job:
 * scheduledRun (src/lib/security/cron-auth.ts) and the job list (src/lib/ops/jobs.ts).
 */
export const maxDuration = 300

export const GET = (request: NextRequest) => scheduledRun(request, 'outbox')
