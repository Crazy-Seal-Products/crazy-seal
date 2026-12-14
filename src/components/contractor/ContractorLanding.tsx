'use client'

/* eslint-disable @next/next/no-img-element -- the contractor's logo and the page's roof photos */

import { useEffect, useState } from 'react'
import { AnimatePresence, motion, useScroll } from 'framer-motion'
import {
  ArrowRight,
  CalendarRange,
  Check,
  ChevronDown,
  Droplets,
  Hammer,
  HardHat,
  Layers,
  Mail,
  MapPin,
  PaintRoller,
  Phone,
  ScanLine,
  Send,
  ShieldCheck,
  Sparkles,
  Sun,
  Truck,
  Warehouse,
  Waves,
  X,
  type LucideIcon,
} from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { BeforeAfterSlider } from '@/components/BeforeAfterSlider'
import { EASE_OUT_EXPO, Reveal, Stagger, StaggerItem } from '@/components/motion'
import { SEGMENT_COPY, type SegmentCopy, type ServiceCard } from '@/lib/contractors/content'
import { brandStyle } from '@/lib/contractors/theme'
import { placeLabel, SERVICE_MODE_LABEL, telHref, type PublicContractor } from '@/lib/contractors/types'
import { BrandMark } from './BrandMark'
import { QuoteForm } from './QuoteForm'

/**
 * The white-label contractor page. One layout and one set of copy for every contractor; the brand
 * (lib/contractors/theme) only sets the --cb-* CSS variables and the logo. Crazy Seal shows only as
 * a small "Powered by Crazy Seal" in the footer.
 *
 * Top to bottom: the bar (logo, name, menu, Call, Get a free quote), the hero (a roof photo fading
 * into their main color, the headline, Get a free quote and Call), the promises, Services, why a
 * seamless roof, How it works, Before and after, Questions, Service area (when they have one), the
 * quote form and the footer. Every color reads whatever the brand: --cb-primary-ink and
 * --cb-accent-ink are their colors darkened when too light for white, --cb-accent-on-primary the
 * accent or, when it would vanish on the main color, the main color's text color.
 */

const TRAIT_ICON: Record<string, LucideIcon> = {
  Waterproof: Droplets,
  'Highly reflective': Sun,
  'Scratch resistant': ShieldCheck,
  Flexible: Waves,
  Tough: Hammer,
  'Maintenance free': Sparkles,
}

const TRUST_ICON: Record<string, LucideIcon> = {
  '50 Year Product Warranty': ShieldCheck,
  'Seamless silicone membrane': Layers,
  'Professionally installed': HardHat,
  'Installs over the existing roof': PaintRoller,
  'Staged to fit your budget': CalendarRange,
}

const SERVICE_ICON: Record<ServiceCard['icon'], LucideIcon> = {
  roof: PaintRoller,
  seams: ScanLine,
  surfaces: Layers,
  stages: CalendarRange,
  reflective: Sun,
}

const NAV = [
  { href: '#services', label: 'Services' },
  { href: '#how', label: 'How it works' },
  { href: '#work', label: 'Before & after' },
  { href: '#faq', label: 'Questions' },
]

// CSS entrance for the hero, so it shows before the page's JavaScript loads.
const enter = (delayMs: number) => ({ style: { animationDelay: `${delayMs}ms` } })

const BTN = 'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full px-6 py-3.5 text-sm font-bold transition duration-300'
const BTN_ACCENT = twMerge(BTN, 'bg-(--cb-accent) text-(--cb-on-accent) shadow-lg shadow-black/20 hover:-translate-y-0.5 hover:shadow-xl')
const BTN_GHOST_ON_PRIMARY = twMerge(BTN, 'border border-(--cb-on-primary)/30 text-(--cb-on-primary) hover:bg-(--cb-on-primary)/10')
const CONTAINER = 'mx-auto max-w-7xl px-4 sm:px-6 lg:px-8'

/** Where they work, in a few words: their town, else their states (up to three), else nothing. */
function areaOf(c: PublicContractor): string {
  const place = placeLabel(c)
  if (place) return place
  const states = c.serviceStates
  if (states.length <= 1) return states[0] ?? ''
  if (states.length > 3) return `${states.slice(0, 3).join(', ')} and more`
  return `${states.slice(0, -1).join(', ')} and ${states[states.length - 1]}`
}

