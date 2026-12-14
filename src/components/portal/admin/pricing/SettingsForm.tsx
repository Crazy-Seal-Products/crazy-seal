'use client'

import React, { startTransition, useActionState, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { DECK_TWO_GALLON_SQFT, FLAT_KIT_MAX_SQFT } from '@/lib/pricing/engine'
import { savePricingSettings } from '@/lib/pricing/pricing-actions'
import type { PricingSettings } from '@/lib/pricing/types'
import type { ActionResult } from '../controls'
import { SaveBar, Section, UnitField, saveButton, secondaryButton, sectionGrid } from './ui'

/** Admin > Pricing settings: the live offer, shipping and capture thresholds, follow-ups, coverage rates, the public builder switch. */

function Field({ name, label, hint, value, suffix, step = 'any' }: { name: string; label: string; hint?: string; value: number; suffix?: string; step?: string }) {
  return (
    <UnitField
      label={label}
      name={name}
      type="number"
      step={step}
      min={0}
      defaultValue={value}
      currency={suffix === '$'}
      unit={suffix === '$' ? undefined : suffix}
      hint={hint}
    />
  )
}

function Toggle({ name, label, hint, checked }: { name: string; label: string; hint: string; checked: boolean }) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-adm-line bg-adm-head p-4 text-sm has-checked:border-adm-blue-bright/50 has-checked:bg-adm-blue/5">
      <input type="checkbox" name={name} defaultChecked={checked} className="mt-0.5 size-[18px] shrink-0 accent-[var(--adm-chart-gold)]" />
      <span>
        <span className="font-semibold text-adm-ink">{label}</span>
        <span className="mt-1.5 block text-[13px] leading-snug text-adm-muted">{hint}</span>
      </span>
    </label>
  )
}

