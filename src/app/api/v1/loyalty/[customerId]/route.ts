import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { assertAnyPermission } from '@/lib/server/security/rbac'
import { getLoyaltyMember } from '@/lib/server/services/loyalty'

// GET /api/v1/loyalty/:customerId
//
// One member, their ledger, and the stored balance next to the sum of the entries. The sum is computed here
// and nowhere else, because here it is bounded by one member's indexed range rather than by every member the
// shop has signed up.
export const GET = apiRoute({}, async ({ params, principal }) => {
  await assertAnyPermission(principal, ['customers.view', 'pos.access'])
  return { data: await getLoyaltyMember(principal, z.string().uuid().parse(params.customerId)) }
})
