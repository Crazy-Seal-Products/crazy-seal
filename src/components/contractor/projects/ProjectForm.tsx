'use client'

import { startTransition, useActionState, useId, useState } from 'react'
import { motion } from 'framer-motion'
import { Loader2, Save } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import type { CustomerOption } from '@/lib/contractor/customers'
import type { PortalResult } from '@/lib/contractor/guard'
import { createProject, updateProject } from '@/lib/contractor/project-actions'
import { CUSTOMER_TYPES, PROJECT_SOURCES, ROOF_COLORS, ROOF_TYPES, type ProjectRow } from '@/lib/contractor/types'
import { InfoTip, portalButton, portalGhostButton, portalInput, type Help } from '@/components/portal/ui'
import { Field, FormNotice, OPTION_STYLE, teamFor, withCurrent, type TeamOption } from './kit'
import { useShowPrices } from '../prices'

type CustomerMode = 'existing' | 'new' | 'none'

export interface ProjectFormProps {
  mode: 'create' | 'edit'
  project?: ProjectRow
  customers: CustomerOption[]
  team: TeamOption[]
  /** May add a customer inline (customers.edit). */
  canAddCustomer: boolean
  /** May pick who it's assigned to (sales.view_all); sales reps' projects are their own. */
  canAssign: boolean
  /** The signed-in member, the default assignee. */
  me: string | null
  defaultCustomerId?: string
  /** The project's current customer when it isn't in `customers` (someone else's). */
  currentCustomer?: { id: string; name: string } | null
  onDone?: () => void
  onCancel?: () => void
}

function Section({ title, help, children }: { title: string; help?: Help; children: React.ReactNode }) {
  return (
    <fieldset className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
      <legend className="mb-3 flex w-full items-center gap-3 text-[11px] font-bold uppercase tracking-[0.22em] text-[var(--p-kicker,#F9EA1C)]">
        {help ? (
          <span className="inline-flex items-center gap-0.5">
            {title}
            <InfoTip label={title} help={help} size="xs" className="-my-1.5" />
          </span>
        ) : (
          title
        )}
        <span aria-hidden="true" className="h-px flex-1 bg-gradient-to-r from-[var(--p-line,rgba(255,255,255,0.1))] to-transparent" />
      </legend>
      {children}
    </fieldset>
  )
}

/**
 * New project (on /portal/projects/new/) or Edit details (on the project
 * page): the customer (pick one, add one, or none yet), the roof, the sale and
 * the site address.
 */
