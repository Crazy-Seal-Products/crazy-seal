'use client'

import React, { useRef, useState } from 'react'
import { AlertCircle, Camera, Check, ImagePlus, Loader2, Monitor, RotateCw, Video, X } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { durationLabel, sizeLabel } from '@/lib/support/attachment-types'
import { MAX_ATTACHMENTS } from '@/lib/support/staff-types'
import { InfoTip } from '@/components/portal/admin/InfoTip'
import { useCurtisTray } from './tray-context'
import { SnapEditor } from './SnapEditor'
import { canBrowserSnap, snapPage, snapWithBrowser, type Snap } from './snap'
import type { Attachments } from './useAttachments'
import { setCapture } from './capture-state'

/**
 * The screenshot and video buttons, and what's been added so far with its
 * upload progress. Used in Crazy Curtis and in the "Just file a ticket" form.
 */
export function AttachmentTray({ attachments, pageLabel, className, dense }: { attachments: Attachments; pageLabel: string; className?: string; dense?: boolean }) {
  const [snap, setSnap] = useState<Snap | null>(null)
  const [snapping, setSnapping] = useState(false)
  // The recorder lives in the admin shell (see tray-context), so a screen recording carries on across pages.
  const { openRecorder, recorderOpen } = useCurtisTray()
  const [error, setError] = useState<string | null>(null)
  const [browserFallback, setBrowserFallback] = useState(false)
  const picture = useRef<HTMLInputElement>(null)
  const full = attachments.items.length >= MAX_ATTACHMENTS

  const takeSnap = async () => {
    setError(null)
    setBrowserFallback(false)
    setSnapping(true)
    try {
      setSnap(await snapPage())
    } catch (err) {
      console.error('[curtis] snap failed', err)
      setError('This page couldn’t be drawn as a picture.')
      setBrowserFallback(canBrowserSnap())
    } finally {
      setSnapping(false)
    }
  }

  // From a click, as browsers require for screen capture.
  const takeBrowserSnap = async () => {
    setError(null)
    setCapture('browser-snap')
    try {
      setSnap(await snapWithBrowser())
      setBrowserFallback(false)
    } catch {
      setError('The browser’s screenshot was cancelled or blocked. You can take a screenshot yourself and use “Add a picture”.')
    } finally {
      setCapture('idle')
    }
  }

  const button = 'inline-flex h-8 items-center gap-1.5 rounded-md border border-adm-line bg-adm-input px-2.5 text-[12px] font-medium text-adm-text transition hover:border-adm-blue-bright/60 hover:text-adm-ink disabled:opacity-50'

  return (
    <div className={twMerge('grid gap-2', className)}>
      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" onClick={takeSnap} disabled={snapping || full} className={button}>
          {snapping ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Camera className="h-3.5 w-3.5" />}
          {snapping ? 'Snapping…' : 'Snap this page'}
        </button>
        <button
          type="button"
          // Where it was asked for: from the Support page's form, a video finished on another page opens Curtis's form to show it.
          onClick={(e) => openRecorder(e.currentTarget.closest('[data-curtis-ui]') ? 'panel' : 'page')}
          disabled={full || recorderOpen}
          className={button}
        >
          <Video className="h-3.5 w-3.5" /> Record a video
        </button>
        <button type="button" onClick={() => picture.current?.click()} disabled={full} className={button}>
          <ImagePlus className="h-3.5 w-3.5" /> {dense ? 'Picture' : 'Add a picture'}
        </button>
        <InfoTip
          label="Pictures and videos"
          size="xs"
          help={{
            what: 'Show the developers what you saw. Pictures and videos go on the ticket.',
            points: [
              '“Snap this page” takes a picture of the page you’re on. You can draw on it before you attach it.',
              '“Record a video” records your screen (on a computer) or uses your camera (on a phone or tablet). Up to 3 minutes.',
              '“Add a picture” attaches a screenshot you already took, like one from your phone.',
              `Up to ${MAX_ATTACHMENTS} per ticket. They upload while you type.`,
            ],
          }}
        />
        <input
          ref={picture}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (!f) return
            setError(attachments.add(f, { kind: 'screenshot', source: 'file', fileName: f.name }))
          }}
        />
      </div>

      {error && (
        <div className="flex flex-wrap items-center gap-2 rounded-md bg-red-500/10 px-3 py-2 text-[12px] text-adm-red">
          <span className="min-w-0 flex-1">{error}</span>
          {browserFallback && (
            <button type="button" onClick={takeBrowserSnap} className="inline-flex items-center gap-1 font-semibold underline-offset-2 hover:underline">
              <Monitor className="h-3.5 w-3.5" /> Use the browser’s screenshot
            </button>
          )}
        </div>
      )}

      {attachments.items.length > 0 && (
        <ul className="grid gap-1.5">
          {attachments.items.map((a) => (
            <li key={a.id} className="flex items-center gap-2 rounded-lg border border-adm-line bg-adm-input/60 p-1.5">
              <span className="relative grid h-10 w-12 shrink-0 place-items-center overflow-hidden rounded-md bg-adm-ink/10">
                {a.kind === 'screenshot' ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={a.previewUrl} alt="" className="h-full w-full object-cover object-top" />
                ) : (
                  <Video className="h-4 w-4 text-adm-muted" />
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12.5px] font-medium text-adm-ink">{a.name}</span>
                {a.status === 'uploading' ? (
                  <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-adm-ink/10" role="progressbar" aria-valuenow={a.progress} aria-valuemin={0} aria-valuemax={100} aria-label={`Uploading ${a.name}`}>
                    <span className="block h-full rounded-full bg-adm-blue-bright transition-[width]" style={{ width: `${Math.max(4, a.progress)}%` }} />
                  </span>
                ) : a.status === 'error' ? (
                  <span className="block truncate text-[11.5px] text-adm-red">{a.error}</span>
                ) : (
                  <span className="block text-[11.5px] text-adm-muted">
                    {sizeLabel(a.bytes)}
                    {a.durationMs ? ` · ${durationLabel(a.durationMs)}` : ''} · uploaded
                  </span>
                )}
              </span>
              {a.status === 'uploading' && <span className="w-9 text-right text-[11px] tabular-nums text-adm-muted">{a.progress}%</span>}
              {a.status === 'done' && <Check className="h-4 w-4 shrink-0 text-adm-green" aria-label="Uploaded" />}
              {a.status === 'error' && (
                <>
                  <AlertCircle className="h-4 w-4 shrink-0 text-adm-red" aria-hidden="true" />
                  <button type="button" onClick={() => attachments.retry(a.id)} className="grid h-7 w-7 place-items-center rounded-md text-adm-muted hover:bg-adm-ink/[0.06] hover:text-adm-ink" aria-label={`Try ${a.name} again`} title="Try again">
                    <RotateCw className="h-3.5 w-3.5" />
                  </button>
                </>
              )}
              <button type="button" onClick={() => attachments.remove(a.id)} className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-adm-muted hover:bg-adm-ink/[0.06] hover:text-adm-ink" aria-label={`Remove ${a.name}`} title="Remove">
                <X className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}

      {snap && (
        <SnapEditor
          snap={snap}
          onClose={() => setSnap(null)}
          onAttach={(blob) => {
            const problem = attachments.add(blob, { kind: 'screenshot', source: 'page', pageLabel })
            if (problem) setError(problem)
            setSnap(null)
          }}
        />
      )}
    </div>
  )
}
