'use client'

import React, { createContext, useCallback, useContext, useState } from 'react'
import { openCurtis } from './events'
import { RecordDialog } from './RecordDialog'
import { EMPTY_DRAFT, type TicketDraft } from './TicketForm'
import { useAttachments, type Attachments } from './useAttachments'

/**
 * One ticket in the making per admin tab, held by the admin shell: Crazy Curtis's panel and the
 * Support page's form show the same tray of pictures and videos and the same draft (type,
 * urgency, what happened), and "Record a video" runs here, not inside the page. A screen recording
 * is made to be taken across pages (the person clicks to the page with the problem); held here, it
 * keeps recording when the page changes, its video lands in the tray, and nothing typed is lost.
 */

interface CurtisTray {
  attachments: Attachments
  /** Opens the Record a video dialog; the video goes into this tray. `from` is where it was asked for. */
  openRecorder: (from: 'panel' | 'page') => void
  /** The Record a video dialog (or its recording bar) is showing. */
  recorderOpen: boolean
  /** The ticket form's draft, shared by the panel's form and the Support page's. */
  draftStore: { draft: TicketDraft; setDraft: (update: (d: TicketDraft) => TicketDraft) => void }
}

const TrayContext = createContext<CurtisTray | null>(null)

/** The Support page, where the page's own form shows the tray. */
const onSupportPage = () => /^\/portal\/admin\/help\/?$/.test(window.location.pathname)

export function CurtisTrayProvider({ children }: { children: React.ReactNode }) {
  const attachments = useAttachments()
  const [recorder, setRecorder] = useState<'panel' | 'page' | null>(null)
  const [draft, setDraftState] = useState<TicketDraft>(EMPTY_DRAFT)
  const setDraft = useCallback((update: (d: TicketDraft) => TicketDraft) => setDraftState(update), [])
  return (
    <TrayContext.Provider value={{ attachments, openRecorder: setRecorder, recorderOpen: recorder !== null, draftStore: { draft, setDraft } }}>
      {children}
      {recorder && (
        <RecordDialog
          onClose={() => setRecorder(null)}
          onAttach={(v) => {
            const problem = attachments.add(v.blob, { kind: 'video', source: v.source, durationMs: v.durationMs, fileName: v.fileName })
            // Asked for on the Support page's form, finished on another page: show the tray it went
            // into (Curtis's ticket form, with the same draft) instead of leaving the person guessing.
            if (!problem && recorder === 'page' && !onSupportPage()) openCurtis('ticket')
            return problem
          }}
        />
      )}
    </TrayContext.Provider>
  )
}

/** The shell's tray. Outside the admin shell (nothing uses it there today) this throws. */
export function useCurtisTray(): CurtisTray {
  const tray = useContext(TrayContext)
  if (!tray) throw new Error('useCurtisTray: no CurtisTrayProvider above this component')
  return tray
}
