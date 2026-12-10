'use client'

import React, { useActionState } from 'react'
import { Loader2 } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { DECK_TWO_GALLON_SQFT, FLAT_KIT_MAX_SQFT } from '@/lib/pricing/engine'
import { savePricingSettings } from '@/lib/pricing/pricing-actions'
import type { PricingSettings } from '@/lib/pricing/types'
import { BUTTON, inputCls, labelCls } from '../styles'
import { HelpLabel } from '../ui'

/** Admin > Pricing settings: the live offer, shipping and capture thresholds, follow-ups, coverage rates, the public builder switch. */

function Field({ name, label, hint, value, suffix, step = 'any' }: { name: string; label: string; hint?: string; value: number; suffix?: string; step?: string }) {
  return (
    <label className={labelCls}>
      <span>{label}</span>
      <span className="flex items-center gap-1.5">
        <input name={name} type="number" step={step} min={0} defaultValue={value} className={twMerge(inputCls, 'tabular-nums')} />
        {suffix && <span className="shrink-0 text-[11.5px] text-adm-muted">{suffix}</span>}
      </span>
      {hint && <span className="block text-[10.5px] font-normal text-adm-faint">{hint}</span>}
    </label>
  )
}

function Toggle({ name, label, hint, checked }: { name: string; label: string; hint: string; checked: boolean }) {
  return (
    <label className="flex items-start gap-2 rounded-md border border-adm-line bg-adm-input px-2.5 py-2 text-[12px] text-adm-text">
      <input type="checkbox" name={name} defaultChecked={checked} className="mt-0.5 h-4 w-4 accent-[var(--adm-chart-gold)]" />
      <span>
        <span className="font-semibold text-adm-ink">{label}</span>
        <span className="block text-[11px] text-adm-muted">{hint}</span>
      </span>
    </label>
  )
}

