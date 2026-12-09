'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { LogOut } from 'lucide-react'
import { Panel, PanelTitle, ViewHeader, portalButton, portalGhostButton, portalInput } from '@/components/portal/ui'
import { MIN_PASSWORD_LENGTH, SUPPORT_PHONE } from '@/lib/pro/config'
import { CONTRACTOR_SIGN_IN } from '@/lib/contractor/next-path'
import type { PortalThemeKey } from '@/lib/contractor/theme'
import { ThemePicker } from './ThemePicker'

/** The person's account details and password (Pro Hub's password card, in the portal's design). */
export function AccountView({
  name,
  email,
  phone,
  businessName,
  company,
  hasPassword,
  passwordEditable = true,
  signOutVisible = true,
  theme,
}: {
  name: string
  email: string
  phone: string | null
  businessName: string | null
  company: { name: string; role: string; summary: string } | null
  hasPassword: boolean
  passwordEditable?: boolean
  /** False in View as: staff leave with Back to admin, not Sign out. */
  signOutVisible?: boolean
  theme: PortalThemeKey
}) {
  return (
    <div>
      <ViewHeader
        kicker="Account"
        title={name}
        description={email}
        helpLabel="Your account"
        help={{
          what: 'Your own sign-in to this portal. It belongs to you, not to your company.',
          points: [
            'You sign in with your email and your password.',
            passwordEditable
              ? 'Here you can see your details, change your password, and pick how the portal looks.'
              : 'Here you can see their details and pick how the portal looks. Staff can’t change a password here.',
            ...(signOutVisible ? ['Sign out: signs you out on this phone or computer. Do it on a shared one when you’re done.'] : []),
            `Need your name, email or phone changed? Call Crazy Seal at ${SUPPORT_PHONE}.`,
          ],
        }}
      >
        {signOutVisible && <SignOutButton />}
      </ViewHeader>
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <Panel>
          <PanelTitle
            help={
              company
                ? {
                    what: 'Who you are in this portal. You can’t change these here.',
                    points: [
                      'Email: you sign in with it, and we find your Crazy Seal orders by it.',
                      'Company: the company whose portal you work in.',
                      'Role: what you can see and do there. Your owner or admin sets it.',
                    ],
                  }
                : {
                    what: 'Who you are in this portal. You can’t change these here.',
                    points: ['Email: you sign in with it, and we find your Crazy Seal orders by it.', 'Company: you’re not on a company’s team in this portal right now.'],
                  }
            }
          >
            Your details
          </PanelTitle>
          <dl className="space-y-3 text-sm">
            <Row label="Email" value={email} />
            <Row label="Phone" value={phone || '—'} />
            {businessName && <Row label="Business" value={businessName} />}
            <Row label="Company" value={company ? company.name : 'Not on a contractor team yet'} />
            {company && <Row label="Role" value={`${company.role}: ${company.summary}`} />}
          </dl>
          {!company && (
            <p className="mt-4 text-xs leading-relaxed text-white/50">
              Run a contracting company? Your company’s owner can add you from their Team page, or Crazy Seal can link your account to your company.
            </p>
          )}
        </Panel>
        {passwordEditable && <PasswordCard hasPassword={hasPassword} />}
        <ThemePicker current={theme} />
      </div>
    </div>
  )
}

/** Same as the menu's Sign out (PortalFrame): ends the session, then the sign-in page. */
function SignOutButton() {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  return (
    <button
      type="button"
      disabled={busy}
      onClick={async () => {
        setBusy(true)
        await fetch('/api/pro/auth/logout/', { method: 'POST' }).catch(() => null)
        router.replace(CONTRACTOR_SIGN_IN)
      }}
      className={portalGhostButton}
    >
      <LogOut className="h-4 w-4" />
      {busy ? 'Signing out…' : 'Sign out'}
    </button>
  )
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    // On a narrow phone the label sits above its value, so a long email isn't split into pieces.
    <div className="grid grid-cols-1 gap-0.5 sm:grid-cols-[6.5rem_minmax(0,1fr)] sm:gap-3">
      <dt className="text-white/45">{label}</dt>
      <dd className="min-w-0 break-words text-white/85">{value}</dd>
    </div>
  )
}

function PasswordCard({ hasPassword: initial }: { hasPassword: boolean }) {
  const [hasPassword, setHasPassword] = useState(initial)
  const [current, setCurrent] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [loading, setLoading] = useState(false)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setLoading(true)
    setError(null)
    setSaved(false)
    try {
      const res = await fetch('/api/pro/auth/password/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ current, password, confirm }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        setError(data?.error || 'Could not update the password.')
        return
      }
      setCurrent('')
      setPassword('')
      setConfirm('')
      setSaved(true)
      setHasPassword(true)
    } catch {
      setError('Something went wrong. Try again.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <Panel>
      <form onSubmit={submit} className="space-y-3">
        <PanelTitle
          help={
            hasPassword
              ? {
                  what: 'Pick a new password. Type your current one first, then the new one twice.',
                  points: [
                    `Use at least ${MIN_PASSWORD_LENGTH} letters, numbers or symbols.`,
                    'Saving signs you out on your other phones and computers. You stay signed in here.',
                  ],
                }
              : {
                  what: 'Add a password, so you can sign in with your email and password instead of waiting for an email link.',
                  points: [
                    `Use at least ${MIN_PASSWORD_LENGTH} letters, numbers or symbols. Type it twice.`,
                    'Saving signs you out on your other phones and computers. You stay signed in here.',
                  ],
                }
          }
        >
          {hasPassword ? 'Change password' : 'Set a password'}
        </PanelTitle>
        <p className="text-sm text-white/60">
          {hasPassword
            ? 'Pick a new password without emailing yourself a reset link.'
            : 'This account was opened with a sign-in link. Add a password so you can sign in without email next time.'}
        </p>
        {hasPassword && (
          <label className="block text-xs font-semibold text-white/55">
            Current password
            <input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} required autoComplete="current-password" className={`${portalInput} mt-1`} />
          </label>
        )}
        <label className="block text-xs font-semibold text-white/55">
          New password ({MIN_PASSWORD_LENGTH}+ characters)
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={MIN_PASSWORD_LENGTH}
            autoComplete="new-password"
            className={`${portalInput} mt-1`}
          />
        </label>
        <label className="block text-xs font-semibold text-white/55">
          Confirm new password
          <input
            type="password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            required
            minLength={MIN_PASSWORD_LENGTH}
            autoComplete="new-password"
            className={`${portalInput} mt-1`}
          />
        </label>
        {error && <p className="text-sm text-red-300">{error}</p>}
        {saved && <p className="text-sm font-medium text-secondary-light">Password saved.</p>}
        <button type="submit" disabled={loading} className={portalButton}>
          {loading ? 'Saving…' : hasPassword ? 'Update password' : 'Save password'}
        </button>
      </form>
    </Panel>
  )
}
