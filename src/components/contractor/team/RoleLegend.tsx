import { CONTRACTOR_ROLES, ROLE_INFO, type ContractorRole } from '@/lib/contractor/roles'
import { HelpLabel, type Help } from '@/components/contractor/InfoTip'

/**
 * Each role in plain words, exactly as CAPABILITIES, assignableRoles and
 * canManageMember in src/lib/contractor/roles.ts allow it. Change these with
 * the matrix.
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
  sales_manager: {
    what: 'Sells, and sees the whole company’s sales work.',
    points: [
      'Works on every job, customer, quote and roof in the company.',
      'Can look at Team and Activity, but can’t change the team.',
      'Doesn’t see Orders or Warranties. Can use the marketing kit in Brand studio, but can’t change the brand.',
    ],
  },
  sales_rep: {
    what: 'Sells, and sees only their own work.',
    points: ['Works only on the jobs, customers, quotes and roofs given to them or made by them.', 'Doesn’t see Orders, Warranties, Team or Activity. Can use the marketing kit in Brand studio, but can’t change the brand.'],
  },
  operations: {
    what: 'Runs installs, orders and warranties for the whole company.',
    points: [
      'Works on every job and roof, places orders, and files warranties.',
      'Can look at customers, but can’t add or change them.',
      'Doesn’t see quotes, Team or Activity. Can use the marketing kit in Brand studio, but can’t change the brand.',
    ],
  },
}

/** What each role can do in the portal (src/lib/contractor/roles.ts). */
export function RoleLegend() {
  return (
    <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-1">
      {CONTRACTOR_ROLES.map((role) => (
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
