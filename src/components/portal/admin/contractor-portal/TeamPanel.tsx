'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { UserPlus } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import {
  addContractorPerson,
  removeContractorMember,
  resendContractorInvite,
  setContractorMemberAccess,
  setContractorMemberRole,
  setContractorMemberSwitches,
} from '@/lib/portal/admin/contractor-portal-actions'
import { ACCESS_INFO, ACCESS_KEYS, accessFromRole, accessSummary, DEFAULT_MEMBER_ACCESS, isLegacyRole, neededBy, normalizeAccess, ROLE_INFO, TEAM_ROLES, type AccessKey, type ContractorRole } from '@/lib/contractor/roles'
import { lockedReason } from '@/components/contractor/team/AccessSwitches'
import { InfoTip } from '../InfoTip'
import type { TeamMember } from '@/lib/contractor/types'
import { shortDate, sinceLabel } from '@/lib/contractor/dates'
import { MAGIC_LINK_MINUTES } from '@/lib/pro/config'
import { ActionButton, SaveState, StatusSelect, type ActionResult } from '../controls'
import { BoxSection } from '../PageBox'
import { ViewAsButton } from '../ViewAsButton'
import { BUTTON, inputCls, labelCls } from '../styles'
import { Badge, Empty, Table, TBody, Td, Th, THead, Tr } from '../ui'

// Staff give Owner, Admin or Team member, like the contractor's own Team page; someone who still has one of
// the old fixed roles sees it in their row until they're moved.
const ROLE_OPTIONS = TEAM_ROLES.map((r) => ({ key: r, label: ROLE_INFO[r].label }))
const roleOptionsFor = (role: ContractorRole) => (isLegacyRole(role) ? [{ key: role, label: `${ROLE_INFO[role].label} (older role)` }, ...ROLE_OPTIONS] : ROLE_OPTIONS)

const STATUS_BADGE: Record<TeamMember['status'], { tone: 'good' | 'warn' | 'bad'; label: string }> = {
  active: { tone: 'good', label: 'Active' },
  invited: { tone: 'warn', label: 'Invited' },
  disabled: { tone: 'bad', label: 'Access off' },
}

/**
 * The contractor's portal team in the admin (a part of the contractor page's box): each person's
 * role and access, resend and remove, and "Add person" (usually their owner, who gets an email
 * to set a password). Actions are in contractor-portal-actions.
 */
