import { twMerge } from 'tailwind-merge'

/**
 * Class strings for admin form controls and buttons. Plain module (not a
 * client component) so server pages can use these values too.
 */

/**
 * On a touch screen (pointer-coarse) fields and buttons are at least 40px tall, so a thumb can hit
 * them; a mouse keeps the dense 32px look. The small icon buttons and "?"s get an invisible bigger
 * square instead (tap-target in globals.css).
 */
const TOUCH = 'pointer-coarse:min-h-10'

export const inputCls = `h-8 w-full rounded-md border border-adm-line bg-adm-input px-2.5 text-base sm:text-[12.5px] text-adm-ink placeholder:text-adm-faint focus:border-adm-blue-bright focus:outline-none focus:ring-2 focus:ring-adm-blue-bright/25 ${TOUCH}`

export const textareaCls = twMerge(inputCls, 'h-auto min-h-[4.5rem] py-1.5 leading-snug pointer-coarse:min-h-[4.5rem]')

export const labelCls = 'block space-y-1 text-[11px] font-medium text-adm-muted'

export const BUTTON = {
  default: `inline-flex h-8 items-center gap-1.5 rounded-md border border-adm-line bg-adm-input px-2.5 text-[12px] font-medium text-adm-text transition hover:border-adm-blue-bright/60 hover:text-adm-ink disabled:opacity-60 ${TOUCH} pointer-coarse:min-w-10`,
  gold: `inline-flex h-8 items-center gap-1.5 rounded-md bg-gradient-to-b from-adm-gold-bright to-adm-gold px-3 text-[12px] font-semibold text-adm-gold-ink shadow-[0_4px_14px_-6px_rgb(245_197_66/0.8)] transition hover:brightness-105 disabled:opacity-60 ${TOUCH} pointer-coarse:min-w-10`,
  danger: `inline-flex h-8 items-center gap-1.5 rounded-md border border-red-400/40 px-2.5 text-[12px] font-medium text-adm-red transition hover:bg-red-500/10 disabled:opacity-60 ${TOUCH} pointer-coarse:min-w-10`,
} as const

// Larger touch targets on the standalone Dashboard forms.
export const taskInput = twMerge(inputCls, 'block h-11 min-w-0 rounded-lg sm:text-sm')
export const taskTextarea = twMerge(textareaCls, 'block min-h-28 rounded-lg py-2.5 sm:text-sm')
export const taskLabel = twMerge(labelCls, 'min-w-0 space-y-1.5 text-sm text-adm-text')
