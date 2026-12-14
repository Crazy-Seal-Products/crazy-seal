'use client'

import React, { useState } from 'react'
import { Send } from 'lucide-react'
import { Input, Textarea } from '@/lib/design-system'
import { PhotoUploadField, uploadPhotosOrExplain } from '@/components/forms/PhotoUploadField'
import { FieldLabel, FormError, FormSuccess, SubmitButton, fieldClass } from '@/components/forms/form-ui'

/**
 * The form on /warranty/more-info/<id>: photos and details a warranty reviewer asked for, sent from
 * a phone as easily as a desktop. Only the boxes for what was asked are shown (a plain photo box
 * when no photos were asked for). Photos start uploading as soon as they're picked; nothing the
 * customer already sent is replaced.
 */
export function MoreInfoForm({
  id,
  token,
  maskedEmail,
  orderNumber,
  ask,
  had,
}: {
  id: string
  token: string
  maskedEmail: string
  orderNumber: string | null
  ask: { before: boolean; after: boolean; more: boolean; orderNumber: boolean; details: boolean }
  had: { before: number; after: number }
}) {
  const [before, setBefore] = useState<File[]>([])
  const [afterFiles, setAfter] = useState<File[]>([])
  const [more, setMore] = useState<File[]>([])
  const [order, setOrder] = useState('')
  const [details, setDetails] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState(false)
  const anyPhotoAsked = ask.before || ask.after || ask.more

  if (sent) {
    return (
      <FormSuccess title="Thank you! We have it.">
        <p>Our warranty team is reviewing your warranty again. Once it’s approved, we’ll email the certificate to {maskedEmail}.</p>
      </FormSuccess>
    )
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    if (!before.length && !afterFiles.length && !more.length && !order.trim() && !details.trim()) {
      setError('Add at least one photo, the order number or a note, then send.')
      return
    }
    setSending(true)
    try {
      const [b, a, m] = await Promise.all([uploadPhotosOrExplain(before, 'warranty'), uploadPhotosOrExplain(afterFiles, 'warranty'), uploadPhotosOrExplain(more, 'warranty')])
      const failed = b.error ?? a.error ?? m.error
      if (failed) {
        setError(failed)
        return
      }
      const res = await fetch('/api/warranty/more-info/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, t: token, before_photo_urls: b.urls, after_photo_urls: a.urls, more_photo_urls: m.urls, order_number: order, details }),
      })
      const data = (await res.json().catch(() => null)) as { error?: string } | null
      if (!res.ok) {
        setError(data?.error || 'Something went wrong. Try again, or call (800) 963-0131.')
        return
      }
      setSent(true)
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } catch {
      setError('Something went wrong. Try again, or call (800) 963-0131.')
    } finally {
      setSending(false)
    }
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      {ask.before && (
        <PhotoUploadField
          label="Before photos"
          hint={`The whole roof before the work started.${had.before ? ` We have ${had.before} already; these are added to them.` : ''}`}
          inputLabel="Add before photos"
          folder="warranty"
          files={before}
          onChange={setBefore}
        />
      )}
      {ask.after && (
        <PhotoUploadField
          label="After photos"
          hint={`The whole finished roof.${had.after ? ` We have ${had.after} already; these are added to them.` : ''}`}
          inputLabel="Add after photos"
          folder="warranty"
          files={afterFiles}
          onChange={setAfter}
        />
      )}
      {(ask.more || !anyPhotoAsked) && (
        <PhotoUploadField
          label={ask.more ? 'More angles and close-ups' : 'Photos (if you have any)'}
          hint={ask.more ? 'The edges, the seams, the vents, and anything that was repaired, up close.' : 'Anything that helps our team review the warranty.'}
          inputLabel={ask.more ? 'Add close-up photos' : 'Add photos'}
          folder="warranty"
          files={more}
          onChange={setMore}
        />
      )}
      {ask.orderNumber && (
        <div>
          <FieldLabel>Order number</FieldLabel>
          <Input
            name="order_number"
            value={order}
            onChange={(e) => setOrder(e.target.value)}
            inputMode="text"
            autoComplete="off"
            placeholder={orderNumber ? `We have ${orderNumber}` : 'For example 12345'}
            className={fieldClass}
          />
          <span className="mt-1 ml-1 block text-[11px] text-gray-400">It’s on the order confirmation email or the packing slip.</span>
        </div>
      )}
      <div>
        <FieldLabel>{ask.details ? 'The details we asked for' : 'A note for our team (if you like)'}</FieldLabel>
        <Textarea
          name="details"
          rows={4}
          value={details}
          onChange={(e) => setDetails(e.target.value)}
          placeholder={ask.details ? 'Who did the work, what was done, and anything else we asked about.' : ''}
          className={fieldClass}
        />
      </div>
      {error && <FormError>{error}</FormError>}
      <div className="flex justify-center">
        <SubmitButton submitting={sending} icon={<Send className="h-4 w-4" />} submittingLabel="Sending...">
          Send to Crazy Seal
        </SubmitButton>
      </div>
    </form>
  )
}
