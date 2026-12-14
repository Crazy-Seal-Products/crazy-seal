'use client'

import type React from 'react'
import { useEffect, useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowRight, Check, ExternalLink, Loader2, SkipForward } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { claimNextProspect, keepHold, logResearch } from '@/lib/prospects/actions'
import { flowHref, type NextFilters } from '@/lib/prospects/flow'
import {
  CHECKED,
  FINDING_QUESTIONS,
  NOT_FIT_REASONS,
  SYSTEMS,
  VERDICTS,
  stageAfterResearch,
  stageLabel,
  type Findings,
  type ProspectStage,
  type Verdict,
} from '@/lib/prospects/stages'
import { InfoTip } from '../InfoTip'
import { BUTTON, inputCls, textareaCls } from '../styles'
import { showLeadToast } from '../leads/LeadToaster'

/**
 * Logging research on a company: where you looked (opening the Website, Maps, Google or LinkedIn
 * buttons ticks them for you), what you found, and the verdict. Saving writes one entry in the
 * company's research log, with the date, time and your name, and moves the company:
 * Good fit → Good fit, Need more info → Researching, Not a fit → Not a fit (once someone has
 * reached out, only the stage menu moves it).
 *
 * In the research flow ("Research next"), "Save & next" opens the next company straight away and
 * "Skip" passes this one over. Keys: 1, 2, 3 pick the verdict; Ctrl+Enter (⌘+Enter) saves.
 */

export interface ResearchTarget {
  id: number
  name: string
  stage: ProspectStage
  placeId: string
  website: string | null
  city: string | null
  state: string | null
  linkedinUrl: string | null
  employees: number | null
  findings: Findings
  /** When it was last checked, as this page shows it: a check saved since then refuses the save. */
  lastCheckedAt: string | null
  /** Research next is holding it for this person: the form keeps the hold while it's open. */
  heldByMe: boolean
}

