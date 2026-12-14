import type { Metadata } from 'next'
import { UsersRound } from 'lucide-react'
import { adminCan, requirePortalAdmin } from '@/lib/portal/admin/auth'
import { getPortalAccounts } from '@/lib/portal/admin/dealers'
import { getFlaggedSignups } from '@/lib/portal/admin/flagged-signups'
import { MAGIC_LINK_MINUTES } from '@/lib/pro/config'
import { ago, dateShort, money0, num } from '@/lib/portal/admin/format'
import { ViewAsButton } from '@/components/portal/admin/ViewAsButton'
import { ProInviteButton } from '@/components/portal/admin/ProInviteButton'
import { SyncProAccountsButton } from '@/components/portal/admin/contractor-portal/SyncProAccountsButton'
import { FlaggedSignups } from '@/components/portal/admin/FlaggedSignups'
import { Badge, CellLink, Empty, InfoTip, PageHeader, Table, TBody, Td, Th, THead, Tr } from '@/components/portal/admin/ui'
import { BoxSection, PageBox } from '@/components/portal/admin/PageBox'
import { PagePanel, PanelStat } from '@/components/portal/admin/PagePanel'
import { PORTAL_BADGE } from '@/components/portal/admin/portal-state'

const PORTAL_STATE_HELP =
  '“Active”: signed in or used the portal within the last 30 days. “Idle 30d+”: not for more than 30 days. “Never signed in”: the login has never been used.'

const PRO_STATUS_HELP = {
  what: 'A badge worked out from their Shopify record. Tags are labels on a customer in Shopify.',
  points: [
    'Pro: tagged Dealer, Pro or Professional. Commercial: a business tag, like Commercial or Fleet.',
    'High Volume: 5 or more orders. Member: none of these.',
    'Staff can also give someone a status when they invite them.',
  ],
}

export const metadata: Metadata = { title: 'Portal accounts' }

