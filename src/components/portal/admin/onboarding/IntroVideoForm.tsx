'use client'

import { useRef, useState, useTransition } from 'react'
import { Loader2, Upload } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { saveIntroVideo } from '@/lib/portal/admin/onboarding-actions'
import { INTRO_VIDEO_TITLE, introDuration, introVideoFile, type IntroVideo } from '@/lib/onboarding/content-shared'
import type { ActionResult } from '../controls'
import { HelpLabel } from '../ui'
import { BUTTON, inputCls, labelCls } from '../styles'

/**
 * The contractor portal's welcome video (Contractors > Training): upload a
 * video file (or paste a video file's link), then Save. Only a file: the
 * portal counts how much of it each person played, and a quarter of it
 * opens their portal (the welcome page). It shows there, at the start of getting
 * started and on the portal's Training page at once; until there's one,
 * contractors see "Intro video coming soon" and no welcome page.
 */
export function IntroVideoForm({ initial, available }: { initial: IntroVideo | null; available: boolean }) {
  const [url, setUrl] = useState(initial?.url ?? '')
  const [title, setTitle] = useState(initial?.title ?? INTRO_VIDEO_TITLE)
  const [poster, setPoster] = useState(initial?.poster ?? '')
  const [result, setResult] = useState<ActionResult | null>(null)
  const [pending, start] = useTransition()
  const [upload, setUpload] = useState<{ name: string; pct: number } | null>(null)
  const file = useRef<HTMLInputElement>(null)
  const source = introVideoFile(url)
  // The file's length, read here (the browser loads only its header): the server checks a quarter of it was played.
  const [length, setLength] = useState<{ url: string; seconds: number | null } | null>(initial ? { url: initial.url, seconds: initial.duration } : null)
  const seconds = length?.url === url ? length.seconds : null
  const dirty = url !== (initial?.url ?? '') || title !== (initial?.title ?? INTRO_VIDEO_TITLE) || poster !== (initial?.poster ?? '') || (Boolean(source) && seconds !== (initial?.duration ?? null))

  async function uploadFile(f: File) {
    setResult(null)
    setUpload({ name: f.name, pct: 0 })
    try {
      const res = await fetch('/api/admin/training/intro-video/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contentType: f.type, bytes: f.size }),
      })
      const data = (await res.json().catch(() => null)) as { uploadUrl?: string; url?: string; error?: string } | null
      if (!res.ok || !data?.uploadUrl || !data.url) throw new Error(data?.error || 'Could not start the upload.')
      // XMLHttpRequest for the progress bar: a big video takes a while.
      await new Promise<void>((resolve, reject) => {
        const xhr = new XMLHttpRequest()
        xhr.open('PUT', data.uploadUrl!)
        xhr.setRequestHeader('Content-Type', f.type)
        xhr.upload.onprogress = (e) => e.lengthComputable && setUpload({ name: f.name, pct: Math.round((e.loaded / e.total) * 100) })
        xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error('The upload didn’t finish. Try again.')))
        xhr.onerror = () => reject(new Error('The upload didn’t finish. Check your connection and try again.'))
        xhr.send(f)
      })
      setUrl(data.url)
      setResult({ ok: true, message: 'Uploaded. Press Save to show it to contractors.' })
    } catch (err) {
      setResult({ ok: false, error: err instanceof Error ? err.message : 'The upload didn’t finish. Try again.' })
    } finally {
      setUpload(null)
      if (file.current) file.current.value = ''
    }
  }

  if (!available) {
    return <p className="p-3 text-[12.5px] text-adm-muted">The welcome video can be added after a database update (migration 065). Ask a developer. Until then contractors see “Intro video coming soon”.</p>
  }

  return (
    <form
      className="grid gap-2.5 p-3"
      onSubmit={(e) => {
        e.preventDefault()
        setResult(null)
        start(async () => setResult(await saveIntroVideo({ url, title, poster, duration: seconds })))
      }}
    >
      <label className={labelCls}>
        <HelpLabel help="Upload the video file below, and its link fills in here (or paste a link that ends in .mp4 or .webm). YouTube and Vimeo links can’t be used: the portal has to see how much of it each person watched. Everyone on a contractor’s team watches at least a quarter of it once, on a welcome page, before their portal opens. Leave it empty and save to go back to “coming soon” (and no welcome page).">
          Video file link
        </HelpLabel>
        <input className={inputCls} value={url} onChange={(e) => {
          setUrl(e.target.value)
          setResult(null)
        }} placeholder="https://….mp4" maxLength={600} />
      </label>
      {url && !source && <p className="text-[11.5px] text-adm-red">That isn’t a video file’s link. Upload the video below (an MP4).</p>}
      {source && (
        <p className="text-[11.5px] text-adm-muted">
          {seconds
            ? `A video file, ${Math.floor(seconds / 60)} min ${Math.round(seconds % 60)} s long. Contractors watch at least a quarter of it.`
            : length?.url === url
              ? 'Its length couldn’t be read, so it can’t be saved: contractors would never reach the quarter they must watch. Export it as an MP4 (H.264) and upload it again.'
              : 'A video file. Reading its length…'}
          {/* Reads only the file's header, for its length. */}
          {length?.url !== url && (
            <video
              key={url}
              src={source}
              preload="metadata"
              muted
              className="hidden"
              onLoadedMetadata={(e) => setLength({ url, seconds: introDuration(e.currentTarget.duration) })}
              onError={() => setLength({ url, seconds: null })}
            />
          )}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <label className={twMerge(BUTTON.default, 'relative cursor-pointer', upload && 'pointer-events-none opacity-60')}>
          {upload ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
          {upload ? `Uploading ${upload.pct}%` : 'Upload a video file'}
          <input
            ref={file}
            type="file"
            accept="video/mp4,video/webm,video/x-m4v"
            className="absolute inset-0 cursor-pointer opacity-0"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void uploadFile(f)
            }}
            disabled={Boolean(upload)}
            aria-label="Upload a video file"
          />
        </label>
        <span className="text-[11px] text-adm-faint">An MP4 (H.264) plays on every phone. Up to 2 GB.</span>
      </div>
      <label className={labelCls}>
        <HelpLabel help={`The name contractors see above the video. Leave it empty for “${INTRO_VIDEO_TITLE}”.`}>Title</HelpLabel>
        <input className={inputCls} value={title} onChange={(e) => {
          setTitle(e.target.value)
          setResult(null)
        }} maxLength={120} />
      </label>
      <label className={labelCls}>
        <HelpLabel help="Optional: a link to a picture that shows before the video plays. Without one, contractors see a plain blue box with a play button.">Picture before it plays</HelpLabel>
        <input className={inputCls} value={poster} onChange={(e) => {
          setPoster(e.target.value)
          setResult(null)
        }} placeholder="https://…" maxLength={600} />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" disabled={pending || Boolean(upload) || !dirty || Boolean(url && (!source || !seconds))} className={BUTTON.gold}>
          {pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          Save
        </button>
        {result && <span className={twMerge('text-[11.5px]', result.ok ? 'text-adm-green' : 'text-adm-red')}>{result.ok ? result.message : result.error}</span>}
      </div>
    </form>
  )
}
