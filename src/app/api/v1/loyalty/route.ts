import { apiRoute } from '@/lib/server/http/route'
import { assertAnyPermission } from '@/lib/server/security/rbac'
import { loyaltySearchSchema, type LoyaltySearchQuery } from '@/lib/server/contracts/loyalty'
import { listLoyaltyMembers } from '@/lib/server/services/loyalty'

// GET /api/v1/loyalty?q=&state=&limit=&cursor=
//
// The member register, alphabetical, with what each member holds. Every customer is a member: this schema has
// no separate membership row, so joining the programme is being on the customer book.
//
// WHY THE TILL MAY READ IT
//   `pos-till-ops.tsx` already prints a member's points at the counter and `/api/v1/customers` answers to
//   `pos.access` for the same reason. A loyalty screen a cashier cannot open would leave that one number on
//   the till as the only version of it, with no ledger behind it in sight.
export const GET = apiRoute({ search: loyaltySearchSchema }, async ({ search, principal }) => {
  await assertAnyPermission(principal, ['customers.view', 'pos.access'])
  const page = await listLoyaltyMembers(principal, search as LoyaltySearchQuery)
  return { data: page.rows, meta: { nextCursor: page.nextCursor, hasMore: page.hasMore } }
})
