'use client'

import { useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { motion } from 'framer-motion'
import { ArrowRight, BadgeCheck, Check, CircleAlert, Loader2 } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { EASE_OUT_EXPO } from '@/components/motion'
import { InfoTip, Panel, type Help } from '@/components/portal/ui'
import { portalButton, portalGhostButton } from '@/components/portal/portal-styles'
import { submitOnboardingQuiz } from '@/lib/onboarding/actions'
import type { QuizQuestionForm } from '@/lib/onboarding/content-shared'
import { GET_STARTED } from '@/lib/onboarding/steps'

const HELP: Help = {
  what: 'A few quick questions on what you just practiced.',
  points: ['Pick one answer for each question, then tap Check my answers.', 'Get one wrong? It tells you why. Change your answer and check again, as often as you like.'],
}

/**
 * Getting started's quick quiz: every question on one screen, checked on the
 * server (the right answers never reach the browser). A wrong answer shows
 * why; all right finishes the step, and with it, getting started.
 */
export function QuizView({
  questions,
  done,
  gatesDiscounts,
}: {
  questions: QuizQuestionForm[]
  done: boolean
  /** Some contractor discount needs Qualified: a saved quote may show Refresh my price. */
  gatesDiscounts: boolean
}) {
  const router = useRouter()
  const [answers, setAnswers] = useState<(number | null)[]>(() => questions.map(() => null))
  const [wrong, setWrong] = useState<Map<number, string>>(new Map())
  const [checked, setChecked] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<{ qualified: boolean } | null>(done ? { qualified: false } : null)
  const [pending, start] = useTransition()
  const answered = answers.every((a) => a !== null)

  function pick(q: number, option: number) {
    setAnswers((a) => a.map((v, i) => (i === q ? option : v)))
    setWrong((w) => {
      if (!w.has(q)) return w
      const next = new Map(w)
      next.delete(q)
      return next
    })
  }

  function check() {
    setError(null)
    start(async () => {
      const r = await submitOnboardingQuiz(answers)
      if (!r.ok) return setError(r.error)
      setChecked(true)
      if (!r.passed) return setWrong(new Map(r.wrong.map((w) => [w.index, w.explain])))
      setWrong(new Map())
      setResult({ qualified: r.qualified })
      router.refresh()
    })
  }

  if (result) {
    return (
      <Panel className="overflow-hidden py-10 text-center">
        <div aria-hidden="true" className="pointer-events-none absolute left-1/2 top-2 h-56 w-56 -translate-x-1/2 rounded-full bg-[var(--p-primary)] opacity-25 blur-3xl" />
        <motion.span
          initial={{ scale: 0, rotate: -30 }}
          animate={{ scale: 1, rotate: 0 }}
          transition={{ type: 'spring', stiffness: 260, damping: 16 }}
          className="relative mx-auto grid h-20 w-20 place-items-center rounded-full bg-[var(--p-primary)] bg-[image:var(--p-primary-grad)] text-[var(--p-primary-ink)] shadow-[var(--p-glow)]"
        >
          {result.qualified ? <BadgeCheck className="h-10 w-10" /> : <Check className="h-10 w-10" strokeWidth={3} />}
        </motion.span>
        <h2 className="relative mt-5 text-2xl font-extrabold text-[var(--p-ink)] md:text-3xl">{result.qualified ? 'You’re Qualified!' : 'Quiz done'}</h2>
        <p className="relative mx-auto mt-2 max-w-md text-sm text-[var(--p-muted)]">
          {result.qualified ? `Your company is a Qualified Crazy Seal contractor. Your contractor discounts apply to the quotes you price from now on.${gatesDiscounts ? ' A quote you saved earlier shows Refresh my price when refreshing lowers it.' : ''}` : 'Every answer right. Nice work.'}
        </p>
        <div className="relative mt-6 flex flex-wrap justify-center gap-2">
          <Link href={GET_STARTED} className={portalButton}>
            {result.qualified ? 'See your progress' : 'All steps'} <ArrowRight className="h-4 w-4" />
          </Link>
          {result.qualified ? (
            <Link href="/portal/quotes/new/" className={portalGhostButton}>
              Build a real kit
            </Link>
          ) : (
            <button
              type="button"
              className={portalGhostButton}
              onClick={() => {
                setAnswers(questions.map(() => null))
                setChecked(false)
                setResult(null)
              }}
            >
              Take it again
            </button>
          )}
        </div>
      </Panel>
    )
  }

  return (
    <Panel>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-1 text-base font-bold text-[var(--p-ink)] md:text-lg">
          {questions.length} quick questions
          <InfoTip label="Quick quiz" help={HELP} className="-my-1.5" />
        </h2>
        {checked && wrong.size > 0 && (
          <p className="text-sm font-semibold text-[var(--p-accent)]">
            {questions.length - wrong.size} of {questions.length} right. Try the others again.
          </p>
        )}
      </div>
      <ol className="grid gap-5">
        {questions.map((q, qi) => {
          const why = wrong.get(qi)
          return (
            <motion.li
              key={qi}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: qi * 0.04, duration: 0.5, ease: EASE_OUT_EXPO }}
              className={twMerge('rounded-2xl border p-4', why ? 'border-red-400/40 bg-red-500/[0.06]' : 'border-[var(--p-line)] bg-white/[0.03]')}
            >
              <fieldset>
                <legend className="text-sm font-semibold text-[var(--p-ink)]">
                  {qi + 1}. {q.question}
                </legend>
                <div className="mt-3 grid gap-2">
                  {q.options.map((o, oi) => {
                    const on = answers[qi] === oi
                    return (
                      <label
                        key={oi}
                        className={twMerge(
                          'flex cursor-pointer items-start gap-3 rounded-xl border px-3 py-2.5 text-sm transition',
                          on ? 'border-[var(--p-primary)] bg-[color-mix(in_oklab,var(--p-primary)_12%,transparent)] text-[var(--p-ink)]' : 'border-[var(--p-line)] text-[var(--p-muted)] hover:bg-white/[0.04]',
                        )}
                      >
                        <input type="radio" name={`q${qi}`} checked={on} onChange={() => pick(qi, oi)} className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--p-primary)]" />
                        <span>{o}</span>
                      </label>
                    )
                  })}
                </div>
                {why !== undefined && (
                  <p className="mt-3 flex items-start gap-2 text-sm text-red-300">
                    <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" /> Not quite. {why}
                  </p>
                )}
              </fieldset>
            </motion.li>
          )
        })}
      </ol>
      {error && (
        <p role="alert" className="mt-4 rounded-xl bg-red-500/10 px-3 py-2 text-sm text-red-200 ring-1 ring-red-400/30">
          {error}
        </p>
      )}
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <button type="button" onClick={check} disabled={pending || !answered} className={portalButton}>
          {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Check my answers
        </button>
        {!answered && <span className="text-xs text-[var(--p-muted)]">Answer every question first.</span>}
      </div>
    </Panel>
  )
}
