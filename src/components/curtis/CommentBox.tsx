'use client'

import React, { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2 } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { BUTTON, textareaCls } from '@/components/portal/admin/styles'
import { DictateButton, DictationNote, useDictation } from './useDictation'

/** The person who filed a ticket adds a comment (it reopens a closed ticket). */
export function CommentBox({ action, closed }: { action: (body: string) => Promise<{ ok: true; message?: string } | { ok: false; error: string }>; closed: boolean }) {
  const [body, setBody] = useState('')
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)
  const [pending, start] = useTransition()
  const router = useRouter()
  const dictation = useDictation({ value: body, onChange: setBody, max: 4000 })
  return (
    <form
      className="grid gap-2 p-3"
      onSubmit={(e) => {
        e.preventDefault()
        if (!body.trim() || pending) return
        dictation.cancel()
        setResult(null)
        start(async () => {
          const r = await action(body).catch(() => ({ ok: false as const, error: 'That didn’t send. Check your connection and try again.' }))
          setResult(r.ok ? { ok: true, text: r.message ?? 'Added' } : { ok: false, text: r.error })
          if (r.ok) {
            setBody('')
            router.refresh()
          }
        })
      }}
    >
      <textarea
        value={body}
        onChange={(e) => {
          if (dictation.listening) dictation.cancel()
          setBody(e.target.value)
        }}
        maxLength={4000}
        rows={3}
        aria-label="Your comment"
        placeholder={closed ? 'Still not right? Say what’s wrong and the ticket opens again.' : 'Add more detail, or answer a question from the developers.'}
        className={twMerge(textareaCls, 'min-h-[5rem] text-base sm:text-[13px]')}
      />
      <DictationNote dictation={dictation} />
      <div className="flex flex-wrap items-center gap-2">
        <DictateButton dictation={dictation} className="h-9 w-9" />
        <button type="submit" disabled={pending || !body.trim()} className={BUTTON.gold}>
          {pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          {closed ? 'Comment and reopen' : 'Add comment'}
        </button>
        {result && <span className={twMerge('text-[11.5px]', result.ok ? 'text-adm-green' : 'text-adm-red')}>{result.text}</span>}
      </div>
    </form>
  )
}
