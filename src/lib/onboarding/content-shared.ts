import type { LessonQuiz } from '@/lib/portal/modules'

/**
 * The onboarding's editable content: the portal's welcome video and the quick
 * quiz's questions, kept on accelerator_program (065) and edited in Admin >
 * Contractors > Training. Plain module: the admin editors and the portal use
 * the same checks.
 */

// ─── The welcome video ──────────────────────────────────────────────────────

/** The welcome video staff added: a YouTube or Vimeo link, or an uploaded file. Null: "coming soon". */
export interface IntroVideo {
  url: string
  title: string
  /** A picture to show before it plays (optional). */
  poster: string | null
  updatedAt: string | null
  updatedBy: string | null
}

/** What the portal gets about the video: never who saved it (a staff name or email). */
export type PortalIntroVideo = Pick<IntroVideo, 'url' | 'title' | 'poster'>

export function portalVideo(video: IntroVideo | null): PortalIntroVideo | null {
  return video ? { url: video.url, title: video.title, poster: video.poster } : null
}

export const INTRO_VIDEO_TITLE = 'Welcome to the Crazy Seal dealer portal'

export type VideoSource = { kind: 'youtube'; id: string } | { kind: 'vimeo'; id: string } | { kind: 'file'; src: string }

// MP4 and WebM play on every phone and browser; MOV (an iPhone's own format) doesn't, so it's refused here as at upload.
const FILE_TYPES = /\.(mp4|m4v|webm)$/i

/**
 * What a video link plays: a YouTube or Vimeo video by its id, or a video
 * file on a secure link (an upload). Null for anything else.
 */
export function parseVideo(raw: string | null | undefined): VideoSource | null {
  const text = (raw ?? '').trim()
  if (!text) return null
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return null
  }
  if (url.protocol !== 'https:') return null
  const host = url.hostname.replace(/^(www|m)\./, '').toLowerCase()
  const id = (s: string | null | undefined) => (s && /^[A-Za-z0-9_-]{6,20}$/.test(s) ? s : null)
  if (host === 'youtu.be') {
    const v = id(url.pathname.split('/')[1])
    return v ? { kind: 'youtube', id: v } : null
  }
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const [, first, second] = url.pathname.split('/')
    const v = id(first === 'watch' || !first ? url.searchParams.get('v') : ['embed', 'shorts', 'live', 'v'].includes(first) ? second : null)
    return v ? { kind: 'youtube', id: v } : null
  }
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const v = url.pathname.split('/').find((part) => /^\d{5,12}$/.test(part))
    return v ? { kind: 'vimeo', id: v } : null
  }
  if (FILE_TYPES.test(url.pathname)) return { kind: 'file', src: url.toString() }
  return null
}

export function normalizeIntroVideo(raw: unknown): IntroVideo | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const url = typeof r.url === 'string' ? r.url.trim() : ''
  if (!parseVideo(url)) return null
  const poster = typeof r.poster === 'string' && /^https:\/\//.test(r.poster.trim()) ? r.poster.trim() : null
  const title = typeof r.title === 'string' && r.title.trim() ? r.title.trim().slice(0, 120) : INTRO_VIDEO_TITLE
  return {
    url,
    title,
    poster,
    updatedAt: typeof r.updated_at === 'string' ? r.updated_at : null,
    updatedBy: typeof r.updated_by === 'string' ? r.updated_by : null,
  }
}

// ─── The quick quiz ─────────────────────────────────────────────────────────

/** One question: the options in order, the right one's index, and why it's right. */
export type QuizQuestion = LessonQuiz

/** A question as the portal gets it before an answer is checked: no answer, no explanation. */
export interface QuizQuestionForm {
  question: string
  options: string[]
}

export const QUIZ_LIMITS = { questions: 10, options: 5, text: 300 } as const

/**
 * The built-in questions, until Mike and Amber's are added in admin Training:
 * one on each part of onboarding, in plain words.
 */
export function defaultQuiz(offerHours: number): QuizQuestion[] {
  const hours = Math.max(1, Math.round(offerHours || 72))
  return [
    {
      question: 'A customer wants their RV roof done. Where do you price the Crazy Seal materials?',
      options: ['Call Crazy Seal and wait for a price', 'Build a kit in the quote builder', 'Guess from an old invoice'],
      answer: 1,
      explain: 'Build a kit prices every gallon and tube for that roof, at your price, in a couple of minutes.',
    },
    {
      question: 'How long does Crazy Seal hold the price on a kit you save?',
      options: ['Until the end of the year', `${hours} hours`, 'One hour'],
      answer: 1,
      explain: `A saved quote holds its price for ${hours} hours. After that you can refresh it at the day’s prices.`,
    },
    {
      question: 'Your customer wants a change before you order. What do you do?',
      options: ['Open the quote, change it and save it, then place the order', 'Start a new account', 'Order it anyway and fix it later'],
      answer: 0,
      explain: 'Open the quote from your saved quotes (Quote builder in the menu), change it and save. Then order the materials from that quote.',
    },
    {
      question: 'When do you register the warranty?',
      options: ['Before you order the materials', 'Only if the roof leaks', 'When the job is done, for its order, with before and after photos'],
      answer: 2,
      explain: 'Register it when the job is done, for the order the materials came from, with before and after photos.',
    },
    {
      question: 'You’re stuck in the portal. What do you do first?',
      options: ['Tap the ? next to it, or look in Training, then ask in Support', 'Stop using the portal', 'Wait for someone to call you'],
      answer: 0,
      explain: 'Every screen has ? notes, and Training shows how. If you’re still stuck, ask Crazy Seal in Support.',
    },
  ]
}

const clean = (v: unknown, max: number = QUIZ_LIMITS.text) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

/** One saved question, checked; null when it can't be asked (no question, under two options, a bad answer). */
export function normalizeQuestion(raw: unknown): QuizQuestion | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const question = clean(r.question)
  const options = (Array.isArray(r.options) ? r.options : []).map((o) => clean(o)).filter(Boolean).slice(0, QUIZ_LIMITS.options)
  const answer = Number(r.answer)
  if (!question || options.length < 2 || !Number.isInteger(answer) || answer < 0 || answer >= options.length) return null
  return { question, options, answer, explain: clean(r.explain) }
}

/** The saved questions, or null when none is saved (the built-in ones are used). */
export function normalizeQuiz(raw: unknown): QuizQuestion[] | null {
  if (!Array.isArray(raw)) return null
  const list = raw.map(normalizeQuestion).filter((q): q is QuizQuestion => Boolean(q)).slice(0, QUIZ_LIMITS.questions)
  return list.length ? list : null
}

export function quizForm(quiz: readonly QuizQuestion[]): QuizQuestionForm[] {
  return quiz.map((q) => ({ question: q.question, options: [...q.options] }))
}

/** Which answers are wrong (by question number, from 0), with each one's explanation to help them try again. */
export function checkQuiz(quiz: readonly QuizQuestion[], answers: unknown): { passed: boolean; wrong: { index: number; explain: string }[] } {
  const given = Array.isArray(answers) ? answers : []
  const wrong = quiz.flatMap((q, index) => (given[index] === q.answer ? [] : [{ index, explain: q.explain }]))
  return { passed: quiz.length > 0 && wrong.length === 0, wrong }
}
