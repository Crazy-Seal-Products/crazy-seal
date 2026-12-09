'use client'

import { useEffect, useMemo, useState } from 'react'
import { AlertCircle, Check, Copy, Download, ExternalLink, FileText, Loader2, Mail, Share2 } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { InfoTip, portalButton, portalGhostButton, portalInput, type Help } from '@/components/portal/ui'
import { Modal, OPTION_STYLE, useIsClient } from '@/components/contractor/projects/kit'
import { VideoFrame } from '@/components/contractor/training/VideoFrame'
import { captionFor, DEFAULT_PLATFORM, platformsFor, type Platform } from '@/lib/brand-studio/captions'
import { END_CARD, FORMATS, KIND_LABEL, type StudioAsset } from '@/lib/brand-studio/catalog'
import type { StudioBrand } from '@/lib/brand-studio/brand'
import { videoPoster } from '@/lib/marketing/video-packages'
import { BrochurePreview, DesignPreview } from './DesignPreview'
import { canShareFiles, copyText, fetchAssetFile, saveFile } from './files'
import { HELP } from './help'

type Busy = 'png' | 'pdf' | 'print' | 'share' | 'endcard' | null

/**
 * One piece of the marketing kit, big: download it, share it from a phone,
 * and copy a caption with the contractor's details. Downloads carry the
 * published brand, so while the brand has unpublished changes they wait
 * for Publish.
 */
export function AssetDialog({
  asset,
  brand,
  dirty,
  canManage,
  onPublish,
  publishing,
  publishError,
  onClose,
}: {
  asset: StudioAsset | null
  brand: StudioBrand
  /** The brand has changes that aren't published yet. */
  dirty: boolean
  canManage: boolean
  onPublish: () => void
  publishing: boolean
  /** Why the last Publish didn't go through, shown beside the dialog's own Publish button. */
  publishError: string | null
  onClose: () => void
}) {
  return (
    <Modal title={asset?.title ?? ''} open={Boolean(asset)} onClose={onClose} wide>
      {asset && <DialogBody key={asset.id} asset={asset} brand={brand} dirty={dirty} canManage={canManage} onPublish={onPublish} publishing={publishing} publishError={publishError} />}
    </Modal>
  )
}

const SHARE_FAILED = 'Sharing didn’t work here. Download the picture instead, then post it from your phone’s photos.'
const SHARE_FAILED_PDF = 'Sharing didn’t work here. Tap Download PDF instead, then send it from your phone’s Files.'

