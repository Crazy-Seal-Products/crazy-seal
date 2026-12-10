import type { Metadata } from 'next'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { dateTime, num } from '@/lib/portal/admin/format'
import { listPricingLog } from '@/lib/pricing/log'
import { getPriceBook, getQuoteCatalog, priceBookEditorRows } from '@/lib/pricing/price-book'
import { getPricingSettings } from '@/lib/pricing/settings'
import { listTiers } from '@/lib/pricing/tiers'
import { createAdminClient } from '@/lib/supabase/admin'
import { Badge, Empty, ExternalButton, PageHeader, Panel, Stat, StatGrid } from '@/components/portal/admin/ui'
import { PriceBookEditor } from '@/components/portal/admin/pricing/PriceBookEditor'
import { PriceListEditor } from '@/components/portal/admin/pricing/PriceListEditor'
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
 * How quotes are priced: the price list (2027 retail and project prices,
 * totes, costs, contractor order discounts; with a live margin preview),
 * settings (the live offer and how long it holds, free shipping and freight,
 * capture thresholds, follow-ups, coverage, the public builder switch),
 * tiers, the price book (per-variant overrides) and the log of every change.
 */
export default async function PricingPage() {
  await requirePortalAdmin('pricing')
  const [settings, tiers, book, log, usageRows, qualified, onboarding] = await Promise.all([
    getPricingSettings(),
    listTiers(),
    getPriceBook(),
    listPricingLog(100),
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
  const list = settings.price_list
  const firstJob = settings.job_discounts[0]

  return (
    <>
      <PageHeader
        title="Pricing"
        help={{
          what: 'Where quote prices come from. Change prices, discounts and rules here.',
          points: [
            `Each quote starts from the Price list. RV roofs and roofs under ${list.bands[0]?.minSqft.toLocaleString('en-US') ?? '1,500'} sq ft pay retail prices. Bigger roofs pay lower “project” prices, by size.`,
            'Then the quote gets the single best discount it can. Discounts never add together.',
            'Changes count for new quotes and quotes priced again. A saved quote keeps its price until it is repriced.',
            'Every change is saved in the Change log, with who made it.',
          ],
        }}
        description={`Quotes price from the price list: retail for RV roofs and roofs under ${list.bands[0]?.minSqft.toLocaleString('en-US') ?? '1,500'} sq ft, project pricing by roof size above, less the single best discount (the live offer, a contractor’s order-count level or tier). Every change is logged.`}
        actions={<ExternalButton href="/quote/">Quote builder{settings.public_builder_live ? '' : ' (preview)'}</ExternalButton>}
      >
        <StatGrid>
          <Stat
            hero
            label="Public builder"
            value={settings.public_builder_live ? 'Live' : 'Off'}
            sub={settings.public_builder_live ? 'anyone can quote at /quote/' : 'staff preview only'}
            help="Live: anyone can price a roof on our website at /quote/, and the online shop sends people there. Off: only signed-in staff can see it, as a preview. Switch it under Settings."
          />
          <Stat
            label="Live offer"
            value={`${settings.offer_discount_pct}%`}
            sub={`held ${settings.offer_hours} h · ${settings.auto_reoffer ? 'auto re-offer on' : 'buyer refreshes'}`}
            tone="info"
            help="The discount every quote gets unless a bigger one applies, and how many hours (h) the price holds. “Auto re-offer on”: we price ended customer quotes again and email them, once."
          />
          <Stat
            label="Retail Crazy Seal"
            value={`$${num(list.retail.seal)}/gal`}
            sub={`project $${list.bands.map((b) => num(b.perGallon)).join(' / ')}`}
            tone="info"
            help="The full price of one gallon of Crazy Seal for RVs and small roofs. The “project” numbers are the lower prices per gallon for bigger roofs, one for each size band."
          />
          <Stat
            label="Free shipping"
            value={`$${num(settings.free_shipping_over)}–$${num(settings.free_shipping_under)}`}
            sub="freight above"
            tone="info"
            help="Orders between these two amounts (after the discount) ship free. Below the first, the buyer pays shipping at checkout. From the second, it ships by freight truck and staff add the price."
          />
          <Stat
            label="Order discounts"
            value={settings.job_discounts.length ? settings.job_discounts.map((j) => `${j.pct}%`).join(' / ') : 'None'}
            sub={settings.job_discounts.map((j) => `${j.minOrders}+`).join(' / ') || undefined}
            tone="dealers"
            help={`Discounts contractors get for how many orders they have placed with us. ${
              firstJob ? `“${firstJob.minOrders}+” means ${firstJob.minOrders} orders or more. ` : ''
            }Cancelled and test orders don’t count.`}
          />
          <Stat
            label="Active tiers"
            value={num(tiers.filter((t) => t.active).length)}
            sub={`${num(overrides)} price book override${overrides === 1 ? '' : 's'}`}
            tone="dealers"
            help="How many discount tiers are switched on (see Tiers). The line below counts product sizes in the Price book with their own cost, a fixed price, or turned off."
          />
        </StatGrid>
      </PageHeader>

      <div className="mb-2">
        <Panel
          title="Price list"
          meta={settings.has_price_list ? 'retail and project prices, costs and order discounts' : 'built-in 2027 prices: can’t be changed until a developer updates the database'}
          tone="sales"
          help="The main prices and costs every quote uses. Change the boxes, check the margin table at the bottom, then press Save price list."
        >
          <PriceListEditor priceList={settings.price_list} jobDiscounts={settings.job_discounts} offerPct={settings.offer_discount_pct} saved={settings.has_price_list} />
        </Panel>
      </div>

      <div className="grid items-start gap-2 2xl:grid-cols-2">
        <Panel
          title="Settings"
          meta={settings.updated_at ? `Last changed ${dateTime(settings.updated_at)}${settings.updated_by ? ` by ${settings.updated_by}` : ''}` : undefined}
          tone="sales"
          help={{
            what: 'Rules for how quotes are priced and followed up. Press Save settings when you are done.',
            points: [
              'Public quote builder is live: when on, the online shop on our website sends everyone to the quote builder instead.',
              'Re-offer expired quotes: when on, once a day we price ended customer quotes again at today’s prices and email the buyer, once per quote.',
              'Every change is saved in the Change log.',
            ],
          }}
        >
          <SettingsForm settings={settings} />
        </Panel>

        <div className="grid content-start gap-2">
          <Panel
            title="Needs Qualified"
            meta={qualified == null ? 'contractor discounts that wait for getting started' : `${num(qualified)} contractor${qualified === 1 ? ' is' : 's are'} Qualified`}
            tone="dealers"
            help={{
              what: 'Contractor discounts that a contractor gets only once they’re Qualified: they finished the short getting-started steps in their portal, or staff marked them Qualified on their page.',
              points: [
                'Nothing ticked: no discount waits for Qualified. This is how it starts.',
                'Ticked: a new contractor doesn’t get that discount on quotes until they’re Qualified. Quotes already priced keep their price.',
                'Contractors who already get it when you tick it keep their discounts: all of them, including any you tick later. They still go through getting started like everyone.',
                'To give someone their discounts now, use Keep their discounts (or Mark Qualified) on their page.',
                'The sale everyone gets, public tiers and a staff price still apply as usual.',
              ],
            }}
          >
            <QualifiedDiscountsForm initial={settings.qualified_discounts} available={settings.has_onboarding_gate} />
            {settings.has_onboarding_gate && !onboarding.video && (
              <p className="border-t border-adm-line px-3 py-2 text-[12px] text-adm-muted">
                No welcome video yet. Until one is added in Contractors &gt; Training, contractors finish getting started without watching it.
              </p>
            )}
          </Panel>
          <Panel
            title="Tiers"
            tone="dealers"
            help={{
              what: 'Named discounts, like “Military 20%”.',
              points: [
                'Contractor tiers are given to one contractor at a time, on that contractor’s page.',
                'Public tiers go to anyone whose quote reaches the minimum, counted at full price (before any discount).',
                'A quote gets only its single best discount. Tiers never add to other discounts.',
              ],
            }}
          >
            <TiersEditor tiers={tiers} usage={usage} />
          </Panel>
          <Panel
            title="Change log"
            meta={`${log.length} most recent`}
            help={{
              what: 'Every change to prices, costs, tiers and settings, newest first, with who made it and when.',
              points: [
                'cost: a product size in the Price book. tier: a tier. settings: the settings or the Price list.',
                'contractor: one contractor’s tier, payment terms, sales rep or Qualified.',
              ],
            }}
          >
            {log.length ? (
              <ul className="max-h-[26rem] divide-y divide-adm-line-soft overflow-y-auto">
                {log.map((l) => (
                  <li key={l.id} className="px-3 py-1.5 text-[12.5px]">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <Badge tone={l.subject === 'cost' ? 'gold' : l.subject === 'tier' ? 'info' : l.subject === 'contractor' ? 'warn' : 'neutral'}>{l.subject}</Badge>
                      <span className="text-adm-text">{l.summary}</span>
                    </span>
                    <span className="block text-[11px] text-adm-muted">
                      {dateTime(l.at)} · {l.actor_name || l.actor_email || 'Someone'}
                      {l.changes ? ` · ${changeText(l.changes)}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <Empty>No changes yet.</Empty>
            )}
          </Panel>
        </div>
      </div>

      <div className="mt-2">
        <Panel
          title="Price book"
          meta="Optional overrides per variant: off, its own cost, or a fixed price at cost × markup. Save each row."
          tone="sales"
          help={{
            what: 'Special rules for one product size, when the Price list isn’t enough. Most rows stay empty.',
            points: [
              'Cost override: our own cost for this size. It changes the margin, and the price if a markup is set.',
              'Fixed markup: a number like 2. The price becomes our cost × that number on every quote, instead of the Price list.',
              'Untick “Use” to stop quotes using this size. Press Save on each row you change.',
            ],
          }}
        >
          {!catalog ? (
            <Empty>Shopify’s catalog couldn’t be read just now. Reload to try again.</Empty>
          ) : rows.length ? (
            <PriceBookEditor rows={rows} />
          ) : (
            <Empty>The builder’s products aren’t in the Shopify catalog.</Empty>
          )}
        </Panel>
      </div>
    </>
  )
}
