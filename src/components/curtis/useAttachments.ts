'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { attachmentProblem, durationLabel, type AttachmentKind, type AttachmentSource } from '@/lib/support/attachment-types'
import { MAX_ATTACHMENTS } from '@/lib/support/staff-types'
import { uploadAttachment, UploadRefused } from './upload'

/**
 * The screenshots and videos waiting to go on a ticket. Each starts
 * uploading as soon as it's added; the ticket (from the form or from Curtis)
 * sends the handles of the ones that finished.
 */

export interface AttachmentItem {
  id: string
  kind: AttachmentKind
  source: AttachmentSource
  name: string
  previewUrl: string
  bytes: number
  durationMs: number | null
  pagePath: string
  status: 'uploading' | 'done' | 'error'
  progress: number
  handle?: string
  error?: string
}

interface Entry {
  blob: Blob
  fileName: string
  abort: AbortController
}

let counter = 0

export function nameFor(kind: AttachmentKind, source: AttachmentSource, durationMs: number | null, pageLabel?: string): string {
  if (kind === 'screenshot') return pageLabel ? `Screenshot: ${pageLabel}` : 'Screenshot'
  const what = source === 'screen' ? 'Screen recording' : source === 'camera' ? 'Camera video' : 'Video'
  return durationMs ? `${what} · ${durationLabel(durationMs)}` : what
}

export function useAttachments() {
  const [items, setItems] = useState<AttachmentItem[]>([])
  // Uploads the person took out of the tray: a ticket card proposed earlier may still list them,
  // and Confirm sends these so the server leaves them off (see file_ticket's mergeEdits). Kept for
  // the page's life, filing included (another card may still be waiting); each upload's handle is
  // its own, so an old entry can never hide a new picture.
  const [removed, setRemoved] = useState<string[]>([])
  const entries = useRef(new Map<string, Entry>())

  useEffect(() => {
    const map = entries.current
    return () => {
      for (const e of map.values()) e.abort.abort()
    }
  }, [])

  const patch = useCallback((id: string, p: Partial<AttachmentItem>) => setItems((prev) => prev.map((i) => (i.id === id ? { ...i, ...p } : i))), [])

  const start = useCallback(
    (item: AttachmentItem) => {
      const entry = entries.current.get(item.id)
      if (!entry) return
      patch(item.id, { status: 'uploading', progress: 0, error: undefined })
      uploadAttachment(
        entry.blob,
        { kind: item.kind, source: item.source, durationMs: item.durationMs, fileName: entry.fileName, pagePath: item.pagePath },
        (progress) => patch(item.id, { progress }),
        entry.abort.signal,
      )
        .then((done) => patch(item.id, { status: 'done', progress: 100, handle: done.handle }))
        .catch((err) => {
          if (err instanceof DOMException && err.name === 'AbortError') return
          patch(item.id, {
            status: 'error',
            error: err instanceof UploadRefused ? err.message : 'It didn’t upload. Check your connection and try again.',
          })
        })
    },
    [patch],
  )

  /** Adds a file and starts its upload. Returns why it can't be added, or null. */
  const add = useCallback(
    (blob: Blob, meta: { kind: AttachmentKind; source: AttachmentSource; durationMs?: number | null; fileName?: string; pageLabel?: string }): string | null => {
      if (items.length >= MAX_ATTACHMENTS) return `A ticket takes up to ${MAX_ATTACHMENTS} pictures and videos.`
      const problem = attachmentProblem({ kind: meta.kind, mime: blob.type, bytes: blob.size, durationMs: meta.durationMs, fileName: meta.fileName })
      if (problem) return problem
      const id = `att-${Date.now()}-${++counter}`
      const item: AttachmentItem = {
        id,
        kind: meta.kind,
        source: meta.source,
        name: nameFor(meta.kind, meta.source, meta.durationMs ?? null, meta.pageLabel),
        previewUrl: URL.createObjectURL(blob),
        bytes: blob.size,
        durationMs: meta.durationMs ?? null,
        pagePath: window.location.pathname + window.location.search,
        status: 'uploading',
        progress: 0,
      }
      entries.current.set(id, { blob, fileName: meta.fileName ?? '', abort: new AbortController() })
      setItems((prev) => [...prev, item])
      start(item)
      return null
    },
    [items.length, start],
  )

  const retry = useCallback(
    (id: string) => {
      const item = items.find((i) => i.id === id)
      const entry = entries.current.get(id)
      if (!item || !entry) return
      entry.abort = new AbortController()
      start(item)
    },
    [items, start],
  )

  const remove = useCallback(
    (id: string) => {
      const entry = entries.current.get(id)
      entry?.abort.abort()
      entries.current.delete(id)
      const handle = items.find((i) => i.id === id)?.handle
      if (handle) setRemoved((r) => (r.includes(handle) ? r : [...r, handle]))
      setItems((prev) => {
        const gone = prev.find((i) => i.id === id)
        if (gone) URL.revokeObjectURL(gone.previewUrl)
        return prev.filter((i) => i.id !== id)
      })
    },
    [items],
  )

  /** Empties the tray after a ticket took them (the files are in S3 and on the ticket). */
  const clear = useCallback(() => {
    for (const e of entries.current.values()) e.abort.abort()
    entries.current.clear()
    setItems((prev) => {
      for (const i of prev) URL.revokeObjectURL(i.previewUrl)
      return []
    })
  }, [])

  /** Takes what a ticket just took off the tray (those files are on it); anything added while it was sending stays. */
  const clearFiled = useCallback(
    (filed: string[]) => {
      const gone = new Set(filed)
      for (const i of items) {
        if (i.handle && gone.has(i.handle)) {
          URL.revokeObjectURL(i.previewUrl)
          entries.current.delete(i.id)
        }
      }
      setItems((prev) => prev.filter((i) => !(i.handle && gone.has(i.handle))))
    },
    [items],
  )

  const handles = items.filter((i) => i.status === 'done' && i.handle).map((i) => i.handle!)
  const uploading = items.some((i) => i.status === 'uploading')
  const failed = items.some((i) => i.status === 'error')

  return { items, add, retry, remove, clear, clearFiled, handles, removed, uploading, failed }
}

export type Attachments = ReturnType<typeof useAttachments>
