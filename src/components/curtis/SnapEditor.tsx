'use client'

import React, { useEffect, useRef, useState } from 'react'
import { Camera, Eraser, Loader2, Monitor, PenLine, Undo2 } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { MAX_SCREENSHOT_BYTES } from '@/lib/support/staff-types'
import { Modal } from '@/components/portal/admin/modal'
import { BUTTON } from '@/components/portal/admin/styles'
import { InfoTip } from '@/components/portal/admin/InfoTip'
import { setCapture, useCapture } from './capture-state'
import { canBrowserSnap, flatten, snapWithBrowser, type Snap } from './snap'

/**
 * The snapped page, before it's attached: look it over, circle or underline
 * the problem with the pen, then attach it. "Use the browser's screenshot"
 * takes the picture the other way (desktop) when this one didn't come out
 * right.
 */

type Point = { x: number; y: number }
const PEN = '#e5383b'

export function SnapEditor({ snap, onAttach, onClose }: { snap: Snap; onAttach: (blob: Blob) => void; onClose: () => void }) {
  const [current, setCurrent] = useState(snap)
  const [src, setSrc] = useState(() => URL.createObjectURL(snap.blob))
  const [drawing, setDrawing] = useState(false)
  const [strokes, setStrokes] = useState<Point[][]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const img = useRef<HTMLImageElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const live = useRef<Point[] | null>(null)

  useEffect(() => () => URL.revokeObjectURL(src), [src])

  // Redraw every stroke whenever they change (undo, clear, a new one).
  useEffect(() => {
    const c = canvas.current
    if (!c) return
    const ctx = c.getContext('2d')!
    ctx.clearRect(0, 0, c.width, c.height)
    ctx.strokeStyle = PEN
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.lineWidth = Math.max(4, c.width / 220)
    for (const s of strokes) {
      ctx.beginPath()
      s.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)))
      ctx.stroke()
    }
  }, [strokes, current])

  const point = (e: React.PointerEvent<HTMLCanvasElement>): Point => {
    const c = e.currentTarget
    const r = c.getBoundingClientRect()
    return { x: ((e.clientX - r.left) / r.width) * c.width, y: ((e.clientY - r.top) / r.height) * c.height }
  }

  const capture = useCapture()

  // Called straight from the click (browsers require it); this editor and the Curtis panel hide meanwhile.
  const replace = async () => {
    setError(null)
    setBusy(true)
    setCapture('browser-snap')
    try {
      const next = await snapWithBrowser()
      URL.revokeObjectURL(src)
      setSrc(URL.createObjectURL(next.blob))
      setCurrent(next)
      setStrokes([])
    } catch {
      setError('The browser’s screenshot was cancelled or blocked. The picture above is still here.')
    } finally {
      setCapture('idle')
      setBusy(false)
    }
  }

  const attach = async () => {
    if (!img.current) return
    setBusy(true)
    setError(null)
    try {
      onAttach(strokes.length ? await flatten(img.current, canvas.current, MAX_SCREENSHOT_BYTES) : current.blob)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The picture couldn’t be attached.')
      setBusy(false)
    }
  }

  if (capture === 'browser-snap') return null

  return (
    <Modal title="Snap this page" icon={<Camera className="h-4 w-4 text-adm-gold" />} onClose={onClose} className="max-w-3xl">
      <div className="grid gap-3 p-3 sm:p-4" data-curtis-ui="">
        <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-adm-muted">
          <span className="min-w-0 flex-1">
            {current.how === 'page' ? 'This is the page, drawn from the top.' : 'This is what your screen showed.'} Use the pen to circle what’s wrong.
            {current.cutOff && ' The page is very long, so the bottom was cut off.'}
          </span>
          <InfoTip
            label="Snap this page"
            help={{
              what: 'A picture of the page you were on, for the developers.',
              points: [
                'It shows what was on the page, customer details included. Only you and the developers see it.',
                'Tap the pen, then draw on the picture to circle or underline the problem.',
                'If the picture looks wrong, try “Use the browser’s screenshot” (on a computer). Your browser will ask which tab or window to share.',
              ],
            }}
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button type="button" onClick={() => setDrawing((d) => !d)} aria-pressed={drawing} className={twMerge(BUTTON.default, drawing && 'border-red-400/70 text-adm-ink ring-2 ring-red-400/30')}>
            <PenLine className="h-3.5 w-3.5" style={{ color: PEN }} /> {drawing ? 'Drawing on' : 'Pen'}
          </button>
          <button type="button" onClick={() => setStrokes((s) => s.slice(0, -1))} disabled={!strokes.length} className={BUTTON.default}>
            <Undo2 className="h-3.5 w-3.5" /> Undo
          </button>
          <button type="button" onClick={() => setStrokes([])} disabled={!strokes.length} className={BUTTON.default}>
            <Eraser className="h-3.5 w-3.5" /> Clear
          </button>
          {canBrowserSnap() && (
            <button type="button" onClick={replace} disabled={busy} className={twMerge(BUTTON.default, 'sm:ml-auto')}>
              <Monitor className="h-3.5 w-3.5" /> Use the browser’s screenshot
            </button>
          )}
        </div>

        <div className="max-h-[60vh] overflow-auto rounded-lg border border-adm-line bg-adm-ink/[0.04]">
          <div className="relative">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              ref={img}
              src={src}
              alt="Snapshot of the page"
              className="block h-auto w-full select-none"
              draggable={false}
              onLoad={(e) => {
                const c = canvas.current
                if (!c) return
                c.width = e.currentTarget.naturalWidth
                c.height = e.currentTarget.naturalHeight
                setStrokes((s) => [...s])
              }}
            />
            <canvas
              ref={canvas}
              aria-label={drawing ? 'Draw on the picture' : undefined}
              className={twMerge('absolute inset-0 h-full w-full', drawing ? 'cursor-crosshair touch-none' : 'pointer-events-none')}
              onPointerDown={(e) => {
                if (!drawing) return
                try {
                  e.currentTarget.setPointerCapture(e.pointerId)
                } catch {
                  // Some browsers refuse capture for a pen or a synthetic pointer: drawing still works.
                }
                const stroke = [point(e)]
                live.current = stroke
                setStrokes((s) => [...s, [...stroke]])
              }}
              onPointerMove={(e) => {
                if (!drawing || !live.current) return
                live.current.push(point(e))
                // Copied now: React may run the update after the pen has lifted (live is null by then).
                const stroke = [...live.current]
                setStrokes((s) => [...s.slice(0, -1), stroke])
              }}
              onPointerUp={() => {
                live.current = null
              }}
              onPointerCancel={() => {
                live.current = null
              }}
            />
          </div>
        </div>

        {error && <p className="rounded-md bg-red-500/10 px-3 py-2 text-[12px] text-adm-red">{error}</p>}

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-adm-line pt-3">
          <button type="button" onClick={onClose} className={BUTTON.default}>
            Cancel
          </button>
          <button type="button" onClick={attach} disabled={busy} className={BUTTON.gold}>
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Attach picture
          </button>
        </div>
      </div>
    </Modal>
  )
}
