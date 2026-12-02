'use client'

import React, { useRef, useState } from 'react'
import { type TurnstileInstance } from '@marsidev/react-turnstile'
import { Mail } from 'lucide-react'
import { Input } from '@/lib/design-system'
import { FormTurnstile, ensureTurnstileToken, TURNSTILE_RETRY_MESSAGE } from '@/components/forms/FormTurnstile'
import { FieldLabel, FormError, FormSuccess, SubmitButton, fieldClass } from '@/components/forms/form-ui'

/**
 * "Email me my warranty certificate" (/warranty/certificate/). The customer
 * types the email their warranty was registered with; the certificate link is
 * sent to that address and nowhere else. `entry` is the entry number from an
 * old /pdf/ link, when they came from one.
 *
 * The success message is the same whether or not a registration was found:
 * the page never says which emails or entry numbers are on file.
 */
export function CertificateRequestForm({ entry }: { entry?: string }) {
  const [submitting, setSubmitting] = useState(false)
  const [sentMessage, setSentMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null)
  const turnstileRef = useRef<TurnstileInstance>(null)

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setSubmitting(true)
    setError(null)
    const formData = new FormData(e.currentTarget)

    const verifiedToken = await ensureTurnstileToken(turnstileRef, turnstileToken)
    if (!verifiedToken) {
      setError(TURNSTILE_RETRY_MESSAGE)
      setSubmitting(false)
      return
    }

    try {
      const res = await fetch('/api/warranty/certificate/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: formData.get('email') as string,
          entry: entry || undefined,
          turnstile_token: verifiedToken,
          website: formData.get('website') as string,
        }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) throw new Error(data?.error || 'That didn’t go through. Please try again.')
      setSentMessage(data?.message || 'If a warranty is registered with that email address, we’ve sent the certificate link to it.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.')
      turnstileRef.current?.reset()
      setTurnstileToken(null)
    } finally {
      setSubmitting(false)
    }
  }

  if (sentMessage) {
    return (
      <FormSuccess title="Check Your Email">
        <p>{sentMessage}</p>
        <p className="mt-2">
          Used a different email when you registered? Refresh this page and try that one, or call us at (800) 963-0131.
        </p>
      </FormSuccess>
    )
  }

  return (
    <form onSubmit={handleSubmit}>
      <div className="space-y-3.5">
        <div aria-hidden="true" className="absolute opacity-0 -z-10 h-0 w-0 overflow-hidden">
          <label htmlFor="wc-website">Website</label>
          <input type="text" id="wc-website" name="website" tabIndex={-1} autoComplete="off" />
        </div>

        <div>
          <FieldLabel required>Email your warranty was registered with</FieldLabel>
          <Input name="email" size="md" type="email" required autoComplete="email" placeholder="you@example.com" className={fieldClass} />
        </div>

        <div className="flex justify-center empty:hidden">
          <FormTurnstile id="turnstile-warranty-certificate" turnstileRef={turnstileRef} onToken={setTurnstileToken} appearance="interaction-only" />
        </div>

        {error && <FormError>{error}</FormError>}

        <div className="flex justify-center">
          <SubmitButton submitting={submitting} submittingLabel="Sending..." icon={<Mail className="h-4 w-4" />}>
            Email My Certificate
          </SubmitButton>
        </div>
      </div>
    </form>
  )
}
