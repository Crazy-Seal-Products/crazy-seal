'use client'

import Link from 'next/link'
import { Mic } from 'lucide-react'
import { MASCOT_HEAD } from '@/components/onboarding/mascot'

// Only a recent, same-tab navigation from this card can request the microphone.
// Opening a copied URL, reloading or going back must leave Talk off.
let requestedAt: number | null = null

function cancelTalkRequest() {
  requestedAt = null
  window.removeEventListener('popstate', cancelTalkRequest)
  window.removeEventListener('pagehide', cancelTalkRequest)
}

export function takeTalkRequest(): boolean {
  const at = requestedAt
  cancelTalkRequest()
  return at !== null && performance.now() - at < 5000 && document.visibilityState === 'visible' && navigator.userActivation?.isActive === true
}

function Wave({ className }: { className: string }) {
  return (
    <svg viewBox="0 0 104 56" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" className={className}>
      <path d="M4 26v4 M12 23v10 M20 16v24 M28 21v14 M36 11v34 M44 4v48 M52 16v24 M60 21v14 M68 9v38 M76 16v24 M84 22v12 M92 19v18 M100 25v6" />
    </svg>
  )
}

export function TalkToCurtis() {
  return (
    <Link
      href="/portal/admin/live/"
      onNavigate={() => {
        requestedAt = performance.now()
        // Back can win the race with the lazy-loaded voice workspace.
        window.addEventListener('popstate', cancelTalkRequest)
        window.addEventListener('pagehide', cancelTalkRequest)
      }}
      aria-labelledby="dash-talk dash-talk-start"
      aria-describedby="dash-talk-sub"
      className="adm-talk mx-auto mb-6 flex w-full max-w-[560px] flex-col items-center rounded-2xl px-4 py-5 text-center sm:py-6"
    >
      <span aria-hidden="true" className="relative flex w-full items-center justify-center gap-5 sm:gap-7">
        <Wave className="w-1/4 max-w-28 text-cyan-400" />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={MASCOT_HEAD} alt="" width="88" height="88" className="size-[72px] shrink-0 sm:size-[88px]" />
        <Wave className="w-1/4 max-w-28 -scale-x-100 text-adm-gold" />
      </span>
      <span id="dash-talk" className="mt-3 text-[26px] font-extrabold leading-tight tracking-tight text-adm-ink sm:text-[30px]">
        Talk to Curtis
      </span>
      <span id="dash-talk-sub" className="mt-1 text-balance text-[13.5px] leading-snug text-adm-soft">
        Try asking “Who should I follow up with today?”
      </span>
      <span id="dash-talk-start" className="mt-4 inline-flex h-11 items-center gap-2 rounded-full bg-[#003365] px-6 text-[15px] font-semibold text-white">
        <Mic aria-hidden="true" className="size-[18px] text-cyan-300" /> Start talking
      </span>
    </Link>
  )
}
