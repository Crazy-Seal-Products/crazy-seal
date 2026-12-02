'use client'

import React, { useEffect, useId, useImperativeHandle, useRef, useState } from 'react'
import { Turnstile } from '@marsidev/react-turnstile'
import { preferUploadVerifier, registerUploadVerifier, VerifierSuperseded, type UploadVerifier } from '@/lib/storage/photo-upload-client'

/** How long the human check may take before the upload gives up and says so. */
const VERIFY_TIMEOUT_MS = 90_000

export interface UploadHumanCheckHandle {
  /** Make this the check that shows next (call it when photos are added to the box it sits under). */
  prefer: () => void
}

interface UploadHumanCheckProps {
  ref?: React.Ref<UploadHumanCheckHandle>
  /** Under a photo box ('field'), or beside the form's submit button ('submit'). */
  placement?: UploadVerifier['placement']
  theme?: 'light' | 'dark' | 'auto'
}

/**
 * The human check for photo uploads. One sits under each photo box and one
 * beside each form's submit check (FormTurnstile renders that one).
 *
 * A signed-out visitor's first photo needs an upload grant
 * (src/lib/storage/photo-upload-client.ts). When the uploader asks for one,
 * the check the person can see shows Cloudflare Turnstile and hands back the
 * token. It renders nothing visible until then, and Turnstile itself stays
 * hidden unless it needs a tap (appearance: interaction-only). Signed-in
 * contractors and staff are never asked.
 *
 * It is separate from the form's own Turnstile (FormTurnstile): that token is
 * spent when the form is sent, and photos start uploading well before that.
 */
export function UploadHumanCheck({ ref, placement = 'field', theme = 'light' }: UploadHumanCheckProps) {
  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY
  // Unique per instance: duplicate Turnstile ids break iOS Safari.
  const widgetId = `upload-check-${useId().replace(/[^a-zA-Z0-9]/g, '')}`
  const [verifying, setVerifying] = useState(false)
  const anchor = useRef<HTMLDivElement>(null)
  const pending = useRef<{ resolve: (token: string) => void; reject: (err: Error) => void; timer: ReturnType<typeof setTimeout> } | null>(null)
  const verifier = useRef<UploadVerifier | null>(null)
  // What the Turnstile callbacks call: the effect's finish(), reached through a ref.
  const settleRef = useRef<((token: string | null) => void) | null>(null)

  useEffect(() => {
    if (!siteKey) return
    const finish = (token: string | null, why?: Error) => {
      const waiting = pending.current
      if (!waiting) return
      pending.current = null
      clearTimeout(waiting.timer)
      setVerifying(false)
      if (token) waiting.resolve(token)
      else waiting.reject(why ?? new Error('The human check did not complete.'))
    }
    const self: UploadVerifier = {
      placement,
      // offsetParent is null inside a hidden step (or any display:none ancestor).
      isVisible: () => Boolean(anchor.current && anchor.current.offsetParent !== null),
      cancel: () => finish(null, new VerifierSuperseded()),
      ask: () =>
        new Promise<string>((resolve, reject) => {
          finish(null, new VerifierSuperseded())
          const timer = setTimeout(() => finish(null), VERIFY_TIMEOUT_MS)
          pending.current = { resolve, reject, timer }
          setVerifying(true)
        }),
    }
    verifier.current = self
    settleRef.current = (token) => finish(token)
    const unregister = registerUploadVerifier(self)
    return () => {
      unregister()
      verifier.current = null
      settleRef.current = null
      finish(null, new Error('The upload field was closed.'))
    }
  }, [siteKey, placement])

  useImperativeHandle(ref, () => ({
    prefer: () => {
      if (verifier.current) preferUploadVerifier(verifier.current)
    },
  }))

  return (
    <div ref={anchor}>
      {verifying && siteKey && (
        <div className="mt-2">
          <p className="mb-1 text-xs text-gray-500">Checking you’re not a robot before your photos upload…</p>
          <Turnstile
            id={widgetId}
            siteKey={siteKey}
            onSuccess={(token) => settleRef.current?.(token)}
            onError={() => settleRef.current?.(null)}
            onTimeout={() => settleRef.current?.(null)}
            options={{ theme, size: 'flexible', appearance: 'interaction-only' }}
          />
        </div>
      )}
    </div>
  )
}
