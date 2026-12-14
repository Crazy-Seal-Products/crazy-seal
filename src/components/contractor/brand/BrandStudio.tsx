'use client'

import { useCallback, useEffect, useMemo, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { ExternalLink, Info, Loader2, Palette, RotateCcw, Save, Sparkles } from 'lucide-react'
import { InfoTip, Panel, PanelTitle, ViewHeader, portalButton, portalGhostButton, type Help } from '@/components/portal/ui'
import { FormNotice } from '@/components/contractor/projects/kit'
import { Segmented } from '@/components/contractor/Segmented'
import { saveBrand } from '@/lib/contractor/brand-actions'
import type { PortalResult } from '@/lib/contractor/guard'
import { studioBrand, type StudioBrand } from '@/lib/brand-studio/brand'
import { DESIGNS, assetsFor, type StudioAsset } from '@/lib/brand-studio/catalog'
import type { Segment } from '@/lib/contractors/types'
import { AssetDialog } from './AssetDialog'
import { BrandForm, type BrandDraft } from './BrandForm'
import { DesignPreview } from './DesignPreview'
import { DesignRequest } from './DesignRequest'
import { HELP } from './help'
import { LivePreview } from './LivePreview'
import { MarketingKit, type KitLinks } from './MarketingKit'

export type StudioTab = 'kit' | 'brand'

export interface StudioCompany {
  /** The company's id: what a put-away nudge is remembered by (a name can be shared, a page address change). */
  id?: string
  /** A View as New contractor demo (src/lib/contractor/demo.ts): nothing put away before carries in. */
  demo?: boolean
  name: string
  segment: Segment
  slug: string
  listed: boolean
  email: string | null
  city: string | null
  state: string | null
}

/**
 * The brand studio, Thermo's ("Make it unmistakably yours") brought to Crazy
 * Seal. White-label, like Thermo's: the contractor's logo and colors lead on
 * their page and their marketing, and Crazy Seal is only a faint "Powered by
 * Crazy Seal". Two tabs, Your brand first:
 *
 *   Your brand      Thermo's editor and live site preview: identity, colors and
 *                   the contact details, published with "Publish brand"
 *                   (saveBrand), which puts them on the public page and the kit.
 *                   Owners and admins change it; others see it. Its last card
 *                   asks Crazy Seal's design team for more (DesignRequest).
 *   Marketing kit   posts, stories and flyers with the contractor's brand on
 *                   them, to download or share. Every role with Resources has it.
 *
 * The kit's previews follow the draft as it's edited (Thermo's live studio);
 * downloads carry the published brand, so they wait while there are changes.
 */
export function BrandStudio({
  initial,
  company,
  canManage,
  initialTab,
  links,
  host,
  you,
}: {
  initial: BrandDraft
  company: StudioCompany
  canManage: boolean
  initialTab: StudioTab
  links: KitLinks
  host: string
  /** The signed-in person (the design request form starts with their name and email). */
  you: { name: string; email: string }
}) {
  const router = useRouter()
  const [tab, setTab] = useState<StudioTab>(initialTab)
  const [draft, setDraft] = useState<BrandDraft>(initial)
  const [stored, setStored] = useState<BrandDraft>(initial)
  const [result, setResult] = useState<PortalResult | null>(null)
  const [pending, start] = useTransition()
  const [open, setOpen] = useState<StudioAsset | null>(null)
  const dirty = JSON.stringify(draft) !== JSON.stringify(stored)

  const brand: StudioBrand = useMemo(
    () =>
      studioBrand({
        name: company.name,
        segment: company.segment,
        theme: draft.theme,
        primary: draft.primary || null,
        accent: draft.accent || null,
        logoUrl: draft.logoUrl || null,
        tagline: draft.tagline || null,
        phone: draft.phone || null,
        email: company.email,
        website: draft.website || null,
        slug: company.slug,
        listed: company.listed,
        city: company.city,
        state: company.state,
      }),
    [draft, company],
  )

  const set = (patch: Partial<BrandDraft>) => {
    setDraft((d) => ({ ...d, ...patch }))
    setResult(null)
  }

  const publish = useCallback(
    () =>
      start(async () => {
        // A save that can't reach the server says so here, rather than taking the page down.
        const r = await saveBrand(draft).catch((err: unknown) => {
          console.error('[brand-studio] publish', err)
          return { ok: false as const, error: 'Couldn’t reach Crazy Seal to publish. Check your connection and try again.' }
        })
        setResult(r.ok ? { ok: true, message: r.message ?? 'Brand published.' } : r)
        if (r.ok && r.saved) {
          const saved = { ...r.saved, website: r.saved.website ?? '' } as BrandDraft
          setDraft(saved)
          setStored(saved)
          router.refresh()
        }
      }),
    [draft, router],
  )

  const reset = () => {
    setDraft(stored)
    setResult({ ok: true, message: 'Changes discarded.' })
  }

  // Leaving with unpublished changes asks first: the browser's own question for a reload or a
  // closed tab, and a plain one for a link to another portal page (the menu's links don't reload).
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault()
    }
    const leave = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const link = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>('a[href]') : null
      if (!link || link.target === '_blank' || link.hasAttribute('download')) return
      const to = new URL(link.href, window.location.href)
      if (to.origin !== window.location.origin || to.pathname === window.location.pathname) return
      if (!window.confirm('You have changes you haven’t published. Leave this page without publishing them?')) {
        e.preventDefault()
        e.stopPropagation()
      }
    }
    window.addEventListener('beforeunload', warn)
    // Capture, so it's asked before the link's own handler moves the page.
    document.addEventListener('click', leave, true)
    return () => {
      window.removeEventListener('beforeunload', warn)
      document.removeEventListener('click', leave, true)
    }
  }, [dirty])

  const switchTab = (next: StudioTab) => {
    setTab(next)
    // Keep the address in step so a reload or a shared link opens the same tab.
    const url = new URL(window.location.href)
    if (next === 'kit') url.searchParams.set('tab', 'kit')
    else url.searchParams.delete('tab')
    window.history.replaceState(window.history.state, '', url)
  }

  const kitCount = assetsFor(company.segment).length
  // Their own kind of roofs first (assetsFor), so a commercial contractor's sample is a commercial post.
  const sample = assetsFor(company.segment).find((d) => d.kind === 'post') ?? DESIGNS[0]
  // Still on the standard navy look (no palette or colors of their own picked): the kit suggests picking some.
  const standardColors = draft.theme === 'seal' && !draft.primary && !draft.accent
  const pageHelp: Help = {
    what: 'Make your marketing yours: posts, stories and flyers with your logo, colors and contact details, plus how your own page for your customers looks.',
    points: [
      'Marketing kit: tap any piece to download it or share it. Your logo, colors and phone are already on it.',
      canManage ? 'Your brand: change your logo, colors, tagline and contact details, then tap Publish brand.' : 'Your brand: see your company’s logo, colors and contact details. Only the owner or an admin can change them.',
      'Your customers see your brand, not Crazy Seal’s: Crazy Seal shows only as a small “Powered by Crazy Seal”.',
      company.listed ? 'Everything you publish is public: anyone with the link to your page can see it.' : 'Your page isn’t public yet: Crazy Seal turns it on.',
    ],
  }

  return (
    <>
      <ViewHeader kicker="Brand studio" title="Make it unmistakably yours" description="Your logo, colors and contact details on your own page and on marketing that’s ready to download and share." help={pageHelp} helpLabel="Brand studio">
        {tab === 'brand' && canManage ? (
          <>
            <button type="button" onClick={reset} disabled={!dirty || pending} className={portalGhostButton}>
              <RotateCcw className="h-4 w-4" /> Reset
            </button>
            <InfoTip label="Reset" help={HELP.reset} className="-ml-1" />
            <button type="button" onClick={publish} disabled={!dirty || pending} className={portalButton}>
              {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              Publish brand
            </button>
            <InfoTip label="Publish brand" help={HELP.publish} className="-ml-1" />
          </>
        ) : (
          links.page && (
            <a href={links.page} target="_blank" rel="noopener noreferrer" className={portalGhostButton}>
              View your page <ExternalLink className="h-4 w-4" />
            </a>
          )
        )}
      </ViewHeader>

      <div className="mb-6 flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex items-center gap-1">
          <Segmented
            id="brand-studio-tab"
            label="Brand studio"
            role="tablist"
            value={tab}
            onChange={switchTab}
            options={[
              { key: 'brand', label: 'Your brand', icon: Palette },
              { key: 'kit', label: 'Marketing kit', icon: Sparkles, count: kitCount },
            ]}
          />
          <InfoTip label="Brand studio’s two parts" help={HELP.tabs} size="xs" />
        </div>
        {dirty && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[color-mix(in_oklab,var(--p-accent,#F9EA1C)_14%,transparent)] px-3 py-1 text-xs font-semibold text-[var(--p-ink,#F5F1EC)]">
            <span className="h-1.5 w-1.5 rounded-full bg-[var(--p-accent,#F9EA1C)]" /> Changes not published yet
          </span>
        )}
      </div>

      {result && <FormNotice state={result} className="mb-5" />}

      {tab === 'kit' ? (
        <div role="tabpanel" aria-label="Marketing kit" className="pb-10 md:pb-16">
          <MarketingKit brand={brand} segment={company.segment} onOpen={setOpen} links={links} onEditBrand={canManage ? () => switchTab('brand') : null} standardColors={standardColors} companyKey={company.id ?? company.slug} legacyNudges={!company.demo} />
        </div>
      ) : (
        <div role="tabpanel" aria-label="Your brand" className="space-y-5 pb-10 md:pb-16">
          <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-2">
            <div className="min-w-0 space-y-5">
              {!canManage && (
                <p className="flex items-start gap-2.5 rounded-2xl px-4 py-3 text-sm ring-1 ring-[var(--p-line,rgba(255,255,255,0.1))] bg-white/[0.03] text-[var(--p-ink,#F5F1EC)]">
                  <Info className="mt-0.5 h-4 w-4 shrink-0 text-[var(--p-primary,#6DC015)]" />
                  {HELP.readOnly}
                </p>
              )}
              <BrandForm
                draft={draft}
                set={set}
                name={company.name}
                pageAddress={brand.pageLabel}
                email={company.email}
                disabled={!canManage || pending}
              />
              {canManage && (
                <div className="flex flex-wrap items-center gap-2 xl:hidden">
                  <button type="button" onClick={publish} disabled={!dirty || pending} className={portalButton}>
                    {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                    Publish brand
                  </button>
                  <button type="button" onClick={reset} disabled={!dirty || pending} className={portalGhostButton}>
                    <RotateCcw className="h-4 w-4" /> Reset
                  </button>
                </div>
              )}
            </div>

            <div className="min-w-0 space-y-5 xl:sticky xl:top-6">
              <Panel delay={0.12}>
                <PanelTitle help={HELP.preview}>Live site preview</PanelTitle>
                <LivePreview brand={brand} host={host} />
              </Panel>
              <Panel delay={0.18}>
                <PanelTitle
                  help={HELP.kitSample}
                  action={
                    <button type="button" onClick={() => switchTab('kit')} className="text-xs font-semibold text-[var(--p-primary,#6DC015)] hover:underline">
                      See your whole kit
                    </button>
                  }
                >
                  On your marketing
                </PanelTitle>
                <button type="button" onClick={() => setOpen(sample)} className="mx-auto block w-full max-w-[340px] overflow-hidden rounded-xl text-left shadow-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--p-primary,#6DC015)]" aria-label={`Open ${sample.title}`}>
                  <DesignPreview asset={sample} brand={brand} eager />
                </button>
              </Panel>
            </div>
          </div>
          <DesignRequest you={you} company={company} phone={draft.phone} />
        </div>
      )}

      <AssetDialog
        asset={open}
        brand={brand}
        dirty={dirty}
        canManage={canManage}
        onPublish={publish}
        publishing={pending}
        publishError={result && !result.ok ? result.error : null}
        onClose={() => setOpen(null)}
      />
    </>
  )
}
