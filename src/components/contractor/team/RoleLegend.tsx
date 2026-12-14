import { ACCESS_INFO, ACCESS_KEYS, ROLE_INFO, TEAM_ROLES, type ContractorRole } from '@/lib/contractor/roles'
import { HelpLabel, type Help } from '@/components/contractor/InfoTip'

/**
 * Each role in plain words, exactly as CAPABILITIES, ACCESS_INFO,
 * assignableRoles and canManageMember in src/lib/contractor/roles.ts allow
 * it. Change these with the matrix.
 */
const ROLE_HELP: Record<ContractorRole, Help> = {
  owner: {
    what: 'Can see and do everything in the portal.',
    points: ['Only an owner can make someone an owner, or change, turn off or remove another owner.'],
  },
  admin: {
    what: 'Can see and do everything an owner can, with one limit.',
    points: ['An admin can’t make anyone an owner, and can’t change, turn off or remove an owner.'],
  },
  member: {
    what: 'Gets only what an owner or admin switches on for them.',
    points: [
      'Everyone gets Home, Crazy Curtis (help), training and their own account.',
      ...ACCESS_KEYS.map((k) => `${ACCESS_INFO[k].label}: ${ACCESS_INFO[k].summary}`),
      'A Team member never sees or changes your team or your activity log, and never changes your brand or your page on the Crazy Seal website.',
    ],
  },
  sales_manager: {
    what: 'An older role. Sells, and sees the whole company’s sales work.',
    points: [
      'Works on every job, customer, quote and roof in the company.',
      'Can look at Team and Activity, but can’t change the team.',
      'Doesn’t see Orders or Warranties. Can use the marketing kit in Brand studio, but can’t change the brand.',
      'Nobody can be given this role now: pick Team member to choose exactly what they can do.',
    ],
  },
  sales_rep: {
    what: 'An older role. Sells, and sees only their own work.',
    points: [
      'Works only on the jobs, customers, quotes and roofs given to them or made by them.',
      'Doesn’t see Orders, Warranties, Team or Activity. Can use the marketing kit in Brand studio, but can’t change the brand.',
      'Nobody can be given this role now: pick Team member to choose exactly what they can do.',
    ],
  },
  operations: {
    what: 'An older role. Runs installs, orders and warranties for the whole company.',
    points: [
      'Works on every job and roof, places orders, and files warranties.',
      'Can look at customers, but can’t add or change them.',
      'Doesn’t see quotes, Team or Activity. Can use the marketing kit in Brand studio, but can’t change the brand.',
      'Nobody can be given this role now: pick Team member to choose exactly what they can do.',
    ],
  },
}

/** What each role can do in the portal (src/lib/contractor/roles.ts): Owner, Admin and Team member, plus any older role someone on the team still has. */
export function RoleLegend({ legacy = [] }: { legacy?: ContractorRole[] }) {
  const roles: ContractorRole[] = [...TEAM_ROLES, ...legacy.filter((r) => !(TEAM_ROLES as readonly string[]).includes(r))]
  return (
    <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-1">
      {roles.map((role) => (
        <div key={role} className="rounded-2xl bg-white/[0.04] p-3.5 ring-1 ring-white/[0.07]">
          <dt className="text-sm font-bold text-white">
            <HelpLabel help={ROLE_HELP[role]}>{ROLE_INFO[role].label}</HelpLabel>
          </dt>
          <dd className="mt-1 text-xs leading-relaxed text-blue-100/60">{ROLE_INFO[role].summary}</dd>
        </div>
      ))}
    </dl>
  )
}