export function SettingsForm({ settings }: { settings: PricingSettings }) {
  const [state, action, pending] = useActionState(savePricingSettings, null)
  const c = settings.coverage
  return (
    <form action={action} className="grid gap-3 p-3">
      <div className="grid gap-2 sm:grid-cols-2">
        <Toggle name="public_builder_live" label="Public quote builder is live" hint="On: the store, Kit Builder and cart send everyone to /quote/. Off: the store stays, and /quote/ shows “page not found” to everyone but signed-in staff, who see a preview." checked={settings.public_builder_live} />
        <Toggle name="auto_reoffer" label="Re-offer expired quotes on their own" hint="On: once a public quote’s offer ends, the daily run refreshes it at today’s prices and emails the new offer (once). Off: the buyer refreshes it." checked={settings.auto_reoffer} />
      </div>

      <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-adm-muted">
        <HelpLabel
          help={{
            what: 'The live offer is a discount every quote gets for a limited time, unless a bigger discount applies.',
            points: [
              'Offer good for: how many hours a quote’s price holds. After that, it must be priced again.',
              'Reminder: customer quotes get one email this many hours before the offer ends. 0 turns it off.',
            ],
          }}
        >
          The live offer
        </HelpLabel>
      </p>
      <div className="grid gap-2 sm:grid-cols-3">
        <Field name="offer_discount_pct" label="Standard offer" value={settings.offer_discount_pct} suffix="% off" hint="Off the full price, for everyone. Contractor order discounts and tiers replace it when bigger." />
        <Field name="offer_hours" label="Offer good for" value={settings.offer_hours} suffix="hours" step="1" hint="Every quote’s price holds this long; then it can be refreshed." />
        <Field name="reminder_hours" label="Reminder before it ends" value={settings.reminder_hours} suffix="hours" step="1" hint="Public quotes, once. 0: no reminder." />
      </div>

      <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-adm-muted">
        <HelpLabel
          help={{
            what: 'When shipping is free, when it goes by freight truck, and when we need a phone or address. Amounts are in dollars, after the discount.',
            points: [
              'Free shipping from: at or over this amount, the order ships free. Below it, the buyer pays shipping at checkout.',
              'Freight from: at or over this amount, it ships by freight truck. Staff must add the freight price before the buyer can pay.',
              'Ask for a phone / address from: at or over these quote totals, the buyer must give a phone number or a full ship-to address before they can pay.',
            ],
          }}
        >
          Shipping and details
        </HelpLabel>
      </p>
      <div className="grid gap-2 sm:grid-cols-3">
        <Field name="free_shipping_over" label="Free shipping from" value={settings.free_shipping_over} suffix="$" hint={settings.has_price_list ? 'Below it the buyer pays shipping at checkout. Match Shopify’s free-shipping rate.' : 'Can’t change until a developer updates the database.'} />
        <Field name="free_shipping_under" label="Freight from" value={settings.free_shipping_under} suffix="$" hint="At or over this total, staff quote freight." />
        <Field name="capture_phone_at" label="Ask for a phone from" value={settings.capture_phone_at} suffix="$" />
        <Field name="capture_address_at" label="Ask for a ship-to address from" value={settings.capture_address_at} suffix="$" />
      </div>

      <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-adm-muted">
        <HelpLabel
          label="Coverage"
          help={{
            what: 'How much roof one unit of each product covers. We use these numbers to work out how many gallons and tubes a roof needs.',
            points: [
              'Example: 1,000 sq ft over an existing roof, at 100 sq ft per gallon per coat and 2 coats, needs 20 gallons of Crazy Seal.',
              'A hybrid job (part direct to deck, part over the existing roof) uses both Crazy Seal rates: each part at its own rate. It has no rate of its own.',
            ],
          }}
        >
          Coverage (how the builder turns a roof into materials)
        </HelpLabel>
      </p>
      <div className="grid gap-2 sm:grid-cols-3">
        <Field name="coats" label="Coats of Crazy Seal" value={c.coats} step="1" />
        <Field name="seal_over_existing" label="Seal over an existing roof" value={c.sealSqftPerGallonPerCoat['over-existing']} suffix="sq ft / gal / coat" />
        <Field name="seal_direct_to_deck" label="Seal direct to deck" value={c.sealSqftPerGallonPerCoat['direct-to-deck']} suffix="sq ft / gal / coat" hint="Hybrid jobs use this for their direct-to-deck part, and the rate above for the rest." />
        <Field
          name="patchFtPerGallon"
          label="Crazy Patch"
          value={c.patchFtPerGallon}
          suffix="ft of seam / gal"
          hint={`Seams add Crazy Patch at this rate. With none, an RV or a flat roof up to ${FLAT_KIT_MAX_SQFT} sq ft still gets its kit’s 1 gallon (2 on bare decking from ${DECK_TWO_GALLON_SQFT} sq ft, a hybrid’s bare-deck part counted on its own), set in code.`}
        />
        <Field name="caulkSqftPerTube" label="Crazy Caulk" value={c.caulkSqftPerTube} suffix="sq ft / tube" />
        <Field name="cleanSqftPerGallon" label="Crazy Clean" value={c.cleanSqftPerGallon} suffix="sq ft / gal" />
      </div>

      <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-adm-muted">
        <HelpLabel
          label="Rules"
          help={{
            what: 'Limits on what staff can do, and when checkout links stop working.',
            points: [
              'Most a sales rep can discount: the biggest % off a sales rep can give in Price override on their own quotes. Other staff have no limit.',
              '“Tier and terms: Admins only”: when on, only Admins and Developers can change a contractor’s discount tier, or whether they pay by card or are billed later.',
              'Close invoices when the offer ends: when on, an unpaid checkout link stops working soon after its offer ends, so nobody pays an old price.',
            ],
          }}
        >
          Rules{settings.has_rules ? '' : ' (can’t change until a developer updates the database)'}
        </HelpLabel>
      </p>
      <div className="grid gap-2 sm:grid-cols-3">
        <Field name="rep_max_discount_pct" label="Most a sales rep can discount" value={settings.rep_max_discount_pct} suffix="% off" hint="On their own quotes, with a reason. 99.99: no real limit. Admins aren’t limited." />
        <Toggle name="account_terms_admin_only" label="Tier and terms: Admins only" hint="On: only Admins and Developers can change a contractor’s pricing tier or card-vs-terms. Off: any staff role that can open Contractors. Every change is logged below either way." checked={settings.account_terms_admin_only} />
        <Toggle name="close_expired_checkouts" label="Close invoices when the offer ends" hint="On: once a quote’s offer has ended, the daily run deletes its unpaid Shopify invoice, so the old price can’t be paid. Off: an invoice already sent stays payable." checked={settings.close_expired_checkouts} />
      </div>

      <div className="flex items-center gap-2">
        <button type="submit" disabled={pending} className={BUTTON.gold}>
          {pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Save settings
        </button>
        {state && <span className={twMerge('text-[11.5px]', state.ok ? 'text-adm-green' : 'text-adm-red')}>{state.ok ? state.message ?? 'Saved' : state.error}</span>}
      </div>
    </form>
  )
}