export default async function AdminPortalAccountsPage() {
  await requirePortalAdmin('portal_accounts')
  const [{ rows, summary }, canViewAs, canSync, flagged] = await Promise.all([getPortalAccounts(), adminCan('view_as'), adminCan('contractors'), getFlaggedSignups()])

  const list = rows.length ? (
    <Table>
      <THead>
        <Th>Account</Th>
        <Th className="hidden @md:table-cell" help={PORTAL_STATE_HELP}>
          Status
        </Th>
        <Th className="hidden @5xl:table-cell" help={PRO_STATUS_HELP}>
          Pro status
        </Th>
        <Th className="hidden @xl:table-cell">Last sign-in</Th>
        <Th align="right" className="hidden @4xl:table-cell">Orders</Th>
        <Th align="right" className="hidden @3xl:table-cell" help="What their customer record in Shopify has spent with us, back to 2019.">
          Lifetime
        </Th>
        <Th className="hidden @7xl:table-cell" help="How they sign in: with a password they set, or with a link we email them.">
          Sign-in
        </Th>
        <Th className="hidden @7xl:table-cell">Joined</Th>
        {canViewAs && (
          <Th align="right">
            <span className="sr-only">View as</span>
          </Th>
        )}
      </THead>
      <TBody>
        {rows.map((r) => (
          <Tr key={r.id}>
            <Td className="max-w-[10rem] @2xl:max-w-[15rem]">
              {r.customerLegacyId ? (
                <CellLink href={`/portal/admin/customers/${r.customerLegacyId}/`} className="block truncate">
                  {r.name}
                </CellLink>
              ) : (
                <span className="block truncate font-semibold text-adm-ink">{r.name}</span>
              )}
              <span className="block truncate text-[11px] text-adm-muted">
                {r.email}
                {r.location !== '—' && ` · ${r.location}`}
              </span>
              {/* Narrow panels hide the Status and Lifetime columns: show them here instead. */}
              <span className="mt-1 flex items-center gap-1.5 text-[11px] @3xl:hidden">
                <span className="shrink-0 @md:hidden">
                  <Badge tone={PORTAL_BADGE[r.state].tone}>{PORTAL_BADGE[r.state].label}</Badge>
                </span>
                <span className="min-w-0 truncate font-semibold text-adm-ink tabular-nums">
                  {money0(r.spent)}<span className="hidden @sm:inline"> lifetime</span>
                </span>
              </span>
            </Td>
            <Td className="hidden @md:table-cell">
              <Badge tone={PORTAL_BADGE[r.state].tone}>{PORTAL_BADGE[r.state].label}</Badge>
            </Td>
            <Td className="hidden @5xl:table-cell">
              <span className="flex gap-1">
                {r.statuses.map((s) => (
                  <Badge key={s} tone={s === 'Member' ? 'neutral' : 'gold'} dot={false}>
                    {s}
                  </Badge>
                ))}
              </span>
            </Td>
            <Td muted className="hidden @xl:table-cell">
              {r.last_login_at ? `${dateShort(r.last_login_at)} · ${ago(r.last_login_at)}` : '—'}
            </Td>
            <Td align="right" className="hidden @4xl:table-cell">
              {num(r.orders)}
            </Td>
            <Td align="right" className="hidden font-semibold text-adm-ink @3xl:table-cell">
              {money0(r.spent)}
            </Td>
            <Td muted className="hidden @7xl:table-cell">
              {r.has_password ? 'Password' : 'Email link'}
            </Td>
            <Td muted className="hidden @7xl:table-cell">
              {dateShort(r.created_at)}
            </Td>
            {canViewAs && (
              <Td align="right">
                <ViewAsButton proUserId={r.id} name={r.name} />
              </Td>
            )}
          </Tr>
        ))}
      </TBody>
    </Table>
  ) : (
    <Empty>No Pro Hub accounts yet.</Empty>
  )

  return (
    <>
      <PageHeader
        title="Portal accounts"
        help={{
          what: 'Every login for the contractor side of our website (the Pro Portal, formerly the Pro Hub). Dealers and contractor teams sign in with these.',
          points: [
            'We match each login to its customer record in Shopify (our online store), to show their orders and spending.',
            '“Flagged sign-ups” appears when a new login looks like a robot made it.',
            '“View as” opens the website as that person, so you can see what they see and help them. You can work in it as them.',
            '“Invite dealer” emails someone a sign-in link.',
            ...(canSync ? ['“Bring Pro Hub accounts over” links each account to its matching contractor. Nothing is deleted.'] : []),
          ],
        }}
        actions={
          <span className="flex flex-wrap items-center gap-2">
            {canSync && (
              <span className="flex items-center gap-0.5">
                <SyncProAccountsButton />
                <InfoTip
                  label="Bring Pro Hub accounts over"
                  help={{
                    what: 'Makes logins the owner of their contractor’s portal team. Nobody gets an email.',
                    points: [
                      'A login is linked only when its email is the exact email on one contractor, and that contractor has no owner yet.',
                      'The person must have opened a link we emailed to that address, so we know it’s theirs.',
                      'It only adds people to teams. No login, order or warranty is changed or deleted.',
                    ],
                  }}
                />
              </span>
            )}
            <span className="flex items-center gap-0.5">
              <ProInviteButton />
              <InfoTip
                label="Invite dealer"
                help={{
                  what: 'Emails someone a link to sign in to the Pro Hub. If they have no login yet, we make one for them.',
                  points: [`The link works for ${MAGIC_LINK_MINUTES} minutes. Once inside, they can set a password.`, 'You can also give them a status, like Pro (dealer) or Commercial.'],
                }}
              />
            </span>
          </span>
        }
      />

      <PagePanel
        title="Portal accounts"
        help={{
          what: 'How many Pro Hub logins there are, and how many are in use.',
          points: ['They count every login in the list.'],
        }}
      >
        <PanelStat
          hero
          label="Pro Hub accounts"
          value={num(summary.total)}
          sub={`${num(summary.linked)} linked to Shopify`}
          help="How many logins there are. Below: how many we matched to a customer record in Shopify."
        />
        <PanelStat
          label="Active · 30 days"
          value={num(summary.active30)}
          sub={`${num(summary.active7)} this week`}
          help="Logins used to sign in during the last 30 days. Below: how many signed in during the last 7 days."
        />
        <PanelStat
          label="Never signed in"
          value={num(summary.neverSignedIn)}
          sub="Invited or started"
          help="Logins that have never been used to sign in. For example, someone we invited who hasn’t opened the email yet."
        />
        <PanelStat
          label="Warranties filed"
          value={num(summary.warranties)}
          sub="By these accounts"
          help="Warranty registrations (signing up a finished job for its warranty) tied to these logins. One counts if the login filed it, or if it names the login’s email as the installer."
        />
      </PagePanel>

      <PageBox
        icon={<UsersRound />}
        title="Pro Hub accounts"
        help="Every login, most recent sign-in first. Click a name to open their customer page here in the admin, when we found one."
        meta={`${num(rows.length)} ${rows.length === 1 ? 'account' : 'accounts'} · sorted by last sign-in`}
      >
        {flagged.length > 0 && <FlaggedSignups flagged={flagged} accounts={rows} />}
        {/* With sign-ups to review above it, the list gets its own heading. */}
        {flagged.length > 0 ? (
          <BoxSection title="Every account" flush>
            {list}
          </BoxSection>
        ) : (
          list
        )}
      </PageBox>
    </>
  )
}

