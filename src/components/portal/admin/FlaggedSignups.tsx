import type { FlaggedSignup } from '@/lib/portal/admin/flagged-signups'
import { keepFlaggedSignup, removeFlaggedSignup } from '@/lib/portal/admin/flagged-signup-actions'
import type { PortalAccountRow } from '@/lib/portal/admin/dealers'
import { ago, dateShort, num } from '@/lib/portal/admin/format'
import { signupFlagLabel } from '@/lib/pro/signup-flags'
import { ActionButton } from './controls'
import { BoxSection } from './PageBox'
import { CellLink, Table, TBody, Td, Th, THead, Tr } from './ui'

/**
 * Pro Hub sign-ups flagged as possible bots (lib/pro/signup-flags), for staff to keep or remove:
 * a part of Portal accounts' box, shown only while something is waiting (`flagged` is
 * getFlaggedSignups()). `accounts` supplies what each one can see in the Pro Hub (orders and
 * warranties under its email).
 */
export function FlaggedSignups({ flagged, accounts }: { flagged: FlaggedSignup[]; accounts: PortalAccountRow[] }) {
  if (!flagged.length) return null
  const byId = new Map(accounts.map((a) => [a.id, a]))

  return (
    <BoxSection
      title="Flagged sign-ups"
      meta={`${num(flagged.length)} to review · a flag changes nothing for the account until you act`}
      flush
      help={{
        what: 'New sign-ups that look like a robot (a “bot”) made them. A flag changes nothing for the account until you choose.',
        points: [
          '“Looks fine” keeps the account and takes it off this list.',
          '“Remove” deletes the account and signs it out, for good. They can sign up again.',
          'Remove is refused if the account has already done something, like filing a warranty or joining a team.',
        ],
      }}
    >
      <Table>
        <THead>
          <Th>Account</Th>
          <Th className="hidden @xl:table-cell">Why it was flagged</Th>
          <Th className="hidden @5xl:table-cell" help="Whether anyone has signed in with this account, and whether it has a password.">
            Used it?
          </Th>
          <Th align="right" className="hidden @4xl:table-cell" help="Orders and warranties under this email, which this account can see on our website.">
            Can see
          </Th>
          <Th align="right">
            <span className="sr-only">Actions</span>
          </Th>
        </THead>
        <TBody>
          {flagged.map((f) => {
            const a = byId.get(f.id)
            return (
              <Tr key={f.id}>
                <Td className="max-w-[10rem] @md:max-w-[13rem] @3xl:max-w-[16rem]">
                  {a?.customerLegacyId ? (
                    <CellLink href={`/portal/admin/customers/${a.customerLegacyId}/`} className="block truncate">
                      {a.name}
                    </CellLink>
                  ) : (
                    <span className="block truncate font-semibold text-adm-ink">{a?.name ?? f.email}</span>
                  )}
                  <span className="block truncate text-[11px] text-adm-muted">
                    {f.email} · signed up {dateShort(f.created_at)}
                    {f.signup_ip && ` · IP ${f.signup_ip}`}
                  </span>
                  {/* Narrow panels hide the "Why it was flagged" column: the reasons show here instead. */}
                  <ul className="mt-1 list-disc space-y-0.5 whitespace-normal pl-4 text-[11.5px] text-adm-text @xl:hidden">
                    {f.reasons.map((r) => (
                      <li key={r}>{signupFlagLabel(r)}</li>
                    ))}
                  </ul>
                </Td>
                <Td className="hidden min-w-[12rem] whitespace-normal @xl:table-cell">
                  <ul className="list-disc space-y-0.5 pl-4 text-[12px] text-adm-text">
                    {f.reasons.map((r) => (
                      <li key={r}>{signupFlagLabel(r)}</li>
                    ))}
                  </ul>
                </Td>
                <Td muted className="hidden @5xl:table-cell">
                  {f.last_login_at ? `Signed in ${ago(f.last_login_at)}` : 'Never opened its link'}
                  {f.has_password && <span className="block text-[11px]">Has a password</span>}
                </Td>
                <Td align="right" muted className="hidden @4xl:table-cell">
                  {a && (a.orders || a.warranties)
                    ? [
                        a.orders && `${num(a.orders)} ${a.orders === 1 ? 'order' : 'orders'}`,
                        a.warranties && `${num(a.warranties)} ${a.warranties === 1 ? 'warranty' : 'warranties'}`,
                      ].filter(Boolean).join(' · ')
                    : 'Nothing'}
                </Td>
                <Td align="right">
                  <span className="inline-flex flex-wrap justify-end gap-1.5">
                    <ActionButton action={keepFlaggedSignup.bind(null, f.id)}>Looks fine</ActionButton>
                    <ActionButton
                      action={removeFlaggedSignup.bind(null, f.id)}
                      tone="danger"
                      confirm={`Remove the Pro Hub account for ${f.email}? This deletes the account and signs it out. They can sign up again.`}
                    >
                      Remove
                    </ActionButton>
                  </span>
                </Td>
              </Tr>
            )
          })}
        </TBody>
      </Table>
    </BoxSection>
  )
}
