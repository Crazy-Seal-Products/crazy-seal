import { clear, hit, peek, secondsLeftInWindow } from './rate-limit'

/**
 * Slows password guessing on the Pro Hub and staff sign-ins, with counts that
 * hold across Vercel instances (rate-limit.ts).
 *
 * Every password try is counted up front (beginSignInAttempt), before the
 * password is checked, so tries sent at once can't all pass the same check;
 * a correct password then forgets the account's counts. Counted in three
 * places:
 * - this account from this IP: more than 5 in 5 minutes, or 10 in an hour,
 *   and that IP waits out the window. Keyed by IP as well as account, so
 *   someone guessing at an account can't lock its owner out from elsewhere.
 * - this IP across all accounts: more than 30 in 15 minutes (one password
 *   tried against many accounts).
 * - this account across all IPs: more than 50 in an hour (guessing spread
 *   over many IPs). The owner isn't shut out by it: a password reset link
 *   proves the inbox and clears the count (clearSignInFailures).
 *
 * A wait is never extended by trying again during it: the windows are fixed
 * (a refused try is counted in the window it falls in, which ends when it
 * would have anyway).
 */

export type SignInRealm = 'pro' | 'staff'

const ACCOUNT_IP_SHORT = { max: 5, windowSeconds: 5 * 60 }
const ACCOUNT_IP_LONG = { max: 10, windowSeconds: 60 * 60 }
const IP_ALL = { max: 30, windowSeconds: 15 * 60 }
const ACCOUNT_ALL = { max: 50, windowSeconds: 60 * 60 }

function subjects(realm: SignInRealm, email: string, callerIp: string | null) {
  const ip = callerIp || 'unknown'
  const account = email.trim().toLowerCase()
  return { accountIp: `${account}|${ip}`, ip, account, name: (kind: string) => `signin-${realm}-${kind}` }
}

/** Seconds this caller must wait before another password try, or 0 to carry on. */
export async function signInWaitSeconds(realm: SignInRealm, email: string, ip: string | null): Promise<number> {
  const s = subjects(realm, email, ip)
  const [short, long, ipAll, accountAll] = await Promise.all([
    peek(s.name('acct-ip-5m'), s.accountIp, ACCOUNT_IP_SHORT.windowSeconds),
    peek(s.name('acct-ip-1h'), s.accountIp, ACCOUNT_IP_LONG.windowSeconds),
    peek(s.name('ip'), s.ip, IP_ALL.windowSeconds),
    peek(s.name('acct'), s.account, ACCOUNT_ALL.windowSeconds),
  ])
  let wait = 0
  if (short >= ACCOUNT_IP_SHORT.max) wait = Math.max(wait, secondsLeftInWindow(ACCOUNT_IP_SHORT.windowSeconds))
  if (long >= ACCOUNT_IP_LONG.max) wait = Math.max(wait, secondsLeftInWindow(ACCOUNT_IP_LONG.windowSeconds))
  if (ipAll >= IP_ALL.max) wait = Math.max(wait, secondsLeftInWindow(IP_ALL.windowSeconds))
  if (accountAll >= ACCOUNT_ALL.max) wait = Math.max(wait, secondsLeftInWindow(ACCOUNT_ALL.windowSeconds))
  return wait
}

/**
 * Counts this password try against the account and the IP, in one atomic step
 * each, and returns how long the caller must wait first (0: check the
 * password). Call it before checking the password; after a correct one, call
 * clearSignInFailures.
 */
export async function beginSignInAttempt(realm: SignInRealm, email: string, ip: string | null): Promise<number> {
  const s = subjects(realm, email, ip)
  // This caller's own limits first (this account from this IP, and this IP overall).
  const [short, long, ipAll] = await Promise.all([
    hit(s.name('acct-ip-5m'), s.accountIp, ACCOUNT_IP_SHORT.windowSeconds),
    hit(s.name('acct-ip-1h'), s.accountIp, ACCOUNT_IP_LONG.windowSeconds),
    hit(s.name('ip'), s.ip, IP_ALL.windowSeconds),
  ])
  let wait = 0
  if (short > ACCOUNT_IP_SHORT.max) wait = Math.max(wait, secondsLeftInWindow(ACCOUNT_IP_SHORT.windowSeconds))
  if (long > ACCOUNT_IP_LONG.max) wait = Math.max(wait, secondsLeftInWindow(ACCOUNT_IP_LONG.windowSeconds))
  if (ipAll > IP_ALL.max) wait = Math.max(wait, secondsLeftInWindow(IP_ALL.windowSeconds))
  // A try already refused by them doesn't count against the account across all IPs, so guessing
  // from one place can't lock the owner out everywhere else.
  if (wait > 0) return wait
  const accountAll = await hit(s.name('acct'), s.account, ACCOUNT_ALL.windowSeconds)
  if (accountAll > ACCOUNT_ALL.max) wait = secondsLeftInWindow(ACCOUNT_ALL.windowSeconds)
  return wait
}

/** Counts one wrong password (or unknown account) against the account and the IP. */
export async function recordSignInFailure(realm: SignInRealm, email: string, ip: string | null): Promise<void> {
  const s = subjects(realm, email, ip)
  await Promise.all([
    hit(s.name('acct-ip-5m'), s.accountIp, ACCOUNT_IP_SHORT.windowSeconds),
    hit(s.name('acct-ip-1h'), s.accountIp, ACCOUNT_IP_LONG.windowSeconds),
    hit(s.name('ip'), s.ip, IP_ALL.windowSeconds),
    hit(s.name('acct'), s.account, ACCOUNT_ALL.windowSeconds),
  ])
}

/**
 * After a correct password, or a password set from an emailed link: forgets
 * the failures counted against the account (from this IP and overall). The
 * per-IP count across accounts stays.
 */
export async function clearSignInFailures(realm: SignInRealm, email: string, ip: string | null): Promise<void> {
  const s = subjects(realm, email, ip)
  await Promise.all([
    clear(s.name('acct-ip-5m'), s.accountIp),
    clear(s.name('acct-ip-1h'), s.accountIp),
    clear(s.name('acct'), s.account),
  ])
}

/** "Too many wrong passwords. Try again in 4 minutes, or reset your password." */
export function signInWaitMessage(seconds: number): string {
  const minutes = Math.ceil(seconds / 60)
  return `Too many wrong passwords. Try again in ${minutes <= 1 ? 'a minute' : `${minutes} minutes`}, or reset your password.`
}
