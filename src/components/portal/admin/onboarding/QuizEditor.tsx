'use client'

import { useState, useTransition } from 'react'
import { ArrowDown, ArrowUp, Loader2, Plus, RotateCcw, Trash2 } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { saveOnboardingQuiz } from '@/lib/portal/admin/onboarding-actions'
import { QUIZ_LIMITS, type QuizQuestion } from '@/lib/onboarding/content-shared'
import type { ActionResult } from '../controls'
import { HelpLabel } from '../ui'
import { BUTTON, inputCls, labelCls, textareaCls } from '../styles'

const blank = (): QuizQuestion => ({ question: '', options: ['', ''], answer: 0, explain: '' })

/**
 * The getting-started quiz's questions (Contractors > Training). Each has two
 * to five answers with the right one picked, and a line on why, which
 * contractors see when they pick a wrong one. "Use the built-in questions"
 * goes back to the starter set.
 */
export function QuizEditor({ initial, custom, available }: { initial: QuizQuestion[]; custom: boolean; available: boolean }) {
  const [quiz, setQuiz] = useState<QuizQuestion[]>(initial)
  const [result, setResult] = useState<ActionResult | null>(null)
  const [pending, start] = useTransition()
  const dirty = JSON.stringify(quiz) !== JSON.stringify(initial)

  const set = (i: number, patch: Partial<QuizQuestion>) => {
    setQuiz((q) => q.map((x, j) => (j === i ? { ...x, ...patch } : x)))
    setResult(null)
  }
  const move = (i: number, by: -1 | 1) => {
    setQuiz((q) => {
      const next = [...q]
      const [x] = next.splice(i, 1)
      next.splice(i + by, 0, x)
      return next
    })
    setResult(null)
  }

  if (!available) {
    return <p className="p-3 text-[12.5px] text-adm-muted">The quiz can be edited after a database update (migration 065). Ask a developer. Until then contractors get the built-in questions.</p>
  }

  return (
    <form
      className="grid gap-3 p-3"
      onSubmit={(e) => {
        e.preventDefault()
        start(async () => setResult(await saveOnboardingQuiz(quiz)))
      }}
    >
      <p className="text-[12px] text-adm-muted">{custom ? 'Your own questions.' : 'The built-in questions. Change any of them and save to use your own.'}</p>
      <ol className="grid gap-3">
        {quiz.map((q, i) => (
          <li key={i} className="rounded-md border border-adm-line p-2.5">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-adm-muted">Question {i + 1}</span>
              <span className="flex items-center gap-1">
                <button type="button" className={twMerge(BUTTON.default, 'h-7 px-1.5')} disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up">
                  <ArrowUp className="h-3.5 w-3.5" />
                </button>
                <button type="button" className={twMerge(BUTTON.default, 'h-7 px-1.5')} disabled={i === quiz.length - 1} onClick={() => move(i, 1)} aria-label="Move down">
                  <ArrowDown className="h-3.5 w-3.5" />
                </button>
                <button type="button" className={twMerge(BUTTON.danger, 'h-7 px-1.5')} disabled={quiz.length === 1} onClick={() => setQuiz((x) => x.filter((_, j) => j !== i))} aria-label="Remove this question">
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </span>
            </div>
            <label className={labelCls}>
              <HelpLabel help="What contractors are asked. Keep it short and plain, about something they just practiced.">Question</HelpLabel>
              <input className={inputCls} value={q.question} onChange={(e) => set(i, { question: e.target.value })} maxLength={QUIZ_LIMITS.text} required />
            </label>
            <fieldset className="mt-2 grid gap-1.5">
              <legend className="mb-1 text-[11px] font-medium text-adm-muted">
                <HelpLabel help="Tick the right answer. Contractors see the answers in this order.">Answers</HelpLabel>
              </legend>
              {q.options.map((o, oi) => (
                <div key={oi} className="flex items-center gap-2">
                  <input type="radio" name={`answer-${i}`} checked={q.answer === oi} onChange={() => set(i, { answer: oi })} aria-label={`Answer ${oi + 1} is right`} className="h-4 w-4 shrink-0 accent-adm-blue-bright" />
                  <input
                    className={inputCls}
                    value={o}
                    onChange={(e) => set(i, { options: q.options.map((x, k) => (k === oi ? e.target.value : x)) })}
                    maxLength={QUIZ_LIMITS.text}
                    placeholder={`Answer ${oi + 1}`}
                    required
                  />
                  <button
                    type="button"
                    className={twMerge(BUTTON.default, 'h-8 px-1.5')}
                    disabled={q.options.length <= 2}
                    onClick={() => set(i, { options: q.options.filter((_, k) => k !== oi), answer: q.answer === oi ? 0 : q.answer > oi ? q.answer - 1 : q.answer })}
                    aria-label={`Remove answer ${oi + 1}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
              {q.options.length < QUIZ_LIMITS.options && (
                <button type="button" className={twMerge(BUTTON.default, 'w-fit')} onClick={() => set(i, { options: [...q.options, ''] })}>
                  <Plus className="h-3.5 w-3.5" /> Add an answer
                </button>
              )}
            </fieldset>
            <label className={twMerge(labelCls, 'mt-2')}>
              <HelpLabel help="Shown to a contractor who picks a wrong answer, to help them get it right.">Why it’s right</HelpLabel>
              <textarea className={textareaCls} rows={2} value={q.explain} onChange={(e) => set(i, { explain: e.target.value })} maxLength={QUIZ_LIMITS.text} />
            </label>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap items-center gap-2">
        {quiz.length < QUIZ_LIMITS.questions && (
          <button type="button" className={BUTTON.default} onClick={() => setQuiz((q) => [...q, blank()])}>
            <Plus className="h-3.5 w-3.5" /> Add a question
          </button>
        )}
        <button type="submit" disabled={pending || !dirty} className={BUTTON.gold}>
          {pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          Save questions
        </button>
        {custom && (
          <button
            type="button"
            className={BUTTON.default}
            disabled={pending}
            onClick={() => {
              if (!window.confirm('Go back to the built-in questions? Your own questions here are removed.')) return
              start(async () => setResult(await saveOnboardingQuiz(null)))
            }}
          >
            <RotateCcw className="h-3.5 w-3.5" /> Use the built-in questions
          </button>
        )}
        {result && <span className={twMerge('text-[11.5px]', result.ok ? 'text-adm-green' : 'text-adm-red')}>{result.ok ? result.message : result.error}</span>}
      </div>
    </form>
  )
}
