'use client'

/* eslint-disable @next/next/no-img-element -- the contractor's own logo */

import { useRef, useState } from 'react'
import { Check, ImageUp, Loader2, Lock, RotateCcw, X } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { InfoTip, Panel, PanelTitle, portalInput, type Help } from '@/components/portal/ui'
import { brandColors, isHex, readableOn, THEME_KEYS, THEMES } from '@/lib/contractors/theme'
import type { BrandInput } from '@/lib/contractor/brand-actions'
import { HELP } from './help'

export type BrandDraft = Required<BrandInput>

const labelCls = 'mb-1.5 flex items-center gap-0.5 text-xs font-semibold text-[var(--p-muted,#9DA3AB)]'

function Label({ text, help }: { text: string; help: Help }) {
  return (
    <span className={labelCls}>
      {text}
      <InfoTip label={text} help={help} size="xs" className="-my-1.5" />
    </span>
  )
}

/**
 * The brand studio's editor, Thermo's three panels: Identity (here the
 * company name and page address are Crazy Seal's to change, so they're shown
 * read-only), Colors (Crazy Seal's palettes and the two colors a contractor
 * page takes) and, in place of Thermo's private-label names, the contact
 * details the marketing kit prints.
 */
export function BrandForm({
  draft,
  set,
  name,
  pageAddress,
  email,
  disabled,
}: {
  draft: BrandDraft
  set: (patch: Partial<BrandDraft>) => void
  name: string
  pageAddress: string | null
  email: string | null
  disabled: boolean
}) {
  const presetColors = brandColors({ theme: draft.theme, primary: null, accent: null })
  return (
    <fieldset disabled={disabled} className="min-w-0 space-y-5">
      <Panel>
        <PanelTitle help={HELP.identity}>Identity</PanelTitle>
        <p className="-mt-3 mb-4 text-[13px] text-[var(--p-muted,#9DA3AB)]">Your name, page address and tagline, as customers see them.</p>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <ReadOnly label="Company name" help={HELP.companyName} value={name} />
          <ReadOnly label="Your page" help={HELP.pageAddress} value={pageAddress ?? 'Not public yet'} mono={Boolean(pageAddress)} />
          <label className="block sm:col-span-2">
            <Label text="Tagline" help={HELP.tagline} />
            <input className={portalInput} value={draft.tagline} maxLength={90} placeholder="Flat roofs, sealed for good." onChange={(e) => set({ tagline: e.target.value })} />
          </label>
        </div>
        <LogoField disabled={disabled} value={draft.logoUrl} surface={brandColors({ theme: draft.theme, primary: draft.primary || null, accent: draft.accent || null }).primary} onChange={(v) => set({ logoUrl: v })} />
      </Panel>

      <Panel delay={0.05}>
        <PanelTitle help={HELP.colors}>Colors</PanelTitle>
        <p className="-mt-3 mb-4 text-[13px] text-[var(--p-muted,#9DA3AB)]">Applied to your page and every piece of your marketing kit.</p>
        <span className={labelCls}>
          Palette
          <InfoTip label="Palette" help={HELP.palette} size="xs" className="-my-1.5" />
        </span>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-2 min-[1600px]:grid-cols-4">
          {THEME_KEYS.map((key) => {
            const t = THEMES[key]
            const on = draft.theme === key && !draft.primary && !draft.accent
            return (
              <button
                key={key}
                type="button"
                aria-pressed={on}
                onClick={() => set({ theme: key, primary: '', accent: '' })}
                className={twMerge(
                  'flex min-w-0 items-center gap-2 rounded-xl border px-3 py-2 text-left text-xs font-semibold transition disabled:cursor-not-allowed',
                  on
                    ? 'border-[var(--p-primary,#6DC015)] bg-[color-mix(in_oklab,var(--p-primary,#6DC015)_12%,transparent)] text-[var(--p-ink,#fff)]'
                    : 'border-[var(--p-line,rgba(255,255,255,0.1))] text-[var(--p-muted,#9DA3AB)] hover:border-[var(--p-primary,#6DC015)] hover:text-[var(--p-ink,#fff)]',
                )}
              >
                <span className="relative h-5 w-7 shrink-0">
                  <span className="absolute left-0 top-0 h-5 w-5 rounded-full ring-1 ring-black/20" style={{ background: t.primary }} />
                  <span className="absolute right-0 top-0 h-5 w-5 rounded-full ring-2 ring-[var(--p-raised,#15181C)]" style={{ background: t.accent }} />
                </span>
                <span className="truncate">{t.label}</span>
                {on && <Check className="ml-auto h-3.5 w-3.5 shrink-0 text-[var(--p-primary,#6DC015)]" />}
              </button>
            )
          })}
        </div>
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <ColorTile label="Main color" help={HELP.primary} value={draft.primary} fallback={presetColors.primary} onChange={(v) => set({ primary: v })} />
          <ColorTile label="Accent color" help={HELP.accent} value={draft.accent} fallback={presetColors.accent} onChange={(v) => set({ accent: v })} />
        </div>
      </Panel>

      <Panel delay={0.1}>
        <PanelTitle help={HELP.contact}>Contact details</PanelTitle>
        <p className="-mt-3 mb-4 text-[13px] text-[var(--p-muted,#9DA3AB)]">How customers reach you, on your page and everything you share.</p>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label className="block">
            <Label text="Phone customers call" help={HELP.phone} />
            <input className={portalInput} type="tel" autoComplete="tel" value={draft.phone} maxLength={40} placeholder="(555) 555-0123" onChange={(e) => set({ phone: e.target.value })} />
          </label>
          <label className="block">
            <Label text="Your website (if you have one)" help={HELP.website} />
            <input
              className={portalInput}
              type="url"
              inputMode="url"
              autoComplete="url"
              value={draft.website}
              maxLength={200}
              placeholder="yourcompany.com"
              onChange={(e) => set({ website: e.target.value })}
            />
          </label>
          <ReadOnly label="Email" help={HELP.email} value={email ?? 'None on file'} className="sm:col-span-2" />
        </div>
      </Panel>
    </fieldset>
  )
}