export function ContractorLanding({ contractor: c }: { contractor: PublicContractor }) {
  const copy = SEGMENT_COPY[c.segment]
  const area = areaOf(c)
  return (
    <div style={brandStyle(c.brand)} className="min-h-screen overflow-x-clip bg-white font-sans text-slate-900 selection:bg-(--cb-accent) selection:text-(--cb-on-accent)">
      <TopBar c={c} />
      <Hero c={c} copy={copy} area={area} />
      <Promises c={c} copy={copy} area={area} />
      <Services copy={copy} />
      <Why copy={copy} />
      <Steps copy={copy} />
      <Gallery copy={copy} />
      <Faq c={c} copy={copy} />
      <ServiceArea c={c} area={area} />
      <Contact c={c} copy={copy} />
      <Footer c={c} area={area} />
      <MobileBar c={c} />
    </div>
  )
}

/** Scrolls to the quote form. */
function QuoteButton({ className, label = 'Get a free quote' }: { className?: string; label?: string }) {
  return (
    <a href="#contact" className={twMerge(BTN_ACCENT, 'group', className)}>
      {label}
      <ArrowRight className="h-4 w-4 transition-transform duration-300 group-hover:translate-x-0.5" />
    </a>
  )
}

function CallButton({ c, className }: { c: PublicContractor; className?: string }) {
  if (!c.phone) return null
  return (
    <a href={telHref(c.phone)} className={twMerge(BTN_GHOST_ON_PRIMARY, className)}>
      <Phone className="h-4 w-4" />
      Call {c.phone}
    </a>
  )
}

function TopBar({ c }: { c: PublicContractor }) {
  const { scrollY } = useScroll()
  const [raised, setRaised] = useState(false)
  useEffect(() => scrollY.on('change', (y) => setRaised(y > 8)), [scrollY])
  return (
    <header
      className={twMerge(
        'sticky top-0 z-40 border-b border-(--cb-on-primary)/10 bg-(--cb-primary) text-(--cb-on-primary) transition-shadow duration-300',
        raised && 'shadow-lg shadow-black/15',
      )}
    >
      <div className={twMerge(CONTAINER, 'flex h-16 items-center gap-3 sm:h-[4.5rem]')}>
        <a href="#top" className="flex min-w-0 items-center gap-3">
          <BrandMark name={c.name} logoUrl={c.brand.logoUrl} />
          <span className="min-w-0 leading-tight">
            <span className="block truncate font-[family-name:var(--font-display)] text-[15px] font-extrabold tracking-tight sm:text-base">{c.name}</span>
            {/* Their tagline shows here only (not again under the headline), on up to two lines. */}
            {c.brand.tagline && <span className="line-clamp-2 text-[11px] font-semibold leading-snug opacity-70">{c.brand.tagline}</span>}
          </span>
        </a>
        <nav aria-label="Page" className="ml-auto hidden shrink-0 items-center gap-1 xl:flex">
          {NAV.map((n) => (
            <a key={n.href} href={n.href} className="rounded-full px-3 py-2 text-sm font-semibold opacity-80 transition hover:bg-(--cb-on-primary)/10 hover:opacity-100">
              {n.label}
            </a>
          ))}
        </nav>
        <div className="ml-auto flex shrink-0 items-center gap-2 xl:ml-2">
          {c.phone && (
            <a href={telHref(c.phone)} className="hidden items-center gap-2 rounded-full px-3 py-2 text-sm font-semibold opacity-85 transition hover:opacity-100 lg:inline-flex">
              <Phone className="h-4 w-4" />
              {c.phone}
            </a>
          )}
          {/* Phones held sideways and tablets: too narrow for the number beside the name. */}
          {c.phone && (
            <a
              href={telHref(c.phone)}
              aria-label={`Call ${c.phone}`}
              title={`Call ${c.phone}`}
              className="hidden h-10 w-10 place-items-center rounded-full border border-(--cb-on-primary)/25 transition hover:bg-(--cb-on-primary)/10 sm:grid lg:hidden"
            >
              <Phone className="h-4 w-4" />
            </a>
          )}
          {/* Phones get Call and the quote in the bottom bar instead. */}
          <a href="#contact" className={twMerge(BTN_ACCENT, 'hidden px-4 py-2.5 shadow-md sm:inline-flex')}>
            Get a free quote
          </a>
        </div>
      </div>
    </header>
  )
}

