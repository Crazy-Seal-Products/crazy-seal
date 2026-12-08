'use client'

import React, { useEffect, useRef, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { twMerge } from 'tailwind-merge'

/**
 * Copies a link (the buyer's quote page, or its pay link) so a sales rep can
 * text it. Says "Copied" for a moment; where the browser won't copy, it
 * selects the link in a box to copy by hand instead.
 */
export function CopyButton({ text, label, className, icon = true }: { text: string; label: string; className?: string; icon?: boolean }) {
  const [state, setState] = useState<'idle' | 'copied' | 'manual'>('idle')
  const timer = useRef<number | undefined>(undefined)
  const box = useRef<HTMLInputElement>(null)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  useEffect(() => {
    if (state === 'manual') box.current?.select()
  }, [state])

  async function copy() {
    window.clearTimeout(timer.current)
    try {
      await navigator.clipboard.writeText(text)
      setState('copied')
      timer.current = window.setTimeout(() => setState('idle'), 2200)
    } catch {
      setState('manual')
    }
  }

  return (
    <span className="inline-flex min-w-0 flex-col gap-1">
      <button type="button" onClick={copy} className={className} aria-live="polite">
        {icon && (state === 'copied' ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />)}
        {state === 'copied' ? 'Copied' : label}
      </button>
      {state === 'manual' && (
        <input
          ref={box}
          readOnly
          value={text}
          aria-label={`${label}: select it and copy`}
          onFocus={(e) => e.currentTarget.select()}
          className={twMerge('h-8 w-full min-w-0 rounded-md border border-adm-line bg-adm-input px-2 text-[12px] text-adm-ink')}
        />
      )}
    </span>
  )
}
