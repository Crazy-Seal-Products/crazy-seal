'use client'

import React, { useState, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { type TurnstileInstance } from '@marsidev/react-turnstile'
import { Send } from 'lucide-react'
import { Input, Textarea } from '@/lib/design-system'
import { useTracking } from '@/components/tracking'
import { trackMetaEvent, generateEventId, pushDedupEventId } from '@/lib/tracking/meta-pixel'
import { reportLeadToGoogleAds } from '@/lib/tracking/google-ads'
import { PhotoUploadField, uploadPhotosOrExplain } from '@/components/forms/PhotoUploadField'
import { FormTurnstile, ensureTurnstileToken, TURNSTILE_RETRY_MESSAGE } from '@/components/forms/FormTurnstile'
import {
  FieldLabel,
  FormError,
  FormSection,
  SubmitButton,
  fieldClass,
} from '@/components/forms/form-ui'

interface ContentRequestFormProps {
  sourcePage?: string
}

export function ContentRequestForm({
  sourcePage = 'business-accelerator-program',
}: ContentRequestFormProps) {
  const router = useRouter()
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [photoFiles, setPhotoFiles] = useState<File[]>([])
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null)
  const turnstileRef = useRef<TurnstileInstance>(null)
  const { visitorId, sessionId, trackEvent, identify } = useTracking()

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

    // A photo that didn't upload stops the form here, with the reason, rather than the request
    // going in without the photos the customer thinks they sent.
    const uploaded = await uploadPhotosOrExplain(photoFiles, 'lead-photos')
    if (uploaded.error) {
      setError(uploaded.error)
      setSubmitting(false)
      return
    }
    const photo_urls = uploaded.urls

    const firstName = (formData.get('first_name') as string || '').trim()
    const lastName = (formData.get('last_name') as string || '').trim()
    const fullName = `${firstName} ${lastName}`.trim()

    const fileLink = (formData.get('file_link') as string || '').trim()
    const description = (formData.get('message') as string || '').trim()
    const message = [
      'Content / feature request from the Business Accelerator Program page.',
      fileLink ? `File link: ${fileLink}` : null,
      description,
    ]
      .filter(Boolean)
      .join('\n\n')

    // Shared id so the browser Pixel event and the server-side CAPI event
    // (sent from /api/leads) are deduplicated by Meta.
    const eventId = generateEventId()

    const body = {
      name: fullName,
      email: formData.get('email') as string,
      phone: formData.get('phone') as string,
      lead_type: 'business',
      photo_url: photo_urls[0] || undefined,
      photo_urls: photo_urls.length > 0 ? photo_urls : undefined,
      message,
      source_page: sourcePage,
      visitor_id: visitorId,
      session_id: sessionId,
      turnstile_token: verifiedToken,
      website: formData.get('website') as string,
      event_id: eventId,
    }

    try {
      const res = await fetch('/api/leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })

      if (!res.ok) {
        throw new Error('Failed to submit. Please try again.')
      }

      await trackEvent('form_submitted', { source_page: sourcePage })
      await identify({
        email: body.email,
        firstName,
        lastName,
        phone: body.phone,
      })

      // Browser Pixel Lead — shares event_id with the server CAPI event above.
      trackMetaEvent('Lead', { content_name: sourcePage }, eventId)
      await reportLeadToGoogleAds(res, {
        email: body.email,
        phone: body.phone,
        eventId,
      })

      if (typeof window !== 'undefined' && window.dataLayer) {
        window.dataLayer.push({
          event: 'form_submission',
          form_source: sourcePage,
          conversion_type: 'lead',
          event_id: eventId,
        })
      } else {
        pushDedupEventId('form_submission', eventId)
      }

      router.push('/thank-you?type=business')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.')
      turnstileRef.current?.reset()
      setTurnstileToken(null)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <form onSubmit={handleSubmit}>
      <div className="space-y-3.5">
        <div aria-hidden="true" className="absolute opacity-0 -z-10 h-0 w-0 overflow-hidden">
          <label htmlFor="content-request-website">Website</label>
          <input
            type="text"
            id="content-request-website"
            name="website"
            tabIndex={-1}
            autoComplete="off"
          />
        </div>

        <FormSection step={1} title="Your details">
          <div className="grid grid-cols-2 gap-3">
            <div className="min-w-0">
              <FieldLabel required>First name</FieldLabel>
              <Input name="first_name" size="md" required aria-label="First name" autoComplete="given-name" className={fieldClass} />
            </div>
            <div className="min-w-0">
              <FieldLabel required>Last name</FieldLabel>
              <Input name="last_name" size="md" required aria-label="Last name" autoComplete="family-name" className={fieldClass} />
            </div>
          </div>

          {/* Phone & Email: one per row on the narrowest phones (side by side they were ~134px each at 320) */}
          <div className="grid grid-cols-1 min-[400px]:grid-cols-2 gap-3">
            <div className="min-w-0">
              <FieldLabel required>Phone</FieldLabel>
              <Input name="phone" size="md" type="tel" required aria-label="Phone" autoComplete="tel" className={fieldClass} />
            </div>
            <div className="min-w-0">
              <FieldLabel required>Email</FieldLabel>
              <Input name="email" size="md" type="email" required aria-label="Email" autoComplete="email" className={fieldClass} />
            </div>
          </div>
        </FormSection>

        <FormSection step={2} title="Your request">
          {/* Cloud file link */}
          <div>
            <FieldLabel>Cloud file link (optional)</FieldLabel>
            <Input
              name="file_link"
              size="md"
              type="url"
              placeholder="https://drive.google.com/..."
              className={fieldClass}
            />
          </div>

          {/* File uploads */}
          <PhotoUploadField
            label="Files or photos (optional)"
            files={photoFiles}
            onChange={setPhotoFiles}
          />

          {/* Description */}
          <div>
            <FieldLabel required>
              Please describe the content or feature that would support you in
              your business.
            </FieldLabel>
            <Textarea
              name="message"
              placeholder="Tell us what marketing materials, sales resources, or features would help you close more deals!"
              rows={3}
              required
              className={fieldClass}
            />
          </div>
        </FormSection>

        <div className="flex justify-center empty:hidden">
          <FormTurnstile
            id="turnstile-content-request"
            turnstileRef={turnstileRef}
            onToken={setTurnstileToken}
            appearance="interaction-only"
          />
        </div>

        {error && <FormError>{error}</FormError>}

        <div className="flex justify-center">
          <SubmitButton submitting={submitting} icon={<Send className="h-4 w-4" />}>
            Submit Request
          </SubmitButton>
        </div>
      </div>
    </form>
  )
}
