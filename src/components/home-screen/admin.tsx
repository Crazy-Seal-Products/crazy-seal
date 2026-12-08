'use client'

import React, { useState } from 'react'
import { Check, Smartphone } from 'lucide-react'
import { InfoTip } from '@/components/portal/admin/InfoTip'
import { Modal } from '@/components/portal/admin/modal'
import { BUTTON } from '@/components/portal/admin/styles'
import { addLabel, homeScreenHelp, HomeScreenPopupView, StepsView, useHomeScreenPopup, type HomeScreenSkin } from './core'
import { canOffer } from '@/lib/home-screen/platform'
import { installNow, rememberAdded, useHomeScreen, wasAdded, type HomeScreenInfo } from './useHomeScreen'

/**
 * "Add to home screen" in the admin, for staff: a part of the Your account pop-up (AccountMenu.tsx),
 * and the timed pop-up (AdminShell). It installs the admin as its own app, CS Admin, separate from
 * the contractor portal (src/lib/home-screen/apps.ts).
 */

/** The admin's colours as the --hs-* the steps' pictures use. */
const ADMIN_VARS = {
  '--hs-panel': 'var(--adm-input)',
  '--hs-ink': 'var(--adm-ink)',
  '--hs-muted': 'var(--adm-muted)',
  '--hs-line': 'var(--adm-line)',
  '--hs-soft': 'color-mix(in srgb, var(--adm-ink) 5%, transparent)',
  '--hs-mark': 'var(--adm-blue-bright)',
} as React.CSSProperties

const ADMIN_SKIN: HomeScreenSkin = {
  Frame: function AdminFrame({ title, help, onClose, children }) {
    return (
      <Modal title={title} icon={<InfoTip label={title} help={help} size="xs" className="-my-1 -ml-1" />} onClose={onClose}>
        <div className="p-4" style={ADMIN_VARS}>
          {children}
        </div>
      </Modal>
    )
  },
  primary: BUTTON.gold,
  secondary: BUTTON.default,
  quiet: 'inline-flex h-8 items-center px-2 text-[12px] font-medium text-adm-muted transition hover:text-adm-ink',
}

/** The timed pop-up, for staff on a phone or tablet. */
export function AdminHomeScreenPopup({ userKey }: { userKey: string }) {
  const popup = useHomeScreenPopup('admin', userKey)
  return <HomeScreenPopupView app="admin" skin={ADMIN_SKIN} popup={popup} />
}

/** Whether the Your account pop-up offers it here (not inside the home screen app, nor where it can't be done), and its name. */
export function useAdminHomeScreenOffer(): { info: HomeScreenInfo; label: string } | null {
  const info = useHomeScreen('admin')
  return info && canOffer(info.way) ? { info, label: addLabel(info) } : null
}

/** What goes inside the Your account pop-up's "Add to home screen" part. */
export function AdminHomeScreenSection({ info }: { info: HomeScreenInfo }) {
  const oneTap = info.way.kind === 'one-tap'
  const [showSteps, setShowSteps] = useState(!oneTap)
  const [done, setDone] = useState(false)
  const label = addLabel(info)

  if (done) {
    return (
      <p role="status" className="flex items-center gap-1.5 text-[12px] text-adm-green">
        <Check className="h-3.5 w-3.5" /> Done. Open CS Admin from your home screen from now on.
      </p>
    )
  }
  return (
    <div className="grid gap-3" style={ADMIN_VARS}>
      <p className="text-[12px] leading-relaxed text-adm-muted">
        Put the admin on this {info.touch ? 'phone’s home screen' : 'computer'} as its own app, CS Admin, and open it with one {info.touch ? 'tap' : 'click'}.
        <InfoTip label={label} help={homeScreenHelp('admin')} size="xs" className="-my-1 ml-0.5 align-middle" />
      </p>
      {wasAdded('admin') && <p className="text-[12px] leading-relaxed text-adm-muted">Already added it? Open CS Admin from your home screen instead.</p>}
      {oneTap && !showSteps && (
        <div>
          <button
            type="button"
            className={BUTTON.gold}
            onClick={async () => {
              const r = await installNow()
              if (r === 'accepted') {
                rememberAdded('admin')
                setDone(true)
              } else if (r === 'unavailable') setShowSteps(true)
            }}
          >
            <Smartphone className="h-3.5 w-3.5" />
            {label}
          </button>
        </div>
      )}
      {showSteps && (
        <>
          <div className="text-adm-ink [&_li_p]:text-[13px] [&>div>p:first-child]:text-[13px]">
            <StepsView app="admin" way={info.way} />
          </div>
          <div>
            <button
              type="button"
              className={BUTTON.default}
              onClick={() => {
                rememberAdded('admin')
                setDone(true)
              }}
            >
              <Check className="h-3.5 w-3.5" />
              Done, I added it
            </button>
          </div>
        </>
      )}
    </div>
  )
}