function Hero({ c, copy, area }: { c: PublicContractor; copy: SegmentCopy; area: string }) {
  const kicker = area ? `${copy.service} in ${area}` : copy.service
  return (
    <section id="top" className="relative isolate overflow-hidden bg-(--cb-primary) text-(--cb-on-primary)">
      {/* A roof photo: a band above the words on phones and tablets, beside them on a computer. It
          fades into their main color, so the words always sit on the plain color and read. */}
      <div aria-hidden="true" className="relative h-52 max-h-[46svh] sm:h-72 lg:absolute lg:inset-y-0 lg:right-0 lg:h-auto lg:max-h-none lg:w-[58%]">
        <img src={copy.heroPhoto} alt="" fetchPriority="high" className="absolute inset-0 h-full w-full object-cover" />
        <div className="absolute inset-0 lg:hidden" style={{ backgroundImage: 'linear-gradient(180deg, color-mix(in srgb, var(--cb-primary) 35%, transparent) 0%, transparent 30%, transparent 45%, var(--cb-primary) 96%)' }} />
        <div
          className="absolute inset-0 hidden lg:block"
          style={{ backgroundImage: 'linear-gradient(90deg, var(--cb-primary) 0%, var(--cb-primary) 22%, color-mix(in srgb, var(--cb-primary) 55%, transparent) 45%, transparent 75%)' }}
        />
        <div className="absolute inset-x-0 bottom-0 hidden h-40 lg:block" style={{ backgroundImage: 'linear-gradient(180deg, transparent, color-mix(in srgb, var(--cb-primary) 70%, transparent))' }} />
        {/* Their name on the photo, like a sign on the job. */}
        <div {...enter(500)} className="absolute bottom-28 right-8 hidden max-w-xs animate-fade-up items-center gap-3 rounded-2xl bg-white/95 p-3 pr-5 text-slate-900 shadow-2xl ring-1 ring-black/5 lg:flex xl:right-12">
          <BrandMark name={c.name} logoUrl={c.brand.logoUrl} />
          <span className="min-w-0">
            <span className="line-clamp-2 font-[family-name:var(--font-display)] text-sm font-extrabold leading-tight">{c.name}</span>
            <span className="mt-0.5 block truncate text-xs font-semibold text-slate-500">{area ? `Serving ${area}` : copy.trust[copy.trust.length - 1]}</span>
          </span>
        </div>
      </div>
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10">
        <div className="absolute -left-48 -top-40 h-[34rem] w-[34rem] rounded-full bg-(--cb-accent) opacity-20 blur-[120px]" />
        <div className="hairline-grid absolute inset-0 opacity-50 [mask-image:radial-gradient(ellipse_at_20%_30%,black,transparent_65%)]" />
      </div>

      <div className={twMerge(CONTAINER, 'relative -mt-8 pb-24 sm:-mt-12 sm:pb-28 lg:mt-0 lg:pb-40 lg:pt-24 xl:pt-28')}>
        <div className="max-w-xl lg:max-w-[30rem] xl:max-w-xl">
          <p
            {...enter(0)}
            className="inline-flex max-w-full animate-fade-up items-start gap-2 rounded-2xl bg-(--cb-on-primary)/10 px-3 py-1.5 text-[12px] font-semibold leading-snug ring-1 ring-(--cb-on-primary)/15 backdrop-blur sm:text-[13px]"
          >
            <MapPin className="mt-px h-3.5 w-3.5 shrink-0 text-(--cb-accent-on-primary)" />
            <span className="min-w-0 [overflow-wrap:anywhere]">{kicker}</span>
          </p>

          <h1 className="mt-5 font-[family-name:var(--font-display)] text-[2.4rem] font-extrabold leading-[1.02] tracking-tight min-[400px]:text-[2.7rem] sm:text-6xl lg:text-[3.6rem] xl:text-[4.25rem]">
            {copy.heroLines.map((line, i) => (
              <span key={line} {...enter(100 + i * 120)} className={twMerge('block animate-fade-up pb-1', i === 1 && 'text-(--cb-accent-on-primary)')}>
                {line}
              </span>
            ))}
          </h1>

          <p {...enter(380)} className="mt-5 max-w-lg animate-fade-up text-base leading-relaxed opacity-85 sm:text-lg">
            {copy.lead(c.name)}
          </p>

          <div {...enter(500)} className="mt-8 grid animate-fade-up gap-3 sm:flex sm:flex-wrap">
            <QuoteButton />
            <CallButton c={c} />
          </div>
          {c.contact && (
            <p {...enter(600)} className="mt-4 animate-fade-up text-sm opacity-70">
              Ask for {c.contact}.
            </p>
          )}
        </div>
      </div>
    </section>
  )
}

