'use client'

/* eslint-disable @next/next/no-img-element -- the contractor's own logo */

import { useState } from 'react'
import Link from 'next/link'
import { motion } from 'framer-motion'
import { ArrowRight, ArrowUpRight, EyeOff, FileText, Loader2, MapPin, Monitor, Palette, Phone, Send, ShieldCheck, Smartphone } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { SEGMENT_COPY } from '@/lib/contractors/content'
import { brandStyle } from '@/lib/contractors/theme'
import type { Segment } from '@/lib/contractors/types'
import type { SampleProposal } from '@/lib/contractor/sample-proposal'
import { EASE_OUT_EXPO } from '@/components/motion'
import { Panel, PanelTitle } from '@/components/portal/ui'
import { portalButton, portalGhostButton } from '@/components/portal/portal-styles'
import { ProposalSheet } from '@/components/quotes/ProposalSheet'
import { BrandMark } from '../BrandMark'
import { InfoTip, type Help } from '../InfoTip'
import { MiniLabel, tint } from '../projects/kit'
import { Segmented } from '../Segmented'

export interface CustomerViewProps {
  name: string
  segment: Segment
  /** Their public page's address (/contractor/<slug>/), and whether Crazy Seal lists it. */
  page: { path: string; host: string; listed: boolean }
  brand: {
    theme: string
    themeLabel: string
    primary: string
    accent: string
    logoUrl: string | null
    tagline: string | null
    /** Whether they picked their own colors, or use the preset's. */
    custom: boolean
  }
  phone: string | null
  place: string
  /** A sample proposal at their prices plus a markup; null when prices can't be read. */
  proposal: SampleProposal | null
  canBrand: boolean
  canQuote: boolean
}

type Device = 'desktop' | 'phone'

/**
 * What the contractor's customers see (Thermo's Customer view): their Crazy
 * Seal page as visitors get it, framed in a browser (the live page when
 * Crazy Seal lists it, otherwise a preview of its top in their brand), a
 * sample of the proposal they hand customers, and their brand with the way
 * into Brand studio.
 */
