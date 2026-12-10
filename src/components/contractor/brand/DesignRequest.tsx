'use client'

import { useState } from 'react'
import Link from 'next/link'
import { AlertCircle, CheckCircle2, Loader2, PenTool, Send } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { InfoTip, Panel, PanelTitle, portalButton, portalGhostButton, portalInput } from '@/components/portal/ui'
import { Modal } from '@/components/contractor/projects/kit'
import { DESIGN_IDEA_MAX, designRequestProblem, designRequestTicket, type DesignRequestDetails } from '@/lib/brand-studio/design-request'
import type { Segment } from '@/lib/contractors/types'
import { HELP } from './help'

/**
 * Your brand's last card: "Want more customization?" Opens a simple form that
 * sends their idea and how to reach them to Crazy Seal's design team, as a
 * support ticket (lib/brand-studio/design-request.ts).
 */
export function DesignRequest({
  you,
  company,
  phone,
}: {
  /** The signed-in person, to fill in the form. */
  you: { name: string; email: string }
  company: { name: string; segment: Segment; slug: string; listed: boolean }
  /** Their brand's phone, to fill in the form. */
  phone: string
}) {
  const [open, setOpen] = useState(false)
  // Kept here, not in the form, so closing it by mistake (a tap outside, Escape, Cancel) keeps what
  // they typed. An account with no name has its email as its name: the name then starts empty.
  const [details, setDetails] = useState<DesignRequestDetails>(() => ({ name: you.name && you.name !== you.email ? you.name : '', email: you.email, phone, idea: '' }))
  return (
    <Panel delay={0.22}>
      <div className="flex flex-col items-start gap-5 md:flex-row md:items-center">
        <span className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-[color-mix(in_oklab,var(--p-primary,#6DC015)_14%,transparent)] text-[var(--p-primary,#6DC015)] ring-1 ring-[color-mix(in_oklab,var(--p-primary,#6DC015)_28%,transparent)]">
          <PenTool className="h-6 w-6" />
        </span>
        <div className="min-w-0 flex-1">
          <PanelTitle help={HELP.designHelp}>Want more customization?</PanelTitle>
          <p className="-mt-3 text-sm leading-relaxed text-[var(--p-muted,#9DA3AB)]">
            Have something already in mind, like a new logo, colors to match your trucks or a piece made just for you? Our design team can help.
          </p>
        </div>
        <button type="button" onClick={() => setOpen(true)} className={twMerge(portalButton, 'w-full shrink-0 justify-center md:w-auto')}>
          <Send className="h-4 w-4" /> Talk to our design team
        </button>
      </div>
      <Modal title="Talk to our design team" open={open} onClose={() => setOpen(false)}>
        {open && (
          <RequestForm
            details={details}
            setDetails={setDetails}
            company={company}
            onSent={() => setDetails((d) => ({ ...d, idea: '' }))}
            onDone={() => setOpen(false)}
          />
        )}
      </Modal>
    </Panel>
  )
}

function RequestForm({
  details,
  setDetails,
  company,
  onSent,
  onDone,
}: {
  details: DesignRequestDetails
  setDetails: (update: (d: DesignRequestDetails) => DesignRequestDetails) => void
  company: { name: string; segment: Segment; slug: string; listed: boolean }
  /** Sent: the idea is cleared for next time (their contact details stay). */
  onSent: () => void
  onDone: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState<{ id: string } | null>(null)
  const set = (patch: Partial<DesignRequestDetails>) => {
    setDetails((d) => ({ ...d, ...patch }))
    setError(null)
  }

  if (sent) {
    return (
      <div className="space-y-4 pb-2 text-center">
        <CheckCircle2 className="mx-auto h-12 w-12 text-[var(--p-primary,#6DC015)]" />
        <p className="text-base font-semibold">Sent to our design team</p>
        <p className="text-sm text-[var(--p-muted,#9DA3AB)]">Our design team will get in touch with you. Their replies also show in Support and come by email.</p>
        <div className="flex flex-wrap justify-center gap-2 pt-1">
          <Link href={`/portal/support/?ticket=${encodeURIComponent(sent.id)}`} className={portalGhostButton}>
            See it in Support
          </Link>
          <button type="button" onClick={onDone} className={portalButton}>
            Done
          </button>
        </div>
      </div>
    )
  }

  const send = async () => {
    const problem = designRequestProblem(details)
    if (problem) return setError(problem)
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/pro/support/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(designRequestTicket(details, company)),
      })
      const data = (await res.json().catch(() => ({}))) as { id?: string; error?: string }
      if (!res.ok || !data.id) setError(data.error || 'It couldn’t be sent. Try again in a minute.')
      else {
        setSent({ id: data.id })
        onSent()
      }
    } catch {
      setError('Couldn’t reach Crazy Seal. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  const label = 'mb-1.5 flex items-center gap-0.5 text-xs font-semibold text-[var(--p-muted,#9DA3AB)]'
  return (
    <form
      className="space-y-4 pb-2"
      onSubmit={(e) => {
        e.preventDefault()
        void send()
      }}
    >
      <p className="-mt-1 flex items-start gap-1 text-sm leading-relaxed text-[var(--p-muted,#9DA3AB)]">
        <span>Tell us what you’d like and how to reach you. Our design team will get in touch with you.</span>
        <InfoTip label="Talk to our design team" help={HELP.designRequest} size="xs" className="-my-1" />
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className={label}>Your name</span>
          <input className={portalInput} value={details.name} onChange={(e) => set({ name: e.target.value })} autoComplete="name" maxLength={120} required />
        </label>
        <label className="block">
          <span className={label}>Phone (optional)</span>
          <input className={portalInput} value={details.phone} onChange={(e) => set({ phone: e.target.value })} autoComplete="tel" inputMode="tel" maxLength={40} />
        </label>
      </div>
      <label className="block">
        <span className={label}>Email</span>
        <input className={portalInput} type="email" value={details.email} onChange={(e) => set({ email: e.target.value })} autoComplete="email" maxLength={200} required />
      </label>
      <label className="block">
        <span className={label}>What do you have in mind?</span>
        <textarea
          className={twMerge(portalInput, 'min-h-[130px] resize-y leading-relaxed')}
          value={details.idea}
          onChange={(e) => set({ idea: e.target.value })}
          maxLength={DESIGN_IDEA_MAX}
          placeholder="A cleaned-up logo, colors to match our trucks, a flyer for a home show…"
          required
        />
      </label>
      {error && (
        <p role="alert" className="flex items-start gap-2 text-sm text-[#FF9C8F]">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /> {error}
        </p>
      )}
      <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
        <button type="button" onClick={onDone} className={twMerge(portalGhostButton, 'justify-center')}>
          Cancel
        </button>
        <button type="submit" disabled={busy} className={twMerge(portalButton, 'justify-center')}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Send to our design team
        </button>
      </div>
    </form>
  )
}