export function SettingsForm({ settings }: { settings: PricingSettings }) {
  // Any edit marks the form unsaved; a good save or Undo changes clears it.
  const [dirty, setDirty] = useState(false)
  const [state, action, pending] = useActionState(async (prev: ActionResult | null, form: FormData) => {
    const result = await savePricingSettings(prev, form)
    if (result.ok) setDirty(false)
    return result
  }, null)
  const c = settings.coverage
  return (
    // Submitted by hand, not with <form action>: React resets a form after its action, which wiped
    // what you typed whenever a save was turned down. Now a bad value stays put beside its error.
    <form
      // onInput, not onChange: after a reset React's change tracking is stale and would miss the next edit.
      onInput={() => setDirty(true)}
      onReset={() => setDirty(false)}
      onSubmit={(e) => {
        e.preventDefault()
        const form = new FormData(e.currentTarget)
        startTransition(() => action(form))
      }}
    >
      <div className={sectionGrid}>
        <Section title="Quote builder and re-offers">
          <div className="grid gap-4 @2xl:grid-cols-2">
            <Toggle name="public_builder_live" label="Public quote builder is live" hint="On: the store, Kit Builder and cart send everyone to /quote/. Off: the store stays, and /quote/ shows “page not found” to everyone but signed-in staff, who see a preview." checked={settings.public_builder_live} />
            <Toggle name="auto_reoffer" label="Re-offer expired quotes on their own" hint="On: once a public quote’s offer ends, the daily run refreshes it at today’s prices and emails the new offer (once). Off: the buyer refreshes it." checked={settings.auto_reoffer} />
          </div>
        </Section>

        <Section
          title="The live offer"
          help={{
            what: 'The live offer is a discount every quote gets for a limited time, unless a bigger discount applies.',
            points: [
              'Offer good for: how many hours a quote’s price holds. After that, it must be priced again.',
              'Reminder: customer quotes get one email this many hours before the offer ends. 0 turns it off.',
            ],
          }}
        >
          <div className="grid gap-4 @min-[42rem]:grid-cols-3">
            <Field name="offer_discount_pct" label="Standard offer" value={settings.offer_discount_pct} suffix="% off" hint="Off the full price, for everyone. Contractor order discounts and tiers replace it when bigger." />
            <Field name="offer_hours" label="Offer good for" value={settings.offer_hours} suffix="hours" step="1" hint="Every quote’s price holds this long; then it can be refreshed." />
            <Field name="reminder_hours" label="Reminder before it ends" value={settings.reminder_hours} suffix="hours" step="1" hint="Public quotes, once. 0: no reminder." />
          </div>
        </Section>

        <Section
          title="Shipping and details"
          help={{
            what: 'When shipping is free, when it goes by freight truck, and when we need a phone or address. Amounts are in dollars, after the discount.',
            points: [
              'Free shipping from: at or over this amount, the order ships free. Below it, the buyer pays shipping at checkout.',
              'Freight from: at or over this amount, it ships by freight truck. Staff must add the freight price before the buyer can pay.',
              'Ask for a phone / address from: at or over these quote totals, the buyer must give a phone number or a full ship-to address before they can pay.',
            ],
          }}
        >
          <div className="grid gap-4 @md:grid-cols-2 @min-[64rem]:grid-cols-4">
            <Field name="free_shipping_over" label="Free shipping from" value={settings.free_shipping_over} suffix="$" hint={settings.has_price_list ? 'Below it the buyer pays shipping at checkout. Match Shopify’s free-shipping rate.' : 'Can’t change until a developer updates the database.'} />
            <Field name="free_shipping_under" label="Freight from" value={settings.free_shipping_under} suffix="$" hint="At or over this total, staff quote freight." />
            <Field name="capture_phone_at" label="Ask for a phone from" value={settings.capture_phone_at} suffix="$" />
            <Field name="capture_address_at" label="Ask for a ship-to address from" value={settings.capture_address_at} suffix="$" />
          </div>
        </Section>

        <Section
          title="Coverage"
          hint="How the builder turns a roof into materials"
          help={{
            what: 'How much roof one unit of each product covers. We use these numbers to work out how many gallons and tubes a roof needs.',
            points: [
              'Example: 1,000 sq ft over an existing roof, at 100 sq ft per gallon per coat and 2 coats, needs 20 gallons of Crazy Seal.',
              'A hybrid job (part direct to deck, part over the existing roof) uses both Crazy Seal rates: each part at its own rate. It has no rate of its own.',
            ],
          }}
        >
          <div className="grid gap-4 @md:grid-cols-2 @min-[46rem]:grid-cols-3">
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
        </Section>

        <Section
          title="Rules"
          hint={settings.has_rules ? undefined : 'These rules can’t be changed until a developer updates the database.'}
          help={{
            what: 'Limits on what staff can do, and when checkout links stop working.',
            points: [
              'Most a sales rep can discount: the biggest % off a sales rep can give in Price override on their own quotes. Other staff have no limit.',
              '“Tier and terms: Admins only”: when on, only Admins and Developers can change a contractor’s discount tier, or whether they pay by card or are billed later.',
              'Close invoices when the offer ends: when on, an unpaid checkout link stops working soon after its offer ends, so nobody pays an old price.',
            ],
          }}
        >
          <div className="grid gap-4 @min-[45rem]:grid-cols-3">
            <Field name="rep_max_discount_pct" label="Most a sales rep can discount" value={settings.rep_max_discount_pct} suffix="% off" hint="On their own quotes, with a reason. 99.99: no real limit. Admins aren’t limited." />
            <Toggle name="account_terms_admin_only" label="Tier and terms: Admins only" hint="On: only Admins and Developers can change a contractor’s pricing tier or card-vs-terms. Off: any staff role that can open Contractors. Every change is logged below either way." checked={settings.account_terms_admin_only} />
            <Toggle name="close_expired_checkouts" label="Close invoices when the offer ends" hint="On: once a quote’s offer has ended, the daily run deletes its unpaid Shopify invoice, so the old price can’t be paid. Off: an invoice already sent stays payable." checked={settings.close_expired_checkouts} />
          </div>
        </Section>
      </div>

      <SaveBar unsaved={dirty && !pending} sticky={dirty || pending}>
        <button type="submit" disabled={pending} className={saveButton}>
          {pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Save settings
        </button>
        {dirty && (
          <button type="reset" className={secondaryButton} disabled={pending}>
            Undo changes
          </button>
        )}
        {state && <span className={twMerge('text-sm', state.ok ? 'text-adm-green' : 'text-adm-red')}>{state.ok ? state.message ?? 'Saved' : state.error}</span>}
      </SaveBar>
    </form>
  )
}
