'use client'

import { useEffect, useId, useState, useTransition } from 'react'
import Link from 'next/link'
import { Loader2, Search, X } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { findContractors, setLeadReferral, type ContractorHit } from '@/lib/portal/admin/lead-actions'
import type { ActionResult } from '../controls'
import { BUTTON, inputCls } from '../styles'

/**
 * "Referred to contractor": which of our contractors staff handed this lead
 * to, so they can follow up with them later. Type a few letters of their
 * company, name, city or state and pick one. Saved with the lead's history.
 */
export function ReferralPicker({
  leadId,
  referred,
  canEdit,
  canOpenContractors,
  className,
}: {
  leadId: string
  referred: { id: string; name: string } | null
  canEdit: boolean
  canOpenContractors: boolean
  className?: string
}) {
  const [editing, setEditing] = useState(false)
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<ContractorHit[]>([])
  const [active, setActive] = useState(0)
  const [searching, startSearch] = useTransition()
  const [saving, startSave] = useTransition()
  const [result, setResult] = useState<ActionResult | null>(null)
  const listId = useId()

  // Searches a moment after typing stops.
  useEffect(() => {
    if (!editing) return
    const term = q.trim()
    const t = window.setTimeout(() => {
      if (term.length < 2) {
        setHits([])
        return
      }
      startSearch(async () => {
        setHits(await findContractors(term))
        setActive(0)
      })
    }, 250)
    return () => window.clearTimeout(t)
  }, [q, editing])

  const save = (id: string | null) =>
    startSave(async () => {
      const r = await setLeadReferral(leadId, id)
      setResult(r)
      if (r.ok) {
        setEditing(false)
        setQ('')
        setHits([])
      }
    })

  const current = referred ? (
    canOpenContractors ? (
      <Link href={`/portal/admin/dealers/contractors/${referred.id}/`} className="font-medium text-adm-blue-bright hover:underline">
        {referred.name}
      </Link>
    ) : (
      <span className="font-medium text-adm-ink">{referred.name}</span>
    )
  ) : (
    <span className="text-adm-muted">Not referred to anyone</span>
  )

  return (
    <div className={twMerge('grid gap-2 px-3 py-2.5 text-[12.5px]', className)}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1">{current}</span>
        {canEdit && !editing && (
          <button type="button" onClick={() => setEditing(true)} className={BUTTON.default}>
            {referred ? 'Change' : 'Pick a contractor'}
          </button>
        )}
        {canEdit && !editing && referred && (
          <button type="button" disabled={saving} onClick={() => window.confirm('Clear the contractor this lead was referred to?') && save(null)} className={BUTTON.default}>
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <X className="h-3.5 w-3.5" />}
            Clear
          </button>
        )}
      </div>

      {editing && (
        <div className="grid gap-1.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-adm-faint" />
            <input
              type="search"
              role="combobox"
              aria-expanded={hits.length > 0}
              aria-controls={listId}
              aria-label="Find a contractor"
              autoComplete="off"
              autoFocus
              className={twMerge(inputCls, 'pl-8')}
              placeholder="Company, name, city or state…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') {
                  e.preventDefault()
                  setActive((i) => Math.min(i + 1, hits.length - 1))
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault()
                  setActive((i) => Math.max(i - 1, 0))
                } else if (e.key === 'Enter') {
                  e.preventDefault()
                  if (hits[active]) save(hits[active].id)
                } else if (e.key === 'Escape') {
                  setEditing(false)
                }
              }}
            />
          </div>
          <ul id={listId} role="listbox" aria-label="Contractors" className="divide-y divide-adm-line-soft overflow-hidden rounded-md border border-adm-line empty:hidden">
            {hits.map((h, i) => (
              <li key={h.id} role="option" aria-selected={i === active}>
                <button
                  type="button"
                  disabled={saving}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => save(h.id)}
                  className={twMerge('flex w-full items-center gap-2 px-2.5 py-1.5 text-left transition disabled:opacity-60', i === active ? 'bg-adm-blue-bright/10' : 'hover:bg-adm-ink/[0.03]')}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-adm-ink">{h.name}</span>
                    {h.place && <span className="block truncate text-[11px] text-adm-muted">{h.place}</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <p className="flex items-center gap-2 text-[11px] text-adm-faint">
            {searching || saving ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
            {q.trim().length < 2 ? 'Type at least 2 letters.' : !searching && !hits.length ? `No contractor matches “${q.trim()}”.` : 'Pick one to save it.'}
            <button type="button" onClick={() => setEditing(false)} className="ml-auto font-medium text-adm-soft hover:text-adm-ink">
              Cancel
            </button>
          </p>
        </div>
      )}

      {result && <span role={result.ok ? 'status' : 'alert'} className={twMerge('text-[11.5px]', result.ok ? 'text-adm-green' : 'text-adm-red')}>{result.ok ? result.message : result.error}</span>}
    </div>
  )
}
