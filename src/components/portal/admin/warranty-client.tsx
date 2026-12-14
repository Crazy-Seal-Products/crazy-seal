'use client'

import React, { useActionState, useState } from 'react'
import { createPortal } from 'react-dom'
import { useRouter } from 'next/navigation'
import { Images, Loader2, Pencil, X } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { WarrantyReviewLightbox, type ReviewDecision, type ReviewRegistration } from '@/components/admin/WarrantyReviewLightbox'
import { setRegistrationStatus, updateRegistrationPhotos } from '@/lib/portal/admin/warranty-actions'
import type { ActionResult } from './controls'
import { BUTTON, inputCls, labelCls, textareaCls } from './styles'
import { InfoTip } from './ui'

/**
 * Opens the full-screen photo review on the registrations listed on the
 * page: Approve, or Doesn't qualify with the reason (keys A and D), saving
 * through the Warranties page's own server actions (Approve emails the
 * certificate for a registration under the review), each sent with the status
 * the viewer showed. Ask for more opens the registration's page, where the
 * reviewer ticks what's missing.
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
  // Sent with the status the viewer showed: when someone else changed it since, nothing is saved and
  // the viewer says who, with Approve anyway (or Doesn't qualify anyway) and Cancel.
  const decide: ReviewDecision = async (id, decision, reason, check) => {
    const r = await setRegistrationStatus(id, decision === 'approve' ? 'approved' : 'not_approved', reason ?? null, 'admin', check)
    if (r.ok) return null
    return r.changed ? { message: r.error, changed: r.changed } : r.error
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