export function CustomerView({ name, segment, page, brand, phone, place, proposal, canBrand, canQuote }: CustomerViewProps) {
  const [device, setDevice] = useState<Device>('desktop')
  const [loaded, setLoaded] = useState(false)
  const pageHelp: Help = page.listed
    ? {
        what: 'Your live page on the Crazy Seal website, shown inside this page.',
        points: [
          'Tap Desktop or Phone to see it at that size.',
          'The quote form can’t be sent from this preview; it works on your real page.',
          'Open your page opens it in a new tab.',
        ],
      }
    : 'A preview of the top of your page, in your logo and colors. Crazy Seal turns your page on; until then, the public can’t see it.'
  const brandHelp: Help = {
    what: 'Your logo, colors and tagline, as they show on your page.',
    points: [
      'The code under each color (like #003365) is that color’s exact code.',
      'Your logo and tagline also go on the proposals you print.',
      'Printed proposals use only colors you picked yourself. A ready-made look’s colors don’t go on them: they get Crazy Seal’s colors instead.',
      canBrand ? 'Change them in Brand studio.' : 'Only your company’s owner or an admin can change them, in Brand studio.',
    ],
  }

  return (
    <div className="space-y-6">
      <Panel className="overflow-hidden !p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 pb-4 pt-5 md:px-6">
          <div className="min-w-0">
            <MiniLabel help={pageHelp}>Your page</MiniLabel>
            <h2 className="mt-1 text-base font-bold text-[var(--p-ink,#fff)] md:text-lg">{page.listed ? 'What visitors see' : 'A preview of your page'}</h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {page.listed && (
              <Segmented
                id="customer-device"
                label="Preview size"
                value={device}
                onChange={(d) => {
                  if (d !== device) setLoaded(false)
                  setDevice(d)
                }}
                options={[
                  { key: 'desktop', label: 'Desktop', icon: Monitor },
                  { key: 'phone', label: 'Phone', icon: Smartphone },
                ]}
              />
            )}
            {page.listed && (
              <a href={page.path} target="_blank" rel="noopener noreferrer" className={portalGhostButton}>
                Open your page <ArrowUpRight className="h-4 w-4" />
              </a>
            )}
          </div>
        </div>

        {!page.listed && (
          <p className="mx-5 mb-4 flex items-start gap-2.5 rounded-2xl px-4 py-3 text-sm ring-1 md:mx-6" style={tint('var(--p-accent, #F9EA1C)')}>
            <EyeOff className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              <strong className="font-semibold">Your page isn’t public yet. Crazy Seal lists it.</strong> Once it’s on the contractor finder, it lives at {page.host}
              {page.path} and shows here as visitors see it. This is how its top will look in your brand.
            </span>
          </p>
        )}

        <div className="border-t border-[var(--p-line,rgba(255,255,255,0.08))] bg-black/25 px-3 pb-3 pt-3 md:px-5 md:pb-5">
          <motion.div
            layout
            transition={{ type: 'spring', stiffness: 260, damping: 32 }}
            className={twMerge(
              'portal-own-colors mx-auto overflow-hidden border border-white/10 bg-[#0b1220] shadow-[0_40px_90px_-40px_rgba(0,0,0,0.95)]',
              device === 'phone' && page.listed ? 'max-w-[400px] rounded-[2.2rem] border-[6px] border-[#1b1f26]' : 'w-full rounded-2xl',
            )}
          >
            {/* Browser chrome */}
            <div className="flex items-center gap-2 border-b border-white/10 bg-[#151a22] px-4 py-2.5">
              <span className="h-2.5 w-2.5 rounded-full bg-[#FF5F57]/80" />
              <span className="h-2.5 w-2.5 rounded-full bg-[#FEBC2E]/80" />
              <span className="h-2.5 w-2.5 rounded-full bg-[#28C840]/80" />
              <span className="ml-2 min-w-0 flex-1 truncate rounded-md bg-black/30 px-3 py-1 font-mono text-[11.5px] text-white/55">
                {page.host}
                {page.path}
              </span>
            </div>

            {page.listed ? (
              <div className="relative bg-white" style={{ height: device === 'phone' ? 720 : 680 }}>
                {!loaded && (
                  <div className="absolute inset-0 grid place-items-center bg-[#0b1220] text-white/60">
                    <span className="inline-flex items-center gap-2 text-sm">
                      <Loader2 className="h-4 w-4 animate-spin" /> Loading your page…
                    </span>
                  </div>
                )}
                {/*
                  The contractor's own public page, from this site. Sandboxed without
                  forms, pop-ups or top navigation, so the preview can't send a real
                  quote request; scripts and its own origin stay on so it renders as live.
                */}
                <iframe
                  key={device}
                  src={page.path}
                  title={`${name}: your Crazy Seal page`}
                  sandbox="allow-scripts allow-same-origin"
                  referrerPolicy="same-origin"
                  loading="lazy"
                  onLoad={() => setLoaded(true)}
                  className={twMerge('h-full w-full border-0 transition-opacity duration-500', loaded ? 'opacity-100' : 'opacity-0')}
                />
              </div>
            ) : (
              <PagePreview name={name} segment={segment} brand={brand} phone={phone} place={place} />
            )}
          </motion.div>
          {page.listed && <p className="mt-3 text-center text-[11px] text-[var(--p-muted,#9DA3AB)]">A preview: the quote form and buttons work on your live page.</p>}
        </div>
      </Panel>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
        <div className="min-w-0">
          {proposal ? (
            <>
              <ProposalSheet
                brandName={name}
                preparedFor="Sample customer"
                subtitle={proposal.subtitle}
                meta={['Sample', proposal.date]}
                lines={proposal.lines}
                totals={proposal.totals}
              />
              <p className="mt-3 text-center text-[11px] text-[var(--p-muted,#9DA3AB)]">
                Sample materials at your price plus a {proposal.markupPct}% markup. Each quote’s proposal sets its own markup, labor and notes.
                <InfoTip
                  label="Sample proposal"
                  help={{
                    what: 'A sample proposal: the written price you give a customer for a job.',
                    points: [
                      `It prices a typical job at your Crazy Seal price plus a ${proposal.markupPct}% markup.`,
                      'Your customer sees only the marked-up price, never what you pay Crazy Seal.',
                      'On each real quote, you set your own markup, labor and notes.',
                    ],
                  }}
                  size="xs"
                  className="-my-1.5 ml-0.5"
                />
              </p>
            </>
          ) : (
            <Panel>
              <PanelTitle>Your proposal</PanelTitle>
              <p className="text-sm text-[var(--p-muted,#9DA3AB)]">The sample proposal needs today’s prices, which aren’t available right now. Try again in a minute.</p>
            </Panel>
          )}
        </div>

        <div className="space-y-6">
          <Panel delay={0.08}>
            <PanelTitle>What your customers get</PanelTitle>
            <ul className="space-y-3 text-sm text-[var(--p-ink,#fff)]">
              <li className="flex gap-3">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--p-accent,#F9EA1C)]" />
                <span>Your name on every proposal, powered by Crazy Seal, with the 50 year warranty behind the system.</span>
              </li>
              <li className="flex gap-3">
                <FileText className="mt-0.5 h-4 w-4 shrink-0 text-[var(--p-accent,#F9EA1C)]" />
                <span>
                  A printable proposal from any quote: your logo, materials at your marked-up price, labor and notes. It uses your own colors if you picked them in Brand studio;
                  otherwise Crazy Seal’s. Crazy Seal’s prices to you never show.
                </span>
              </li>
              <li className="flex gap-3">
                <Send className="mt-0.5 h-4 w-4 shrink-0 text-[var(--p-accent,#F9EA1C)]" />
                <span>Quote requests from your page land in your pipeline as new customers and projects.</span>
              </li>
            </ul>
            <div className="mt-5 flex flex-wrap gap-2">
              {canQuote && (
                <Link href="/portal/quotes/" className={portalButton}>
                  <FileText className="h-4 w-4" /> Your quotes
                </Link>
              )}
              <Link href="/portal/projects/" className={portalGhostButton}>
                Pipeline
              </Link>
            </div>
          </Panel>

          <Panel delay={0.14}>
            <PanelTitle
              help={brandHelp}
              action={
                canBrand ? (
                  <Link href="/portal/brand/" className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--p-primary,#6DC015)] hover:underline">
                    Brand studio <ArrowUpRight className="h-3.5 w-3.5" />
                  </Link>
                ) : null
              }
            >
              Your brand
            </PanelTitle>
            <div className="flex items-center gap-4">
              <div style={brandStyle(brand)}>
                <BrandMark name={name} logoUrl={brand.logoUrl} />
              </div>
              <div className="min-w-0">
                <p className="truncate font-semibold text-[var(--p-ink,#fff)]">{name}</p>
                <p className="truncate text-xs text-[var(--p-muted,#9DA3AB)]">{brand.tagline || 'No tagline yet'}</p>
              </div>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <Swatch label="Main color" color={brand.primary} />
              <Swatch label="Accent" color={brand.accent} />
            </div>
            <p className="mt-3 text-xs text-[var(--p-muted,#9DA3AB)]">
              {brand.custom ? `Your own colors, on the ${brand.themeLabel} look.` : `The ${brand.themeLabel} look. Printed proposals use Crazy Seal’s colors until you pick your own.`} {brand.logoUrl ? '' : 'No logo yet: your initials show instead.'}
            </p>
            {canBrand ? (
              <Link href="/portal/brand/" className={twMerge(portalGhostButton, 'mt-4 w-full')}>
                <Palette className="h-4 w-4" /> Change your logo and colors
              </Link>
            ) : (
              <p className="mt-4 text-xs text-[var(--p-muted,#9DA3AB)]">Your company’s owner or admin changes these in Brand studio.</p>
            )}
          </Panel>
        </div>
      </div>
    </div>
  )
}

