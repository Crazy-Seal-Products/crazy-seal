'use client'

import React, { useState } from 'react'
import { Check, Smartphone } from 'lucide-react'
import { InfoTip } from '@/components/portal/admin/InfoTip'
import { Modal } from '@/components/portal/admin/modal'
import { BUTTON } from '@/components/portal/admin/styles'
import { addLabel, homeScreenHelp, HomeScreenPopupView, notOnHomeScreen, offerFor, PhoneOffer, StepsView, useHomeScreenPopup, type FrameProps, type HomeScreenSkin } from './core'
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
  Frame: function AdminFrame({ title, help, onClose, children }: FrameProps) {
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

/** The timed pop-up for staff, and the steps a ?home-screen=1 link opens (the code on a computer's pop-up). */
export function AdminHomeScreenPopup({ userKey }: { userKey: string }) {
  const popup = useHomeScreenPopup('admin', userKey)
  return <HomeScreenPopupView app="admin" skin={ADMIN_SKIN} popup={popup} />
}

/** Whether the Your account pop-up offers it here (not inside the home screen app, nor where it can't be done), and its name. */
export function useAdminHomeScreenOffer(): { info: HomeScreenInfo; label: string } | null {
  const info = useHomeScreen('admin')
  return info && offerFor(info) ? { info, label: addLabel(info) } : null
}

/**
 * What goes inside the Your account pop-up's "Add to home screen" part: on a phone or tablet, the
 * browser's one-tap install where it offers one, otherwise the steps; on a computer, the code to scan
 * with a phone, and installing on the computer. `info` is live, so a prompt that was cancelled or used
 * up turns into the steps straight away.
 */
export function AdminHomeScreenSection({ info }: { info: HomeScreenInfo }) {
  const oneTap = info.way.kind === 'one-tap'
  // 'one-tap': the browser installed it on this phone, which may have left it in the apps list.
  const [done, setDone] = useState<false | 'added' | 'one-tap'>(false)
  const label = addLabel(info)
  const finish = (how: 'added' | 'one-tap' = 'added') => {
    rememberAdded('admin')
    setDone(how)
  }

  if (done) {
    return (
      <div role="status" className="grid gap-1.5">
        <p className="flex items-center gap-1.5 text-[12px] text-adm-green">
          <Check className="h-3.5 w-3.5" /> {info.touch ? 'Done. Open CS Admin from your home screen from now on.' : 'Done. CS Admin is installed on this computer.'}
        </p>
        {done === 'one-tap' && <p className="text-[12px] leading-relaxed text-adm-muted">{notOnHomeScreen('admin')}</p>}
      </div>
    )
  }
  if (!info.touch) {
    return (
      <div className="grid gap-3" style={ADMIN_VARS}>
        <p className="text-[12px] leading-relaxed text-adm-muted">
          Put the admin on your phone as its own app, CS Admin, and open it with one tap.
          <InfoTip label={label} help={homeScreenHelp('admin')} size="xs" className="-my-1 ml-0.5 align-middle" />
        </p>
        <PhoneOffer app="admin" info={info} buttonClass={BUTTON.default} onAddedHere={() => finish()} compact />
      </div>
    )
  }
  return (
    <div className="grid gap-3" style={ADMIN_VARS}>
      <p className="text-[12px] leading-relaxed text-adm-muted">
        Put the admin on this phone’s home screen as its own app, CS Admin, and open it with one tap.
        <InfoTip label={label} help={homeScreenHelp('admin')} size="xs" className="-my-1 ml-0.5 align-middle" />
      </p>
      {wasAdded('admin') && <p className="text-[12px] leading-relaxed text-adm-muted">Already added it? Open CS Admin from your home screen instead.</p>}
      {oneTap ? (
        <div>
          <button
            type="button"
            className={BUTTON.gold}
            onClick={async () => {
              if ((await installNow()) === 'accepted') finish('one-tap')
            }}
          >
            <Smartphone className="h-3.5 w-3.5" />
            {label}
          </button>
        </div>
      ) : (
        <>
          <div className="text-adm-ink [&_li_p]:text-[13px] [&>div>p:first-child]:text-[13px]">
            <StepsView app="admin" way={info.way} />
          </div>
          <div>
            <button type="button" className={BUTTON.default} onClick={() => finish()}>
              <Check className="h-3.5 w-3.5" />
              Done, I added it
            </button>
          </div>
        </>
      )}
    </div>
  )
}
