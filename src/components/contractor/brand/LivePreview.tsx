'use client'

/* eslint-disable @next/next/no-img-element -- the contractor's own logo, and the preview's photo */

import { motion } from 'framer-motion'
import { CheckCircle2, Lock, Phone, Send } from 'lucide-react'
import { SEGMENT_COPY } from '@/lib/contractors/content'
import type { Segment } from '@/lib/contractors/types'
import { POWERED_BY, type StudioBrand } from '@/lib/brand-studio/brand'
import { rgba } from '@/lib/brand-studio/templates'
import { useLogoAspect } from './DesignPreview'

/**
 * The photo behind the preview's headline, by kind of roofs: photos made for
 * the studio (Codex's image generation, 2026-12-10; public/brand-studio/
 * preview/), with no brand, lettering or faces in them, never Crazy Seal's
 * own. Null shows the preview's own gradient instead.
 */
export const PREVIEW_PHOTOS: Record<Segment, string | null> = {
  rv: '/brand-studio/preview/rv-hero.jpg',
  commercial: '/brand-studio/preview/commercial-hero.jpg',
}

/**
 * Thermo's live preview, made to sell: the top of the contractor's page as a
 * real site in a browser window (their logo and name in the bar, a hero in
 * their colors over a photo, their phone as the call button, the promises
 * underneath), every color easing to each change. It shows only what their
 * page has (its sections, its buttons, its words). White-label like Thermo's:
 * Crazy Seal is only the faint "Powered by" line at the bottom.
 */
