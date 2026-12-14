'use client'

/* eslint-disable @next/next/no-img-element -- the sample redesigns (public/brand-studio/custom/) and Curtis's head */

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { motion, useReducedMotion } from 'framer-motion'
import { AlertCircle, CheckCircle2, Loader2, Send, Sparkles } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { EASE_OUT_EXPO } from '@/components/motion'
import { InfoTip, portalButton, portalGhostButton, portalInput } from '@/components/portal/ui'
import { Modal } from '@/components/contractor/projects/kit'
import { openPortalCurtis } from '@/components/contractor/curtis/events'
import { MASCOT_HEAD, MASCOT_NAME } from '@/components/onboarding/mascot'
import { DESIGN_IDEA_MAX, designRequestProblem, designRequestTicket, type DesignRequestDetails } from '@/lib/brand-studio/design-request'
import type { Segment } from '@/lib/contractors/types'
import { HELP } from './help'

/**
 * Your brand's last section: "Want more customization?" The studio is their
 * baseline, and all they need; this shows what Crazy Seal's design team can
 * build on it (three sample redesigns of the same page, each a drastically
 * different logo, color scheme and style), and its gold button opens a simple
 * form that sends their idea and how to reach them to the team, as a support
 * ticket (lib/brand-studio/design-request.ts). "Or ask Crazy Curtis" opens his
 * panel instead: he asks about the idea and sends the same request from the chat.
 */

/**
 * The gold of the design team's call to action (the same on every portal look). Its focus outline (the
 * site's own: globals.css *:focus-visible) is recolored to the look's ink, since the site's primary all
 * but vanishes on the dark looks' panels. Important, because that rule sits outside Tailwind's layers.
 */
