'use client'

import React, { useRef, useState } from 'react'
import { Upload, X } from 'lucide-react'
import { UploadHumanCheck, type UploadHumanCheckHandle } from '@/components/forms/UploadHumanCheck'
import { photoCountProblem, photoProblem, MAX_FORM_PHOTOS } from '@/lib/storage/photo-types'
import { startUpload } from '@/lib/storage/photo-upload-client'

// The forms import the upload functions from here, where they have always lived.
export { PHOTOS_FAILED, startUpload, uploadPhotos, uploadPhotosOrExplain } from '@/lib/storage/photo-upload-client'

interface PhotoUploadFieldProps {
  label: React.ReactNode
  hint?: string
  files: File[]
  onChange: (files: File[]) => void
  inputLabel?: string
  /** When set, photos start uploading to this folder as soon as they are picked. */
  folder?: string
}

export function PhotoUploadField({ label, hint, files, onChange, inputLabel, folder }: PhotoUploadFieldProps) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  // Files that were picked but can't be taken, with why, so they don't just vanish.
  const [refused, setRefused] = useState<string[]>([])

  // The human check a signed-out visitor's uploads need shows under this box (UploadHumanCheck).
  const humanCheck = useRef<UploadHumanCheckHandle>(null)

  function addFiles(incoming: FileList | File[]) {
    const picked = Array.from(incoming)
    const problems = picked.map((file) => photoProblem(file.name, file.type, file.size))
    const fine = picked.filter((_, i) => !problems[i])
    // Never more than the form takes: the rest are refused here, with the reason, rather than
    // uploaded and then left out of the record.
    const room = Math.max(MAX_FORM_PHOTOS - files.length, 0)
    const images = fine.slice(0, room)
    const tooMany = photoCountProblem(files.length, fine.length)
    setRefused([...new Set([...problems.filter((p): p is string => Boolean(p)), ...(tooMany ? [tooMany] : [])])])
    if (!images.length) return
    humanCheck.current?.prefer()
    if (folder) images.forEach((file) => startUpload(file, folder).catch(() => {}))
    onChange([...files, ...images])
  }

  return (
    <div>
      <label className="mb-1 block text-xs font-semibold text-gray-700">{label}</label>
      <div
        onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => { e.preventDefault(); setDragging(false); if (e.dataTransfer.files) addFiles(e.dataTransfer.files) }}
        className={`
          group @container relative w-full cursor-pointer rounded-lg border border-dashed transition-all duration-300
          ${dragging
            ? 'border-accent bg-accent/[0.06] ring-4 ring-accent/15'
            : 'border-primary/15 bg-gradient-to-b from-slate-50/80 to-white hover:border-accent/60 hover:bg-accent/[0.03]'
          }
        `}
      >
        {/*
          Overlay the native file input instead of display:none + .click().
          iOS Safari often ignores programmatic clicks on hidden file inputs,
          so tapping "browse" did nothing on iPhone.
        */}
        <input
          ref={fileRef}
          type="file"
          accept="image/*,image/heic,image/heif,.heic,.heif"
          multiple
          onChange={(e) => {
            if (e.target.files) addFiles(e.target.files)
            if (fileRef.current) fileRef.current.value = ''
          }}
          className="absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0"
          aria-label={inputLabel || 'Upload photos'}
        />
        <div className="pointer-events-none flex items-center gap-3 px-3 py-2">
          <span
            className={`grid h-8 w-8 flex-shrink-0 place-items-center rounded-lg shadow-sm ring-1 transition-all duration-300 ${
              dragging
                ? 'scale-110 bg-accent text-white ring-accent shadow-glow-accent'
                : 'bg-white text-primary/60 ring-primary/10 group-hover:-translate-y-0.5 group-hover:text-accent'
            }`}
          >
            <Upload className="h-4 w-4" />
          </span>
          {/* In a narrow box (two side by side) the hint goes under the words instead of squeezing them. */}
          <div className="flex min-w-0 flex-1 flex-col @md:flex-row @md:items-center @md:gap-3">
            <p className="min-w-0 text-left text-xs text-gray-600 @md:flex-1 sm:text-sm">
              Drag and drop photos here, or <span className="font-semibold text-accent-dark underline decoration-accent/40 underline-offset-2">browse</span>
            </p>
            <p className="hidden truncate text-[11px] text-gray-400 sm:block @md:max-w-[45%]" title={hint}>{hint || 'JPG, PNG, or HEIC'}</p>
          </div>
        </div>
      </div>

      {refused.length > 0 && (
        <ul role="alert" className="mt-1.5 space-y-0.5 text-xs text-red-600">
          {refused.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      )}

      <UploadHumanCheck ref={humanCheck} />

      {files.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2">
          {files.map((file, i) => (
            <div
              key={`${file.name}-${file.size}-${i}`}
              className="animate-in zoom-in-95 relative h-12 w-12 overflow-hidden rounded-lg shadow-sm ring-1 ring-primary/10"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={URL.createObjectURL(file)}
                alt={`Photo ${i + 1}`}
                className="w-full h-full object-cover"
              />
              <button
                type="button"
                onClick={() => onChange(files.filter((_, idx) => idx !== i))}
                className="absolute top-0.5 right-0.5 z-20 flex h-5 w-5 items-center justify-center rounded-full bg-primary-dark/70 text-white backdrop-blur-sm transition-colors hover:bg-red-600"
                aria-label={`Remove photo ${i + 1}`}
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
