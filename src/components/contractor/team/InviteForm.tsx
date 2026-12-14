'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2, Send } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { inviteTeamMember } from '@/lib/contractor/team-actions'
import { DEFAULT_MEMBER_ACCESS, ROLE_INFO, type AccessKey, type ContractorRole } from '@/lib/contractor/roles'
import { HelpLabel, portalButton, portalGhostButton, portalInput } from '@/components/portal/ui'
import { AccessSwitches } from './AccessSwitches'

/**
 * Invite someone to the team: they get an email to set their password and
 * open the portal. A Team member (the usual pick) gets the switches chosen
 * here, starting from build quotes, warranties and see prices.
 */
export function InviteForm({ roles, onDone }: { roles: ContractorRole[]; onDone: () => void }) {
  const router = useRouter()
  const [email, setEmail] = useState('')
  const [name, setName] = useState('')
  const [role, setRole] = useState<ContractorRole>(roles.includes('member') ? 'member' : roles[0])
  const [access, setAccess] = useState<AccessKey[]>([...DEFAULT_MEMBER_ACCESS])
  const [pending, start] = useTransition()
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    setResult(null)
    start(async () => {
      const r = await inviteTeamMember({ email, name, role, access: role === 'member' ? access : undefined })
      if (r.ok) {
        setResult({ ok: true, text: r.message ?? 'Invite sent' })
        setEmail('')
        setName('')
        router.refresh()
      } else setResult({ ok: false, text: r.error })
    })
  }

  return (
    <form onSubmit={submit} className="grid gap-4">
      <div className="grid gap-3 md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,0.9fr)] md:items-end">
        <label className="block">
          <span className="mb-1.5 block text-xs font-semibold text-blue-100/60">
            <HelpLabel help="The email they read. They will sign in with it. One email can be on only one company’s team.">Email</HelpLabel>
          </span>
          <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@company.com" autoComplete="off" className={portalInput} />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-xs font-semibold text-blue-100/60">Name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="First and last" maxLength={120} className={portalInput} />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-xs font-semibold text-blue-100/60">
            <HelpLabel
              help={{
                what: 'How much of your portal they get. You can change it later.',
                points: [
                  'Team member: only what you switch on below. Pick this for most people.',
                  'Admin: everything, including your team. Admins can’t change owners.',
                  ...(roles.includes('owner') ? ['Owner: everything. Owners can change anyone but themselves.'] : ['Only an owner can make someone an owner.']),
                ],
              }}
            >
              Role
            </HelpLabel>
          </span>
          <select value={role} onChange={(e) => setRole(e.target.value as ContractorRole)} className={twMerge(portalInput, '[&>option]:text-gray-900')}>
            {roles.map((r) => (
              <option key={r} value={r}>
                {ROLE_INFO[r].label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {role === 'member' ? (
        <fieldset>
          <legend className="mb-2 text-xs font-semibold text-blue-100/60">
            <HelpLabel
              help={{
                what: 'What this person can see and do in your portal. Switch on only what they need.',
                points: [
                  'Everyone gets Home, Crazy Curtis (help), training and their own account.',
                  'Quotes and ordering show prices, so they turn on See prices too.',
                  'See everyone’s work: without it they see only the jobs, customers and quotes they made or were given.',
                  'You can change these any time on this page. They can never see your team or change it.',
                ],
              }}
            >
              What they can do
            </HelpLabel>
          </legend>
          <AccessSwitches value={access} onChange={setAccess} disabled={pending} name={`What ${name.trim() || 'they'} can do`} />
        </fieldset>
      ) : (
        <p className="text-xs text-blue-100/55">{ROLE_INFO[role].summary}</p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" disabled={pending || !email} className={portalButton}>
          {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          Send invite
        </button>
        <button type="button" onClick={onDone} className={portalGhostButton}>
          Close
        </button>
        <p className="min-w-0 flex-1 basis-60 text-xs text-blue-100/55">
          They get an email with a link to choose a password. They join your team only when they open the portal and tap Accept.
        </p>
      </div>
      {result && (
        <p role="status" className={twMerge('text-sm', result.ok ? 'text-accent-light' : 'text-red-300')}>
          {result.text}
        </p>
      )}
    </form>
  )
}
