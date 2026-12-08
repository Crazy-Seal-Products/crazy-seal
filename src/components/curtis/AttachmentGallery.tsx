import React from 'react'
import { Download, ImageIcon, Video } from 'lucide-react'
import type { Attachment } from '@/lib/support/attachments'
import { durationLabel, sizeLabel } from '@/lib/support/attachment-types'
import { dateTime } from '@/lib/portal/admin/format'

/**
 * A ticket's screenshots and videos. Pictures open full size in a new tab;
 * videos play in the page (playsInline keeps an iPhone from going full
 * screen), with a download link for a browser that can't play the format
 * (an older iPhone and a WebM recording from Firefox or Chrome).
 */
export function AttachmentGallery({ attachments }: { attachments: Attachment[] }) {
  return (
    <ul className="grid gap-2 p-3 sm:grid-cols-2">
      {attachments.map((a) => (
        <li key={a.id} className="min-w-0 overflow-hidden rounded-lg border border-adm-line bg-adm-ink/[0.03]">
          {a.kind === 'screenshot' ? (
            <a href={a.url} target="_blank" rel="noopener noreferrer" className="block bg-adm-ink/5" title="Open full size">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={a.url} alt={`Screenshot${a.pagePath ? ` of ${a.pagePath}` : ''}`} loading="lazy" className="max-h-72 w-full object-contain object-top" />
            </a>
          ) : (
            // No type given: Chrome refuses a "video/quicktime" source it could play, so the browser sniffs the file instead.
            <video src={a.url} controls playsInline preload="metadata" className="max-h-72 w-full bg-black">
              Your browser can’t play this video. Use Download below.
            </video>
          )}
          <div className="flex items-center gap-2 px-2.5 py-1.5 text-[11.5px] text-adm-muted">
            {a.kind === 'screenshot' ? <ImageIcon className="h-3.5 w-3.5 shrink-0" /> : <Video className="h-3.5 w-3.5 shrink-0" />}
            <span className="min-w-0 flex-1 truncate">
              {a.kind === 'screenshot' ? 'Screenshot' : a.source === 'screen' ? 'Screen recording' : a.source === 'camera' ? 'Camera video' : 'Video'}
              {a.durationMs ? ` · ${durationLabel(a.durationMs)}` : ''} · {sizeLabel(a.bytes)} · {dateTime(a.createdAt)}
            </span>
            <a href={a.url} download target="_blank" rel="noopener noreferrer" className="inline-flex shrink-0 items-center gap-1 font-medium text-adm-blue-bright hover:underline">
              <Download className="h-3.5 w-3.5" /> Download
            </a>
          </div>
        </li>
      ))}
    </ul>
  )
}
