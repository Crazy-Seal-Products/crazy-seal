'use client'

import React, { createContext, useContext, useState } from 'react'
import { RecordDialog } from './RecordDialog'
import { useAttachments, type Attachments } from './useAttachments'

/**
 * One tray of pictures and videos per admin tab, held by the admin shell: Crazy Curtis's panel and
 * the Support page's form show the same tray, and "Record a video" runs here, not inside the page.
 * A screen recording is made to be taken across pages (the person clicks to the page with the
 * problem); held here, it keeps recording when the page changes, and its video lands in the tray.
 */

interface CurtisTray {
  attachments: Attachments
  /** Opens the Record a video dialog; the video goes into this tray. */
  openRecorder: () => void
}

const TrayContext = createContext<CurtisTray | null>(null)

export function CurtisTrayProvider({ children }: { children: React.ReactNode }) {
  const attachments = useAttachments()
  const [recording, setRecording] = useState(false)
  return (
    <TrayContext.Provider value={{ attachments, openRecorder: () => setRecording(true) }}>
      {children}
      {recording && (
        <RecordDialog
          onClose={() => setRecording(false)}
          onAttach={(v) => attachments.add(v.blob, { kind: 'video', source: v.source, durationMs: v.durationMs, fileName: v.fileName })}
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
