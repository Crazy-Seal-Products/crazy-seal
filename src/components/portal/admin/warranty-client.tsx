'use client'

import React, { useActionState, useState, useTransition } from 'react'
import { createPortal } from 'react-dom'
import { useRouter } from 'next/navigation'
import { Ban, Check, Images, Loader2, Pencil, X } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { WarrantyReviewLightbox, type ReviewDecision, type ReviewRegistration } from '@/components/admin/WarrantyReviewLightbox'
import { REGISTRATION_STATUSES } from '@/lib/warranty/classification'
import { setRegistrationStatus, updateRegistrationPhotos } from '@/lib/portal/admin/warranty-actions'
import type { ActionResult } from './controls'
import { BUTTON, inputCls, labelCls, textareaCls } from './styles'
import { InfoTip } from './ui'

/**
 * Opens the full-screen photo review on the registrations listed on the
 * page: Approve, or Doesn't qualify with the reason (keys A and D), saving
 * through the Warranties page's own server actions.
 */
export function ReviewLauncher({
  registrations,
  startId,
  children,
  className,
}: {
  registrations: ReviewRegistration[]
  startId?: string
  children: React.ReactNode
  className?: string
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  if (!registrations.length) return null
  const raise = (r: ActionResult) => {
    if (!r.ok) {
      window.alert(r.error)
      throw new Error(r.error)
    }
  }
  const decide: ReviewDecision = async (id, decision, reason) => {
    const r = await setRegistrationStatus(id, decision === 'approve' ? 'approved' : 'flagged', reason ?? null)
    return r.ok ? null : r.error
  }
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={twMerge(BUTTON.gold, className)}>
        <Images className="h-3.5 w-3.5" />
        {children}
      </button>
      {/* Portal to <body>: glass panels use backdrop-filter, which would trap a fixed overlay inside them. */}
      {open &&
        createPortal(
        <WarrantyReviewLightbox
          registrations={registrations}
          startId={startId ?? registrations[0].id}
          onClose={() => {
            setOpen(false)
            router.refresh()
          }}
          onDecide={decide}
          onUpdatePhotos={async (id, patch) => raise(await updateRegistrationPhotos(id, patch))}
        />,
          document.body,
        )}
    </>
  )
}

/**
 * A registration's review on its own page: Approve, or Doesn't qualify, which
 * asks why and to confirm. The reason is saved as a staff note (in Notes, at
 * the bottom of the box). Nothing is emailed.
 */