/** The promises under the hero: the system's own (copy.trust), then where they work. */
function Promises({ c, copy, area }: { c: PublicContractor; copy: SegmentCopy; area: string }) {
  const items: { icon: LucideIcon; title: string; sub?: string }[] = copy.trust.map((t) => ({ icon: TRUST_ICON[t] ?? Check, title: t }))
  const mode = c.serviceMode ? SERVICE_MODE_LABEL[c.serviceMode] : null
  if (area || mode) items.push({ icon: c.serviceMode === 'shop' ? Warehouse : c.serviceMode ? Truck : MapPin, title: area ? `Serving ${area}` : mode!, sub: area ? (mode ?? undefined) : undefined })
  const odd = items.length % 2 === 1
  return (
    <div className={twMerge(CONTAINER, 'relative z-10 -mt-14 sm:-mt-16 lg:-mt-20')}>
      <Reveal
        y={16}
        className={twMerge(
          'grid grid-cols-2 gap-px overflow-hidden rounded-3xl bg-slate-200 shadow-[0_24px_60px_-28px_rgba(15,23,42,0.45)] ring-1 ring-slate-900/5',
          items.length === 4 ? 'lg:grid-cols-4' : 'sm:grid-cols-3',
        )}
      >
        {items.map((it, i) => (
          <div
            key={it.title}
            className={twMerge(
              // In narrow cells (phones; three across on a tablet) the icon sits above the words, so a long
              // word ("Professionally") keeps the cell's full width.
              'flex min-w-0 flex-col items-start gap-2.5 bg-white p-4 sm:p-5',
              items.length === 4 ? 'sm:flex-row sm:items-center sm:gap-3' : 'lg:flex-row lg:items-center lg:gap-3',
              odd && i === items.length - 1 && 'col-span-2 sm:col-span-1',
            )}
          >
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-(--cb-primary-ink)/10 text-(--cb-primary-ink) sm:h-10 sm:w-10">
              <it.icon className="h-5 w-5" />
            </span>
            <span className="min-w-0">
              <span className="block text-[13px] font-bold leading-snug text-slate-900 [overflow-wrap:break-word] sm:text-sm">{it.title}</span>
              {it.sub && <span className="mt-0.5 block text-xs font-medium text-slate-500">{it.sub}</span>}
            </span>
          </div>
        ))}
      </Reveal>
    </div>
  )
}

function SectionHeading({ kicker, title, lead, className }: { kicker: string; title: string; lead?: string; className?: string }) {
  return (
    <Reveal className={twMerge('max-w-2xl', className)}>
      <p className="text-[11px] font-bold uppercase tracking-[0.24em] text-(--cb-primary-ink)">{kicker}</p>
      <h2 className="mt-3 text-balance font-[family-name:var(--font-display)] text-3xl font-extrabold tracking-tight sm:text-[2.6rem] sm:leading-[1.08]">{title}</h2>
      {lead && <p className="mt-4 text-base leading-relaxed text-slate-600 sm:text-lg">{lead}</p>}
    </Reveal>
  )
}

function Services({ copy }: { copy: SegmentCopy }) {
  return (
    <section id="services" className={twMerge(CONTAINER, 'scroll-mt-20 py-20 sm:py-24')}>
      <SectionHeading kicker="Services" title={copy.servicesHeading} />
      <Stagger className="mt-10 grid gap-4 sm:mt-12 md:grid-cols-3 md:gap-6" stagger={0.1}>
        {copy.services.map((s) => {
          const Icon = SERVICE_ICON[s.icon]
          return (
            <StaggerItem key={s.title} className="group relative h-full overflow-hidden rounded-3xl bg-white p-6 shadow-card ring-1 ring-slate-900/5 transition duration-500 hover:-translate-y-1 hover:shadow-xl sm:p-7">
              <span aria-hidden="true" className="absolute inset-x-0 top-0 h-1 origin-left scale-x-0 bg-(--cb-accent) transition-transform duration-500 group-hover:scale-x-100" />
              <span className="grid h-12 w-12 place-items-center rounded-2xl bg-(--cb-primary) text-(--cb-on-primary) shadow-md ring-1 ring-black/5">
                <Icon className="h-6 w-6" />
              </span>
              <h3 className="mt-5 font-[family-name:var(--font-display)] text-xl font-extrabold tracking-tight">{s.title}</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-slate-600">{s.body}</p>
            </StaggerItem>
          )
        })}
      </Stagger>
    </section>
  )
}

