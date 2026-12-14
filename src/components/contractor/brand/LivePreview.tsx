'use client'

/* eslint-disable @next/next/no-img-element -- the contractor's own logo, and the preview's photo */

import { motion } from 'framer-motion'
import { ArrowRight, Check, Lock, MapPin, Phone } from 'lucide-react'
import { SEGMENT_COPY } from '@/lib/contractors/content'
import { contrastRatio } from '@/lib/contractors/theme'
import type { Segment } from '@/lib/contractors/types'
import { POWERED_BY, type StudioBrand } from '@/lib/brand-studio/brand'
import { rgba } from '@/lib/brand-studio/templates'
import { useLogoAspect } from './DesignPreview'

/**
 * The photo in the preview's hero, by kind of roofs: photos made for the studio (Codex's image
 * generation, 2026-12-10; public/brand-studio/preview/), with no brand, lettering or faces in them,
 * never Crazy Seal's own. Their page's top shows the same photo (SEGMENT_COPY's heroPhoto). Null
 * shows the preview's own gradient instead.
 */
export const PREVIEW_PHOTOS: Record<Segment, string | null> = {
  rv: '/brand-studio/preview/rv-hero.jpg',
  commercial: '/brand-studio/preview/commercial-hero.jpg',
}

/**
 * Thermo's live preview, made to sell: the contractor's page (ContractorLanding) as a real site in
 * a browser window, every color easing to each change. It has what their page has, worded as it
 * is: the bar (logo, name, tagline, phone, Get a free quote), the hero (the line over the headline,
 * headline, lead, Get a free quote and Call, the promises, the same photo) and the footer line.
 * The words always sit on their solid main color, so they read whatever the photo and colors: the
 * photo is a band above them in a narrow preview (the two-column studio's, and phones'), and beside
 * them from 672px (the one-column studio on a tablet or small laptop). White-label: Crazy Seal is
 * only the faint "Powered by" line.
 */