export function ReviewDecisionForm({ id, status }: { id: string; status: string }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [denying, setDenying] = useState(false)
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const label = REGISTRATION_STATUSES.find((s) => s.key === status)?.label ?? status
  const save = (next: 'approved' | 'flagged') =>
    start(async () => {
      setError(null)
      const r = await setRegistrationStatus(id, next, next === 'flagged' ? reason : null)
      if (!r.ok) return setError(r.error)
      setDenying(false)
      setReason('')
      router.refresh()
    })
  return (
    <div className="grid gap-2.5 p-3">
      <p className="flex items-center justify-between gap-2 text-[12.5px] text-adm-muted">
        Status
        <span
          className={twMerge(
            'rounded-full px-2 py-0.5 text-[11.5px] font-semibold',
            status === 'approved' ? 'bg-adm-green/15 text-adm-green' : status === 'flagged' ? 'bg-adm-red/15 text-adm-red' : 'bg-adm-gold/15 text-adm-gold-text',
          )}
        >
          {label}
        </span>
      </p>
      {denying ? (
        <form
          className="grid gap-2 rounded-lg border border-adm-red/30 bg-adm-red/[0.05] p-2.5"
          onSubmit={(e) => {
            e.preventDefault()
            if (!reason.trim()) return setError('Say why it doesn’t qualify.')
            save('flagged')
          }}
        >
          <label className={labelCls}>
            <span className="font-semibold text-adm-ink">Why doesn’t it qualify?</span>
            <textarea
              autoFocus
              required
              rows={3}
              maxLength={1000}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="For example: it was a repair, not a full coating."
              className={textareaCls}
            />
          </label>
          <p className="text-[11.5px] text-adm-muted">Saved as a staff note below. Nothing is emailed.</p>
          <div className="flex gap-2">
            <button type="button" onClick={() => (setDenying(false), setError(null))} disabled={pending} className={BUTTON.default}>
              Cancel
            </button>
            <button type="submit" disabled={pending} className={twMerge(BUTTON.danger, 'border-red-500 bg-red-600 font-semibold text-white hover:bg-red-500')}>
              {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Ban className="h-3.5 w-3.5" />}
              Confirm: doesn’t qualify
            </button>
          </div>
        </form>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={() => save('approved')} disabled={pending || status === 'approved'} className={twMerge(BUTTON.gold, 'justify-center')}>
            {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
            {status === 'approved' ? 'Approved' : 'Approve'}
          </button>
          <button
            type="button"
            onClick={() => (setDenying(true), setError(null))}
            disabled={pending}
            className={twMerge(BUTTON.danger, 'justify-center')}
          >
            <Ban className="h-3.5 w-3.5" />
            Doesn’t qualify
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-[12px] text-adm-red">
          {error}
        </p>
      )}
    </div>
  )
}

type FormAction = (prev: ActionResult | null, form: FormData) => Promise<ActionResult>

function Result({ state }: { state: ActionResult | null }) {
  if (!state) return null
  return <span className={twMerge('text-[11.5px]', state.ok ? 'text-adm-green' : 'text-adm-red')}>{state.ok ? state.message ?? 'Saved' : state.error}</span>
}

/** Install type and installer contact on a registration. */
export function InstallerForm({
  action,
  initial,
}: {
  action: FormAction
  initial: { install_type: string | null; installer_name: string | null; installer_phone: string | null; installer_email: string | null }
}) {
  const [state, formAction, pending] = useActionState(action, null)
  return (
    <form action={formAction} className="grid gap-2 p-3 sm:grid-cols-2">
      <label className={labelCls}>
        <span>Installed by</span>
        <select name="install_type" defaultValue={initial.install_type ?? ''} className={inputCls}>
          <option value="">Not given</option>
          <option value="diy">Customer (DIY)</option>
          <option value="contractor">Dealer / contractor</option>
        </select>
      </label>
      <label className={labelCls}>
        <span>Installer name</span>
        <input name="installer_name" defaultValue={initial.installer_name ?? ''} className={inputCls} />
      </label>
      <label className={labelCls}>
        <span>Installer phone</span>
        <input name="installer_phone" type="tel" defaultValue={initial.installer_phone ?? ''} className={inputCls} />
      </label>
      <label className={labelCls}>
        <span>Installer email</span>
        <input name="installer_email" type="email" defaultValue={initial.installer_email ?? ''} className={inputCls} />
      </label>
      <div className="flex items-center gap-2 sm:col-span-2">
        <button type="submit" disabled={pending} className={BUTTON.default}>
          {pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          Save installer
        </button>
        <Result state={state} />
      </div>
    </form>
  )
}

export interface DetailsField {
  name: string
  label: string
  value: string | null
  type?: 'text' | 'email' | 'tel'
  multiline?: boolean
  required?: boolean
}

/** Collapsed "Edit details" form for correcting contact and order info. */
export function DetailsForm({ action, fields, className }: { action: FormAction; fields: DetailsField[]; className?: string }) {
  const [state, formAction, pending] = useActionState(action, null)
  return (
    <details className={twMerge('group', className)}>
      <summary className={twMerge(BUTTON.default, 'w-fit cursor-pointer list-none [&::-webkit-details-marker]:hidden')}>
        <span className="inline-flex items-center gap-1.5 group-open:hidden">
          <Pencil className="h-3.5 w-3.5" />
          Edit details
        </span>
        <span className="hidden items-center gap-1.5 group-open:inline-flex">
          <X className="h-3.5 w-3.5" />
          Close editing
        </span>
      </summary>
      <form action={formAction} className="mt-2 grid gap-2 sm:grid-cols-2">
        {fields.map((f) => (
          <label key={f.name} className={twMerge(labelCls, f.multiline && 'sm:col-span-2')}>
            <span>
              {f.label}
              {f.required && ' *'}
            </span>
            {f.multiline ? (
              <textarea name={f.name} defaultValue={f.value ?? ''} rows={3} className={textareaCls} />
            ) : (
              <input name={f.name} type={f.type ?? 'text'} required={f.required} defaultValue={f.value ?? ''} className={inputCls} />
            )}
          </label>
        ))}
        <div className="flex items-center gap-2 sm:col-span-2">
          <button type="submit" disabled={pending} className={BUTTON.default}>
            {pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Save details
          </button>
          <Result state={state} />
        </div>
      </form>
    </details>
  )
}

/** Status plus a notes field, for claims and transfers. `saveHelp` explains what Save does (who gets an email). */
export function StatusNotesForm({
  action,
  status,
  statuses,
  notes,
  notesName,
  notesLabel,
  saveHelp,
}: {
  action: FormAction
  status: string
  statuses: readonly { key: string; label: string }[]
  notes: string | null
  notesName: string
  notesLabel: string
  saveHelp?: string
}) {
  const [state, formAction, pending] = useActionState(action, null)
  return (
    <form action={formAction} className="grid gap-2">
      <label className={labelCls}>
        <span>Status</span>
        <select name="status" defaultValue={status} className={inputCls}>
          {statuses.map((s) => (
            <option key={s.key} value={s.key}>
              {s.label}
            </option>
          ))}
        </select>
      </label>
      <label className={labelCls}>
        <span>{notesLabel}</span>
        <textarea name={notesName} defaultValue={notes ?? ''} rows={3} className={textareaCls} />
      </label>
      <div className="flex items-center gap-2">
        <button type="submit" disabled={pending} className={BUTTON.gold}>
          {pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          Save
        </button>
        {saveHelp && <InfoTip label="Save" help={saveHelp} size="xs" />}
        <Result state={state} />
      </div>
    </form>
  )
}