export function ProjectForm({
  mode,
  project,
  customers,
  team,
  canAddCustomer,
  canAssign,
  me,
  defaultCustomerId,
  currentCustomer,
  onDone,
  onCancel,
}: ProjectFormProps) {
  const prices = useShowPrices()
  const [state, formAction, pending] = useActionState<PortalResult | null, FormData>(async (prev, fd) => {
    const result = mode === 'create' ? await createProject(prev, fd) : await updateProject(prev, fd)
    if (result.ok && onDone) onDone()
    return result
  }, null)

  const options = currentCustomer && !customers.some((c) => c.id === currentCustomer.id) ? [{ ...currentCustomer, detail: '' }, ...customers] : customers
  const initialCustomer = project?.customer_id ?? (defaultCustomerId && options.some((c) => c.id === defaultCustomerId) ? defaultCustomerId : '')
  // Someone with no customers to pick (a Team member without Customers) starts on "No customer yet", not an empty list.
  const [customerMode, setCustomerMode] = useState<CustomerMode>(
    mode === 'edit' ? (project?.customer_id ? 'existing' : 'none') : options.length ? 'existing' : canAddCustomer ? 'new' : 'none',
  )
  const [customerId, setCustomerId] = useState(initialCustomer)
  const [newName, setNewName] = useState('')
  const [roofType, setRoofType] = useState(project?.roof_type ?? '')
  const formId = useId()

  const customerName = customerMode === 'existing' ? options.find((c) => c.id === customerId)?.name : customerMode === 'new' ? newName.trim() : ''
  const namePlaceholder = `${customerName || 'Customer'}: ${roofType || 'roof'}`
  const site = project?.site ?? null
  const modes: { key: CustomerMode; label: string }[] = [
    ...(options.length ? [{ key: 'existing' as const, label: 'Existing customer' }] : []),
    ...(canAddCustomer ? [{ key: 'new' as const, label: 'New customer' }] : []),
    { key: 'none', label: 'No customer yet' },
  ]

  return (
    <form
      onSubmit={(e) => {
        // Submitting by hand keeps what was typed when the server sends back an error.
        e.preventDefault()
        const fd = new FormData(e.currentTarget)
        startTransition(() => formAction(fd))
      }}
      className="space-y-7"
    >
      {project && <input type="hidden" name="id" value={project.id} />}
      <input type="hidden" name="customer_mode" value={customerMode} />

      <Section
        title="Customer"
        help={
          canAddCustomer
            ? 'Who the job is for. Pick a customer you have, add a new one here, or leave it for later. A new customer is saved to your Customers list too.'
            : options.length
              ? 'Who the job is for. Pick a customer you have, or leave it for later.'
              : 'Who the job is for. Leave it for later: someone at your company who has Customers can add one.'
        }
      >
        {/* A pill row when the form has the room; narrower, equal boxes side by side, so it never wraps into a lumpy pill. */}
        <div className="@container sm:col-span-2">
          <div className="grid auto-cols-fr grid-flow-col gap-1 rounded-2xl border border-[var(--p-line,rgba(255,255,255,0.1))] bg-black/20 p-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] @md:inline-flex @md:w-fit @md:rounded-full">
            {modes.map((m) => {
              const on = customerMode === m.key
              return (
                <button
                  key={m.key}
                  type="button"
                  onClick={() => setCustomerMode(m.key)}
                  aria-pressed={on}
                  className={twMerge(
                    'relative rounded-xl px-2 py-1.5 text-center text-xs font-semibold leading-tight transition-colors duration-300 @md:rounded-full @md:px-3.5 @md:leading-normal',
                    on ? 'text-[var(--p-primary-ink,#fff)]' : 'text-[var(--p-muted,#9DA3AB)] hover:text-[var(--p-ink,#fff)]',
                  )}
                >
                  {on && (
                    <motion.span
                      layoutId={`customer-mode-${formId}`}
                      className="absolute inset-0 rounded-xl bg-[var(--p-primary,#5BA411)] bg-[image:var(--p-primary-grad)] shadow-[var(--p-glow)] @md:rounded-full"
                      transition={{ type: 'spring', stiffness: 480, damping: 36 }}
                    />
                  )}
                  <span className="relative">{m.label}</span>
                </button>
              )
            })}
          </div>
        </div>
        {customerMode === 'existing' && (
          <Field label="Customer" className="sm:col-span-2">
            <select name="customer_id" value={customerId} onChange={(e) => setCustomerId(e.target.value)} required className={portalInput}>
              <option value="" disabled style={OPTION_STYLE}>
                {options.length ? 'Pick a customer' : 'No customers yet'}
              </option>
              {options.map((c) => (
                <option key={c.id} value={c.id} style={OPTION_STYLE}>
                  {c.detail ? `${c.name} · ${c.detail}` : c.name}
                </option>
              ))}
            </select>
          </Field>
        )}
        {customerMode === 'new' && (
          <>
            <Field label="Customer name *">
              <input name="customer_name" required maxLength={160} value={newName} onChange={(e) => setNewName(e.target.value)} className={portalInput} />
            </Field>
            <Field label="Type" help="What kind of customer they are. It’s only a label to help you sort them.">
              <select name="customer_type" defaultValue="RV owner" className={portalInput}>
                {CUSTOMER_TYPES.map((t) => (
                  <option key={t} value={t} style={OPTION_STYLE}>
                    {t}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Contact name" help="The person you deal with, if it’s not the customer, like a building’s manager. New proposals are made out to them.">
              <input name="customer_contact_name" maxLength={120} className={portalInput} />
            </Field>
            <Field label="Email">
              <input name="customer_email" type="email" maxLength={200} className={portalInput} />
            </Field>
            <Field label="Phone">
              <input name="customer_phone" type="tel" maxLength={40} className={portalInput} />
            </Field>
          </>
        )}
      </Section>

      <Section title="Project">
        <Field
          label={mode === 'edit' ? 'Project name *' : 'Project name'}
          className="sm:col-span-2"
          hint={mode === 'create' ? 'Leave blank to use the customer and roof.' : undefined}
          help="A short name you’ll know this job by. It shows on the board and in lists."
        >
          <input name="name" maxLength={160} required={mode === 'edit'} defaultValue={project?.name ?? ''} placeholder={namePlaceholder} className={portalInput} />
        </Field>
        <Field label="Roof type" help="The kind of roof. A new materials quote for this job starts from it.">
          <select name="roof_type" value={roofType} onChange={(e) => setRoofType(e.target.value)} className={portalInput}>
            <option value="" style={OPTION_STYLE}>
              Not sure yet
            </option>
            {withCurrent(ROOF_TYPES, project?.roof_type).map((r) => (
              <option key={r} value={r} style={OPTION_STYLE}>
                {r}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Color" help="The color of the top coat. A new materials quote for this job starts with it.">
          <select name="color" defaultValue={project?.color ?? ''} className={portalInput}>
            <option value="" style={OPTION_STYLE}>
              Not picked yet
            </option>
            {withCurrent(ROOF_COLORS, project?.color).map((c) => (
              <option key={c} value={c} style={OPTION_STYLE}>
                {c}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Roof area (sq ft)" help="How big the roof is, in square feet. A new materials quote for this job starts with it.">
          <input name="sqft" inputMode="numeric" min={0} type="number" defaultValue={project?.sqft ?? ''} className={portalInput} />
        </Field>
        <Field label="Seams (ft)" help="How many feet of seams need sealing. A new materials quote for this job starts with it on a flat roof; an RV quote doesn’t ask for seams.">
          <input name="seams" inputMode="numeric" min={0} type="number" defaultValue={project?.seams ?? ''} className={portalInput} />
        </Field>
        {/* Without See prices there's no Value box, and saving keeps the job's value as it is. */}
        {prices && (
          <Field
            label="Value ($)"
            hint="The job’s price to your customer. Your Pipeline totals add it up."
            help="The whole price you’re charging your customer for this job, in dollars. While the job is in Lead, Quoted or Won, it counts in the big number at the top of your Pipeline. Each step’s column adds up its jobs too. Quotes don’t change it."
          >
            <input name="value" inputMode="decimal" min={0} step="0.01" type="number" defaultValue={project?.value || ''} className={portalInput} />
          </Field>
        )}
        <Field label="Expected close" help="The day you expect your customer to say yes. It shows on the job’s card while it’s in Lead, Quoted or Won.">
          <input name="expected_close" type="date" defaultValue={project?.expected_close ?? ''} className={portalInput} />
        </Field>
        <Field label="Source" help="How the job found you. “Crazy Seal page” means a quote request from your page on the Crazy Seal website.">
          <select name="source" defaultValue={project?.source ?? ''} className={portalInput}>
            <option value="" style={OPTION_STYLE}>
              —
            </option>
            {withCurrent(PROJECT_SOURCES, project?.source).map((s) => (
              <option key={s} value={s} style={OPTION_STYLE}>
                {s}
              </option>
            ))}
          </select>
        </Field>
        {canAssign ? (
          <Field label="Assigned to" help="Who on your team owns this job. Someone who doesn’t see everyone’s work sees only the jobs assigned to them or that they added.">
            <select name="assigned_to" defaultValue={mode === 'edit' ? (project?.assigned_to ?? '') : (me ?? '')} className={portalInput}>
              <option value="" style={OPTION_STYLE}>
                Unassigned
              </option>
              {teamFor(team, mode === 'edit' ? project?.assigned_to : null).map((m) => (
                <option key={m.id} value={m.id} style={OPTION_STYLE}>
                  {m.name} · {m.role}
                </option>
              ))}
            </select>
          </Field>
        ) : (
          <div className="hidden sm:block" />
        )}
        {mode === 'edit' && (
          <>
            <Field label="Crew" help="Who’s doing the install: a crew name or the people on it. It shows on the Jobs page.">
              <input name="crew" maxLength={120} defaultValue={project?.crew ?? ''} className={portalInput} />
            </Field>
            <Field label="Start date" help="The day the crew starts. It fills in by itself when the job moves to Installing, if it’s empty.">
              <input name="start_date" type="date" defaultValue={project?.start_date ?? ''} className={portalInput} />
            </Field>
            <Field label="Operations lead" help="The person on your team who runs the install. Their name shows on the Jobs page.">
              <select name="ops_lead_id" defaultValue={project?.ops_lead_id ?? ''} className={portalInput}>
                <option value="" style={OPTION_STYLE}>
                  —
                </option>
                {teamFor(team, project?.ops_lead_id).map((m) => (
                  <option key={m.id} value={m.id} style={OPTION_STYLE}>
                    {m.name} · {m.role}
                  </option>
                ))}
              </select>
            </Field>
          </>
        )}
        <Field label="Notes" className="sm:col-span-2">
          <textarea name="notes" rows={3} maxLength={4000} defaultValue={project?.notes ?? ''} className={portalInput} />
        </Field>
      </Section>

      <Section title="Site address" help="Where the roof is. A new materials quote for this job uses it as the ship-to address.">
        <Field label="Street" className="sm:col-span-2">
          <input name="site_street" maxLength={200} defaultValue={site?.street ?? ''} autoComplete="street-address" className={portalInput} />
        </Field>
        <Field label="City">
          <input name="site_city" maxLength={100} defaultValue={site?.city ?? ''} autoComplete="address-level2" className={portalInput} />
        </Field>
        <div className="grid grid-cols-2 gap-3.5">
          <Field label="State">
            <input name="site_state" maxLength={40} defaultValue={site?.state ?? ''} autoComplete="address-level1" className={portalInput} />
          </Field>
          <Field label="ZIP">
            <input name="site_zip" maxLength={20} defaultValue={site?.zip ?? ''} autoComplete="postal-code" className={portalInput} />
          </Field>
        </div>
      </Section>

      <div className="space-y-3">
        <FormNotice state={state && !state.ok ? state : null} />
        <div className="flex flex-wrap justify-end gap-2">
          {onCancel && (
            <button type="button" onClick={onCancel} className={portalGhostButton}>
              Cancel
            </button>
          )}
          <button type="submit" disabled={pending} className={portalButton}>
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            {mode === 'create' ? 'Create project' : 'Save changes'}
          </button>
        </div>
      </div>
    </form>
  )
}