/** Why a seamless coating: the usual way beside this one, then what the material is. */
function Why({ copy }: { copy: SegmentCopy }) {
  const { usual, seamless } = copy.why
  return (
    <section id="why" className="scroll-mt-20 bg-slate-50 py-20 sm:py-24">
      <div className={CONTAINER}>
        <SectionHeading kicker="Why a coating" title={copy.why.heading} />
        <div className="mt-10 grid gap-4 sm:mt-12 md:grid-cols-2 md:gap-6">
          <Reveal className="rounded-3xl bg-white p-6 ring-1 ring-slate-900/5 sm:p-8">
            <p className="font-[family-name:var(--font-display)] text-lg font-extrabold tracking-tight text-slate-500">{usual.title}</p>
            <ul className="mt-5 space-y-4">
              {usual.points.map((p) => (
                <li key={p} className="flex gap-3 text-[15px] leading-relaxed text-slate-600">
                  <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-slate-100 text-slate-400">
                    <X className="h-3.5 w-3.5" strokeWidth={3} />
                  </span>
                  {p}
                </li>
              ))}
            </ul>
          </Reveal>
          <Reveal delay={0.08} className="relative isolate overflow-hidden rounded-3xl bg-(--cb-primary) p-6 text-(--cb-on-primary) shadow-xl sm:p-8">
            <div aria-hidden="true" className="absolute -right-24 -top-24 -z-10 h-72 w-72 rounded-full bg-(--cb-accent) opacity-25 blur-[90px]" />
            <p className="font-[family-name:var(--font-display)] text-lg font-extrabold tracking-tight">{seamless.title}</p>
            <ul className="mt-5 space-y-4">
              {seamless.points.map((p) => (
                <li key={p} className="flex gap-3 text-[15px] leading-relaxed">
                  <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-(--cb-accent) text-(--cb-on-accent)">
                    <Check className="h-3.5 w-3.5" strokeWidth={3.5} />
                  </span>
                  <span className="opacity-90">{p}</span>
                </li>
              ))}
            </ul>
          </Reveal>
        </div>
        <Reveal delay={0.1} className="mt-10 flex flex-col gap-4 sm:mt-12 lg:flex-row lg:items-center lg:gap-8">
          <p className="shrink-0 text-[11px] font-bold uppercase tracking-[0.24em] text-slate-500">Fiber-infused silicone</p>
          <ul className="flex flex-wrap gap-2">
            {copy.traits.map((t) => {
              const Icon = TRAIT_ICON[t] ?? Sparkles
              return (
                <li key={t} className="inline-flex items-center gap-2 rounded-full bg-white px-3.5 py-2 text-sm font-semibold text-slate-800 shadow-sm ring-1 ring-slate-900/5">
                  <Icon className="h-4 w-4 text-(--cb-primary-ink)" />
                  {t}
                </li>
              )
            })}
          </ul>
        </Reveal>
      </div>
    </section>
  )
}

function Steps({ copy }: { copy: SegmentCopy }) {
  return (
    <section id="how" className={twMerge(CONTAINER, 'scroll-mt-20 py-20 sm:py-24')}>
      <SectionHeading kicker="How it works" title={copy.stepsHeading} />
      <Stagger className="mt-10 grid gap-6 sm:mt-12 md:grid-cols-3" stagger={0.12}>
        {copy.steps.map((s, i) => (
          <StaggerItem key={s.title} className="group h-full overflow-hidden rounded-3xl bg-white shadow-card ring-1 ring-slate-900/5">
            <div className="relative aspect-[16/10] overflow-hidden bg-slate-100">
              <img src={s.image} alt={s.title} loading="lazy" className="h-full w-full object-cover transition duration-700 ease-out group-hover:scale-105" />
              <span className="absolute bottom-3 left-3 grid h-11 w-11 place-items-center rounded-xl bg-(--cb-primary) font-[family-name:var(--font-display)] text-base font-extrabold text-(--cb-on-primary) shadow-lg ring-1 ring-black/10">
                {String(i + 1).padStart(2, '0')}
              </span>
            </div>
            <div className="p-6">
              <h3 className="font-[family-name:var(--font-display)] text-xl font-extrabold tracking-tight">{s.title}</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-slate-600">{s.body}</p>
            </div>
          </StaggerItem>
        ))}
      </Stagger>
    </section>
  )
}