function ReadOnly({ label, help, value, mono = false, className }: { label: string; help: Help; value: string; mono?: boolean; className?: string }) {
  return (
    <div className={twMerge('min-w-0', className)}>
      <Label text={label} help={help} />
      <p
        className={twMerge(
          'flex min-w-0 items-center gap-2 rounded-xl border border-dashed border-[var(--p-line,rgba(255,255,255,0.1))] px-3.5 py-2.5 text-sm text-[var(--p-ink,#F5F1EC)]',
          mono && 'font-mono text-[13px]',
        )}
      >
        <span className="min-w-0 truncate">{value}</span>
        <Lock className="ml-auto h-3.5 w-3.5 shrink-0 text-[var(--p-muted,#9DA3AB)]" aria-label="Set by Crazy Seal" />
      </p>
    </div>
  )
}

/** Thermo's color tile: the swatch (the browser's color picker), its name and its code, which can be typed. */
function ColorTile({ label, help, value, fallback, onChange }: { label: string; help: Help; value: string; fallback: string; onChange: (v: string) => void }) {
  const shown = isHex(value) ? value : fallback
  const custom = Boolean(value)
  return (
    <div className="flex min-w-0 items-center gap-3 rounded-xl border border-[var(--p-line,rgba(255,255,255,0.1))] p-2.5">
      <input type="color" aria-label={`${label}: pick`} value={shown} onChange={(e) => onChange(e.target.value)} className="h-10 w-10 shrink-0 cursor-pointer rounded-lg border-0 bg-transparent p-0" />
      <div className="min-w-0 flex-1">
        <span className="flex items-center gap-0.5 text-xs font-semibold text-[var(--p-ink,#F5F1EC)]">
          {label}
          <InfoTip label={label} help={help} size="xs" className="-my-1.5" />
        </span>
        <input
          aria-label={`${label}: code`}
          className="mt-0.5 w-full min-w-0 bg-transparent font-mono text-base text-[var(--p-muted,#9DA3AB)] outline-none placeholder:text-[var(--p-muted,#9DA3AB)] sm:text-xs"
          value={value}
          placeholder={`${fallback} (palette)`}
          maxLength={7}
          onChange={(e) => onChange(e.target.value.trim())}
        />
      </div>
      {custom && (
        <button
          type="button"
          onClick={() => onChange('')}
          title="Use the palette’s color"
          aria-label={`${label}: use the palette’s color`}
          className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-[var(--p-line,rgba(255,255,255,0.1))] text-[var(--p-muted,#9DA3AB)] hover:text-[var(--p-ink,#fff)]"
        >
          <RotateCcw className="h-4 w-4" />
        </button>
      )}
    </div>
  )
}

/** Thermo's dashed upload box: the logo on the page's color, then upload, replace or remove it. */
function LogoField({ disabled, value, surface, onChange }: { disabled: boolean; value: string; surface: string; onChange: (v: string) => void }) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // A logo address that won't load says so, rather than showing a broken picture.
  const [brokenLogo, setBrokenLogo] = useState<string | null>(null)

  const upload = async (file: File) => {
    setBusy(true)
    setError(null)
    try {
      const body = new FormData()
      body.set('file', file)
      const res = await fetch('/api/portal/brand/logo/', { method: 'POST', body })
      const json = (await res.json().catch(() => ({}))) as { url?: string; error?: string }
      if (!res.ok || !json.url) throw new Error(json.error || 'Upload failed. Try again.')
      onChange(json.url)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed. Try again.')
    } finally {
      setBusy(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  // The whole box is the button, and takes a dropped file; Remove sits beside it. The drop is caught
  // around the button: a disabled button (read-only, mid-upload) gets no events of its own, and an
  // uncaught drop would open the picture in the tab, losing unpublished changes.
  const [dragging, setDragging] = useState(false)
  const off = disabled || busy
  return (
    <div className="mt-4">
      <span className="mb-1.5 flex items-center gap-0.5 text-xs font-semibold text-[var(--p-muted,#9DA3AB)]">
        Logo
        <InfoTip label="Logo" help={HELP.logo} size="xs" className="-my-1.5" />
      </span>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div
          className={twMerge('flex min-w-0 flex-1', off && 'cursor-not-allowed')}
          onDragOver={(e) => {
            e.preventDefault()
            e.dataTransfer.dropEffect = off ? 'none' : 'copy'
            if (!off) setDragging(true)
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false)
          }}
          onDrop={(e) => {
            e.preventDefault()
            setDragging(false)
            const file = e.dataTransfer.files?.[0]
            if (file && !off) void upload(file)
          }}
        >
        <button
          type="button"
          disabled={busy}
          onClick={() => fileRef.current?.click()}
          className={twMerge(
            // Its insides ignore the pointer, so a file dragged across them doesn't flicker the highlight.
            'group flex min-w-0 flex-1 flex-col items-start gap-3 rounded-xl border-2 border-dashed border-[var(--p-line,rgba(255,255,255,0.14))] p-4 text-left transition *:pointer-events-none sm:flex-row sm:items-center sm:gap-4',
            'hover:border-[var(--p-primary,#6DC015)] hover:bg-[color-mix(in_oklab,var(--p-primary,#6DC015)_7%,transparent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--p-primary,#6DC015)]',
            'disabled:pointer-events-none disabled:opacity-60',
            dragging && 'border-[var(--p-primary,#6DC015)] bg-[color-mix(in_oklab,var(--p-primary,#6DC015)_10%,transparent)]',
          )}
        >
          <span className="portal-own-colors grid h-14 w-32 shrink-0 place-items-center rounded-lg p-1.5" style={{ background: surface }}>
            {value && brokenLogo === value ? (
              <span className="px-1 text-center text-[11px] font-semibold leading-tight" style={{ color: readableOn(surface) }}>
                Logo won’t load
              </span>
            ) : value ? (
              <span className="block h-full w-full overflow-hidden rounded-md bg-[#fff] p-1">
                <img src={value} alt="Your logo" className="h-full w-full object-contain" onError={() => setBrokenLogo(value)} />
              </span>
            ) : (
              <span className="text-[11px] font-semibold" style={{ color: readableOn(surface) }}>
                No logo yet
              </span>
            )}
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5 text-sm font-semibold text-[var(--p-ink,#F5F1EC)] transition group-hover:text-[var(--p-primary,#6DC015)]">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImageUp className="h-4 w-4" />}
              {busy ? 'Uploading…' : value ? 'Replace your logo' : 'Upload your logo'}
            </span>
            <span className="mt-0.5 block text-xs text-[var(--p-muted,#9DA3AB)]">
              {value ? 'Tap here to choose another file, or drop one here.' : 'Tap anywhere here to choose a file, or drop one here.'} PNG, JPEG or WebP, under 2 MB.
            </span>
          </span>
        </button>
        </div>
        {value && (
          <button
            type="button"
            onClick={() => onChange('')}
            className="inline-flex items-center gap-1 self-end rounded-lg px-2 py-2 text-sm text-[var(--p-muted,#9DA3AB)] hover:text-[var(--p-ink,#fff)] sm:self-center"
          >
            <X className="h-4 w-4" /> Remove
          </button>
        )}
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) void upload(file)
        }}
      />
      {error && (
        <p role="alert" className="mt-1.5 text-xs text-[#FF9C8F]">
          {error}
        </p>
      )}
    </div>
  )
}
