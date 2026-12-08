'use client'

import React, { useActionState, useState, useTransition } from 'react'
import { Loader2, Power, Save } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { saveAgentLimits, setCurtisOn } from '@/lib/agent/settings-actions'
import type { ActionResult } from '@/components/portal/admin/controls'
import { BUTTON, inputCls } from '@/components/portal/admin/styles'
import { HelpLabel } from '@/components/portal/admin/ui'

/** The usage page's switch and limit boxes (developers only). */

export function CurtisSwitch({ on, locked }: { on: boolean; locked: string | null }) {
  const [current, setCurrent] = useState(on)
  const [result, setResult] = useState<ActionResult | null>(null)
  const [pending, start] = useTransition()
  return (
    <div className="flex flex-wrap items-center gap-3 p-3">
      <button
        type="button"
        role="switch"
        aria-checked={current}
        aria-label="Crazy Curtis on for everyone"
        disabled={pending || Boolean(locked)}
        onClick={() => {
          const next = !current
          if (!next && !window.confirm('Turn Crazy Curtis off for everyone? Staff get the plain ticket form until you turn him back on.')) return
          setResult(null)
          start(async () => {
            const r = await setCurtisOn(next)
            setResult(r)
            if (r.ok) setCurrent(next)
          })
        }}
        className={twMerge(
          'relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition disabled:opacity-60',
          current ? 'bg-adm-green' : 'bg-adm-ink/25',
        )}
      >
        <span className={twMerge('inline-block h-5 w-5 rounded-full bg-white shadow transition', current ? 'translate-x-6' : 'translate-x-1')} />
      </button>
      <span className="flex items-center gap-1.5 text-[13px] font-semibold text-adm-ink">
        {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Power className={twMerge('h-3.5 w-3.5', current ? 'text-adm-green' : 'text-adm-muted')} />}
        {current ? 'On for everyone' : 'Off: everyone gets the ticket form'}
      </span>
      {locked && <span className="text-[12px] text-adm-gold-text">{locked}</span>}
      {result && <span className={twMerge('text-[11.5px]', result.ok ? 'text-adm-green' : 'text-adm-red')}>{result.ok ? result.message : result.error}</span>}
    </div>
  )
}

export function LimitsForm({
  rows,
}: {
  rows: { key: string; label: string; effective: number; fallback: number; stored: number | null; env: string | null; max: number | null; help: string }[]
}) {
  const [state, action, pending] = useActionState<ActionResult | null, FormData>(saveAgentLimits, null)
  return (
    <form action={action}>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-[12.5px] text-adm-text">
          <thead>
            <tr className="border-b border-adm-line bg-adm-head text-[10.5px] uppercase tracking-[0.08em] text-adm-muted">
              <th className="px-3 py-1.5 font-semibold">Limit</th>
              <th className="px-3 py-1.5 text-right font-semibold">Now</th>
              <th className="px-3 py-1.5 font-semibold">
                <HelpLabel help="Type a number to change this limit at once, for everyone. Leave it empty to use the default (or the CURTIS_… setting in Vercel, when there is one).">Change to</HelpLabel>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-adm-line-soft">
            {rows.map((r) => (
              <tr key={r.key}>
                <th scope="row" className="px-3 py-1.5 font-medium text-adm-ink">
                  <HelpLabel help={r.help}>{r.label}</HelpLabel>
                </th>
                <td className="px-3 py-1.5 text-right tabular-nums">
                  {r.effective.toLocaleString()}
                  {r.env && <span className="block text-[10.5px] text-adm-faint">from {r.env}</span>}
                </td>
                <td className="px-3 py-1.5">
                  <input name={r.key} type="number" min="0" max={r.max ?? undefined} step="any" defaultValue={r.stored ?? ''} placeholder={String(r.fallback)} aria-label={`Change ${r.label}`} className={twMerge(inputCls, 'h-7 w-28')} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t border-adm-line px-3 py-2">
        <button type="submit" disabled={pending} className={BUTTON.gold}>
          {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
          Save limits
        </button>
        {state && <span className={twMerge('text-[11.5px]', state.ok ? 'text-adm-green' : 'text-adm-red')}>{state.ok ? state.message : state.error}</span>}
      </div>
    </form>
  )
}
