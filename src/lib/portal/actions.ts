'use server'

import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { clearSignInFailures, recordSignInFailure, signInWaitMessage, signInWaitSeconds } from '@/lib/security/sign-in-guard'
import { logAccess } from './admin/access-log'
import {
  endAdminSession,
  getPortalAdmin,
  isAdminEmail,
  isStaffEmail,
  startAdminSession,
  verifyAdminCredentials,
  verifyStaffCredentials,
} from './admin/auth'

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
  const wait = await signInWaitSeconds('staff', email, ip)
  if (wait > 0) return { error: signInWaitMessage(wait), field: 'password', email }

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
        redirect('/portal/admin/')
      }
    }
    const staff = staffUser ? await verifyStaffCredentials(email, password) : null
    if (staff) {
      await clearSignInFailures('staff', email, ip)
      await logAccess(staff, 'sign_in', staff.email, { via: 'staff' })
      redirect('/portal/admin/')
    }
    await recordSignInFailure('staff', email, ip)
    return { error: 'That password isn’t right. Try again, or use “Forgot your password?”.', field: 'password', email }
  }

  // An email with no staff account still counts against the IP, so the form can't be used to
  // work through a list of addresses.
  await recordSignInFailure('staff', email, ip)
  return {
    error: 'There’s no Crazy Seal staff account for this email. Contractors: use “Sign in to your contractor portal” below.',
    field: 'email',
    email,
  }
}

/** After a password reset: is the new Supabase session a Crazy Seal Admin? */
export async function checkStaffSession(): Promise<boolean> {
  return Boolean(await getPortalAdmin())
}

export async function adminSignOut() {
  await endAdminSession()
  redirect('/portal/login/')
}
