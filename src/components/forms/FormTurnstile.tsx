'use client'

import React, { useEffect, useRef, useState } from 'react'
import { Turnstile, type TurnstileInstance } from '@marsidev/react-turnstile'
import { useFinalStepVisible } from '@/components/forms/form-ui'
import { UploadHumanCheck } from '@/components/forms/UploadHumanCheck'

type FormTurnstileProps = {
  /** Must be unique on the page. Duplicate Turnstile ids break iOS Safari. */
  id: string
  onToken: (token: string | null) => void
  turnstileRef?: React.Ref<TurnstileInstance>
  theme?: 'light' | 'dark' | 'auto'
  appearance?: 'always' | 'execute' | 'interaction-only'
}

/**
 * Cloudflare's test site key (always passes). The real key only works on the
 * site's own domains, so on localhost or a LAN address the widget showed a
 * Cloudflare error (110200, unknown domain) instead of the check. Used by
 * `next dev` only; production builds always use the real key, and the forms
 * that verify in development skip the check there (passesTurnstile).
 */
const DEV_TEST_SITE_KEY = '1x00000000000000000000AA'

/** The flexible widget is at least this wide; a narrower spot gets the compact one (150px). */
const FLEXIBLE_MIN_WIDTH = 300

/** Widgets currently showing the "Verify you are human" checkbox. */
const awaitingTap = new WeakSet<TurnstileInstance>()

function assignRef<T>(ref: React.Ref<T> | undefined, value: T | null) {
  if (typeof ref === 'function') ref(value)
  else if (ref) (ref as React.MutableRefObject<T | null>).current = value
}

export function FormTurnstile({
  id,
  onToken,
  turnstileRef,
  theme = 'light',
  appearance,
}: FormTurnstileProps) {
  const siteKey = process.env.NODE_ENV === 'development' ? DEV_TEST_SITE_KEY : process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY
  const instance = useRef<TurnstileInstance | null>(null)

  // Turnstile can't show its checkbox inside a hidden container (earlier
  // stepper steps), which left phones stuck with no token and nothing to tap.
  // Render only once the final step is on screen, then stay mounted.
  const visible = useFinalStepVisible()
  const [shown, setShown] = useState(visible)
  if (visible && !shown) setShown(true)

  // The flexible widget never gets narrower than 300px, which widened forms on phones under 380px
  // (and the whole column ran off screen). Measure the spot first, then pick the size once:
  // changing it later would restart the check.
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState<'flexible' | 'compact' | null>(null)
  useEffect(() => {
    const el = box.current
    if (!shown || size || !el) return
    const pick = () => {
      const width = el.clientWidth
      if (width > 0) setSize(width < FLEXIBLE_MIN_WIDTH ? 'compact' : 'flexible')
    }
    const observer = new ResizeObserver(pick)
    observer.observe(el)
    // Never leave the form without its check if the spot can't be measured.
    const fallback = window.setTimeout(() => setSize((s) => s ?? 'flexible'), 1500)
    return () => {
      observer.disconnect()
      window.clearTimeout(fallback)
    }
  }, [shown, size])

  if (!siteKey) {
    return (
      <p className="text-sm text-red-600 text-center">
        Verification is temporarily unavailable. Please refresh and try again.
      </p>
    )
  }
  if (!shown) return null

  const markTap = (needed: boolean) => {
    const w = instance.current
    if (!w) return
    if (needed) awaitingTap.add(w)
    else awaitingTap.delete(w)
  }

  return (
    <>
      {/*
        The human check for photo uploads, for when it has to show while the
        form is being sent: this spot is on the final step, so it is on screen
        then. It renders nothing unless an upload asks for it.
      */}
      <UploadHumanCheck placement="submit" theme={theme} />
      <div ref={box} className={`w-full max-w-full overflow-hidden ${size === 'compact' ? 'flex justify-center' : ''}`}>
        {size && (
          <Turnstile
            id={id}
            ref={(w: TurnstileInstance | null) => {
              instance.current = w
              assignRef(turnstileRef, w)
            }}
            siteKey={siteKey}
            onSuccess={(token) => {
              markTap(false)
              onToken(token)
            }}
            onExpire={() => onToken(null)}
            onError={() => onToken(null)}
            onTimeout={() => onToken(null)}
            onBeforeInteractive={() => markTap(true)}
            onAfterInteractive={() => markTap(false)}
            options={{
              theme,
              size,
              ...(appearance ? { appearance } : {}),
            }}
          />
        )}
      </div>
    </>
  )
}

export { TURNSTILE_RETRY_MESSAGE } from '@/lib/forms/messages'

/**
 * Returns a usable Turnstile token. The widget is often invisible, so when its
 * token has expired or errored (common on mobile after switching to the camera
 * or on a weak signal) we reset it and wait for a fresh one instead of failing
 * straight away. If it's showing its checkbox we leave it alone for the user.
 */
export async function ensureTurnstileToken(
  ref: React.RefObject<TurnstileInstance | null>,
  current: string | null,
  timeoutMs = 20000,
): Promise<string | null> {
  const widget = ref.current
  if (!widget) return current
  if (current && !widget.isExpired()) return current
  try {
    if (awaitingTap.has(widget)) return await widget.getResponsePromise(1500)
    widget.reset()
    return await widget.getResponsePromise(timeoutMs)
  } catch {
    return null
  }
}
