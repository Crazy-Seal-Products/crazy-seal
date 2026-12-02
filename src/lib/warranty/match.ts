import { orderNumberVariants } from '@/lib/pro/status'
import { createAdminClient } from '@/lib/supabase/admin'

/**
 * The registration a warranty claim or transfer is about.
 *
 * Order numbers are not unique to one owner (dealers reuse them, people mistype
 * them, and 88 order numbers in production have more than one registration),
 * so a claim or transfer is tied only to a registration with that order
 * number that belongs to whoever is asking: the same owner email, or, from the
 * contractor portal, the same company. The newest such one wins. When none
 * does, it stays unlinked and staff link it by hand, rather than it being
 * attached to someone else's registration (whose details and certificate the
 * claim's page and emails would then show).
 */
export async function registrationFor({
  orderNumber,
  ownerEmail,
  contractorId,
}: {
  orderNumber: string | null | undefined
  ownerEmail?: string | null
  contractorId?: string | null
}): Promise<string | null> {
  const variants = orderNumber ? orderNumberVariants(orderNumber) : []
  if (!variants.length) return null
  const { data, error } = await createAdminClient()
    .from('warranty_registrations')
    .select('id, email, contractor_id, created_at')
    .in('order_number', variants)
    .order('created_at', { ascending: false })
    .limit(50)
  if (error) {
    console.error('[warranty] looking up the registration for an order number failed:', error.message)
    return null
  }
  const owner = ownerEmail?.trim().toLowerCase() || null
  const rows = (data ?? []) as { id: string; email: string | null; contractor_id: string | null }[]
  const match = rows.find((r) => (owner && r.email?.trim().toLowerCase() === owner) || (contractorId && r.contractor_id === contractorId))
  return match?.id ?? null
}
