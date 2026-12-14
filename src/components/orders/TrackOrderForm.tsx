'use client'

import React, { useRef, useState } from 'react'
import { type TurnstileInstance } from '@marsidev/react-turnstile'
import { Search } from 'lucide-react'
import { Input } from '@/lib/design-system'
import { FormTurnstile, ensureTurnstileToken, TURNSTILE_RETRY_MESSAGE } from '@/components/forms/FormTurnstile'
import { FieldLabel, FormError, SubmitButton, fieldClass } from '@/components/forms/form-ui'

/**
 * "Track your order" (/track-order/): the order number and the email on the
 * order. A match opens the order's private page. Anything else gets the same
 * "we couldn't find it" whether or not the order exists
 * (/api/orders/track/).
 */
export function TrackOrderForm({ defaultOrder }: { defaultOrder?: string }) {
  const [submitting, setSubmitting] = useState(false)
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

    let opened = false
    try {
      const res = await fetch('/api/orders/track/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          order: formData.get('order') as string,
          email: formData.get('email') as string,
          turnstile_token: verifiedToken,
          website: formData.get('website') as string,
        }),
      })
      const data = (await res.json().catch(() => null)) as { found?: boolean; url?: string; message?: string; error?: string } | null
      if (!res.ok) throw new Error(data?.error || 'That didn’t go through. Please try again.')
      if (data?.found && typeof data.url === 'string' && data.url.startsWith('/order-status/')) {
        // A whole new page load, so no tag script on this page ever sees the order's private address.
        opened = true
        window.location.assign(data.url)
        return
      }
      throw new Error(data?.message || 'We couldn’t find an order with that order number and email.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.')
      turnstileRef.current?.reset()
      setTurnstileToken(null)
    } finally {
      if (!opened) setSubmitting(false)
    }
  }

  return (
    <form onSubmit={handleSubmit}>
      <div className="space-y-3.5">
        <div aria-hidden="true" className="absolute -z-10 h-0 w-0 overflow-hidden opacity-0">
          <label htmlFor="track-website">Website</label>
          <input type="text" id="track-website" name="website" tabIndex={-1} autoComplete="off" />
        </div>

        <div>
          <FieldLabel required>Order number</FieldLabel>
          <Input name="order" size="md" required inputMode="numeric" autoComplete="off" placeholder="e.g. 7173" aria-label="Order number" defaultValue={defaultOrder} className={fieldClass} />
          <span className="mt-1 ml-1 block text-xs text-gray-500">It’s in your order confirmation email, after the #.</span>
        </div>

        <div>
          <FieldLabel required>Email you ordered with</FieldLabel>
          <Input name="email" size="md" type="email" required autoComplete="email" placeholder="you@example.com" aria-label="Email you ordered with" className={fieldClass} />
        </div>

        <div className="flex justify-center empty:hidden">
          <FormTurnstile id="turnstile-track-order" turnstileRef={turnstileRef} onToken={setTurnstileToken} appearance="interaction-only" />
        </div>

        {error && <FormError>{error}</FormError>}

        <div className="flex justify-center">
          <SubmitButton submitting={submitting} submittingLabel="Looking it up..." icon={<Search className="h-4 w-4" />}>
            Track My Order
          </SubmitButton>
        </div>
      </div>
    </form>
  )
}
