'use server'

import { cookies, headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { beginSignInAttempt, clearSignInFailures } from '@/lib/security/sign-in-guard'
import { logAccess } from './admin/access-log'
import {
  endAdminSession,
  getSignedInAdmin,
  isAdminEmail,
  isStaffEmail,
  startAdminSession,
  verifyAdminCredentials,
  verifyStaffCredentials,
} from './admin/auth'

import { STAFF_VIEW_COOKIE } from './admin/staff-view-cookie'
/** Where staff land after signing in: the Dashboard (a role without it goes on to its first section). */
const ADMIN_START = '/portal/admin/today/'

export interface SignInState {
  error?: string
  /** Which input the error is about, so the form can mark it. */
  field?: 'email' | 'password'
  /** The email that was tried, so the form keeps it after an error. */
  email?: string
}

export async function portalSignIn(_prev: SignInState, formData: FormData): Promise<SignInState> {
  const email = String(formData.get('email') ?? '').trim().toLowerCase()
  const password = String(formData.get('password') ?? '')
  if (!email) return { error: 'Enter your email.', field: 'email', email }
  if (!password) return { error: 'Enter your password.', field: 'password', email }

  // Wrong passwords are counted in the database (sign-in-guard), per account and per IP, so
  // guessing is slowed whichever Vercel instance answers. Checked before any password is tried.
  const requestHeaders = await headers()
  const ip = requestHeaders.get('x-forwarded-for')?.split(',')[0]?.trim() || requestHeaders.get('x-real-ip') || null
  // Counted before the password is checked (so tries at once can't all pass), cleared by a correct one.
  const wait = await beginSignInAttempt('staff', email, ip)
  // Main's lockout message.
  if (wait > 0) return { error: 'Too many attempts. Try again in 15 minutes.', field: 'password', email }

  // Admins: a backup env login and/or a staff account (the Supabase login the
  // old site admin used). Either password works.
  const envUser = isAdminEmail(email)
  const staffUser = await isStaffEmail(email)
  if (envUser || staffUser) {
    if (envUser) {
      const admin = await verifyAdminCredentials(email, password)
      if (admin) {
        await clearSignInFailures('staff', email, ip)
        await startAdminSession(admin)
        await logAccess(admin, 'sign_in', admin.email, { via: 'env' })
        redirect(ADMIN_START)
      }
    }
    const staff = staffUser ? await verifyStaffCredentials(email, password) : null
    if (staff) {
      await clearSignInFailures('staff', email, ip)
      await logAccess(staff, 'sign_in', staff.email, { via: 'staff' })
      redirect(ADMIN_START)
    }
    return { error: 'That password isn’t right. Try again, or use “Forgot your password?”.', field: 'password', email }
  }

  // An email with no staff account still counted against the IP (above), so the form can't be
  // used to work through a list of addresses.
  return {
    error: 'There’s no Crazy Seal staff account for this email. Contractors: use “Sign in to your contractor portal” below.',
    field: 'email',
    email,
  }
}

/** After a password reset: is the new Supabase session a Crazy Seal Admin? */
export async function checkStaffSession(): Promise<boolean> {
  const signedIn = Boolean(await getSignedInAdmin())
  // A sign-in from a password link starts as itself, never in a View as left in this browser.
  if (signedIn) (await cookies()).delete(STAFF_VIEW_COOKIE)
  return signedIn
}

export async function adminSignOut() {
  await endAdminSession()
  redirect('/portal/login/')
}
