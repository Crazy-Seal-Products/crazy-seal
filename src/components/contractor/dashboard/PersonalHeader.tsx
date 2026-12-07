'use client'

import { ViewHeader } from '@/components/portal/ui'

/** The personal portal's greeting: name, business and status pills. */
export function PersonalHeader({ firstName, businessName, pills }: { firstName: string; businessName: string | null; pills: React.ReactNode }) {
  return (
    <ViewHeader
      kicker="Your shop at a glance"
      title={`Hey ${firstName}${businessName ? ` — ${businessName}` : ''}`}
      description="Your Crazy Seal orders, warranties and rewards in one place. File jobs straight from your orders."
      helpLabel="Your home page"
      help={{
        what: 'Your home page. It shows your own Crazy Seal orders, warranties and rewards.',
        points: ['We find your orders by the email you sign in with.', 'The tags beside your name show your status. Rewards explains each one.'],
      }}
    >
      {pills}
    </ViewHeader>
  )
}
