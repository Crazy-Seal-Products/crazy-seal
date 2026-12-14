import type { ComponentProps, ReactNode } from 'react'
import { twMerge } from 'tailwind-merge'
import { BUTTON, inputCls } from '../styles'
import { HelpLabel, type Help } from '../ui'

export const sectionGrid = 'grid grid-cols-1 gap-3 bg-adm-bg p-2 @lg:gap-5 @lg:p-5'

export function Section({ title, hint, help, children }: { title: string; hint?: string; help?: Help; children: ReactNode }) {
  return (
    <section className="@container min-w-0 overflow-hidden rounded-lg border border-adm-muted/40 bg-adm-input shadow-xs">
      <div className="border-b border-adm-muted/30 bg-adm-blue/8 px-3 py-3 @xs:px-5">
        <h3 className="flex items-center gap-2.5 text-xl font-semibold leading-snug text-adm-ink">
          <span aria-hidden className="h-5 w-1 shrink-0 rounded-sm bg-adm-blue-bright" />
          {help ? <HelpLabel help={help} className="gap-1">{title}</HelpLabel> : title}
        </h3>
        {hint && <p className="mt-1 text-sm text-adm-soft">{hint}</p>}
      </div>
      <div className="@container p-3 @xs:p-5">{children}</div>
    </section>
  )
}

export const pricingInput = twMerge(inputCls, 'h-10 min-w-0 border-adm-muted/55 sm:text-[15px] tabular-nums placeholder:text-sm')
export const fieldLabel = 'text-sm font-semibold text-adm-text'
const fieldHint = 'block text-[13px] font-normal leading-snug text-adm-muted'

type UnitFieldProps = ComponentProps<'input'> & { label: string; currency?: boolean; unit?: string; hint?: string }

export function UnitField({ label, currency, unit, hint, ...input }: UnitFieldProps) {
  return (
    <label className="flex min-w-0 flex-col gap-1.5">
      <span className={fieldLabel}>{label}</span>
      {/* The whole box, $ and unit included, lights up on focus. The inner input drops the site-wide
          focus outline (globals.css, which plain utilities can't beat), or it rings the number alone. */}
      <span className="flex items-center rounded-md border border-adm-muted/55 bg-adm-input text-sm text-adm-muted focus-within:border-adm-blue-bright focus-within:ring-2 focus-within:ring-adm-blue-bright/35">
        {currency && <span className="pl-3">$</span>}
        <input {...input} className={twMerge(pricingInput, 'h-[38px] border-0 bg-transparent focus:ring-0 focus-visible:outline-none!', currency && 'pl-1.5 pr-1')} />
        {unit && <span className="shrink-0 pr-2 text-[13px] @min-[30rem]:pr-3">{unit}</span>}
      </span>
      {hint && <span className={fieldHint}>{hint}</span>}
    </label>
  )
}

const saveBar = 'flex flex-wrap items-center gap-3 border-t border-adm-line bg-adm-head px-4 py-4 @lg:px-6'

/**
 * The Save row at the foot of a long editor. While there is something to save (or a result to
 * read), it sticks to the bottom of the screen, so you can save without scrolling back down past
 * everything else. It only sticks while its section is on screen.
 */
export function SaveBar({ unsaved, sticky, children }: { unsaved: boolean; sticky: boolean; children: ReactNode }) {
  return (
    <div className={twMerge(saveBar, sticky && 'sticky bottom-0 z-10 bg-adm-bg/95 shadow-[0_-12px_24px_-16px_rgb(0_0_0/0.5)] backdrop-blur-md')}>
      {children}
      {unsaved && (
        <span className="inline-flex items-center gap-1.5 text-sm font-medium text-adm-warn">
          <span aria-hidden className="size-2 rounded-full bg-current" />
          Unsaved changes
        </span>
      )}
    </div>
  )
}

export const saveButton = twMerge(BUTTON.gold, 'h-10 px-5 text-sm')
export const secondaryButton = twMerge(BUTTON.default, 'h-10 text-sm')
export const tableClass = 'w-full border-collapse text-left text-sm text-adm-text [&_tr]:divide-x [&_tr]:divide-adm-line [&_tbody_tr:hover]:bg-adm-blue/5'
export const tableHead = 'border-b border-adm-line bg-adm-head text-[13px] text-adm-soft'
export const tableCell = 'px-3 py-2.5 align-middle'
