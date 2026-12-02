import { createHash } from 'node:crypto'
import { createAdminClient } from '@/lib/supabase/admin'

/**
 * Rate limits that hold across Vercel instances: the counts live in Postgres
 * (rate_limits and rate_limit_hit, supabase/migrations/038_rate_limits.sql),
 * not in one server's memory.
 *
 * A limit is a bucket name, who is being counted (an IP, an account, an
 * email), how many are allowed and over how long. Windows are fixed: "10 in
 * 10 minutes" resets on the ten-minute mark, so at worst a caller gets twice
 * the limit across a boundary, which is fine for slowing loops.
 *
 * If the database can't be reached, or the migration isn't applied yet, the
 * check falls back to a per-instance counter (what the app had before) and
 * logs once a minute, so a database problem never locks customers out of a
 * form.
 */

export interface RateRule {
  /** Most hits allowed in the window. */
  max: number
  /** Window length in seconds. */
  windowSeconds: number
}

/** The caller's IP as Vercel reports it, or null when there's none (local scripts, tests). */
export function clientIp(request: Request): string | null {
  return request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || request.headers.get('x-real-ip') || null
}

/**
 * The stored bucket key. Whatever identifies the caller (IP, email, account
 * id) is hashed, so the table holds no personal data and a long value can't
 * overflow it.
 */
export function bucketKey(name: string, subject: string): string {
  const who = createHash('sha256').update(subject.trim().toLowerCase()).digest('hex').slice(0, 32)
  return `${name}:${who}`
}

// ─── Per-instance fallback ───

const local = new Map<string, { windowStart: number; hits: number }>()

function localHit(key: string, windowSeconds: number, cost: number): number {
  const now = Date.now()
  const windowStart = Math.floor(now / (windowSeconds * 1000)) * windowSeconds * 1000
  const entry = local.get(key)
  const hits = entry && entry.windowStart === windowStart ? entry.hits + cost : cost
  local.set(key, { windowStart, hits })
  if (local.size > 5000) {
    for (const [k, v] of local) if (now - v.windowStart > 2 * 86_400_000) local.delete(k)
    // Still full of live windows: drop the oldest half rather than grow without bound.
    if (local.size > 5000) for (const k of [...local.keys()].slice(0, 2500)) local.delete(k)
  }
  return hits
}

function localPeek(key: string, windowSeconds: number): number {
  const windowStart = Math.floor(Date.now() / (windowSeconds * 1000)) * windowSeconds * 1000
  const entry = local.get(key)
  return entry && entry.windowStart === windowStart ? entry.hits : 0
}

let lastWarned = 0
function warnUnavailable(reason: unknown) {
  if (Date.now() - lastWarned < 60_000) return
  lastWarned = Date.now()
  const message = reason instanceof Error ? reason.message : typeof reason === 'object' && reason && 'message' in reason ? String((reason as { message: unknown }).message) : String(reason)
  console.error(`[rate-limit] shared counter unavailable, counting per instance instead: ${message}`)
}

// ─── Shared counter ───

/**
 * Counts one hit (or `cost`) against the bucket and returns the total in the
 * current window.
 */
export async function hit(name: string, subject: string, windowSeconds: number, cost = 1): Promise<number> {
  const key = bucketKey(name, subject)
  try {
    const { data, error } = await createAdminClient().rpc('rate_limit_hit', { p_bucket: key, p_window_seconds: windowSeconds, p_cost: cost })
    if (error) throw error
    const total = Number(data)
    if (!Number.isFinite(total)) throw new Error('rate_limit_hit returned no count')
    return total
  } catch (err) {
    warnUnavailable(err)
    return localHit(key, windowSeconds, cost)
  }
}

/** The bucket's total in the current window, without adding to it. */
export async function peek(name: string, subject: string, windowSeconds: number): Promise<number> {
  const key = bucketKey(name, subject)
  try {
    const { data, error } = await createAdminClient().rpc('rate_limit_peek', { p_bucket: key, p_window_seconds: windowSeconds })
    if (error) throw error
    return Number(data) || 0
  } catch (err) {
    warnUnavailable(err)
    return localPeek(key, windowSeconds)
  }
}

/** Forgets a bucket, e.g. the failed sign-ins counted against an account once it signs in. */
export async function clear(name: string, subject: string): Promise<void> {
  const key = bucketKey(name, subject)
  local.delete(key)
  try {
    const { error } = await createAdminClient().rpc('rate_limit_clear', { p_bucket: key })
    if (error) throw error
  } catch (err) {
    warnUnavailable(err)
  }
}

/** True when this hit takes the bucket over its limit. Always counts the hit. */
export async function overLimit(name: string, subject: string, rule: RateRule, cost = 1): Promise<boolean> {
  return (await hit(name, subject, rule.windowSeconds, cost)) > rule.max
}

/**
 * The per-IP limit most routes want. A request with no IP (never the case on
 * Vercel) shares one bucket, so it is still bounded.
 */
export async function ipOverLimit(request: Request, name: string, rule: RateRule, cost = 1): Promise<boolean> {
  return overLimit(name, `ip:${clientIp(request) ?? 'unknown'}`, rule, cost)
}

/** Seconds until the bucket's current window ends (how long a blocked caller has to wait). */
export function secondsLeftInWindow(windowSeconds: number): number {
  const now = Date.now() / 1000
  return Math.max(1, Math.ceil((Math.floor(now / windowSeconds) + 1) * windowSeconds - now))
}

/** For tests: forget the per-instance counters. */
export function resetLocalRateLimits(): void {
  local.clear()
  lastWarned = 0
}

/** The standard "slow down" answer. */
export const TOO_MANY = 'Too many tries from here. Wait a few minutes and try again.'
