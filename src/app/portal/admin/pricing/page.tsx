import type { Metadata } from 'next'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { dateTime, num } from '@/lib/portal/admin/format'
import { TOP_ROLE } from '@/lib/portal/admin/sections'
import { listPricingLog } from '@/lib/pricing/log'
import { getPriceBook, getQuoteCatalog, priceBookEditorRows } from '@/lib/pricing/price-book'
import { getPricingSettings } from '@/lib/pricing/settings'
import { listTiers } from '@/lib/pricing/tiers'
import { createAdminClient } from '@/lib/supabase/admin'
import { Badge, Empty, PageHeader } from '@/components/portal/admin/ui'
import { PagePanel } from '@/components/portal/admin/PagePanel'
import { PriceBookEditor } from '@/components/portal/admin/pricing/PriceBookEditor'
import { PriceListEditor } from '@/components/portal/admin/pricing/PriceListEditor'
import { PricingTabs, type PricingView } from '@/components/portal/admin/pricing/PricingTabs'
import { SummaryRow } from '@/components/portal/admin/pricing/PricingSummary'
import { SettingsForm } from '@/components/portal/admin/pricing/SettingsForm'
import { TiersEditor } from '@/components/portal/admin/pricing/TiersEditor'
import { QualifiedDiscountsForm } from '@/components/portal/admin/onboarding/QualifiedDiscountsForm'
import { qualifiedCount } from '@/lib/onboarding/data'
import { getOnboardingContent } from '@/lib/onboarding/content'

// Ticking a discount in Needs Qualified first checks every contractor's discount (src/lib/onboarding/keep.ts).
export const maxDuration = 120

export const metadata: Metadata = { title: 'Pricing' }

function changeText(changes: Record<string, [unknown, unknown]>): string {
  const show = (v: unknown) => (v && typeof v === 'object' ? 'changed' : String(v ?? '—'))
  return Object.entries(changes)
    .map(([k, [a, b]]) => `${k}: ${show(a)} → ${show(b)}`)
    .join('; ')
}

/**
 * How quotes are priced, one view at a time under a single title bar (PricingTabs): the price
 * list (2027 retail and project prices, totes, costs, contractor order discounts), its margins
 * (live as you type), the price book (per-variant overrides), settings (the live offer and how
 * long it holds, free shipping and freight, capture thresholds, follow-ups, coverage, the public
 * builder switch), tiers, and for Developers the log of every change. The summary that used to
 * sit on top is in the right-hand panel (PagePanel).
 */
