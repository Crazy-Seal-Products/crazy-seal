import Link from 'next/link'
import { adminCan, getPortalAdmin } from '@/lib/portal/admin/auth'
import { dateShort } from '@/lib/portal/admin/format'
import { getOnboarding, KEPT_ALREADY_HAD, QUALIFIED_BY_ONBOARDING, stepsDone } from '@/lib/onboarding/data'
import { GATED_DISCOUNT_INFO } from '@/lib/onboarding/gate'
import { onboardingProgress, requiredSteps, STEP_INFO } from '@/lib/onboarding/steps'
import { getPricingSettings } from '@/lib/pricing/settings'
import { BoxSection } from '../PageBox'
import { Badge, Empty } from '../ui'
import { KeptDiscountsControl } from './KeptDiscountsControl'
import { QualifiedControls } from './QualifiedControls'

/** The Getting started tab's "?" note (the tab on the contractor's admin page carries it). */
export function onboardingHelp(name: string) {
  return {
    what: `The short getting-started steps ${name} takes in their portal. Finishing them makes them Qualified.`,
    points: [
      'The four steps are practice: build a quote, a pretend order, a sample warranty, then a look at their branding. Nothing real is made.',
      'A new contractor (no Crazy Seal orders yet) sees only Get started, Crazy Curtis and Account until the steps are done. Mark Qualified or Keep their discounts opens the rest of their portal.',
      'Steps count only when someone on their team does them. Doing them in View as doesn’t count.',
      'Mark Qualified: their discounts that need Qualified apply from their next quote, for example after a first order by phone.',
      'Take away Qualified: those discounts stop (unless they keep their discounts), and they start the steps again.',
      'Keeps their discounts: they already had a discount when Pricing ticked it, or staff kept it. Their discounts apply, and they still go through the steps.',
      'Which discounts need Qualified is set on the Pricing page.',
    ],
  }
}

/**
 * Getting started on a contractor's admin page (its own tab of the page's box): Qualified (when, and whether
 * they finished it or staff marked it), each step with who did it and when,
 * which discounts wait for Qualified, and Mark Qualified / Take away
 * Qualified. Loads its own data so the page only has to place it.
 */
export async function ContractorOnboardingPanel({ contractorId, name }: { contractorId: string; name: string }) {
  const [record, settings, canPricing, admin] = await Promise.all([
    // A failed read loses this panel only, never the contractor's whole page.
    getOnboarding(contractorId).catch((err) => {
      console.error('[onboarding] admin panel', err)
      return null
    }),
    getPricingSettings().catch(() => null),
    adminCan('pricing'),
    getPortalAdmin(),
  ])
  // The same rule setContractorQualified checks: with "Admins only" on in Pricing, only an Admin or Developer.
  const canChange = admin?.role === 'admin' || admin?.role === 'developer' || (settings != null && !settings.account_terms_admin_only)
  if (!record) {
    return (
      <BoxSection flush>
        <Empty>Getting started couldn’t be loaded just now. Reload the page to try again.</Empty>
      </BoxSection>
    )
  }
  if (!record.available) {
    return (
      <BoxSection flush>
        <Empty>Getting started isn’t switched on yet: it needs a database update first (migration 065). Ask a developer.</Empty>
      </BoxSection>
    )
  }

  const done = stepsDone(record)
  const progress = onboardingProgress(done)
  const gated = settings?.qualified_discounts ?? []
  const qualified = Boolean(record.qualifiedAt)
  const meta = qualified
    ? `Qualified ${dateShort(record.qualifiedAt!)} · ${record.qualifiedBy === QUALIFIED_BY_ONBOARDING ? 'finished getting started' : `marked by ${record.qualifiedBy ?? 'staff'}`}`
    : progress.done
      ? `${progress.done} of ${progress.total} steps done`
      : 'not started'

  return (
    <BoxSection
      flush
      meta={meta}
      actions={qualified ? <Badge tone="good">Qualified</Badge> : <Badge tone={progress.done ? 'warn' : 'neutral'}>{progress.done ? 'In progress' : 'Not started'}</Badge>}
    >
      <ol className="divide-y divide-adm-line-soft">
        {requiredSteps().map((step, i) => {
          const row = record.steps[step]
          return (
            <li key={step} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-4 py-1.5 text-[12.5px] @lg:px-6">
              <span className="w-5 shrink-0 text-right tabular-nums text-adm-muted">{i + 1}.</span>
              <span className="min-w-0 flex-1 text-adm-ink">{STEP_INFO[step].title}</span>
              {row ? (
                <span className="text-adm-muted">
                  {dateShort(row.at)}
                  {row.byName ? ` · ${row.byName}` : ''}
                </span>
              ) : (
                <span className="text-adm-faint">not yet</span>
              )}
            </li>
          )
        })}
      </ol>
      <div className="space-y-2 border-t border-adm-line px-4 py-3 @lg:px-6">
        <p className="text-[12px] text-adm-muted">
          Needs Qualified: {gated.length ? gated.map((d) => GATED_DISCOUNT_INFO[d].label.toLowerCase()).join(' and ') : 'no discounts yet'}
          {canPricing && (
            <>
              {' · '}
              <Link href="/portal/admin/pricing/" className="text-adm-blue-bright hover:underline">
                change on Pricing
              </Link>
            </>
          )}
          {record.note ? ` · Last note: ${record.note}` : ''}
        </p>
        {(record.discountsKeptAt || (gated.length > 0 && !qualified)) && (
          <p className="text-[12px] text-adm-muted">
            {record.discountsKeptAt
              ? `Keeps their discounts since ${dateShort(record.discountsKeptAt)} · ${record.discountsKeptBy === KEPT_ALREADY_HAD ? 'they already had one when Pricing ticked it' : `kept by ${record.discountsKeptBy ?? 'staff'}`}`
              : 'Their discounts that need Qualified wait until they finish getting started.'}
          </p>
        )}
        {canChange ? (
          <>
            <QualifiedControls contractorId={contractorId} name={name} qualified={qualified} kept={Boolean(record.discountsKeptAt)} />
            {(record.discountsKeptAt ? record.discountsKeptBy !== KEPT_ALREADY_HAD : gated.length > 0 && !qualified) && (
              <KeptDiscountsControl contractorId={contractorId} name={name} kept={Boolean(record.discountsKeptAt)} canStop={record.discountsKeptBy !== KEPT_ALREADY_HAD} />
            )}
          </>
        ) : (
          <p className="text-[12px] text-adm-muted">Only an Admin can change Qualified or keep their discounts (Pricing says only Admins change tiers and terms). Ask an Admin.</p>
        )}
      </div>
    </BoxSection>
  )
}
