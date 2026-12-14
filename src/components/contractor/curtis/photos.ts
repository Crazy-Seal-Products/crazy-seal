'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { attachmentProblem, type AttachmentKind } from '@/lib/support/attachment-types'
import { MAX_ATTACHMENTS } from '@/lib/support/staff-types'
import { uploadAttachment, UploadRefused } from '@/components/curtis/upload'

/**
 * Photos (and short videos) a contractor adds under Crazy Curtis's message
 * box, for a request to the Crazy Seal team. Each starts uploading as soon as
 * it's picked (/api/portal/curtis/uploads, then straight to storage); a request
 * sends the handles of the ones that finished. A phone's HEIC photo is turned
 * into a JPEG first where the browser can read it (Safari can), and a very
 * large photo is made smaller, so it fits.
 */

export interface Photo {
  id: string
  kind: AttachmentKind
  name: string
  previewUrl: string
  status: 'uploading' | 'done' | 'error'
  progress: number
  handle?: string
  error?: string
}

const ENDPOINT = '/api/portal/curtis/uploads/'
/** The longest side a photo is sent at: plenty to see a roof's damage, and well under the size limit. */
const MAX_SIDE = 3200

let counter = 0

const isHeic = (f: File) => /image\/hei[cf]/i.test(f.type) || /\.(heic|heif)$/i.test(f.name)

/** A JPEG of the picture, at most MAX_SIDE on its longest side, or null when the browser can't read it. */
async function asJpeg(file: File): Promise<File | null> {
  try {
    const bitmap = await createImageBitmap(file)
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bitmap.width * scale)
    canvas.height = Math.round(bitmap.height * scale)
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close()
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.88))
    return blob ? new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' }) : null
  } catch {
    return null
  }
}

/** The file as it will be sent, or why it can't be. */
async function prepare(file: File): Promise<{ file: File; kind: AttachmentKind } | { error: string }> {
  if (file.type.startsWith('video/') || /\.(mp4|m4v|mov|webm|qt)$/i.test(file.name)) {
    const problem = attachmentProblem({ kind: 'video', mime: file.type, bytes: file.size, fileName: file.name })
    return problem ? { error: problem } : { file, kind: 'video' }
  }
  let photo: File | null = file
  // HEIC (an iPhone's own format), or a photo too big to send as it is: a JPEG instead.
  if (isHeic(file) || file.size > 8 * 1024 * 1024) photo = await asJpeg(file)
  if (!photo) return { error: 'This photo can’t be sent from this browser. Pick a JPG or PNG, or send it from your phone.' }
  const problem = attachmentProblem({ kind: 'screenshot', mime: photo.type, bytes: photo.size, fileName: photo.name })
  return problem ? { error: problem.replace(/screenshot/gi, 'photo') } : { file: photo, kind: 'screenshot' }
}

export function usePhotos() {
  const [items, setItems] = useState<Photo[]>([])
  // Handles taken out after a request card showed up: the card's Send leaves them off.
  const [removed, setRemoved] = useState<string[]>([])
  const files = useRef(new Map<string, { file: File; kind: AttachmentKind; abort: AbortController }>())

  useEffect(() => {
    const map = files.current
    return () => {
      for (const f of map.values()) f.abort.abort()
    }
  }, [])

  const patch = useCallback((id: string, p: Partial<Photo>) => setItems((prev) => prev.map((i) => (i.id === id ? { ...i, ...p } : i))), [])

  const start = useCallback(
    (id: string) => {
      const entry = files.current.get(id)
      if (!entry) return
      patch(id, { status: 'uploading', progress: 0, error: undefined })
      uploadAttachment(entry.file, { kind: entry.kind, source: 'file', fileName: entry.file.name, endpoint: ENDPOINT, pagePath: window.location.pathname }, (progress) => patch(id, { progress }), entry.abort.signal)
        .then((done) => patch(id, { status: 'done', progress: 100, handle: done.handle }))
        .catch((err) => {
          if (err instanceof DOMException && err.name === 'AbortError') return
          patch(id, { status: 'error', error: err instanceof UploadRefused ? err.message : 'It didn’t upload. Check your connection and try again.' })
        })
    },
    [patch],
  )

  const add = useCallback(
    async (list: FileList | File[]) => {
      const picked = Array.from(list)
      const room = Math.max(0, MAX_ATTACHMENTS - items.length)
      for (const original of picked.slice(0, room)) {
        const id = `ph${Date.now()}-${++counter}`
        const prepared = await prepare(original)
        const previewSource = 'file' in prepared ? prepared.file : original
        const previewUrl = URL.createObjectURL(previewSource)
        const kind: AttachmentKind = 'kind' in prepared ? prepared.kind : original.type.startsWith('video/') ? 'video' : 'screenshot'
        setItems((prev) => [...prev, { id, kind, name: original.name, previewUrl, status: 'error' in prepared ? 'error' : 'uploading', progress: 0, error: 'error' in prepared ? prepared.error : undefined }])
        if ('file' in prepared) {
          files.current.set(id, { file: prepared.file, kind: prepared.kind, abort: new AbortController() })
          start(id)
        }
      }
      return picked.length > room ? `Up to ${MAX_ATTACHMENTS} photos at a time.` : null
    },
    [items.length, start],
  )

  const remove = useCallback((id: string) => {
    setItems((prev) => {
      const item = prev.find((i) => i.id === id)
      if (item?.handle) setRemoved((r) => [...r, item.handle!])
      if (item) URL.revokeObjectURL(item.previewUrl)
      return prev.filter((i) => i.id !== id)
    })
    files.current.get(id)?.abort.abort()
    files.current.delete(id)
  }, [])

  /** After a request went with these handles: off the list (they're on the request now). */
  const clearSent = useCallback((handles: string[]) => {
    const sent = new Set(handles)
    setItems((prev) => {
      for (const i of prev) if (i.handle && sent.has(i.handle)) URL.revokeObjectURL(i.previewUrl)
      return prev.filter((i) => !(i.handle && sent.has(i.handle)))
    })
  }, [])

  const retry = useCallback((id: string) => start(id), [start])

  return {
    items,
    handles: items.filter((i) => i.status === 'done' && i.handle).map((i) => i.handle!),
    removed,
    uploading: items.some((i) => i.status === 'uploading'),
    failed: items.some((i) => i.status === 'error'),
    full: items.length >= MAX_ATTACHMENTS,
    add,
    remove,
    retry,
    clearSent,
  }
}

export type Photos = ReturnType<typeof usePhotos>
