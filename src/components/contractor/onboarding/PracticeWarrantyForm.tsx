'use client'

import { useMemo } from 'react'
import Link from 'next/link'
import { ArrowRight, Check } from 'lucide-react'
import { Panel } from '@/components/portal/ui'
import { portalButton, portalGhostButton } from '@/components/portal/portal-styles'
import { RegisterWarrantyForm, type PracticeWarrantyForm as Practice } from '@/components/contractor/warranties/WarrantyForms'
import { registerPracticeWarranty } from '@/lib/onboarding/actions'
import { PRACTICE_ORDER_NUMBER } from '@/lib/onboarding/practice'
import { GET_STARTED } from '@/lib/onboarding/steps'

/**
 * Getting started's practice warranty: the real registration form for the
 * practice order. Photos stay on this device and nothing is filed or emailed
 * (registerPracticeWarranty only checks the answers and records the step).
 */
export function PracticeWarrantyForm({ installer }: { installer: { name: string; phone: string; email: string } }) {
  const practice = useMemo<Practice>(
    () => ({
      submit: async (answers) => {
        // The server says why when this person can't (View as, or a role that can't register warranties).
        const r = await registerPracticeWarranty(answers)
        return r.ok ? { ok: true } : r
      },
      done: (
        <Panel className="py-10 text-center">
          <span className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-[var(--p-primary)] bg-[image:var(--p-primary-grad)] text-[var(--p-primary-ink)] shadow-[var(--p-glow)]">
            <Check className="h-8 w-8" strokeWidth={3} />
          </span>
          <h2 className="mt-5 text-2xl font-extrabold text-[var(--p-ink)]">Practice warranty registered</h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-[var(--p-muted)]">
            Nothing was sent: it was practice. With a real one, your customer gets an email and Crazy Seal’s warranty team checks the photos.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-2">
            <Link href={`${GET_STARTED}quiz/`} className={portalButton}>
              Last step: the quick quiz <ArrowRight className="h-4 w-4" />
            </Link>
            <Link href={GET_STARTED} className={portalGhostButton}>
              All steps
            </Link>
          </div>
        </Panel>
      ),
    }),
    [],
  )
  return (
    <RegisterWarrantyForm
      projects={[]}
      orders={[{ name: PRACTICE_ORDER_NUMBER, hasWarranty: false }]}
      prefill={{ projectId: '', firstName: '', lastName: '', email: '', phone: '', projectType: '', squareFootage: '', orderNumber: PRACTICE_ORDER_NUMBER }}
      installer={installer}
      practice={practice}
    />
  )
}
