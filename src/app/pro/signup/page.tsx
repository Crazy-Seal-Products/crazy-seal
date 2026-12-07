'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ProAuthLayout, authInputClass, authPrimaryButtonClass } from '@/components/pro-hub/ProAuthLayout'
import { InfoTip } from '@/components/contractor/InfoTip'
import { SUPPORT_PHONE } from '@/lib/pro/config'
import { useProTurnstile } from '@/components/pro-hub/useProTurnstile'

// Sign-up emails a link; the password is chosen on /pro/reset/ once the link is opened.
export default function ProSignupPage() {
  const router = useRouter()
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const turnstile = useProTurnstile('pro-signup-turnstile')
  const honeypotRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    fetch('/api/pro/me/').then((res) => {
      if (res.ok) router.replace('/pro/')
    }).catch(() => {})
  }, [router])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setError(null)
    try {
      const human = await turnstile.check()
      if (!human.ok) {
        setError(human.error)
        return
      }
      const res = await fetch('/api/pro/auth/signup/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, turnstileToken: human.token, website: honeypotRef.current?.value ?? '' }),
      })
      turnstile.reset()
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        setError(data?.error || 'Could not create the account.')
        return
      }
      setSent(true)
    } catch {
      turnstile.reset()
      setError('Something went wrong. Try again.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <ProAuthLayout
      subtitle="Create an account with the email on your Crazy Seal orders."
      help={{
        what: 'Make your Pro Portal account. All it takes is your email.',
        points: [
          'Use the email on your Crazy Seal orders. Then your orders and warranties show up in the portal.',
          'We email you a link instead of asking for a password here. That proves the email is yours.',
          'Open the link and choose your password. The link works once, for 20 minutes.',
          'Joining your company’s team? Its owner or an admin can invite you from the Team page instead.',
        ],
      }}
    >
      {sent ? (
        <div className="text-center py-4" role="status">
          <h2 className="text-lg font-bold text-white mb-2 flex items-center justify-center gap-1">
            Check your email
            <InfoTip
              label="Check your email"
              className="-my-1.5"
              help={{
                what: 'We sent you an email. Open the link in it to choose your password.',
                points: [
                  'Look for an email from Crazy Seal. Check your spam or junk folder too.',
                  'The link works once, for 20 minutes.',
                  `Nothing after a few minutes? Check the email is spelled right and try again. Or call ${SUPPORT_PHONE}.`,
                ],
              }}
            />
          </h2>
          <p className="text-sm text-white/70">
            We sent a link to <strong>{email}</strong>. Open it to choose your password. It expires in 20 minutes.
          </p>
          <Link href="/pro/login/" className="inline-block mt-4 text-sm font-medium text-highlight hover:underline">
            Back to sign in
          </Link>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="email" className="block text-sm font-medium text-white/75 mb-1">Email</label>
            <input
              id="email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="email"
              autoFocus
              className={authInputClass}
              placeholder="you@shop.com"
            />
          </div>
          {/* Honeypot: hidden from people, filled in by bots (lib/pro/signup-guard). */}
          <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
            <input ref={honeypotRef} name="website" tabIndex={-1} autoComplete="off" />
          </div>
          {turnstile.widget}
          {error && <p className="text-sm text-red-200 bg-red-500/10 ring-1 ring-red-400/30 px-3 py-2 rounded-lg">{error}</p>}
          <button type="submit" disabled={loading || !email} className={authPrimaryButtonClass}>
            {loading ? 'Sending…' : 'Email me a link'}
          </button>
          <p className="text-center text-sm text-white/55">
            Already have one?{' '}
            <Link href="/pro/login/" className="font-semibold text-highlight hover:underline">Sign in</Link>
          </p>
        </form>
      )}
    </ProAuthLayout>
  )
}