export function ResearchForm({ target, flow }: { target: ResearchTarget; flow: { on: boolean; filters: NextFilters; skip: number[] } }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [checked, setChecked] = useState<string[]>([])
  const [findings, setFindings] = useState<Findings>(target.findings ?? {})
  const [verdict, setVerdict] = useState<Verdict | null>(null)
  const [reason, setReason] = useState('')
  const [again, setAgain] = useState('')
  const [employees, setEmployees] = useState('')
  const [linkedin, setLinkedin] = useState('')
  const [notes, setNotes] = useState('')
  const [proof, setProof] = useState('')
  const [error, setError] = useState<string | null>(null)
  const formRef = useRef<HTMLFormElement>(null)

  const tick = (key: string) => setChecked((c) => (c.includes(key) ? c : [...c, key]))
  const toggle = (key: string) => setChecked((c) => (c.includes(key) ? c.filter((x) => x !== key) : [...c, key]))

  const where = [target.city, target.state].filter(Boolean).join(' ')
  const q = encodeURIComponent
  const links = [
    target.website && { key: 'website', label: 'Website', href: target.website },
    { key: 'maps', label: 'Google Maps', href: `https://www.google.com/maps?cid=${target.placeId}` },
    { key: 'google', label: 'Google', href: `https://www.google.com/search?q=${q(`"${target.name}" ${where} commercial roofing`)}` },
    {
      key: 'linkedin_company',
      label: target.linkedinUrl ? 'LinkedIn page' : 'Find on LinkedIn',
      href: target.linkedinUrl ?? `https://www.linkedin.com/search/results/companies/?keywords=${q(target.name)}`,
    },
    { key: 'linkedin_people', label: 'LinkedIn people', href: `https://www.linkedin.com/search/results/people/?keywords=${q(target.name)}` },
  ].filter(Boolean) as { key: string; label: string; href: string }[]

  const moveTo = verdict ? stageAfterResearch(target.stage, verdict) : null

  const nextAfter = (skipThis: boolean) =>
    start(async () => {
      const skip = skipThis ? [...flow.skip, target.id] : flow.skip
      const r = await claimNextProspect(flow.filters, skip).catch(() => ({ ok: false as const, error: 'The admin couldn’t be reached.' }))
      if (!r.ok) {
        showLeadToast({ tone: 'error', text: r.error })
        router.push('/portal/admin/prospects/')
        return
      }
      router.push(flowHref(r.id, flow.filters, skip))
    })

  const save = (andNext: boolean) => {
    if (pending) return
    setError(null)
    if (!verdict) return setError('Pick a verdict: Good fit, Need more info or Not a fit.')
    if (verdict === 'not_fit' && !reason) return setError('Pick why it’s not a fit.')
    start(async () => {
      const r = await logResearch(target.id, {
        verdict,
        notFitReason: reason || undefined,
        checked,
        findings,
        employees: employees || null,
        linkedinUrl: linkedin || undefined,
        notes,
        proofUrl: proof || undefined,
        checkAgainOn: again || undefined,
        seenCheckedAt: target.lastCheckedAt,
      }).catch(() => ({ ok: false as const, error: 'The admin couldn’t be reached. Check your connection and try again.' }))
      if (!r.ok) {
        setError(r.error)
        return
      }
      showLeadToast({ tone: 'ok', text: `${target.name}: ${r.message ?? 'Saved.'}` })
      setChecked([])
      setVerdict(null)
      setReason('')
      setAgain('')
      setEmployees('')
      setLinkedin('')
      setNotes('')
      setProof('')
      if (andNext) nextAfter(false)
    })
  }

  // While Research next holds it for you, the hold is renewed every 5 minutes the form is open.
  useEffect(() => {
    if (!target.heldByMe) return
    const timer = window.setInterval(() => void keepHold(target.id).catch(() => undefined), 5 * 60_000)
    return () => window.clearInterval(timer)
  }, [target.heldByMe, target.id])

  // 1, 2, 3 pick the verdict (not while typing); Ctrl+Enter or ⌘+Enter saves (and goes on, in the flow).
  // Only while the form is on screen (not from the Contacts or Research log tab), once per press.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || pending || !formRef.current || formRef.current.offsetParent === null) return
      const el = e.target as HTMLElement | null
      const typing = el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        if (!formRef.current?.contains(el) && typing) return
        e.preventDefault()
        save(flow.on)
        return
      }
      if (typing || e.ctrlKey || e.metaKey || e.altKey) return
      const v = VERDICTS.find((x) => x.shortcut === e.key)
      if (v) {
        e.preventDefault()
        setVerdict(v.key)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const chip = (on: boolean) =>
    twMerge(
      'inline-flex h-9 items-center justify-center gap-1 rounded-md border px-3.5 text-[13.5px] font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-adm-gold',
      on ? 'border-adm-blue-bright/70 bg-adm-blue-bright/15 text-adm-ink' : 'border-adm-line bg-adm-input text-adm-soft hover:text-adm-ink',
    )
  const fieldLabel = 'flex items-center gap-0.5 text-[14px] font-semibold text-adm-ink'
  const field = twMerge(inputCls, 'h-10 sm:text-[14px]')
  /** The coloured line between the form's parts. */
  const line = 'border-adm-blue-bright/55'

  return (
    <form
      ref={formRef}
      onSubmit={(e) => {
        e.preventDefault()
        save(false)
      }}
      className="border-t-2 border-adm-blue-bright/55"
      aria-label={`Log research on ${target.name}`}
    >
      {/* Look it up: the places to check, in a bar across the top. */}
      <div className={twMerge('flex flex-wrap items-center gap-x-4 gap-y-2 border-b-2 bg-adm-blue-bright/[0.07] px-4 py-3.5 @lg:px-6', line)}>
        <span className="inline-flex shrink-0 items-center gap-0.5 text-[13px] font-bold uppercase tracking-[0.12em] text-adm-ink">
          Look it up
          <InfoTip label="Look it up" size="xs" className="-my-1" help="Each button opens a new tab. Opening one ticks it under “Where I looked”, so the log shows what you checked." />
        </span>
        <span className="flex flex-wrap gap-1.5">
          {links.map((l) => (
            <a
              key={l.key}
              href={l.href}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => tick(l.key)}
              className={twMerge(BUTTON.default, 'h-9 px-3 text-[13.5px]', checked.includes(l.key) && 'border-adm-green/60 text-adm-ink')}
            >
              {checked.includes(l.key) && <Check aria-hidden className="h-3.5 w-3.5 text-adm-green" />}
              {l.label}
              <ExternalLink aria-hidden className="h-3 w-3 opacity-60" />
            </a>
          ))}
        </span>
      </div>

      {/* 1 and 2 side by side on a wide screen. */}
      <div className="grid @4xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <Step n={1} title="Where I looked" help="Tick every place you checked. It goes in the research log, so the next person knows what’s already been looked at.">
          <div className="grid grid-cols-2 gap-1.5 @md:grid-cols-4 @4xl:grid-cols-2">
            {CHECKED.map((c) => {
              const on = checked.includes(c.key)
              return (
                <button
                  key={c.key}
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggle(c.key)}
                  className={twMerge(
                    'flex h-11 items-center gap-2.5 rounded-md border px-3 text-left text-[14px] font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-adm-gold',
                    on ? 'border-adm-blue-bright/70 bg-adm-blue-bright/12 text-adm-ink' : 'border-adm-line bg-adm-input text-adm-soft hover:text-adm-ink',
                  )}
                >
                  <span
                    aria-hidden
                    className={twMerge('grid h-[18px] w-[18px] shrink-0 place-items-center rounded border-2', on ? 'border-adm-blue-bright bg-adm-blue-bright text-white' : 'border-adm-ink/25')}
                  >
                    {on && <Check className="h-3 w-3" />}
                  </span>
                  <span className="min-w-0 truncate">{c.label}</span>
                </button>
              )
            })}
          </div>
        </Step>

        <Step
          n={2}
          title="What I found"
          className={twMerge('@4xl:border-l-2', line)}
          help="It opens with what the last check found. Change anything that’s different, and leave a question blank if you can’t tell. What you save here replaces it on the company, and goes in the log."
        >
          <div className="divide-y divide-adm-ink/12 overflow-hidden rounded-lg border border-adm-ink/15">
            {FINDING_QUESTIONS.map((question) => (
              <div key={question.key} className="grid gap-2 px-4 py-3 @md:grid-cols-[11.5rem_minmax(0,1fr)] @md:items-center">
                <span className={fieldLabel}>
                  {question.label}
                  <InfoTip label={question.label} help={question.help} size="xs" className="-my-1" />
                </span>
                <span className="flex flex-wrap gap-1" role="radiogroup" aria-label={question.label}>
                  {question.options.map((o) => {
                    const on = findings[question.key] === o.key
                    return (
                      <button
                        key={o.key}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        onClick={() => setFindings((f) => ({ ...f, [question.key]: on ? undefined : o.key }))}
                        className={twMerge(chip(on), 'min-w-[4.5rem]')}
                      >
                        {o.label}
                      </button>
                    )
                  })}
                </span>
              </div>
            ))}
            <div className="grid gap-2 px-4 py-3 @md:grid-cols-[11.5rem_minmax(0,1fr)] @md:items-center">
              <span className={fieldLabel}>
                Roof systems
                <InfoTip label="Roof systems" size="xs" className="-my-1" help="Tick the kinds of roof they say they install or fix. Leave them all off if you couldn’t tell." />
              </span>
              <span className="flex flex-wrap gap-1">
                {SYSTEMS.map((sys) => {
                  const on = (findings.systems ?? []).includes(sys.key)
                  return (
                    <button
                      key={sys.key}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setFindings((f) => ({ ...f, systems: on ? (f.systems ?? []).filter((x) => x !== sys.key) : [...(f.systems ?? []), sys.key] }))}
                      className={chip(on)}
                    >
                      {sys.label}
                    </button>
                  )
                })}
              </span>
            </div>
            <label className="grid gap-2 px-4 py-3 @md:grid-cols-[11.5rem_minmax(0,1fr)] @md:items-center">
              <span className={fieldLabel}>Website</span>
              <span className="flex items-center gap-2 text-[14px] text-adm-text">
                <input
                  type="checkbox"
                  checked={findings.website_dead === true}
                  onChange={(e) => setFindings((f) => ({ ...f, website_dead: e.target.checked || undefined }))}
                  className="h-[18px] w-[18px] accent-adm-blue-bright"
                />
                Their website doesn’t work
              </span>
            </label>
          </div>
        </Step>
      </div>

      <Step n={3} title="Details" aside="Optional" help="Anything you found that the list got wrong or didn’t have. Leave a box empty to keep what’s there.">
        <div className="grid gap-3 @xl:grid-cols-3">
          <label className="block space-y-1.5">
            <span className={fieldLabel}>
              Staff
              <InfoTip label="Staff" size="xs" className="-my-1" help="How many people work there, from LinkedIn or their website. It replaces the list’s number. Leave empty to keep it." />
            </span>
            <input
              inputMode="numeric"
              value={employees}
              onChange={(e) => setEmployees(e.target.value)}
              placeholder={target.employees != null ? `Now ${target.employees.toLocaleString('en-US')}` : 'Unknown now'}
              className={field}
            />
          </label>
          <label className="block space-y-1.5">
            <span className={fieldLabel}>
              Their LinkedIn page
              <InfoTip label="Their LinkedIn page" size="xs" className="-my-1" help="Paste the company’s own LinkedIn page (linkedin.com/company/…), so the next person can open it in one click." />
            </span>
            <input value={linkedin} onChange={(e) => setLinkedin(e.target.value)} placeholder={target.linkedinUrl ?? 'linkedin.com/company/…'} className={field} />
          </label>
          <label className="block space-y-1.5">
            <span className={fieldLabel}>
              Link to what you saw
              <InfoTip label="Link" size="xs" className="-my-1" help="A page that shows it, like their commercial projects page, so others can see it too." />
            </span>
            <input value={proof} onChange={(e) => setProof(e.target.value)} placeholder="https://…" className={field} />
          </label>
        </div>
      </Step>

      <Step
        n={4}
        title="Verdict"
        aside={
          <>
            Keys <kbd className="rounded border border-adm-line px-1 font-sans">1</kbd> <kbd className="rounded border border-adm-line px-1 font-sans">2</kbd>{' '}
            <kbd className="rounded border border-adm-line px-1 font-sans">3</kbd>
          </>
        }
        help={{
          what: 'Your call after looking. It moves the company along (keys 1, 2 and 3 pick one).',
          points: [
            'Good fit: they do commercial or flat-roof work. It moves to Good fit, ready for someone to reach out.',
            'Need more info: you couldn’t tell. It moves to Researching; pick a day to check again if you like.',
            'Not a fit: say why. It moves to Not a fit.',
            'Once someone has reached out (Reached out, Talking, Won), saving research no longer moves it: use the stage menu.',
          ],
        }}
      >
        <div className="grid gap-2 @xl:grid-cols-3" role="radiogroup" aria-label="Verdict">
          {VERDICTS.map((v) => {
            const on = verdict === v.key
            const tone = v.key === 'good_fit' ? 'border-adm-green/70 bg-adm-green/12' : v.key === 'not_fit' ? 'border-red-400/60 bg-red-500/10' : 'border-sky-400/60 bg-sky-400/10'
            const dot = v.key === 'good_fit' ? 'bg-adm-green' : v.key === 'not_fit' ? 'bg-adm-red' : 'bg-sky-400'
            return (
              <button
                key={v.key}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => setVerdict(v.key)}
                className={twMerge(
                  'flex items-center gap-3 rounded-lg border-2 px-4 py-3.5 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-adm-gold',
                  on ? tone : 'border-adm-line bg-adm-input hover:border-adm-blue-bright/50',
                )}
              >
                <span aria-hidden className={twMerge('grid h-5 w-5 shrink-0 place-items-center rounded-full border-2', on ? 'border-transparent' : 'border-adm-line')}>
                  {on && <span className={twMerge('h-full w-full rounded-full', dot)} />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[15.5px] font-semibold text-adm-ink">{v.label}</span>
                  <span className="block text-[13px] leading-snug text-adm-muted">{v.hint}</span>
                </span>
                <kbd className="grid h-5 w-5 shrink-0 place-items-center rounded border border-adm-line font-sans text-[10.5px] font-semibold text-adm-muted">{v.shortcut}</kbd>
              </button>
            )
          })}
        </div>
        {verdict === 'not_fit' && (
          <label className="mt-3 block max-w-sm space-y-1.5">
            <span className={fieldLabel}>Why isn’t it a fit?</span>
            <select value={reason} onChange={(e) => setReason(e.target.value)} className={field} autoFocus>
              <option value="">Pick a reason</option>
              {NOT_FIT_REASONS.map((r) => (
                <option key={r.key} value={r.key}>
                  {r.label}
                </option>
              ))}
            </select>
          </label>
        )}
        {verdict === 'need_info' && (
          <label className="mt-3 block max-w-sm space-y-1.5">
            <span className={fieldLabel}>
              Check again on (optional)
              <InfoTip label="Check again on" size="xs" className="-my-1" help="On this day the company counts in “Check again due” in the panel, so someone looks again." />
            </span>
            <input type="date" value={again} onChange={(e) => setAgain(e.target.value)} className={field} />
          </label>
        )}
      </Step>

      <Step
        n={5}
        title="Notes"
        help="A line or two in your own words: “Photos of big TPO jobs on warehouses”, “Only houses on their site”, “Owner said call in March”. They go in the research log."
      >
        <label className="block">
          <span className="sr-only">Notes: what you found</span>
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} rows={3} className={twMerge(textareaCls, 'min-h-24 py-2 sm:text-[14px]')} placeholder="What did you see?" />
        </label>
      </Step>

      {error && (
        <p role="alert" className="mx-4 mb-3 mt-3 rounded-md bg-red-500/10 px-3 py-2.5 text-[14px] text-adm-red ring-1 ring-inset ring-red-400/30 @lg:mx-6">
          {error}
        </p>
      )}

      <div className={twMerge('flex flex-wrap items-center gap-2 bg-adm-blue-bright/[0.07] px-4 py-3.5 @lg:px-6')}>
        {flow.on ? (
          <>
            <button type="button" disabled={pending} onClick={() => save(true)} className={twMerge(BUTTON.gold, 'h-10 px-4 text-[14px]')}>
              Save &amp; next <ArrowRight aria-hidden className="h-3.5 w-3.5" />
            </button>
            <button type="submit" disabled={pending} className={twMerge(BUTTON.default, 'h-10 px-3.5 text-[14px]')}>
              Save
            </button>
            <button type="button" disabled={pending} onClick={() => nextAfter(true)} className={twMerge(BUTTON.default, 'h-10 px-3.5 text-[14px]')} title="Leave this one for someone else and open the next">
              <SkipForward aria-hidden className="h-3.5 w-3.5" /> Skip
            </button>
            <InfoTip
              label="Save & next, Skip"
              size="xs"
              help={{
                what: 'You are in the research flow: one company after another, best first.',
                points: [
                  'Save & next: saves your check and opens the next best company nobody has checked.',
                  'Save: saves and stays here.',
                  'Skip: saves nothing and opens the next one. This one stays Not checked for someone else.',
                  'Each company is held for you while you have it open, so nobody else checks it at the same time.',
                ],
              }}
            />
          </>
        ) : (
          <button type="submit" disabled={pending} className={twMerge(BUTTON.gold, 'h-10 px-4 text-[14px]')}>
            <Check aria-hidden className="h-3.5 w-3.5" /> Save research
          </button>
        )}
        {pending && <Loader2 aria-label="Saving" className="h-4 w-4 animate-spin text-adm-muted" />}
        <span className="ml-auto text-[13.5px] text-adm-muted">
          {moveTo && moveTo !== target.stage ? (
            <>
              Saving moves it to <strong className="font-semibold text-adm-text">{stageLabel(moveTo)}</strong>.
            </>
          ) : verdict ? (
            <>Stays in {stageLabel(target.stage)}.</>
          ) : (
            <>
              <kbd className="rounded border border-adm-line px-1 font-sans">Ctrl</kbd>+<kbd className="rounded border border-adm-line px-1 font-sans">Enter</kbd> saves
            </>
          )}
        </span>
      </div>
    </form>
  )
}

/** One numbered part of the form: a heading with its number and "?", a line above it. */
function Step({
  n,
  title,
  help,
  aside,
  className,
  children,
}: {
  n: number
  title: string
  help: React.ComponentProps<typeof InfoTip>['help']
  aside?: React.ReactNode
  className?: string
  children: React.ReactNode
}) {
  return (
    <section className={twMerge('min-w-0 border-b-2 border-adm-blue-bright/55 px-4 py-5 @lg:px-6', className)}>
      <header className="mb-4 flex items-center gap-2.5">
        <span aria-hidden className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-adm-blue-bright text-[14px] font-bold text-white shadow-[0_4px_12px_-4px_rgb(37_99_235/0.6)]">
          {n}
        </span>
        <h4 className="text-[18px] font-bold tracking-tight text-adm-ink">{title}</h4>
        <InfoTip label={title} help={help} size="sm" className="-my-1 -ml-1" />
        {aside && <span className="ml-auto text-[13px] text-adm-muted">{aside}</span>}
      </header>
      {children}
    </section>
  )
}