const GOLD_BUTTON =
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full bg-[linear-gradient(180deg,#F9D65A_0%,#E9B23A_100%)] px-7 py-4 text-base font-extrabold text-[#2B1A00] shadow-[0_14px_36px_-12px_rgba(233,178,58,0.95),inset_0_1px_0_rgba(255,255,255,0.45)] ring-1 ring-[#C8922A]/60 transition duration-300 hover:-translate-y-0.5 hover:brightness-105 focus-visible:[outline-color:var(--p-ink,#F5F1EC)]!'

/**
 * The sample redesigns: the top of a contractor's page restyled for three made-up companies, each a
 * drastically different logo, color scheme and style (made with Codex's image generation, 2026-12-10;
 * public/brand-studio/custom/, 1400x770). `colors` are each one's main and accent, for its swatch.
 */
export const DESIGN_EXAMPLES = [
  { label: 'Bold and modern', company: 'Ridgeline Roofing', image: '/brand-studio/custom/design-1.jpg', colors: ['#16181D', '#FF6A13'] },
  { label: 'Classic and trusted', company: 'Oak & Pine Roof Co.', image: '/brand-studio/custom/design-2.jpg', colors: ['#173A2A', '#E2AE4B'] },
  { label: 'Coastal and clean', company: 'Bayside Coatings', image: '/brand-studio/custom/design-3.jpg', colors: ['#0F2A4A', '#14A3A0'] },
] as const

/** How it goes, from the studio (where they are) to a look made for them. */
const STEPS = [
  { title: 'Your baseline', text: 'Your logo, colors and details, set up right here. It’s all you need to get started.' },
  { title: 'Your idea', text: 'A new or refreshed logo, colors to match your trucks or shop, a piece made just for you.' },
  { title: 'A look made for you', text: 'Our designers build it with you, for your page and your whole marketing kit.' },
]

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
    <motion.section
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.7, ease: EASE_OUT_EXPO, delay: 0.22 }}
      // overflow-clip, not hidden: the glows hang outside it, and a clipped box can't be scrolled.
      className="relative isolate overflow-clip rounded-[28px] border border-[#E9B23A]/45 p-5 shadow-[0_30px_80px_-40px_rgba(0,0,0,0.7)] sm:p-7 md:p-10"
      style={{ background: 'var(--p-panel), var(--p-raised, #1F2328)' }}
      aria-labelledby="design-team-title"
    >
      <span aria-hidden="true" className="pointer-events-none absolute -right-24 -top-28 -z-10 h-96 w-96 rounded-full bg-[#F4C542] opacity-[0.18] blur-3xl" />
      <span aria-hidden="true" className="pointer-events-none absolute -bottom-40 -left-20 -z-10 h-96 w-96 rounded-full bg-[#E9B23A] opacity-[0.1] blur-3xl" />
      <span aria-hidden="true" className="pointer-events-none absolute inset-x-10 top-0 h-px bg-gradient-to-r from-transparent via-[#F4C542] to-transparent opacity-80" />
      {/* Narrower: heading, the samples, then the steps and the button. Wide screens (xl): the samples beside. */}
      <div className="grid gap-x-12 gap-y-7 [grid-template-areas:'head'_'show'_'body'] xl:grid-cols-[minmax(0,0.82fr)_minmax(0,1.18fr)] xl:grid-rows-[auto_1fr] xl:[grid-template-areas:'head_show'_'body_show']">
        <div className="min-w-0 [grid-area:head]">
          <span className="flex items-center gap-1">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F4C542] px-3 py-1 text-[11px] font-extrabold uppercase tracking-[0.16em] text-[#2B1A00]">
              <Sparkles className="h-3.5 w-3.5" /> Design team
            </span>
            <InfoTip label="Want more customization?" help={HELP.designHelp} size="xs" />
          </span>
          <h2 id="design-team-title" className="mt-4 font-[family-name:var(--font-display)] text-[1.75rem] font-black leading-[1.08] text-[var(--p-ink,#F5F1EC)] md:text-[2.25rem]">
            Want more customization?
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-[var(--p-muted,#9DA3AB)] md:text-[15px]">
            You don’t need a designer: the studio gives you a professional baseline. When you want more, our design team takes it from there and builds a look that’s yours alone.
          </p>
        </div>
        <Showcase className="[grid-area:show] xl:self-center" />
        <div className="min-w-0 [grid-area:body]">
          <ol className="space-y-3.5">
            {STEPS.map((s, i) => (
              <li key={s.title} className="flex items-start gap-3">
                <span
                  className={twMerge(
                    'grid h-7 w-7 shrink-0 place-items-center rounded-full text-[13px] font-black',
                    i === 0 ? 'bg-[#F4C542] text-[#2B1A00]' : 'text-[#F4C542] ring-2 ring-inset ring-[#E9B23A]/70 [.portal-light_&]:text-[#a16207] [.portal-light_&]:ring-[#a16207]/60',
                  )}
                >
                  {i + 1}
                </span>
                <span className="min-w-0 pt-0.5">
                  <span className="flex flex-wrap items-center gap-x-2 text-sm font-bold text-[var(--p-ink,#F5F1EC)]">
                    {s.title}
                    {i === 0 && <span className="rounded-full bg-[#F4C542]/15 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-[#F9D65A] [.portal-light_&]:bg-[#F4C542]/30 [.portal-light_&]:text-[#854d0e]">You’re here</span>}
                  </span>
                  <span className="mt-0.5 block text-[13px] leading-relaxed text-[var(--p-muted,#9DA3AB)]">{s.text}</span>
                </span>
              </li>
            ))}
          </ol>
          <div className="mt-7 flex flex-col items-stretch gap-2 sm:items-start">
            <button type="button" onClick={() => setOpen(true)} className={GOLD_BUTTON}>
              <Send className="h-4 w-4" /> Talk to our design team
            </button>
            <span className="text-center text-xs text-[var(--p-muted,#9DA3AB)] sm:text-left">Tell us your idea, and we’ll get in touch.</span>
            {/* The same request through Crazy Curtis: tell him the idea and he sends it to the team (his guide and prompt know the design team). */}
            <button
              type="button"
              onClick={() => openPortalCurtis('chat')}
              className="mt-1 inline-flex min-h-10 items-center justify-center gap-2 self-center rounded-full px-3 text-sm font-semibold text-[var(--p-ink,#F5F1EC)] underline-offset-4 transition hover:underline sm:-ml-3 sm:self-start"
            >
              <img src={MASCOT_HEAD} alt="" className="h-6 w-6 rounded-full bg-gradient-to-b from-[#e3f1ff] to-[#9cc8f2]" />
              Or ask {MASCOT_NAME}
            </button>
          </div>
        </div>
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
    </motion.section>
  )
}

/**
 * The three sample looks: one big, crossfading to the next every few seconds (not when they've
 * asked for less motion, while the pointer or focus is on it, or once they've picked one), and a
 * button for each to see it.
 */
function Showcase({ className }: { className?: string }) {
  const reduce = useReducedMotion()
  const [active, setActive] = useState(0)
  const [held, setHeld] = useState(false)
  const [picked, setPicked] = useState(false)
  useEffect(() => {
    if (reduce || held || picked) return
    const t = window.setInterval(() => setActive((a) => (a + 1) % DESIGN_EXAMPLES.length), 4500)
    return () => window.clearInterval(t)
  }, [reduce, held, picked])
  const current = DESIGN_EXAMPLES[active]
  return (
    <figure
      className={twMerge('min-w-0', className)}
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setHeld(false)
      }}
    >
      <div className="relative">
        <span aria-hidden="true" className="pointer-events-none absolute -inset-4 -z-10 rounded-[30px] bg-[#F4C542] opacity-[0.22] blur-2xl" />
        <div className="portal-own-colors relative aspect-[1400/770] overflow-hidden rounded-2xl bg-[#fff] shadow-[0_34px_70px_-30px_rgba(0,0,0,0.75)] ring-1 ring-black/10">
          {DESIGN_EXAMPLES.map((e, i) => (
            <motion.img
              key={e.image}
              src={e.image}
              alt={i === active ? `${e.label}: a sample redesign of the page, for a made-up company, ${e.company}` : ''}
              aria-hidden={i !== active}
              decoding="async"
              className="absolute inset-0 h-full w-full object-cover"
              initial={false}
              animate={{ opacity: i === active ? 1 : 0, scale: i === active ? 1 : 1.035 }}
              transition={{ duration: reduce ? 0 : 0.8, ease: EASE_OUT_EXPO }}
            />
          ))}
        </div>
        <span className="absolute -top-3 left-4 inline-flex items-center gap-1.5 rounded-full bg-[#2B1A00] px-3 py-1 text-[11px] font-bold text-[#F9D65A] shadow-lg ring-1 ring-[#F4C542]/50">
          <Sparkles className="h-3 w-3" /> {current.label}
        </span>
      </div>
      <div className="mt-4 grid grid-cols-3 gap-2 sm:gap-3" role="group" aria-label="Sample looks">
        {DESIGN_EXAMPLES.map((e, i) => (
          <button
            key={e.image}
            type="button"
            aria-pressed={i === active}
            aria-label={`Show ${e.label.toLowerCase()}: ${e.company}`}
            onClick={() => {
              setActive(i)
              setPicked(true)
            }}
            className={twMerge(
              'min-w-0 rounded-xl p-1.5 text-left ring-1 transition focus-visible:[outline-color:var(--p-ink,#F5F1EC)]!',
              i === active ? 'bg-[#F4C542]/15 ring-[#E9B23A]' : 'ring-[var(--p-line,rgba(255,255,255,0.12))] hover:ring-[#E9B23A]/60',
            )}
          >
            <span className="portal-own-colors block aspect-[1400/770] overflow-hidden rounded-lg bg-[#fff]">
              <img src={e.image} alt="" decoding="async" className="h-full w-full object-cover" />
            </span>
            <span className="mt-1.5 flex items-center gap-1.5 px-0.5">
              <span className="hidden shrink-0 -space-x-1 sm:flex">
                {e.colors.map((c) => (
                  <span key={c} className="h-2.5 w-2.5 rounded-full ring-1 ring-black/15" style={{ background: c }} />
                ))}
              </span>
              <span className="min-w-0 text-[10.5px] font-semibold leading-tight text-[var(--p-ink,#F5F1EC)] sm:text-xs">{e.label}</span>
            </span>
          </button>
        ))}
      </div>
      <figcaption className="mt-3 flex items-center justify-center gap-0.5 text-center text-[11px] text-[var(--p-muted,#9DA3AB)]">
        Sample looks for made-up companies. Yours is designed around you.
        <InfoTip label="Sample looks" help={HELP.designExamples} size="xs" className="-my-1" />
      </figcaption>
    </figure>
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
        <p className="text-sm text-[var(--p-muted,#9DA3AB)]">Our design team will get in touch with you. Their replies also show under Crazy Curtis, in the menu, and come by email.</p>
        <div className="flex flex-wrap justify-center gap-2 pt-1">
          <Link href={`/portal/support/?ticket=${encodeURIComponent(sent.id)}`} className={portalGhostButton}>
            See it under Crazy Curtis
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