export default async function PricingPage() {
  const admin = await requirePortalAdmin('pricing')
  // The Change log is for Developers only (while one views the admin as someone else, they see what that person sees).
  const developer = admin.role === TOP_ROLE
  const [settings, tiers, book, log, usageRows, qualified, onboarding] = await Promise.all([
    getPricingSettings(),
    listTiers(),
    getPriceBook(),
    developer ? listPricingLog(100) : Promise.resolve([]),
    createAdminClient()
      .from('contractors')
      .select('pricing_tier_id')
      .not('pricing_tier_id', 'is', null)
      .then((r) => r.data ?? []),
    qualifiedCount(),
    getOnboardingContent(),
  ])
  const catalog = await getQuoteCatalog().catch((err) => {
    console.error('[pricing] catalog load failed', err)
    return null
  })
  const rows = catalog ? priceBookEditorRows(catalog, book, settings.price_list) : []
  const usage: Record<string, number> = {}
  for (const r of usageRows) {
    const id = String(r.pricing_tier_id)
    usage[id] = (usage[id] ?? 0) + 1
  }
  const overrides = rows.filter((r) => r.in_book && (r.material_cost != null || r.markup != null || !r.active)).length
  const activeTiers = tiers.filter((t) => t.active).length
  const list = settings.price_list
  const firstJob = settings.job_discounts[0]
  const firstBand = list.bands[0]?.minSqft.toLocaleString('en-US') ?? '1,500'
  const logged = developer ? 'Every change is saved in the Change log, with who made it.' : 'Every change is logged, with who made it.'

  const views: PricingView[] = [
    {
      id: 'price-list',
      meta: settings.has_price_list ? 'Retail and project prices, costs and order discounts' : 'Built-in 2027 prices are read-only until a developer updates the database.',
      help: 'The main prices and costs every quote uses. Change the boxes, check the Margins tab, then press Save price list.',
    },
    {
      id: 'margins',
      meta: 'Each price against its cost, at full price and at every discount. It shows changes before you save them.',
      help: {
        what: 'How much of each price is left after our cost, at full price and at each discount a quote can get.',
        points: [
          'Margin is (discounted price − cost) ÷ discounted price. Green: 30% or more. Amber: under 30%. Red: below cost.',
          'It uses the boxes on the Price list as they are now, saved or not, so you can check a change before you save it.',
        ],
      },
    },
    {
      id: 'price-book',
      meta: 'Optional overrides per variant: off, its own cost, or a fixed price at cost × markup. Save each row.',
      help: {
        what: 'Special rules for one product size, when the Price list isn’t enough. Most rows stay empty.',
        points: [
          'Cost override: our own cost for this size. It changes the margin, and the price if a markup is set.',
          'Fixed markup: a number like 2. The price becomes our cost × that number on every quote, instead of the Price list.',
          'Untick “Use” to stop quotes using this size. Press Save on each row you change.',
        ],
      },
    },
    {
      id: 'settings',
      meta: settings.updated_at ? `Last changed ${dateTime(settings.updated_at)}${settings.updated_by ? ` by ${settings.updated_by}` : ''}` : undefined,
      help: {
        what: 'Rules for how quotes are priced and followed up. Press Save settings when you are done.',
        points: [
          'Public quote builder is live: when on, the online shop on our website sends everyone to the quote builder instead.',
          'Re-offer expired quotes: when on, once a day we price ended customer quotes again at today’s prices and email the buyer, once per quote.',
          logged,
        ],
      },
    },
    {
      id: 'tiers',
      meta: 'Named discounts, like “Military 20%”, for the public or for chosen contractors.',
      help: {
        what: 'Named discounts, like “Military 20%”.',
        points: [
          'Contractor tiers are given to one contractor at a time, on that contractor’s page.',
          'Public tiers go to anyone whose quote reaches the minimum, counted at full price (before any discount).',
          'A quote gets only its single best discount. Tiers never add to other discounts.',
        ],
      },
    },
    {
      id: 'qualified',
      meta: qualified == null ? 'Contractor discounts that wait for getting started' : `${num(qualified)} contractor${qualified === 1 ? ' is' : 's are'} Qualified`,
      help: {
        what: 'Contractor discounts that a contractor gets only once they’re Qualified: they finished the short getting-started steps in their portal, or staff marked them Qualified on their page.',
        points: [
          'Nothing ticked: no discount waits for Qualified. This is how it starts.',
          'Ticked: a new contractor doesn’t get that discount on quotes until they’re Qualified. Quotes already priced keep their price.',
          'Contractors who already get it when you tick it keep their discounts: all of them, including any you tick later. They still go through getting started like everyone.',
          'To give someone their discounts now, use Keep their discounts (or Mark Qualified) on their page.',
          'The sale everyone gets, public tiers and a staff price still apply as usual.',
        ],
      },
    },
    ...(developer
      ? [
          {
            id: 'change-log' as const,
            meta: `${log.length} most recent`,
            help: {
              what: 'Every change to prices, costs, tiers and settings, newest first, with who made it and when. Only Developers see it.',
              points: [
                'cost: a product size in the Price book. tier: a tier. settings: the settings or the Price list.',
                'contractor: one contractor’s tier, payment terms, sales rep or Qualified.',
              ],
            },
          },
        ]
      : []),
  ]

  return (
    <div className="@container/pricing pb-8">
      <PageHeader
        title={<span className="text-3xl">Pricing</span>}
        helpLabel="Pricing"
        help={{
          what: 'Where quote prices come from. Change prices, discounts and rules here.',
          points: [
            `Each quote starts from the Price list. RV roofs and roofs under ${firstBand} sq ft pay retail prices. Bigger roofs pay lower “project” prices, by size.`,
            'Then the quote gets the single best discount it can. Discounts never add together.',
            'Changes count for new quotes and quotes priced again. A saved quote keeps its price until it is repriced.',
            'The tabs switch between the price list, margins, price book, settings, tiers and the discounts that need Qualified. The summary is in the panel on the right (the Summary button on smaller screens).',
            logged,
          ],
        }}
        description={`RV roofs and roofs under ${firstBand} sq ft use retail prices. Larger roofs use project prices by size. Only the best discount applies across the live offer, order discounts and tiers.`}
      />

      <PagePanel
        title="Pricing"
        help={{
          what: 'How quotes are priced right now, at a glance.',
          points: ['Each line links to the tab where you change it.', 'It updates after every save.'],
        }}
      >
        <SummaryRow
          label="Live offer"
          view="settings"
          value={`${settings.offer_discount_pct}% off`}
          sub={`Price held ${settings.offer_hours} hours · ${settings.auto_reoffer ? 'auto re-offer on' : 'buyer refreshes'}`}
          help="The discount every quote gets unless a bigger one applies, and how many hours the price holds. “Auto re-offer on”: we price ended customer quotes again and email them, once."
        />
        <SummaryRow
          label="Retail Crazy Seal"
          view="price-list"
          value={`$${num(list.retail.seal)}/gal`}
          sub={list.bands.length ? `Project $${list.bands.map((b) => num(b.perGallon)).join(' / ')} per gal` : undefined}
          help="The full price of one gallon of Crazy Seal for RVs and small roofs. The “project” numbers are the lower prices per gallon for bigger roofs, one for each size band."
        />
        <SummaryRow
          label="Free shipping"
          view="settings"
          value={`$${num(settings.free_shipping_over)}–$${num(settings.free_shipping_under)}`}
          sub="Freight above"
          help="Orders between these two amounts (after the discount) ship free. Below the first, the buyer pays shipping at checkout. From the second, it ships by freight truck and staff add the price."
        />
        <SummaryRow
          label="Order discounts"
          view="price-list"
          value={settings.job_discounts.length ? settings.job_discounts.map((j) => `${j.pct}%`).join(' / ') : 'None'}
          sub={settings.job_discounts.length ? `From ${settings.job_discounts.map((j) => `${j.minOrders}+`).join(' / ')} orders` : undefined}
          help={`Discounts contractors get for how many orders they have placed with us. ${
            firstJob ? `“${firstJob.minOrders}+” means ${firstJob.minOrders} orders or more. ` : ''
          }Cancelled and test orders don’t count.`}
        />
        <SummaryRow
          label="Active tiers"
          view="tiers"
          value={num(activeTiers)}
          sub={`${num(tiers.length - activeTiers)} switched off`}
          help="How many named discount tiers are switched on, like “Military 20%”. See Tiers."
        />
        <SummaryRow
          label="Price book overrides"
          view="price-book"
          value={num(overrides)}
          sub="Sizes with their own cost, a fixed price, or turned off"
          help="Product sizes in the Price book with their own cost, a fixed markup, or switched off. Most sizes have none and use the Price list."
        />
        <SummaryRow
          label="Needs Qualified"
          view="qualified"
          value={settings.qualified_discounts.length ? num(settings.qualified_discounts.length) : 'None'}
          sub={qualified == null ? 'Discounts that wait for getting started' : `${num(qualified)} contractor${qualified === 1 ? '' : 's'} Qualified`}
          help="Contractor discounts a contractor gets only once they’re Qualified (they finished getting started in their portal, or staff marked them). See Needs Qualified."
        />
      </PagePanel>

      <div className="mt-4">
        <PricingTabs
          views={views}
          panels={{
            'price-list': <PriceListEditor priceList={settings.price_list} jobDiscounts={settings.job_discounts} offerPct={settings.offer_discount_pct} saved={settings.has_price_list} />,
            'price-book': !catalog ? (
              <Empty>Shopify’s catalog couldn’t be read just now. Reload to try again.</Empty>
            ) : rows.length ? (
              <PriceBookEditor rows={rows} />
            ) : (
              <Empty>The builder’s products aren’t in the Shopify catalog.</Empty>
            ),
            settings: <SettingsForm settings={settings} />,
            tiers: <TiersEditor tiers={tiers} usage={usage} />,
            qualified: (
              <div className="max-w-2xl @lg:px-3">
                <QualifiedDiscountsForm initial={settings.qualified_discounts} available={settings.has_onboarding_gate} />
                {settings.has_onboarding_gate && !onboarding.video && (
                  <p className="border-t border-adm-line px-3 py-2 text-[12px] text-adm-muted">
                    No welcome video yet. Until one is added in Contractors &gt; Training, contractors finish getting started without watching it.
                  </p>
                )}
              </div>
            ),
            ...(developer ? {
              'change-log': log.length ? (
                <ul className="divide-y divide-adm-line">
                  {log.map((l) => (
                    <li key={l.id} className="grid gap-1.5 px-4 py-3 text-sm [overflow-wrap:anywhere] @lg:px-6">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <Badge tone={l.subject === 'cost' ? 'gold' : l.subject === 'tier' ? 'info' : l.subject === 'contractor' ? 'warn' : 'neutral'}>{l.subject}</Badge>
                        <span className="text-adm-text">{l.summary}</span>
                      </span>
                      <span className="block text-[13px] text-adm-muted">
                        {dateTime(l.at)} · {l.actor_name || l.actor_email || 'Someone'}
                        {l.changes ? ` · ${changeText(l.changes)}` : ''}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <Empty>No changes yet.</Empty>
              ),
            } : {}),
          }}
        />
      </div>
    </div>
  )
}
