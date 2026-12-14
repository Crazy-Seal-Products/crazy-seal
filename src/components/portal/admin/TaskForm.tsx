'use client'

import { useState, useTransition, type ReactNode } from 'react'
import Link from 'next/link'
import { Loader2 } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { BUTTON } from './styles'

/** The action redirects on success. Leave the fields intact after a validation error. */
export function TaskForm({ saveAction, submitLabel, children }: {
  saveAction: (form: FormData) => Promise<string>
  submitLabel: string
  children: ReactNode
}) {
  const [pending, start] = useTransition()
  const [error, setError] = useState('')
  return (
    <form
      method="post"
      autoComplete="off"
      onSubmit={(event) => {
        event.preventDefault()
        if (pending) return
        const form = new FormData(event.currentTarget)
        setError('')
        start(async () => setError(await saveAction(form)))
      }}
      className="grid gap-5 p-4 sm:p-6"
    >
      <fieldset disabled={pending} className="grid min-w-0 gap-4 sm:grid-cols-2">
        {children}
      </fieldset>
      {error && <p role="alert" className="text-sm font-medium text-adm-red">{error}</p>}
      <div className="flex items-center justify-end gap-3 border-t border-adm-line pt-4">
        <Link href="/portal/admin/today/" className={twMerge(BUTTON.default, 'h-10 px-4 text-sm')}>Cancel</Link>
        <button type="submit" disabled={pending} className={twMerge(BUTTON.gold, 'h-10 px-5 text-sm')}>
          {pending && <Loader2 aria-hidden="true" className="size-4 animate-spin" />}
          {pending ? 'Saving…' : submitLabel}
        </button>
      </div>
    </form>
  )
}
