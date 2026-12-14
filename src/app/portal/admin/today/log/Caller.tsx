'use client'

import { useEffect, useState } from 'react'
import { taskInput, taskLabel } from '@/components/portal/admin/styles'
import { findCallContacts, type CallContact } from './actions'

export function Caller({ canSearch }: { canSearch: boolean }) {
  const [name, setName] = useState('')
  const [selected, select] = useState<CallContact | null>(null)
  const [matches, setMatches] = useState<CallContact[]>([])
  useEffect(() => {
    if (!canSearch || selected || name.trim().length < 2) return
    let cancelled = false
    const timer = setTimeout(() => {
      void findCallContacts(name).then((list) => {
        if (!cancelled) setMatches(list)
      }).catch(() => {}) // A call can still be logged by name if search is unavailable.
    }, 300)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [canSearch, name, selected])

  return (
    <div className="min-w-0 space-y-2 sm:col-span-2">
      <label className={taskLabel}>
        <span>Who did you speak with?</span>
        <input
          name="name" value={name} maxLength={200} required className={taskInput}
          placeholder={canSearch ? 'Search by name, email or phone' : 'Person or company'}
          onChange={(e) => { setName(e.target.value); select(null); setMatches([]) }}
        />
      </label>
      <input type="hidden" name="type" value={selected?.type ?? 'other'} />
      <input type="hidden" name="id" value={selected?.id ?? ''} />
      {canSearch && (
        <div className="text-[13px] text-adm-muted" role="status">
          {selected ? (
            <div className="flex items-start justify-between gap-2">
              <span className="[overflow-wrap:anywhere]">Linked to {selected.type} · {selected.detail || selected.name}</span>
              <button type="button" className="text-adm-blue-bright hover:underline" onClick={() => select(null)}>Unlink</button>
            </div>
          ) : 'Choose a match to attach the call to a record, or enter a name on its own.'}
        </div>
      )}
      {matches.length > 0 && (
        <ul aria-label="Matching contacts" className="divide-y divide-adm-line rounded-lg border border-adm-line">
          {matches.map((match) => (
            <li key={match.type + match.id}>
              <button
                type="button"
                className="flex w-full items-start justify-between gap-3 p-2.5 text-left text-sm hover:bg-adm-ink/5"
                onClick={() => { select(match); setName(match.name); setMatches([]) }}
              >
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  {match.name}
                  <span className="block text-xs text-adm-muted">{match.detail}</span>
                </span>
                <span className="text-xs font-medium capitalize text-adm-blue-bright">{match.type}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
