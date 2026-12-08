'use client'

import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { AdminPortal } from '../modal'

/**
 * One message at a time at the bottom of a Leads page: what a claim, a move
 * or a change of owner did, or why it was refused, with Undo where it can be
 * undone. It lives on the page, not in the card or row that was pressed, so
 * the message stays when that card moves, changes or drops out of the view
 * (a lead someone else just claimed leaves "Mine + unclaimed").
 *
 * showLeadToast() can be called from any control on the page; <LeadToaster />
 * shows them. Without a toaster on the page nothing is shown.
 */

export interface LeadToast {
  tone: 'ok' | 'error'
  text: string
  /** Shown as an Undo button; the toast closes when it's pressed. */
  undo?: () => void
}

const listeners = new Set<(t: LeadToast) => void>()

export function showLeadToast(t: LeadToast) {
  for (const listener of listeners) listener(t)
}

export function LeadToaster() {
  const [toast, setToast] = useState<(LeadToast & { id: number }) | null>(null)
  const seq = useRef(0)
  useEffect(() => {
    const listener = (t: LeadToast) => setToast({ ...t, id: ++seq.current })
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }, [])
  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast((cur) => (cur?.id === toast.id ? null : cur)), toast.undo ? 9000 : toast.tone === 'error' ? 8000 : 5000)
    return () => window.clearTimeout(timer)
  }, [toast])
  if (!toast) return null
  return (
    <AdminPortal>
      <div className="pointer-events-none fixed inset-x-0 bottom-4 z-[80] flex justify-center px-4">
        <div
          key={toast.id}
          role={toast.tone === 'error' ? 'alert' : 'status'}
          className={twMerge(
            'adm-glass pointer-events-auto flex max-w-[min(32rem,calc(100vw-6rem))] items-center gap-3 rounded-lg px-3.5 py-2.5 text-[12.5px] shadow-2xl',
            toast.tone === 'error' ? 'text-adm-red ring-1 ring-red-400/40' : 'text-adm-ink',
          )}
        >
          <span className="min-w-0">{toast.text}</span>
          {toast.undo && (
            <button
              type="button"
              onClick={() => {
                const undo = toast.undo
                setToast(null)
                undo?.()
              }}
              className="shrink-0 rounded px-1.5 py-0.5 text-[12.5px] font-semibold text-adm-blue-bright underline-offset-2 hover:underline"
            >
              Undo
            </button>
          )}
          <button type="button" onClick={() => setToast(null)} aria-label="Close" className="shrink-0 rounded p-0.5 text-adm-muted hover:text-adm-ink">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </AdminPortal>
  )
}
