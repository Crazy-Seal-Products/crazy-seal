'use client'

import { useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { BUTTON } from './styles'

/** A button that copies a link (to text or email it to someone), and says so. */
export function CopyLinkButton({ url, children = 'Copy link' }: { url: string; children?: React.ReactNode }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  return (
    <button
      type="button"
      className={BUTTON.default}
      onClick={() =>
        navigator.clipboard.writeText(url).then(
          () => {
            setState('copied')
            window.setTimeout(() => setState('idle'), 1800)
          },
          () => setState('failed'),
        )
      }
    >
      {state === 'copied' ? <Check className="h-3.5 w-3.5 text-adm-green" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
      <span aria-live="polite">{state === 'copied' ? 'Copied' : state === 'failed' ? 'Couldn’t copy' : children}</span>
    </button>
  )
}