function DialogBody({
  asset,
  brand,
  dirty,
  canManage,
  onPublish,
  publishing,
  publishError,
}: {
  asset: StudioAsset
  brand: StudioBrand
  dirty: boolean
  canManage: boolean
  onPublish: () => void
  publishing: boolean
  publishError: string | null
}) {
  const [busy, setBusy] = useState<Busy>(null)
  const [error, setError] = useState<string | null>(null)
  const [platform, setPlatform] = useState<Platform>(DEFAULT_PLATFORM[asset.kind])
  const filled = useMemo(() => captionFor(platform, brand, asset.application), [platform, brand, asset.application])
  const [caption, setCaption] = useState<{ platform: Platform; text: string } | null>(null)
  const text = caption && caption.platform === platform ? caption.text : filled
  const [copied, setCopied] = useState<'caption' | 'link' | null>(null)

  // On a phone that shares files, the picture is fetched as the dialog opens, so Share opens the
  // share menu straight from the tap (iOS drops a share that waits on a download).
  const shareType = asset.kind === 'brochure' ? 'application/pdf' : 'image/png'
  const isClient = useIsClient()
  const sharable = useMemo(() => isClient && asset.kind !== 'video' && canShareFiles(shareType), [isClient, asset.kind, shareType])
  // The file is kept with the brand it was made for: after Publish it's fetched again, and until
  // then Share fetches the new one itself rather than hand over the old.
  // When getting it ready fails, tapping Share tries again (a new attempt, so the old error clears).
  const [attempt, setAttempt] = useState(0)
  const preparedKey = `${attempt} ${JSON.stringify(brand)}`
  const [prepared, setPrepared] = useState<{ key: string; file: File | null; error: string | null } | null>(null)
  const current = prepared?.key === preparedKey ? prepared : null
  const ready = current?.file ?? null
  useEffect(() => {
    if (!sharable || dirty || asset.kind === 'video') return
    let live = true
    fetchAssetFile(asset.id, asset.kind === 'brochure')
      .then((file) => live && setPrepared({ key: preparedKey, file, error: null }))
      .catch((err) => live && setPrepared({ key: preparedKey, file: null, error: err instanceof Error ? err.message : asset.kind === 'brochure' ? SHARE_FAILED_PDF : SHARE_FAILED }))
    return () => {
      live = false
    }
  }, [sharable, dirty, asset.id, asset.kind, preparedKey])

  const run = async (kind: Busy, work: () => Promise<void>) => {
    setBusy(kind)
    setError(null)
    try {
      await work()
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return // they closed the share menu
      // A download's errors are the server's plain words; the browser's own share errors aren't.
      setError(kind === 'share' ? (asset.kind === 'brochure' ? SHARE_FAILED_PDF : SHARE_FAILED) : err instanceof Error ? err.message : 'Something went wrong. Try again.')
    } finally {
      setBusy(null)
    }
  }

  const download = (pdf: boolean, id = asset.id) => run(id === END_CARD.id ? 'endcard' : pdf ? 'pdf' : 'png', async () => saveFile(await fetchAssetFile(id, pdf)))

  // The tab opens on the tap (a browser blocks one opened later), says it's on its way, and gets the
  // PDF once it's made. If it can't be made, the tab closes and the reason shows here instead.
  const openToPrint = () => {
    const tab = window.open('', '_blank')
    if (tab) {
      tab.opener = null
      tab.document.title = 'Making your PDF…'
      tab.document.body.style.cssText = 'font: 16px system-ui, sans-serif; padding: 24px; color: #333'
      tab.document.body.textContent = 'Making your brochure with your details on it. This can take up to 20 seconds…'
    }
    void run('print', async () => {
      try {
        const file = await fetchAssetFile(asset.id, true)
        if (!tab || tab.closed) return saveFile(file) // pop-ups blocked: save it instead
        // Kept while the studio is open, so reloading the print tab still shows it.
        tab.location.href = URL.createObjectURL(file)
      } catch (err) {
        tab?.close()
        throw err
      }
    })
  }

  // Only offered once the file is here: the share menu has to open straight from the tap.
  const share = () =>
    run('share', async () => {
      if (!ready) throw new Error('not ready')
      // Most apps drop shared text, so it goes on the clipboard to paste. Started, not waited on: the share
      // menu has to open from the tap itself, and iOS refuses one that comes after an await.
      if (asset.kind !== 'brochure') void copyText(text)
      await navigator.share({ files: [ready], title: `${asset.title} - ${brand.name}`, ...(asset.kind === 'brochure' ? {} : { text }) })
    })

  const copy = async (what: 'caption' | 'link', value: string) => {
    if (await copyText(value)) {
      setCopied(what)
      setTimeout(() => setCopied((c) => (c === what ? null : c)), 2200)
    } else setError('Your browser wouldn’t copy it. Select the words and copy them yourself.')
  }

  const locked = dirty
  const format = 'format' in asset ? FORMATS[asset.format] : null

  return (
    <div className="space-y-5">
      <p className="-mt-2 text-sm text-[var(--p-muted,#9DA3AB)]">
        {asset.description}
        {format && (
          <span className="mt-1 block text-xs">
            {KIND_LABEL[asset.kind].one} · {format.width} × {format.height} · {format.fits}
          </span>
        )}
      </p>

      {/* The piece, big */}
      <div className="rounded-2xl bg-black/25 p-3 ring-1 ring-[var(--p-line,rgba(255,255,255,0.08))] md:p-4">
        {asset.kind === 'video' ? (
          <VideoFrame vimeoId={asset.video.vimeoId} poster={videoPoster(asset.video, 960)} title={`Crazy Seal ${asset.title}`} />
        ) : asset.kind === 'brochure' ? (
          <div className="grid gap-3 sm:grid-cols-2">
            {[asset.stamp.page, asset.stamp.page === 0 ? 1 : 0].map((side) => (
              <figure key={side} className="min-w-0">
                <BrochurePreview brochure={asset} brand={brand} side={side} eager className="rounded-lg shadow-lg" />
                <figcaption className="mt-1.5 text-center text-[11px] text-[var(--p-muted,#9DA3AB)]">{side === asset.stamp.page ? 'The side with your details' : 'The other side'}</figcaption>
              </figure>
            ))}
          </div>
        ) : (
          <div className="mx-auto" style={{ maxWidth: asset.kind === 'story' ? 300 : asset.kind === 'flyer' ? 420 : asset.kind === 'wide' ? 640 : 460 }}>
            <DesignPreview asset={asset} brand={brand} eager className="rounded-lg shadow-2xl" />
          </div>
        )}
      </div>

      {locked && (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl px-4 py-3 text-sm ring-1 ring-[color-mix(in_oklab,var(--p-accent,#F9EA1C)_40%,transparent)] bg-[color-mix(in_oklab,var(--p-accent,#F9EA1C)_10%,transparent)]">
          <AlertCircle className="h-4 w-4 shrink-0 text-[var(--p-accent,#F9EA1C)]" />
          <span className="min-w-0 flex-1">
            {canManage ? 'This shows changes you haven’t published. Publish your brand to download it with them.' : 'Your brand is being changed. Reload the page to download.'}
            <InfoTip label="Unpublished changes" help={HELP.unpublished} size="xs" className="-my-1.5" />
          </span>
          {canManage && (
            <button type="button" onClick={onPublish} disabled={publishing} className={portalButton}>
              {publishing && <Loader2 className="h-4 w-4 animate-spin" />}
              Publish brand
            </button>
          )}
          {publishError && !publishing && (
            <p role="alert" className="flex basis-full items-start gap-2 text-sm text-[#FF9C8F]">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /> {publishError}
            </p>
          )}
        </div>
      )}

      {/* What they can do with it */}
      <div className="flex flex-wrap items-center gap-2">
        {asset.kind === 'video' ? (
          <>
            <a href={asset.video.downloadUrl} target="_blank" rel="noopener noreferrer" className={portalButton}>
              <Download className="h-4 w-4" /> Download video
            </a>
            <Tip label="Download video" help={HELP.video} />
            <button type="button" disabled={locked || busy !== null} onClick={() => download(false, END_CARD.id)} className={portalGhostButton}>
              {busy === 'endcard' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} Download your end card
            </button>
            <Tip label="End card" help={HELP.endCard} />
          </>
        ) : (
          <>
            {sharable && (
              <>
                <button
                  type="button"
                  disabled={locked || busy !== null || (!ready && !current?.error)}
                  onClick={current?.error ? () => setAttempt((n) => n + 1) : share}
                  className={portalButton}
                >
                  {busy === 'share' || (!ready && !locked && !current?.error) ? <Loader2 className="h-4 w-4 animate-spin" /> : <Share2 className="h-4 w-4" />}
                  {!ready && !locked && !current?.error ? 'Getting it ready…' : current?.error ? 'Try Share again' : 'Share'}
                </button>
                <Tip label="Share" help={asset.kind === 'brochure' ? HELP.shareBrochure : HELP.share} />
              </>
            )}
            {asset.kind === 'brochure' ? (
              <>
                <button type="button" disabled={locked || busy !== null} onClick={() => download(true)} className={sharable ? portalGhostButton : portalButton}>
                  {busy === 'pdf' ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />} Download PDF
                </button>
                <Tip label="Download PDF" help={HELP.brochure} />
                {!locked && (
                  <>
                    <button type="button" disabled={busy !== null} onClick={openToPrint} className={portalGhostButton}>
                      {busy === 'print' ? <Loader2 className="h-4 w-4 animate-spin" /> : <ExternalLink className="h-4 w-4" />} Open to print
                    </button>
                    <Tip label="Open to print" help={HELP.openToPrint} />
                  </>
                )}
              </>
            ) : (
              <>
                <button type="button" disabled={locked || busy !== null} onClick={() => download(false)} className={sharable ? portalGhostButton : portalButton}>
                  {busy === 'png' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} Download picture
                </button>
                <Tip label="Download picture" help={HELP.download} />
                {asset.kind === 'flyer' && (
                  <>
                    <button type="button" disabled={locked || busy !== null} onClick={() => download(true)} className={portalGhostButton}>
                      {busy === 'pdf' ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />} Download PDF to print
                    </button>
                    <Tip label="Download PDF to print" help={HELP.downloadPdf} />
                  </>
                )}
              </>
            )}
          </>
        )}
      </div>
      {(busy === 'pdf' || busy === 'print') && <p className="-mt-3 text-xs text-[var(--p-muted,#9DA3AB)]">Making your PDF. This can take up to 20 seconds.</p>}
      {!error && !locked && current?.error && (
        <p role="alert" className="-mt-2 flex items-start gap-2 text-sm text-[#FF9C8F]">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /> {current.error}
        </p>
      )}
      {error && (
        <p role="alert" className="-mt-2 flex items-start gap-2 text-sm text-[#FF9C8F]">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /> {error}
        </p>
      )}

      {asset.kind === 'video' && (
        <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-[var(--p-line,rgba(255,255,255,0.08))] p-3">
          <div className="w-48 shrink-0">
            <DesignPreview asset={END_CARD} brand={brand} eager className="rounded-md" />
          </div>
          <p className="min-w-0 flex-1 text-sm text-[var(--p-muted,#9DA3AB)]">
            Your end card: add it as the last few seconds of the video in any video app, so viewers see who to call.
          </p>
        </div>
      )}

      {/* Caption */}
      {asset.kind !== 'brochure' && (
        <div>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-0.5 text-sm font-bold text-[var(--p-ink,#F5F1EC)]">
              Caption to post with it
              <InfoTip label="Caption" help={HELP.caption} size="xs" className="-my-1.5" />
            </span>
            <label className="flex items-center gap-2 text-xs text-[var(--p-muted,#9DA3AB)]">
              For
              <select
                value={platform}
                onChange={(e) => setPlatform(e.target.value as Platform)}
                className={twMerge(portalInput, 'w-auto py-1.5 pr-8')}
                aria-label="Where you’re posting"
              >
                {platformsFor(asset.kind).map((p) => (
                  <option key={p.key} value={p.key} style={OPTION_STYLE}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <textarea
            value={text}
            onChange={(e) => setCaption({ platform, text: e.target.value })}
            rows={7}
            className={twMerge(portalInput, 'resize-y leading-relaxed')}
            aria-label="Caption"
          />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => copy('caption', text)} className={portalGhostButton}>
              {copied === 'caption' ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />} {copied === 'caption' ? 'Copied' : 'Copy caption'}
            </button>
            {caption && caption.platform === platform && caption.text !== filled && (
              <button type="button" onClick={() => setCaption(null)} className="text-xs font-semibold text-[var(--p-muted,#9DA3AB)] hover:text-[var(--p-ink,#fff)]">
                Start over
              </button>
            )}
          </div>
        </div>
      )}

      <SharePage brand={brand} copied={copied === 'link'} onCopy={(url) => copy('link', url)} />
    </div>
  )
}

function Tip({ label, help }: { label: string; help: Help }) {
  return <InfoTip label={label} help={help} size="xs" className="-ml-1" />
}

/** Links that post their page itself (not the picture) to Facebook, LinkedIn, X or an email. */
function SharePage({ brand, copied, onCopy }: { brand: StudioBrand; copied: boolean; onCopy: (url: string) => void }) {
  if (!brand.pageUrl) {
    return (
      <p className="rounded-2xl border border-dashed border-[var(--p-line,rgba(255,255,255,0.1))] px-4 py-3 text-xs text-[var(--p-muted,#9DA3AB)]">
        Once Crazy Seal turns on your page, you can share a link to it here too. Until then, download the picture and post it from Facebook or Instagram.
      </p>
    )
  }
  const url = brand.pageUrl
  const text = `${brand.name}: certified Crazy Seal installer. Ask us for a quote.`
  const links = [
    { label: 'Facebook', href: `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}` },
    { label: 'LinkedIn', href: `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(url)}` },
    { label: 'X', href: `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}` },
  ]
  const linkCls = 'inline-flex items-center gap-1.5 rounded-full border border-[var(--p-line,rgba(255,255,255,0.12))] px-3 py-1.5 text-xs font-semibold text-[var(--p-ink,#F5F1EC)] transition hover:border-[var(--p-primary,#6DC015)]'
  return (
    <div className="rounded-2xl border border-[var(--p-line,rgba(255,255,255,0.08))] p-4">
      <p className="flex items-center gap-0.5 text-sm font-bold text-[var(--p-ink,#F5F1EC)]">
        Share your page
        <InfoTip label="Share your page" help={HELP.sharePage} size="xs" className="-my-1.5" />
      </p>
      <p className="mt-0.5 truncate font-mono text-xs text-[var(--p-muted,#9DA3AB)]">{brand.pageLabel}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {links.map((l) => (
          <a key={l.label} href={l.href} target="_blank" rel="noopener noreferrer" className={linkCls}>
            {l.label} <ExternalLink className="h-3 w-3" />
          </a>
        ))}
        <a href={`mailto:?subject=${encodeURIComponent(`${brand.name}: Crazy Seal roofing`)}&body=${encodeURIComponent(`${text}\n\n${url}`)}`} className={linkCls}>
          <Mail className="h-3 w-3" /> Email
        </a>
        <button type="button" onClick={() => onCopy(url)} className={linkCls}>
          {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />} {copied ? 'Copied' : 'Copy link'}
        </button>
      </div>
    </div>
  )
}