export function TeamPanel({
  contractorId,
  members,
  suggested,
  actions,
  canViewAs = false,
}: {
  contractorId: string
  members: TeamMember[]
  /** Prefills Add person when the team is empty: the contact on the contractor record. */
  suggested: { email: string; name: string } | null
  actions?: React.ReactNode
  /** This staff member may use View as: each person gets a button to open the portal as them. */
  canViewAs?: boolean
}) {
  const [adding, setAdding] = useState(members.length === 0)
  // "Has an owner" means an active owner, as everywhere (hasActiveOwner in link.ts).
  const owners = members.filter((m) => m.role === 'owner' && m.status === 'active').length

  return (
    <BoxSection
      title="Contractor portal"
      meta={members.length ? `${members.length} on the team${owners ? '' : ' · no owner yet'}` : 'nobody on the team yet'}
      flush
      help={{
        what: 'Their own side of our website, where their team handles quotes, projects, orders and warranties. These are the people who can sign in to it.',
        points: [
          `“Add person” emails them a link to set a password. The link works for ${MAGIC_LINK_MINUTES} minutes; “Resend invite” sends a new one.`,
          '“Turn off” stops them opening this portal until it’s turned back on. “Remove” takes them off the team, but their login stays.',
          'You can’t remove, turn off or demote their only active owner. Your changes show in their activity log as Crazy Seal.',
        ],
      }}
      actions={
        <>
          {actions}
          {!adding && (
            <button type="button" onClick={() => setAdding(true)} className={BUTTON.default}>
              <UserPlus className="h-3.5 w-3.5" /> Add person
            </button>
          )}
        </>
      }
    >
      {members.length ? (
        <Table>
          <THead>
            <Th>Person</Th>
            <Th
              help={{
                what: 'What they can see and do in the portal. A change here saves right away.',
                points: [
                  'Owner: runs the company. Admin: the same, but can’t make or change owners.',
                  'Team member: only what’s switched on for them (open “What they can do” under the role). Their owner usually sets this on their own Team page.',
                  'Sales manager, Sales rep and Operations are older roles: nobody can be given them now, and whoever has one keeps its access until moved to Team member.',
                ],
              }}
            >
              Role
            </Th>
            <Th help="“Active”: can use the portal. “Invited”: hasn’t joined yet. “Access off”: can’t open this company’s portal until it’s turned back on.">
              Status
            </Th>
            <Th className="hidden @2xl:table-cell">Last sign-in</Th>
            <Th className="hidden @3xl:table-cell">Password</Th>
            <Th align="right"> </Th>
          </THead>
          <TBody>
            {members.map((m) => (
              <Tr key={m.pro_user_id}>
                <Td className="max-w-[16rem]">
                  <span className="block truncate font-semibold text-adm-ink">{m.name?.trim() || m.email}</span>
                  <span className="block truncate text-[11px] text-adm-muted">{m.email}</span>
                </Td>
                <Td>
                  <StatusSelect
                    key={m.role}
                    label={`Role for ${m.email}`}
                    value={m.role}
                    options={roleOptionsFor(m.role)}
                    confirm={(next) =>
                      next === 'owner'
                        ? `Make ${m.email} an owner of this contractor? Owners can do everything in their portal, including changing their team.`
                        : next === 'admin'
                          ? `Make ${m.email} an admin? Admins can do everything except change owners.`
                          : next === 'member' && m.role !== 'member'
                            ? `Make ${m.email} a Team member? They’ll start with: ${accessSummary(accessFromRole(m.role))}.`
                            : null
                    }
                    action={(role) => setContractorMemberRole(contractorId, m.pro_user_id, role)}
                  />
                  {m.role === 'member' && <SwitchesEditor contractorId={contractorId} member={m} />}
                </Td>
                <Td>
                  <Badge tone={STATUS_BADGE[m.status].tone}>{STATUS_BADGE[m.status].label}</Badge>
                </Td>
                <Td muted className="hidden @2xl:table-cell" title={m.last_login_at ?? undefined}>
                  {m.last_login_at ? `${shortDate(m.last_login_at)} · ${sinceLabel(m.last_login_at)}` : 'Never'}
                </Td>
                <Td muted className="hidden @3xl:table-cell">
                  {m.has_password ? 'Set' : 'Not yet'}
                </Td>
                <Td align="right">
                  <span className="inline-flex flex-wrap items-center justify-end gap-1.5">
                    {canViewAs && <ViewAsButton proUserId={m.pro_user_id} name={m.name?.trim() || m.email} />}
                    {m.status !== 'disabled' && (m.status === 'invited' || !m.has_password) && (
                      <ActionButton action={() => resendContractorInvite(contractorId, m.pro_user_id)} className="h-7 px-2 text-[11.5px]">
                        Resend invite
                      </ActionButton>
                    )}
                    <ActionButton
                      action={() => setContractorMemberAccess(contractorId, m.pro_user_id, m.status === 'disabled' ? 'on' : 'off')}
                      confirm={m.status === 'disabled' ? undefined : `Turn off ${m.email}’s portal access?`}
                      className="h-7 px-2 text-[11.5px]"
                    >
                      {m.status === 'disabled' ? 'Turn on' : 'Turn off'}
                    </ActionButton>
                    <ActionButton
                      tone="danger"
                      action={() => removeContractorMember(contractorId, m.pro_user_id)}
                      confirm={`Take ${m.email} off this contractor’s team? Their Pro Hub account stays.`}
                      className="h-7 px-2 text-[11.5px]"
                    >
                      Remove
                    </ActionButton>
                  </span>
                </Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      ) : (
        <Empty>
          Nobody can open this contractor’s portal yet. Add their owner below, or they can activate it themselves with Forgot password on the Pro Hub sign-in, using the email on this record.
        </Empty>
      )}
      {adding && <AddPersonForm contractorId={contractorId} suggested={members.length ? null : suggested} onClose={members.length ? () => setAdding(false) : undefined} />}
    </BoxSection>
  )
}

function AddPersonForm({
  contractorId,
  suggested,
  onClose,
}: {
  contractorId: string
  suggested: { email: string; name: string } | null
  onClose?: () => void
}) {
  const router = useRouter()
  const [email, setEmail] = useState(suggested?.email ?? '')
  const [name, setName] = useState(suggested?.name ?? '')
  const [role, setRole] = useState<ContractorRole>('owner')
  const [access, setAccess] = useState<AccessKey[]>([...DEFAULT_MEMBER_ACCESS])
  const [pending, start] = useTransition()
  const [result, setResult] = useState<ActionResult | null>(null)

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        setResult(null)
        start(async () => {
          const r = await addContractorPerson(contractorId, { email, name, role, access: role === 'member' ? access : undefined })
          setResult(r)
          if (r.ok) {
            setEmail('')
            setName('')
            router.refresh()
          }
        })
      }}
      className="grid gap-2 border-t border-adm-line px-4 py-3 @lg:px-6 @2xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_10rem_auto] @2xl:items-end"
    >
      <label className={labelCls}>
        <span>Email</span>
        <input type="email" required className={inputCls} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="owner@company.com" />
      </label>
      <label className={labelCls}>
        <span>Name</span>
        <input className={inputCls} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className={labelCls}>
        <span>Role</span>
        <select className={inputCls} value={role} onChange={(e) => setRole(e.target.value as ContractorRole)}>
          {ROLE_OPTIONS.map((o) => (
            <option key={o.key} value={o.key}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
      <span className="flex items-center gap-1.5">
        <button type="submit" disabled={pending || !email} className={BUTTON.gold}>
          Add and email invite
        </button>
        {onClose && (
          <button type="button" onClick={onClose} className={BUTTON.default}>
            Cancel
          </button>
        )}
      </span>
      {role === 'member' && (
        <fieldset className="@2xl:col-span-4">
          <legend className="mb-1 flex items-center gap-1 text-[11.5px] font-semibold text-adm-ink">
            What they can do <InfoTip label="What they can do" help={SWITCH_HELP} size="xs" />
          </legend>
          <SwitchList value={access} onChange={setAccess} disabled={pending} />
        </fieldset>
      )}
      <p className={twMerge('text-[11px] text-adm-muted @2xl:col-span-4')}>
        {ROLE_INFO[role].summary} They get an email with a link to set a password, which opens their portal. The link expires after {MAGIC_LINK_MINUTES} minutes; after that, Forgot password sends a new one.
      </p>
      <span className="@2xl:col-span-4">
        <SaveState pending={pending} saved={Boolean(result?.ok)} error={result && !result.ok ? result.error : null} />
        {result?.ok && result.message && <span className="ml-1.5 text-[11.5px] text-adm-green">{result.message}</span>}
      </span>
    </form>
  )
}

/** What each switch does, for the "?" beside the switches. */
const SWITCH_HELP = {
  what: 'What this Team member can see and do in the contractor’s portal. Each change saves right away. Their owner usually sets this on their own Team page.',
  points: [
    ...ACCESS_KEYS.map((k) => `${ACCESS_INFO[k].label}: ${ACCESS_INFO[k].summary}`),
    'Every Team member gets Home, Crazy Curtis (help), training and their own account. No switch gives the team, the activity log or the brand.',
  ],
}

/** A Team member's switches as plain checkboxes (the admin's compact version of the portal's AccessSwitches). */
function SwitchList({ value, onChange, disabled }: { value: readonly AccessKey[]; onChange: (next: AccessKey[]) => void; disabled?: boolean }) {
  const on = new Set(normalizeAccess(value))
  const needed = neededBy([...on])
  return (
    <span className="grid gap-1 @xl:grid-cols-2">
      {ACCESS_KEYS.map((k) => {
        const locked = on.has(k) && needed.has(k)
        return (
          <label key={k} className="flex items-start gap-2 text-[11.5px] text-adm-ink">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={on.has(k)}
              disabled={disabled || locked}
              onChange={(e) => {
                const next = new Set(on)
                if (e.target.checked) next.add(k)
                else next.delete(k)
                onChange(normalizeAccess([...next]))
              }}
            />
            <span>
              {ACCESS_INFO[k].label}
              {locked && <span className="block text-[10.5px] text-adm-muted">{lockedReason(needed.get(k) ?? [])}</span>}
            </span>
          </label>
        )
      })}
    </span>
  )
}

/** Under a Team member's role: what they can do, and (opened) the switches, each change saved right away. */
function SwitchesEditor({ contractorId, member }: { contractorId: string; member: TeamMember }) {
  const router = useRouter()
  const saved = normalizeAccess(member.access)
  const [value, setValue] = useState<AccessKey[]>(saved)
  const [pending, start] = useTransition()
  const [result, setResult] = useState<ActionResult | null>(null)
  return (
    <details className="mt-1 max-w-[22rem]">
      <summary className="cursor-pointer text-[11px] text-adm-muted hover:text-adm-ink">What they can do: {accessSummary(saved)}</summary>
      <div className="mt-1.5 space-y-1.5">
        <InfoTip label="What they can do" help={SWITCH_HELP} size="xs" />
        <SwitchList
          value={value}
          disabled={pending}
          onChange={(next) => {
            const before = value
            setValue(next)
            setResult(null)
            start(async () => {
              const r = await setContractorMemberSwitches(contractorId, member.pro_user_id, next)
              setResult(r)
              if (r.ok) router.refresh()
              else setValue(before)
            })
          }}
        />
        <SaveState pending={pending} saved={Boolean(result?.ok)} error={result && !result.ok ? result.error : null} />
      </div>
    </details>
  )
}