export function LivePreview({ brand, host }: { brand: StudioBrand; host: string }) {
  const copy = SEGMENT_COPY[brand.segment]
  const aspect = useLogoAspect(brand.logoUrl)
  const onP = (alpha: number) => rgba(brand.onPrimary === '#ffffff' ? '#ffffff' : '#0b1220', alpha)
  const address = brand.pageLabel ?? `${host.replace(/^www\./, '')}/contractor/… (not public yet)`
  const photo = PREVIEW_PHOTOS[brand.segment]
  const eyebrow = [copy.eyebrow, brand.place].filter(Boolean).join(' · ')
  return (
    <div className="@container portal-own-colors overflow-hidden rounded-2xl border border-black/10 bg-[#fff] shadow-[0_30px_80px_-30px_rgba(0,0,0,0.55)]" role="img" aria-label="Preview of the top of your page">
      {/* The browser */}
      <div className="flex items-center gap-3 border-b border-black/[0.07] bg-[#f3f5f8] px-3.5 py-2.5">
        <span className="flex shrink-0 gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-[#FF5F57]" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#FEBC2E]" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#28C840]" />
        </span>
        <span className="flex min-w-0 flex-1 items-center gap-1.5 rounded-full bg-[#fff] px-3 py-1 font-mono text-[11px] text-[#5b6472] shadow-[inset_0_0_0_1px_rgba(0,0,0,0.06)]">
          <Lock className="h-3 w-3 shrink-0 text-[#16a34a]" />
          <span className="truncate">{address}</span>
        </span>
      </div>

      {/* Their site: the bar */}
      <motion.div className="flex items-center gap-3 px-4 py-3 @md:px-6" initial={false} animate={{ backgroundColor: brand.primary }} transition={{ duration: 0.45 }}>
        {brand.logoUrl ? (
          <span className="grid h-10 shrink-0 place-items-center rounded-lg bg-[#fff] px-1.5 shadow-md" style={{ width: Math.min(Math.max(40 * (aspect ?? 1.4), 40), 120) }}>
            <img src={brand.logoUrl} alt="" className="max-h-[80%] max-w-full object-contain" />
          </span>
        ) : (
          <motion.span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg text-sm font-black shadow-md" initial={false} animate={{ backgroundColor: brand.accent, color: brand.onAccent }}>
            {brand.initials}
          </motion.span>
        )}
        <span className="min-w-0 flex-1 leading-tight">
          <span className="block truncate text-sm font-extrabold @md:text-[15px]" style={{ color: brand.onPrimary }}>
            {brand.name}
          </span>
          {brand.tagline && (
            <span className="line-clamp-1 text-[10.5px] font-semibold" style={{ color: onP(0.7) }}>
              {brand.tagline}
            </span>
          )}
        </span>
        <span className="hidden shrink-0 items-center gap-4 text-[11px] font-semibold @lg:flex" style={{ color: onP(0.78) }}>
          <span>How it works</span>
          <span>Our work</span>
          <span>FAQ</span>
        </span>
        <motion.span className="hidden shrink-0 rounded-full px-3 py-1.5 text-[11px] font-bold @sm:inline-flex" initial={false} animate={{ backgroundColor: brand.accent, color: brand.onAccent }}>
          Get a quote
        </motion.span>
      </motion.div>

      {/* The hero: their color over the photo */}
      <motion.div className="relative isolate overflow-hidden" initial={false} animate={{ backgroundColor: brand.primary }} transition={{ duration: 0.45 }}>
        {photo ? (
          <img src={photo} alt="" className="absolute inset-0 -z-10 h-full w-full object-cover" />
        ) : (
          <div aria-hidden="true" className="absolute inset-0 -z-10 opacity-[0.16] [background-image:linear-gradient(115deg,transparent_0_46%,rgba(255,255,255,0.9)_46%_47%,transparent_47%_100%),linear-gradient(115deg,transparent_0_62%,rgba(255,255,255,0.6)_62%_62.6%,transparent_62.6%_100%)]" />
        )}
        <motion.div
          aria-hidden="true"
          className="absolute inset-0 -z-10"
          initial={false}
          animate={{
            backgroundImage: photo
              ? `linear-gradient(90deg, ${rgba(brand.primary, 0.96)} 0%, ${rgba(brand.primary, 0.82)} 45%, ${rgba(brand.primary, 0.25)} 100%)`
              : `radial-gradient(120% 90% at 100% 0%, ${rgba(brand.accent, 0.38)} 0%, ${rgba(brand.accent, 0)} 55%)`,
          }}
          transition={{ duration: 0.45 }}
        />
        <div className="px-5 pb-7 pt-6 @md:px-7 @md:pb-9 @md:pt-8">
          <span className="inline-flex max-w-full items-center gap-2 rounded-full border px-2.5 py-1 text-[10.5px] font-semibold backdrop-blur" style={{ borderColor: onP(0.2), background: onP(0.08), color: brand.onPrimary }}>
            <motion.span className="h-1.5 w-1.5 shrink-0 rounded-full" initial={false} animate={{ backgroundColor: brand.accent }} />
            <span className="truncate">{eyebrow}</span>
          </span>
          <h3 className="mt-3 max-w-[22rem] font-[family-name:var(--font-display)] text-[1.7rem] font-black leading-[1.05] @md:text-[2.1rem]" style={{ color: brand.onPrimary }}>
            {copy.heroLines[0]}
            <motion.span className="block" initial={false} animate={{ color: brand.accent }}>
              {copy.heroLines[1]}
            </motion.span>
          </h3>
          <p className="mt-2.5 line-clamp-2 max-w-[24rem] text-[12px] leading-relaxed" style={{ color: onP(0.82) }}>
            {copy.lead(brand.name)}
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <motion.span className="inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-[12px] font-bold shadow-lg" initial={false} animate={{ backgroundColor: brand.accent, color: brand.onAccent }}>
              <Phone className="h-3.5 w-3.5" /> Call {brand.phone ?? 'us'}
            </motion.span>
            <span className="inline-flex items-center gap-1.5 rounded-full border px-4 py-2 text-[12px] font-bold" style={{ borderColor: onP(0.35), color: brand.onPrimary }}>
              <Send className="h-3.5 w-3.5" /> Get a quote
            </span>
          </div>
        </div>
      </motion.div>

      {/* What they promise */}
      <div className="grid grid-cols-1 gap-2 bg-[#fff] px-4 py-3.5 @sm:grid-cols-3 @md:px-6">
        {copy.trust.slice(0, 3).map((t) => (
          <span key={t} className="flex items-center gap-1.5 text-[11px] font-semibold text-[#1f2937]">
            <motion.span className="shrink-0" initial={false} animate={{ color: brand.primary }}>
              <CheckCircle2 className="h-4 w-4" />
            </motion.span>
            {t}
          </span>
        ))}
      </div>
      <div className="flex items-center justify-between gap-3 border-t border-black/[0.06] bg-[#f8fafc] px-4 py-2 @md:px-6">
        <span className="truncate text-[10px] font-semibold text-[#64748b]">© {brand.name}</span>
        <span className="shrink-0 text-[9.5px] text-[#94a3b8]">{POWERED_BY}</span>
      </div>
    </div>
  )
}
