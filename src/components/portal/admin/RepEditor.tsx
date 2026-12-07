'use client'

import React, { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Check, Loader2, Plus } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { saveRep, type RepInput } from '@/lib/portal/admin/rep-actions'
import { BUTTON, inputCls } from './styles'
import { HelpLabel } from './ui'

export interface RepEditorRow {
  id: string
  name: string
  staffEmail: string | null
  monthlyGoal: number | null
  active: boolean
}

type Login = { email: string; name: string; role: string | null }

const cell = 'px-2 py-1.5 align-middle'
// Below a 672px-wide panel each rep is a small card (grid) instead of a table row, so nothing runs off a phone screen.
const td = 'block @2xl:table-cell @2xl:px-2 @2xl:py-1.5 @2xl:align-middle'
const cardLabel = 'mb-1 block text-[10.5px] font-semibold uppercase tracking-wider text-adm-muted @2xl:hidden'

const HELP = {
  tag: 'The rep’s name, spelled the same as the tag on their orders in Shopify. Only orders with this tag count for the rep. Capital letters don’t matter.',
  login: 'The staff login that belongs to this rep. When that person signs in, this page opens on their own numbers.',
  goal: 'A sales target in dollars for each calendar month. Leave it empty for no goal.',
  active: 'Untick this when a rep leaves. They then drop out of the standings, unless they sold something in the dates picked.',
}

/** One editable rep: name (their order tag), linked login, monthly goal, active. */
function RepRow({ rep, logins, taken }: { rep: RepEditorRow | null; logins: Login[]; taken: Set<string> }) {
  const router = useRouter()
  const initial: RepInput = {
    name: rep?.name ?? '',
    staffEmail: rep?.staffEmail ?? '',
    monthlyGoal: rep?.monthlyGoal != null ? String(rep.monthlyGoal) : '',
    active: rep?.active ?? true,
  }
  const [v, setV] = useState<RepInput>(initial)
  const [pending, start] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const dirty = JSON.stringify(v) !== JSON.stringify(initial)
  const set = (patch: Partial<RepInput>) => {
    setV((x) => ({ ...x, ...patch }))
    setSaved(false)
    setError(null)
  }

  return (
    <tr
      className={twMerge(
        'grid grid-cols-[minmax(0,1fr)_auto_auto] items-end gap-x-3 gap-y-2 border-t border-adm-line-soft px-3 py-2.5 @2xl:table-row @2xl:p-0',
        !v.active && 'opacity-60',
      )}
    >
      <td className={twMerge(td, 'col-span-3')}>
        <span className={cardLabel}>Order tag</span>
        <input
          className={twMerge(inputCls, '@2xl:min-w-[7rem] @2xl:max-w-[16rem]')}
          aria-label="Name as tagged on orders"
          value={v.name}
          placeholder={rep ? undefined : 'New rep’s tag'}
          onChange={(e) => set({ name: e.target.value })}
          spellCheck={false}
          autoComplete="off"
        />
      </td>
      <td className={twMerge(td, 'col-span-3')}>
        <span className={cardLabel}>Admin login</span>
        <select className={twMerge(inputCls, 'min-w-0 @2xl:min-w-[11rem] @2xl:max-w-[22rem]')} aria-label="Admin login" value={v.staffEmail} onChange={(e) => set({ staffEmail: e.target.value })}>
          <option value="">Not linked</option>
          {logins.map((l) => (
            <option key={l.email} value={l.email} disabled={taken.has(l.email) && l.email !== rep?.staffEmail}>
              {l.name} · {l.email}
              {l.role === 'sales_rep' ? ' (Sales rep)' : ''}
            </option>
          ))}
        </select>
      </td>
      <td className={td}>
        <span className={cardLabel}>Monthly goal</span>
        <input
          className={twMerge(inputCls, 'text-right tabular-nums @2xl:w-28')}
          aria-label="Monthly goal in dollars"
          inputMode="decimal"
          placeholder="No goal"
          value={v.monthlyGoal}
          onChange={(e) => set({ monthlyGoal: e.target.value })}
        />
      </td>
      <td className={twMerge(td, 'pb-2 text-center @2xl:pb-1.5')}>
        <span className={cardLabel}>Active</span>
        <input type="checkbox" aria-label="Active" checked={v.active} onChange={(e) => set({ active: e.target.checked })} className="h-4 w-4 accent-[var(--adm-chart-gold)]" />
      </td>
      {/* On a card, an error message takes its own line so it can't squeeze the goal box. */}
      <td className={twMerge(td, 'whitespace-nowrap', error && 'col-span-3')}>
        <span className="inline-flex items-center gap-2">
          <button
            type="button"
            disabled={pending || !dirty || !v.name.trim()}
            className={rep ? BUTTON.default : BUTTON.gold}
            onClick={() =>
              start(async () => {
                const r = await saveRep(rep?.id ?? null, v)
                if (!r.ok) return setError(r.error)
                setSaved(true)
                if (!rep) setV({ name: '', staffEmail: '', monthlyGoal: '', active: true })
                router.refresh()
              })
            }
          >
            {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : rep ? null : <Plus className="h-3.5 w-3.5" />}
            {rep ? 'Save' : 'Add rep'}
          </button>
          {saved && !dirty && <Check aria-label="Saved" className="h-3.5 w-3.5 text-adm-green" />}
          {error && <span className="max-w-[16rem] whitespace-normal text-[11px] leading-snug text-adm-red">{error}</span>}
        </span>
      </td>
    </tr>
  )
}

/** The roster: each rep's order tag, their admin login, an optional monthly goal. */
export function RepEditor({ reps, logins }: { reps: RepEditorRow[]; logins: Login[] }) {
  const taken = new Set(reps.map((r) => r.staffEmail).filter(Boolean) as string[])
  return (
    <div className="overflow-x-auto">
      {/* The column notes, once, for the card layout (it has no table header). */}
      <div className="flex flex-wrap gap-x-4 gap-y-1 px-3 py-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-adm-muted @2xl:hidden">
        <HelpLabel help={HELP.tag}>Order tag</HelpLabel>
        <HelpLabel help={HELP.login}>Admin login</HelpLabel>
        <HelpLabel help={HELP.goal}>Monthly goal</HelpLabel>
        <HelpLabel help={HELP.active}>Active</HelpLabel>
      </div>
      <table className="block w-full text-left text-[12.5px] @2xl:table">
        <thead className="hidden @2xl:table-header-group">
          <tr className="text-[10.5px] font-semibold uppercase tracking-wider text-adm-muted">
            <th className={cell}>
              <HelpLabel help={HELP.tag}>Order tag</HelpLabel>
            </th>
            <th className={cell}>
              <HelpLabel help={HELP.login}>Admin login</HelpLabel>
            </th>
            <th className={twMerge(cell, 'text-right')}>
              <HelpLabel help={HELP.goal}>Monthly goal</HelpLabel>
            </th>
            <th className={twMerge(cell, 'text-center')}>
              <HelpLabel help={HELP.active}>Active</HelpLabel>
            </th>
            <th className={cell}>
              <span className="sr-only">Save</span>
            </th>
          </tr>
        </thead>
        <tbody className="block @2xl:table-row-group">
          {reps.map((r) => (
            <RepRow key={`${r.id}:${r.name}:${r.staffEmail}:${r.monthlyGoal}:${r.active}`} rep={r} logins={logins} taken={taken} />
          ))}
          <RepRow key={`new:${reps.length}`} rep={null} logins={logins} taken={taken} />
        </tbody>
      </table>
    </div>
  )
}
