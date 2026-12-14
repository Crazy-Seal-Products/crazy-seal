'use client'

import { useTransition } from 'react'
import { Ban, Loader2 } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { setDoNotContact } from '@/lib/prospects/actions'
import { InfoTip } from '../InfoTip'
import { showLeadToast } from '../leads/LeadToaster'

/** Do not contact, on or off: a company that asked not to be contacted leaves the research queue. */
export function DoNotContact({ id, on }: { id: number; on: boolean }) {
  const [pending, start] = useTransition()
  return (
    <span className="inline-flex items-center gap-0.5">
      <button
        type="button"
        aria-pressed={on}
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await setDoNotContact(id, !on).catch(() => ({ ok: false as const, error: 'The admin couldn’t be reached.' }))
            showLeadToast(r.ok ? { tone: 'ok', text: r.message ?? 'Saved.' } : { tone: 'error', text: r.error })
          })
        }
        className={twMerge(
          'inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-[12px] font-medium transition disabled:opacity-60',
          on ? 'border-red-400/50 bg-red-500/10 text-adm-red' : 'border-adm-line bg-adm-input text-adm-soft hover:text-adm-ink',
        )}
      >
        {pending ? <Loader2 aria-hidden className="h-3.5 w-3.5 animate-spin" /> : <Ban aria-hidden className="h-3.5 w-3.5" />}
        {on ? 'Do not contact: on' : 'Do not contact'}
      </button>
      <InfoTip
        label="Do not contact"
        size="xs"
        help="Turn this on when the company asked us not to contact them. It leaves the research queue and Research next skips it. Press again to turn it off. Both are written in the history."
      />
    </span>
  )
}