export function LivePreview({ brand, host }: { brand: StudioBrand; host: string }) {
  const copy = SEGMENT_COPY[brand.segment]
  const aspect = useLogoAspect(brand.logoUrl)
  const onP = (alpha: number) => rgba(brand.onPrimary === '#ffffff' ? '#ffffff' : '#0b1220', alpha)
  const address = brand.pageLabel ?? `${host.replace(/^www\./, '')}/contractor/… (not public yet)`
  const photo = PREVIEW_PHOTOS[brand.segment]
  const eyebrow = brand.place ? `${copy.service} in ${brand.place}` : copy.service
  // As on their page: the headline's second line in the accent, unless it would vanish on the main color.
  const accentOnPrimary = contrastRatio(brand.accent, brand.primary) >= 3 ? brand.accent : brand.onPrimary
  const ease = { duration: 0.45 }
  return (
    <div className="@container portal-own-colors overflow-hidden rounded-2xl border border-black/10 bg-[#fff] shadow-[0_30px_80px_-30px_rgba(0,0,0,0.55)]" role="img" aria-label="Preview of your page">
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

      <motion.div initial={false} animate={{ backgroundColor: brand.primary }} transition={ease}>
        {/* Their page's bar */}
        <div className="flex items-center gap-3 px-4 py-3 @md:px-6">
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
          {brand.phone && (
            <span className="hidden shrink-0 items-center gap-1.5 text-[11px] font-semibold @lg:inline-flex" style={{ color: onP(0.85) }}>
              <Phone className="h-3.5 w-3.5" /> {brand.phone}
            </span>
          )}
          <motion.span className="hidden shrink-0 rounded-full px-3 py-1.5 text-[11px] font-bold @sm:inline-flex" initial={false} animate={{ backgroundColor: brand.accent, color: brand.onAccent }}>
            Get a free quote
          </motion.span>
        </div>

        {/* The hero */}
        <div className="relative isolate overflow-hidden">
          {photo ? (
            <div aria-hidden="true" className="relative h-36 @sm:h-44 @md:h-52 @2xl:absolute @2xl:inset-y-0 @2xl:right-0 @2xl:h-auto @2xl:w-[46%]">
              <img src={photo} alt="" className="absolute inset-0 h-full w-full object-cover" />
              {/* Fades into their color: downward when it's a band, leftward when it's beside the words. */}
              <motion.div
                className="absolute inset-0 @2xl:hidden"
                initial={false}
                animate={{ backgroundImage: `linear-gradient(180deg, ${rgba(brand.primary, 0)} 40%, ${rgba(brand.primary, 1)} 100%)` }}
                transition={ease}
              />
              <motion.div
                className="absolute inset-0 hidden @2xl:block"
                initial={false}
                animate={{ backgroundImage: `linear-gradient(90deg, ${rgba(brand.primary, 1)} 0%, ${rgba(brand.primary, 0.5)} 30%, ${rgba(brand.primary, 0)} 70%)` }}
                transition={ease}
              />
            </div>
          ) : (
            <>
              <div aria-hidden="true" className="absolute inset-0 -z-10 opacity-[0.16] [background-image:linear-gradient(115deg,transparent_0_46%,rgba(255,255,255,0.9)_46%_47%,transparent_47%_100%),linear-gradient(115deg,transparent_0_62%,rgba(255,255,255,0.6)_62%_62.6%,transparent_62.6%_100%)]" />
              <motion.div
                aria-hidden="true"
                className="absolute inset-0 -z-10"
                initial={false}
                animate={{ backgroundImage: `radial-gradient(120% 90% at 100% 0%, ${rgba(brand.accent, 0.38)} 0%, ${rgba(brand.accent, 0)} 55%)` }}
                transition={ease}
              />
            </>
          )}
          <div className={`relative px-5 pb-7 @md:px-7 @md:pb-9 ${photo ? 'pt-1 @2xl:max-w-[56%] @2xl:pt-8' : 'pt-6 @md:pt-8'}`}>
            <span className="inline-flex max-w-full items-center gap-2 rounded-full border px-2.5 py-1 text-[10.5px] font-semibold" style={{ borderColor: onP(0.2), background: onP(0.08), color: brand.onPrimary }}>
              <MapPin className="h-3 w-3 shrink-0" style={{ color: accentOnPrimary }} />
              <span className="truncate">{eyebrow}</span>
            </span>
            <h3 className="mt-3 max-w-[22rem] font-[family-name:var(--font-display)] text-[1.7rem] font-black leading-[1.05] @lg:text-[2rem]" style={{ color: brand.onPrimary }}>
              {copy.heroLines[0]}
              <motion.span className="block" initial={false} animate={{ color: accentOnPrimary }}>
                {copy.heroLines[1]}
              </motion.span>
            </h3>
            <p className="mt-2.5 line-clamp-2 max-w-[24rem] text-[12px] leading-relaxed" style={{ color: onP(0.82) }}>
              {copy.lead(brand.name)}
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <motion.span className="inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-[12px] font-bold shadow-lg" initial={false} animate={{ backgroundColor: brand.accent, color: brand.onAccent }}>
                Get a free quote <ArrowRight className="h-3.5 w-3.5" />
              </motion.span>
              {brand.phone && (
                <span className="inline-flex items-center gap-1.5 rounded-full border px-4 py-2 text-[12px] font-bold" style={{ borderColor: onP(0.35), color: brand.onPrimary }}>
                  <Phone className="h-3.5 w-3.5" /> Call {brand.phone}
                </span>
              )}
            </div>
            <ul className="mt-4 flex flex-wrap gap-x-4 gap-y-1.5 text-[11px] font-semibold" style={{ color: onP(0.9) }}>
              {copy.trust.map((t) => (
                <li key={t} className="flex items-center gap-1.5">
                  <motion.span className="grid h-4 w-4 shrink-0 place-items-center rounded-full" initial={false} animate={{ backgroundColor: brand.accent, color: brand.onAccent }}>
                    <Check className="h-2.5 w-2.5" strokeWidth={3.5} />
                  </motion.span>
                  {t}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </motion.div>

      {/* …and the line at the very bottom of their page */}
      <div className="flex items-center justify-between gap-3 border-t border-black/[0.06] bg-[#f8fafc] px-4 py-2 @md:px-6">
        <span className="truncate text-[10px] font-semibold text-[#334155]">{brand.name}</span>
        <span className="shrink-0 text-[9.5px] text-[#94a3b8]">{POWERED_BY}</span>
      </div>
    </div>
  )
}
