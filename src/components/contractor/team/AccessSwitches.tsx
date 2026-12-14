'use client'

import { useId } from 'react'
import { twMerge } from 'tailwind-merge'
import { ACCESS_INFO, ACCESS_KEYS, neededBy, normalizeAccess, type AccessKey } from '@/lib/contractor/roles'

/** "On, because Order from Crazy Seal needs it. Turn that off first." */
export function lockedReason(by: readonly AccessKey[]): string {
  const names = by.map((k) => ACCESS_INFO[k].label)
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]
  return `On, because ${list} ${names.length > 1 ? 'need' : 'needs'} it. Turn ${names.length > 1 ? 'those' : 'that'} off first.`
}

/**
 * A Team member's switches: one row per part of the portal, each with its
 * plain description, for the invite form and each Team member on the Team
 * page. A switch another one needs turns on with it and stays on, saying
 * why (quotes and ordering need See prices; ordering needs Build and save
 * quotes), exactly as the server saves it (normalizeAccess in
 * src/lib/contractor/roles.ts).
 */
export function AccessSwitches({
  value,
  onChange,
  disabled,
  name,
  className,
}: {
  value: readonly AccessKey[]
  onChange: (next: AccessKey[]) => void
  disabled?: boolean
  /** Whose switches, for screen readers ("Nia's access"). */
  name: string
  className?: string
}) {
  const uid = useId()
  const on = new Set(normalizeAccess(value))
  const locked = neededBy([...on])
  const flip = (key: AccessKey) => {
    const next = new Set(on)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    onChange(normalizeAccess([...next]))
  }
  return (
    <div role="group" aria-label={name} className={className}>
    <ul className="grid gap-2 sm:grid-cols-2">
      {ACCESS_KEYS.map((key) => {
        const info = ACCESS_INFO[key]
        const checked = on.has(key)
        const isLocked = checked && locked.has(key)
        const id = `${uid}-${key}`
        return (
          <li key={key}>
            <label
              htmlFor={id}
              className={twMerge(
                'flex min-h-14 cursor-pointer items-start gap-3 rounded-2xl border px-3.5 py-3 transition',
                checked ? 'border-[color-mix(in_srgb,var(--p-primary)_45%,transparent)] bg-[color-mix(in_srgb,var(--p-primary)_10%,transparent)]' : 'border-[var(--p-line)] hover:bg-white/[0.04]',
                (disabled || isLocked) && 'cursor-default',
              )}
            >
              <input
                id={id}
                type="checkbox"
                role="switch"
                aria-checked={checked}
                checked={checked}
                disabled={disabled || isLocked}
                onChange={() => flip(key)}
                className="peer sr-only"
                aria-describedby={`${id}-text`}
              />
              <span
                aria-hidden="true"
                className={twMerge(
                  'relative mt-0.5 inline-flex h-6 w-10 shrink-0 rounded-full transition peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--p-primary)] peer-focus-visible:ring-offset-1',
                  checked ? 'bg-[var(--p-primary)]' : 'bg-[color-mix(in_srgb,var(--p-muted)_45%,transparent)]',
                  (disabled || isLocked) && 'opacity-60',
                )}
              >
                <span className={twMerge('absolute top-0.5 h-5 w-5 rounded-full bg-[#fff] shadow transition-all', checked ? 'left-[1.125rem]' : 'left-0.5')} />
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-[var(--p-ink)]">{info.label}</span>
                <span id={`${id}-text`} className="mt-0.5 block text-xs leading-snug text-[var(--p-muted)]">
                  {isLocked ? lockedReason(locked.get(key) ?? []) : info.summary}
                </span>
              </span>
            </label>
          </li>
        )
      })}
    </ul>
    </div>
  )
}
