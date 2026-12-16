import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { assertAnyPermission } from '@/lib/server/security/rbac'
import { getGiftCard } from '@/lib/server/services/gift-cards'

// GET /api/v1/gift-cards/:id
//
// The card, its ledger, and the stored balance next to the sum of the entries. The sum is computed here and
// nowhere else in the app because here it is bounded by one card's indexed range.
export const GET = apiRoute({}, async ({ params, principal }) => {
  await assertAnyPermission(principal, ['customers.view', 'pos.access'])
  return { data: await getGiftCard(principal, z.string().uuid().parse(params.id)) }
})
