'use client'

import React from 'react'
import { useRouter } from 'next/navigation'
import { MessageCircle } from 'lucide-react'
import { MASCOT_HEAD, MASCOT_NAME } from '@/components/onboarding/mascot'
import { BUTTON } from '@/components/portal/admin/styles'
import { openCurtis } from './events'
import { TicketForm } from './TicketForm'
import { useAttachments } from './useAttachments'

/** The Support page's right column: ask Crazy Curtis, or file a ticket with the plain form. */

export function AskCurtisCard({ available, reason }: { available: boolean; reason: string | null }) {
  return (
    <div className="flex items-start gap-3 p-3">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={MASCOT_HEAD} alt="" className="h-12 w-12 shrink-0 rounded-full bg-gradient-to-b from-[#e3f1ff] to-[#9cc8f2] ring-1 ring-black/10" />
      <div className="min-w-0 flex-1">
        <p className="text-[13.5px] font-semibold text-adm-ink">Ask {MASCOT_NAME}</p>
        <p className="mt-0.5 text-[12.5px] leading-relaxed text-adm-muted">
          {available
            ? 'He knows the back office. Ask how to do something, have him look up an order, a quote or a customer, or tell him what went wrong and he’ll file the ticket with you.'
            : reason ?? 'He’s taking a break right now. Use the form below: it goes straight to the developers.'}
        </p>
        {available && (
          <button type="button" onClick={() => openCurtis('chat')} className={`${BUTTON.gold} mt-2`}>
            <MessageCircle className="h-3.5 w-3.5" /> Chat with {MASCOT_NAME.split(' ')[1]}
          </button>
        )}
      </div>
    </div>
  )
}

export function SupportPageForm({ pageLabel }: { pageLabel: string }) {
  const attachments = useAttachments()
  const router = useRouter()
  return <TicketForm attachments={attachments} pageLabel={pageLabel} className="p-3" onFiled={() => router.refresh()} />
}
