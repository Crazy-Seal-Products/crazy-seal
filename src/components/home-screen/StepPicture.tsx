'use client'

import { Ellipsis, EllipsisVertical, Menu, MonitorDown, PanelBottom, Share, Smartphone, SquarePlus, type LucideIcon } from 'lucide-react'
import type { PictureIcon, StepPicture as Picture } from '@/lib/home-screen/steps'

/**
 * A small drawing of one step (src/lib/home-screen/steps.ts): the browser's bar with the button to
 * tap lit up, the list with the row to tap, the last box with its Add button, and the finished home
 * screen. Drawn, not screenshots, so they suit light and dark screens and every phone. Colours come
 * from the --hs-* variables the dialog sets (sheetVars in portal.tsx, ADMIN_VARS in admin.tsx).
 */

const ICONS: Record<Exclude<PictureIcon, 'file'>, LucideIcon> = {
  share: Share,
  dots: Ellipsis,
  'dots-vertical': EllipsisVertical,
  menu: Menu,
  'add-square': SquarePlus,
  install: MonitorDown,
  phone: Smartphone,
  dock: PanelBottom,
}

const FRAME = 'relative h-[4.75rem] w-[7.5rem] shrink-0 overflow-hidden rounded-xl border border-[var(--hs-line)] bg-[var(--hs-soft)]'
/** What to tap: ringed and tinted in the "tap here" colour, with a soft pulse unless motion is reduced. */
const MARK =
  'relative rounded-md bg-[color-mix(in_srgb,var(--hs-mark)_16%,transparent)] text-[var(--hs-mark)] ring-2 ring-[var(--hs-mark)] after:absolute after:-inset-1 after:rounded-lg after:ring-2 after:ring-[var(--hs-mark)] after:opacity-40 motion-safe:after:animate-pulse'
const FAINT = 'bg-[color-mix(in_srgb,var(--hs-ink)_14%,transparent)]'

export function StepPicture({ picture, iconSrc, iconName }: { picture: Picture; iconSrc: string; iconName: string }) {
  switch (picture.kind) {
    case 'bar': {
      const Icon = picture.icon === 'file' ? null : ICONS[picture.icon]
      const bar = (
        <div className={`absolute inset-x-0 flex h-7 items-center gap-1.5 bg-[var(--hs-panel)] px-1.5 ${picture.at === 'top' ? 'top-0 border-b' : 'bottom-0 border-t'} border-[var(--hs-line)]`}>
          {Icon ? (
            <>
              <span className={`h-3.5 flex-1 rounded-full ${FAINT}`} />
              <span className={`grid h-5 w-5 place-items-center ${MARK}`}>
                <Icon className="h-3.5 w-3.5" strokeWidth={2.4} />
              </span>
            </>
          ) : (
            // A Mac's menu bar: Safari, then File lit up.
            <span className="flex items-center gap-1.5 text-[9px] font-semibold text-[var(--hs-ink)]">
              <span className="opacity-60">Safari</span>
              <span className={`px-1 py-px ${MARK}`}>File</span>
              <span className="opacity-60">Edit</span>
            </span>
          )}
        </div>
      )
      return (
        <div className={FRAME} aria-hidden="true">
          <div className={`absolute inset-x-3 space-y-1.5 ${picture.at === 'top' ? 'top-10' : 'top-3'}`}>
            <span className={`block h-1.5 w-4/5 rounded-full ${FAINT}`} />
            <span className={`block h-1.5 w-3/5 rounded-full ${FAINT}`} />
          </div>
          {bar}
        </div>
      )
    }

    case 'menu': {
      const Icon = picture.icon === 'file' ? SquarePlus : ICONS[picture.icon]
      return (
        <div className={`${FRAME} flex flex-col justify-center gap-1 px-1.5`} aria-hidden="true">
          <span className={`block h-3 rounded-md ${FAINT} opacity-70`} />
          <span className={`flex h-5 items-center justify-between gap-1 px-1.5 text-[8.5px] font-semibold leading-none ${MARK}`}>
            <span className="truncate">{picture.label}</span>
            <Icon className="h-3 w-3 shrink-0" strokeWidth={2.4} />
          </span>
          <span className={`block h-3 rounded-md ${FAINT} opacity-70`} />
        </div>
      )
    }

    case 'confirm':
      return (
        <div className={`${FRAME} bg-[var(--hs-panel)]`} aria-hidden="true">
          <div className="flex h-5 items-center justify-between border-b border-[var(--hs-line)] px-1.5 text-[8px] font-semibold">
            <span className="text-[var(--hs-muted)]">Cancel</span>
            <span className={`px-1 py-px ${MARK}`}>{picture.button}</span>
          </div>
          <div className="flex items-center gap-1.5 px-1.5 pt-1.5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={iconSrc} alt="" className="h-6 w-6 rounded-md bg-white object-contain ring-1 ring-[var(--hs-line)]" />
            <span className="truncate text-[9px] font-semibold text-[var(--hs-ink)]">{iconName}</span>
          </div>
          {picture.webAppSwitch && (
            <div className="flex items-center justify-between px-1.5 pt-1 text-[7.5px] text-[var(--hs-muted)]">
              <span className="truncate">Open as Web App</span>
              <span className="relative h-2.5 w-4 shrink-0 rounded-full bg-[#34C759]">
                <span className="absolute right-px top-px h-2 w-2 rounded-full bg-white" />
              </span>
            </div>
          )}
        </div>
      )

    case 'home':
      return (
        <div className={`${FRAME} grid grid-cols-4 place-items-center gap-1 p-1.5`} aria-hidden="true">
          {Array.from({ length: 8 }, (_, i) =>
            i === 5 ? (
              <span key={i} className="flex flex-col items-center gap-px">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={iconSrc} alt="" className={`h-6 w-6 rounded-md bg-white object-contain ${MARK} text-transparent`} />
                <span className="max-w-[2.5rem] truncate text-[6.5px] font-semibold leading-none text-[var(--hs-ink)]">{iconName}</span>
              </span>
            ) : (
              <span key={i} className={`h-5 w-5 rounded-md ${FAINT}`} />
            ),
          )}
        </div>
      )
  }
}