function Gallery({ copy }: { copy: SegmentCopy }) {
  return (
    <section id="work" className="scroll-mt-20 bg-slate-50 py-20 sm:py-24">
      <div className={CONTAINER}>
        <SectionHeading kicker="Before and after" title={copy.galleryHeading} />
        <Stagger className="mt-10 grid gap-6 sm:mt-12 md:grid-cols-3" stagger={0.12}>
          {copy.gallery.map((g) => (
            <StaggerItem key={g.label}>
              <div className="rounded-3xl bg-white p-2 shadow-card ring-1 ring-slate-900/5 transition duration-500 hover:-translate-y-1 hover:shadow-xl">
                <BeforeAfterSlider beforeSrc={g.before} afterSrc={g.after} aspectRatio={g.aspect} />
                <p className="px-3 pb-2 pt-3 text-sm font-bold text-slate-700">{g.label}</p>
              </div>
            </StaggerItem>
          ))}
        </Stagger>
        <p className="mt-6 text-center text-xs text-slate-500">Drag the sliders to compare.</p>
      </div>
    </section>
  )
}

function Faq({ c, copy }: { c: PublicContractor; copy: SegmentCopy }) {
  const [open, setOpen] = useState<number | null>(0)
  const items = copy.faq(c.name)
  return (
    <section id="faq" className="scroll-mt-20 bg-white py-20 sm:py-24">
      <div className={twMerge(CONTAINER, 'grid gap-10 lg:grid-cols-[0.8fr_1.2fr]')}>
        <SectionHeading kicker="Questions" title="Good to know" />
        <div className="divide-y divide-slate-200 border-y border-slate-200">
          {items.map((item, i) => (
            <div key={item.q}>
              <button
                type="button"
                onClick={() => setOpen(open === i ? null : i)}
                aria-expanded={open === i}
                className="flex w-full items-center justify-between gap-6 py-5 text-left font-[family-name:var(--font-display)] text-lg font-bold tracking-tight"
              >
                {item.q}
                <ChevronDown className={twMerge('h-5 w-5 shrink-0 text-(--cb-primary-ink) transition-transform duration-300', open === i && 'rotate-180')} />
              </button>
              <AnimatePresence initial={false}>
                {open === i && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ duration: 0.35, ease: EASE_OUT_EXPO }}
                    className="overflow-hidden"
                  >
                    <p className="pb-5 pr-10 leading-relaxed text-slate-600">{item.a}</p>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}

/** Where they work: their town, the states they serve and whether they come to you. Hidden when none is known. */
function ServiceArea({ c, area }: { c: PublicContractor; area: string }) {
  // The states as chips, unless the heading already lists them all (no town, three states or fewer).
  const states = c.serviceStates.length > 1 && (placeLabel(c) || c.serviceStates.length > 3) ? c.serviceStates : []
  if (!area && !c.serviceMode) return null
  return (
    <section id="area" className="scroll-mt-20 px-4 pb-20 sm:px-6 sm:pb-24 lg:px-8">
      <Reveal className="relative isolate mx-auto grid max-w-7xl items-center gap-8 overflow-hidden rounded-[2rem] bg-(--cb-primary) p-6 text-(--cb-on-primary) sm:p-10 md:grid-cols-[1.2fr_0.8fr] lg:p-14">
        <div aria-hidden="true" className="hairline-grid absolute inset-0 -z-10 opacity-60 [mask-image:radial-gradient(ellipse_at_80%_50%,black,transparent_70%)]" />
        <div aria-hidden="true" className="absolute -bottom-32 right-0 -z-10 h-80 w-80 rounded-full bg-(--cb-accent) opacity-25 blur-[100px]" />
        <div className="min-w-0">
          <p className="text-[11px] font-bold uppercase tracking-[0.24em] text-(--cb-accent-on-primary)">Service area</p>
          <h2 className="mt-3 text-balance font-[family-name:var(--font-display)] text-3xl font-extrabold tracking-tight [overflow-wrap:anywhere] sm:text-[2.4rem] sm:leading-[1.1]">
            {area ? `Serving ${area}` : SERVICE_MODE_LABEL[c.serviceMode!]}
          </h2>
          {area && c.serviceMode && (
            <p className="mt-3 flex items-center gap-2 font-semibold opacity-80">
              {c.serviceMode === 'shop' ? <Warehouse className="h-4 w-4" /> : <Truck className="h-4 w-4" />}
              {SERVICE_MODE_LABEL[c.serviceMode]}
            </p>
          )}
          {states.length > 0 && (
            <div className="mt-6">
              <p className="text-xs font-bold uppercase tracking-wider opacity-60">States served</p>
              <ul className="mt-2 flex flex-wrap gap-2">
                {states.map((s) => (
                  <li key={s} className="rounded-full bg-(--cb-on-primary)/10 px-3 py-1 text-sm font-bold ring-1 ring-(--cb-on-primary)/15">
                    {s}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="mt-6 max-w-md text-sm opacity-75">Not sure you’re in the area? Ask in your quote request{c.phone ? ', or call' : ''}.</p>
        </div>
        {/* A pin with rings, for the place. */}
        <div aria-hidden="true" className="relative mx-auto hidden aspect-square w-full max-w-[16rem] place-items-center md:grid">
          {[0, 1, 2].map((r) => (
            <span key={r} className="absolute rounded-full border border-(--cb-on-primary)/15" style={{ inset: `${r * 16}%` }} />
          ))}
          <span className="absolute inset-[38%] animate-pulse-ring rounded-full bg-(--cb-accent)/40" />
          <span className="relative grid h-16 w-16 place-items-center rounded-full bg-(--cb-accent) text-(--cb-on-accent) shadow-2xl">
            <MapPin className="h-7 w-7" />
          </span>
        </div>
      </Reveal>
    </section>
  )
}

function Contact({ c, copy }: { c: PublicContractor; copy: SegmentCopy }) {
  const who = c.contact ?? 'their team'
  const next = [
    { title: 'Tell them about your roof', body: 'A few details in the quote form.' },
    { title: 'Hear back from them', body: `Your request goes straight to ${who}.` },
    { title: 'Get your quote', body: 'Then plan your install with them directly.' },
  ]
  return (
    <section id="contact" className="scroll-mt-20 border-t border-slate-200 bg-slate-50 py-20 sm:py-24">
      <div
        className={twMerge(
          CONTAINER,
          'grid grid-cols-[minmax(0,1fr)] gap-8 [grid-template-areas:"head"_"form"_"aside"] lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] lg:grid-rows-[auto_1fr] lg:gap-x-14 lg:[grid-template-areas:"head_form"_"aside_form"]',
        )}
      >
        <Reveal className="min-w-0 [grid-area:head]">
          <p className="text-[11px] font-bold uppercase tracking-[0.24em] text-(--cb-primary-ink)">Free quote</p>
          <h2 className="mt-3 text-balance font-[family-name:var(--font-display)] text-3xl font-extrabold tracking-tight sm:text-[2.6rem] sm:leading-[1.08]">{copy.closing}</h2>
          <p className="mt-4 break-words text-slate-600 sm:text-lg">Get a free quote from {c.name}.</p>
        </Reveal>

        <Reveal delay={0.06} className="min-w-0 rounded-[1.75rem] bg-white p-5 shadow-xl ring-1 ring-slate-900/5 [grid-area:form] sm:p-8 lg:self-start">
          <h3 className="mb-6 font-[family-name:var(--font-display)] text-xl font-extrabold tracking-tight">Request your quote</h3>
          <QuoteForm contractor={c} />
        </Reveal>

        <div className="min-w-0 space-y-6 [grid-area:aside]">
          <ol className="space-y-4">
            {next.map((s, i) => (
              <li key={s.title} className="flex gap-4">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-(--cb-primary) font-[family-name:var(--font-display)] text-sm font-extrabold text-(--cb-on-primary) ring-1 ring-black/5">
                  {i + 1}
                </span>
                <span className="min-w-0 pt-1">
                  <span className="block font-bold text-slate-900">{s.title}</span>
                  <span className="block text-sm text-slate-600 [overflow-wrap:anywhere]">{s.body}</span>
                </span>
              </li>
            ))}
          </ol>
          {(c.phone || c.email) && (
            <div className="rounded-3xl bg-white p-5 ring-1 ring-slate-900/5 sm:p-6">
              <p className="text-[11px] font-bold uppercase tracking-[0.24em] text-slate-500">Prefer to talk?</p>
              {c.contact && <p className="mt-1.5 text-sm text-slate-600">Ask for {c.contact}.</p>}
              <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-2">
                {c.phone && (
                  <a href={telHref(c.phone)} className="flex items-center gap-3 rounded-2xl p-2 transition hover:bg-slate-50">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-(--cb-accent) text-(--cb-on-accent)">
                      <Phone className="h-[18px] w-[18px]" />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-xs text-slate-500">Call</span>
                      <span className="block truncate font-bold text-slate-900">{c.phone}</span>
                    </span>
                  </a>
                )}
                {c.email && (
                  <a href={`mailto:${c.email}?subject=${encodeURIComponent('Roof quote request')}`} className="flex items-center gap-3 rounded-2xl p-2 transition hover:bg-slate-50">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-(--cb-accent) text-(--cb-on-accent)">
                      <Mail className="h-[18px] w-[18px]" />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-xs text-slate-500">Email</span>
                      {/* Wraps rather than cuts off, so the whole address can be read on a phone. */}
                      <span className="block font-bold text-slate-900 [overflow-wrap:anywhere]">{c.email}</span>
                    </span>
                  </a>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  )
}

function Footer({ c, area }: { c: PublicContractor; area: string }) {
  return (
    <footer className="bg-slate-950 px-4 pb-28 pt-14 text-white sm:px-6 sm:pb-10 lg:px-8">
      <div className="mx-auto grid max-w-7xl gap-10 md:grid-cols-[1.4fr_1fr_1fr]">
        <div className="min-w-0">
          <div className="flex items-center gap-3">
            <BrandMark name={c.name} logoUrl={c.brand.logoUrl} />
            <p className="min-w-0 font-[family-name:var(--font-display)] text-lg font-extrabold leading-tight tracking-tight [overflow-wrap:anywhere]">{c.name}</p>
          </div>
          {c.brand.tagline && <p className="mt-4 max-w-sm text-sm leading-relaxed text-white/60">{c.brand.tagline}</p>}
        </div>
        <div className="min-w-0 space-y-2.5 text-sm">
          <p className="text-[11px] font-bold uppercase tracking-[0.24em] text-white/40">Contact</p>
          {c.phone && (
            <a href={telHref(c.phone)} className="flex items-center gap-2 font-semibold text-white/85 hover:text-white">
              <Phone className="h-4 w-4 shrink-0 text-white/50" /> {c.phone}
            </a>
          )}
          {c.email && (
            <a href={`mailto:${c.email}`} className="flex items-start gap-2 font-semibold text-white/85 [overflow-wrap:anywhere] hover:text-white">
              <Mail className="mt-0.5 h-4 w-4 shrink-0 text-white/50" /> {c.email}
            </a>
          )}
          {area && (
            <p className="flex items-start gap-2 text-white/70">
              <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-white/50" /> {area}
            </p>
          )}
          <a href="#contact" className="inline-flex items-center gap-1.5 pt-1 font-bold text-white hover:underline">
            Get a free quote <ArrowRight className="h-4 w-4" />
          </a>
        </div>
        <nav aria-label="Footer" className="min-w-0 space-y-2.5 text-sm">
          <p className="text-[11px] font-bold uppercase tracking-[0.24em] text-white/40">On this page</p>
          {NAV.map((n) => (
            <a key={n.href} href={n.href} className="block font-semibold text-white/70 hover:text-white">
              {n.label}
            </a>
          ))}
        </nav>
      </div>
      <div className="mx-auto mt-12 flex max-w-7xl flex-col gap-2 border-t border-white/10 pt-6 text-center text-xs sm:flex-row sm:items-center sm:justify-between sm:text-left">
        <p className="text-white/50 [overflow-wrap:anywhere]">{c.name}</p>
        <p className="text-[11px] text-white/30">Powered by Crazy Seal</p>
      </div>
    </footer>
  )
}

/** Call and the quote form always in reach on phones. */
function MobileBar({ c }: { c: PublicContractor }) {
  return (
    <div className="fixed inset-x-0 bottom-0 z-40 flex gap-2 border-t border-slate-200 bg-white/90 p-3 backdrop-blur-xl sm:hidden">
      {c.phone && (
        <a href={telHref(c.phone)} className={twMerge(BTN, 'flex-1 bg-(--cb-primary) px-4 py-3 text-(--cb-on-primary) ring-1 ring-black/10')}>
          <Phone className="h-4 w-4" /> Call
        </a>
      )}
      <a href="#contact" className={twMerge(BTN_ACCENT, 'flex-1 px-4 py-3 shadow-none ring-1 ring-black/5')}>
        <Send className="h-4 w-4" /> Free quote
      </a>
    </div>
  )
}
