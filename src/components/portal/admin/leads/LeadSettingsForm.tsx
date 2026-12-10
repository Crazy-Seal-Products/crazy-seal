'use client'

import { useActionState } from 'react'
import { Loader2 } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { saveLeadSettings, type LeadSettingsState } from '@/lib/portal/admin/lead-actions'
import type { LeadSettings } from '@/lib/portal/admin/lead-settings'
import { InfoTip } from '../InfoTip'
import { BUTTON, inputCls, labelCls } from '../styles'
import { Panel } from '../ui'

/** Leads › Settings: what makes a lead hot, and the alerts sales reps get. */
export function LeadSettingsForm({ settings, repCount }: { settings: LeadSettings; repCount: number }) {
  const [state, action, pending] = useActionState<LeadSettingsState, FormData>(saveLeadSettings, null)
  const disabled = pending || !settings.stored
  // After a refusal the form shows what was typed (React resets a form to its defaults after it is sent).
  const typed = state && !state.ok ? state.values : undefined
  const text = (name: string, saved: string) => (typed ? (typed[name] ?? '') : saved)
  const ticked = (name: string, saved: boolean) => (typed ? typed[name] === 'on' : saved)
  const picked = (name: string, value: string, saved: string) => (typed ? typed[name] === value : saved === value)
  const check = 'mt-0.5 h-4 w-4 shrink-0 rounded border-adm-line accent-[var(--adm-blue)]'

  return (
    <form action={action} className="grid gap-2 lg:grid-cols-2">
      <Panel
        title="Hot leads"
        tone="dealers"
        help={{
          what: 'A hot lead gets a gold edge and a label on the board and the list, and sorts to the top of its column. Only open leads can be hot.',
          points: ['Each rule below is one reason a lead can be hot. Set an amount or hours to 0 to turn that rule off.'],
        }}
      >
        <div className="grid gap-3 px-3 py-3">
          <label className="flex items-start gap-2 text-[12.5px] text-adm-text">
            <input type="checkbox" name="hot_wants_call" defaultChecked={ticked('hot_wants_call', settings.hotWantsCall)} disabled={disabled} className={check} />
            <span>
              <span className="font-medium text-adm-ink">The buyer asked for a call</span>
              <span className="block text-[11.5px] text-adm-muted">They pressed “Talk to a specialist” or “Speak to a sales rep” on their quote. It stays hot until someone presses “Called them” or moves the lead to another stage.</span>
            </span>
          </label>
          <label className={labelCls}>
            <span className="inline-flex items-center gap-0.5">
              A quote of at least ($)
              <InfoTip label="Quote amount" help="An open quote this big or bigger makes the lead hot. 0 turns this off." size="xs" />
            </span>
            <input name="hot_quote_over" inputMode="decimal" defaultValue={text('hot_quote_over', String(settings.hotQuoteOver))} disabled={disabled} className={twMerge(inputCls, 'max-w-[10rem]')} />
          </label>
          <label className={labelCls}>
            <span className="inline-flex items-center gap-0.5">
              The price lock ends within (hours)
              <InfoTip label="Hours" help="An open quote whose price lock (the time its price is held) ends within this many hours makes the lead hot. 0 turns this off." size="xs" />
            </span>
            <input name="hot_expiring_hours" type="number" min={0} max={720} step={1} defaultValue={text('hot_expiring_hours', String(settings.hotExpiringHours))} disabled={disabled} className={twMerge(inputCls, 'max-w-[10rem]')} />
          </label>
        </div>
      </Panel>

      <Panel
        title="Alerts for sales reps"
        tone="sales"
        help={{
          what: 'Messages to the sales reps, so a new lead is picked up quickly.',
          points: [
            `They go to every active login with the Sales rep role (${repCount} now).`,
            'Reps always see new and assigned leads in the admin. These alerts are extra.',
            'Nothing is sent to customers.',
          ],
        }}
      >
        <div className="grid gap-3 px-3 py-3">
          <label className="flex items-start gap-2 text-[12.5px] text-adm-text">
            <input type="checkbox" name="alerts_on" defaultChecked={ticked('alerts_on', settings.alertsOn)} disabled={disabled} className={check} />
            <span>
              <span className="font-medium text-adm-ink">Alert every sales rep when a new lead comes in</span>
              <span className="block text-[11.5px] text-adm-muted">Off until you turn it on.</span>
            </span>
          </label>
          <fieldset className="grid gap-1.5" disabled={disabled}>
            <legend className="mb-1 text-[11px] font-medium text-adm-muted">Which new leads</legend>
            <label className="flex items-center gap-2 text-[12.5px] text-adm-text">
              <input type="radio" name="alert_leads" value="quote" defaultChecked={picked('alert_leads', 'quote', settings.alertLeads)} className={check} />
              Quote leads only (the website’s quote builder and its quote forms)
            </label>
            <label className="flex items-center gap-2 text-[12.5px] text-adm-text">
              <input type="radio" name="alert_leads" value="all" defaultChecked={picked('alert_leads', 'all', settings.alertLeads)} className={check} />
              Every website lead, contact messages too
            </label>
          </fieldset>
          <label className={labelCls}>
            <span className="inline-flex items-center gap-0.5">
              Send alerts by
              <InfoTip label="Send alerts by" help="Email goes to each rep’s login email. Text messages are planned and will be added here when they’re ready." size="xs" />
            </span>
            <select name="alert_channel" defaultValue={text('alert_channel', settings.alertChannel)} disabled={disabled} className={twMerge(inputCls, 'max-w-[14rem]')}>
              <option value="email">Email</option>
              <option value="text" disabled>
                Text message (coming later)
              </option>
            </select>
          </label>
          <label className="flex items-start gap-2 text-[12.5px] text-adm-text">
            <input type="checkbox" name="assign_email" defaultChecked={ticked('assign_email', settings.assignEmail)} disabled={disabled} className={check} />
            <span>
              <span className="font-medium text-adm-ink">Email a rep when an admin assigns them a lead</span>
              <span className="block text-[11.5px] text-adm-muted">They always see it on Leads, with a number beside Leads in the menu.</span>
            </span>
          </label>
        </div>
      </Panel>

      <div className="flex flex-wrap items-center gap-2 lg:col-span-2">
        <button type="submit" disabled={disabled} className={BUTTON.gold}>
          {pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          Save settings
        </button>
        {state && <span role={state.ok ? 'status' : 'alert'} className={twMerge('text-[12px]', state.ok ? 'text-adm-green' : 'text-adm-red')}>{state.ok ? state.message : state.error}</span>}
        {!settings.stored && <span className="text-[12px] text-adm-warn">These can be saved once the database update for lead owners (058) is applied. The values shown are the defaults.</span>}
      </div>
    </form>
  )
}