function Swatch({ label, color }: { label: string; color: string }) {
  return (
    <div className="flex items-center gap-2.5 rounded-xl border border-[var(--p-line,rgba(255,255,255,0.08))] bg-black/15 p-2.5">
      <span className="h-8 w-8 shrink-0 rounded-lg ring-1 ring-white/15" style={{ background: color }} />
      <span className="min-w-0">
        <span className="block text-[11px] text-[var(--p-muted,#9DA3AB)]">{label}</span>
        <span className="block font-mono text-xs uppercase text-[var(--p-ink,#fff)]">{color}</span>
      </span>
    </div>
  )
}

const BTN = 'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full px-5 py-3 text-sm font-bold'

/**
 * The top of their page in their brand, for a page Crazy Seal hasn't listed
 * yet: the same words, photo, colors and logo the live page uses
 * (ContractorLanding), drawn here rather than framed. The photo is a band
 * above the words in a narrow panel and beside them in a wide one.
 */
function PagePreview({ name, segment, brand, phone, place }: Pick<CustomerViewProps, 'name' | 'segment' | 'brand' | 'phone' | 'place'>) {
  const copy = SEGMENT_COPY[segment]
  const trust = place ? [...copy.trust, `Serving ${place}`] : copy.trust
  return (
    <div style={brandStyle(brand)} className="@container font-sans text-slate-900" aria-label={`Preview of ${name}’s page`}>
      <div className="flex items-center gap-3 border-b border-(--cb-on-primary)/10 bg-(--cb-primary) px-5 py-3.5 text-(--cb-on-primary) @2xl:px-8">
        <BrandMark name={name} logoUrl={brand.logoUrl} size="sm" />
        <span className="min-w-0 leading-tight">
          <span className="block truncate text-[15px] font-extrabold tracking-tight">{name}</span>
          {brand.tagline && <span className="line-clamp-2 text-[10.5px] font-semibold leading-snug opacity-70">{brand.tagline}</span>}
        </span>
        <span className={twMerge(BTN, 'ml-auto hidden bg-(--cb-accent) px-4 py-2 text-(--cb-on-accent) shadow-md @lg:inline-flex')}>Get a free quote</span>
      </div>
      <section className="relative isolate overflow-hidden bg-(--cb-primary) text-(--cb-on-primary)">
        <div aria-hidden="true" className="relative h-40 @lg:h-56 @3xl:absolute @3xl:inset-y-0 @3xl:right-0 @3xl:h-auto @3xl:w-[52%]">
          <img src={copy.heroPhoto} alt="" className="absolute inset-0 h-full w-full object-cover" />
          <div className="absolute inset-0 @3xl:hidden" style={{ backgroundImage: 'linear-gradient(180deg, transparent 40%, var(--cb-primary) 96%)' }} />
          <div
            className="absolute inset-0 hidden @3xl:block"
            style={{ backgroundImage: 'linear-gradient(90deg, var(--cb-primary) 0%, var(--cb-primary) 12%, color-mix(in srgb, var(--cb-primary) 50%, transparent) 40%, transparent 75%)' }}
          />
        </div>
        <div aria-hidden="true" className="pointer-events-none absolute -left-40 -top-40 -z-10 h-[26rem] w-[26rem] rounded-full bg-(--cb-accent) opacity-20 blur-[110px]" />
        <motion.div
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.8, ease: EASE_OUT_EXPO, delay: 0.15 }}
          className="relative -mt-6 px-5 pb-10 @2xl:px-8 @3xl:mt-0 @3xl:max-w-[54%] @3xl:pb-14 @3xl:pt-12"
        >
          <p className="inline-flex max-w-full items-start gap-2 rounded-2xl bg-(--cb-on-primary)/10 px-3 py-1.5 text-[12px] font-semibold leading-snug ring-1 ring-(--cb-on-primary)/15">
            <MapPin className="mt-px h-3.5 w-3.5 shrink-0 text-(--cb-accent-on-primary)" />
            <span className="min-w-0">{place ? `${copy.service} in ${place}` : copy.service}</span>
          </p>
          <h3 className="mt-4 font-[family-name:var(--font-display)] text-4xl font-extrabold leading-[1.02] tracking-tight @2xl:text-5xl">
            <span className="block">{copy.heroLines[0]}</span>
            <span className="block text-(--cb-accent-on-primary)">{copy.heroLines[1]}</span>
          </h3>
          <p className="mt-3 max-w-lg text-sm leading-relaxed opacity-85 @2xl:text-base">{copy.lead(name)}</p>
          <div className="mt-6 flex flex-wrap gap-2.5">
            <span className={twMerge(BTN, 'bg-(--cb-accent) text-(--cb-on-accent) shadow-lg shadow-black/20')}>
              Get a free quote <ArrowRight className="h-4 w-4" />
            </span>
            {phone && (
              <span className={twMerge(BTN, 'border border-(--cb-on-primary)/30 text-(--cb-on-primary)')}>
                <Phone className="h-4 w-4" /> Call {phone}
              </span>
            )}
          </div>
        </motion.div>
      </section>
      {/* The promises under the top of the page. */}
      <ul className="flex flex-wrap gap-x-5 gap-y-2 border-b border-slate-200 bg-white px-5 py-4 text-xs font-semibold text-slate-700 @2xl:px-8">
        {trust.map((t) => (
          <li key={t} className="inline-flex items-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5 text-(--cb-primary-ink)" />
            {t}
          </li>
        ))}
      </ul>
    </div>
  )
}
