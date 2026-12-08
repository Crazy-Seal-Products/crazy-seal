'use client'

import { useId } from 'react'
import { twMerge } from 'tailwind-merge'
import { ACCESS_INFO, ACCESS_KEYS, normalizeAccess, type AccessKey } from '@/lib/contractor/roles'

/** The switches that are on only because another one needs them (See prices, while quotes or orders are on). */
function lockedOn(value: readonly AccessKey[]): Set<AccessKey> {
  const out = new Set<AccessKey>()
  for (const k of value) for (const need of ACCESS_INFO[k].needs ?? []) out.add(need)
  return out
}

/**
 * A Team member's switches: one row per part of the portal, each with its
 * plain description, for the invite form and each Team member on the Team
 * page. Turning on quotes or orders turns on See prices too (it stays on, and
 * says why, until both are off), exactly as the server saves it
 * (normalizeAccess in src/lib/contractor/roles.ts).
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
  const locked = lockedOn([...on])
  const flip = (key: AccessKey) => {
    const next = new Set(on)
    if (next.has(key)) {
      next.delete(key)
      // Turning off a switch others need turns those off too (See prices off: no quotes, no orders).
      for (const k of ACCESS_KEYS) if (ACCESS_INFO[k].needs?.includes(key)) next.delete(k)
    } else next.add(key)
    onChange(normalizeAccess([...next]))
  }
  return (
    <ul role="group" aria-label={name} className={twMerge('grid gap-2 sm:grid-cols-2', className)}>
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
                  {isLocked ? 'On, because quotes and ordering show prices. Turn those off first.' : info.summary}
                </span>
              </span>
            </label>
          </li>
        )
      })}
    </ul>
  )
}
