import { apiRoute } from '@/lib/server/http/route'
import { loyaltyMovementSchema, type LoyaltyMovementInput } from '@/lib/server/contracts/loyalty'
import { recordLoyaltyMovement } from '@/lib/server/services/loyalty'

// POST /api/v1/loyalty/movements   { customerId, kind, points, reason }
//
// The only way points move in this app today: a person decides, and says why. `kind` fixes the sign —
// an award is positive, a redemption negative — and a movement that would take a member below zero is refused
// by the statement that would have written it, naming the balance the member holds.
//
// WHY `loyalty.manage` AND NOT `customers.manage`
//   Points are the programme's own currency, not money the shop holds for somebody: a gift-card balance is a
//   liability a customer paid for, a point balance is a promise the shop can change the rules of. The grant
//   that governs that promise is the one this endpoint asks for, and it is narrower than the customer book's.
export const POST = apiRoute(
  {
    body: loyaltyMovementSchema,
    permission: 'loyalty.manage',
    idempotent: true,
    rate: { scope: 'loyalty-write', limit: 120, windowMs: 60_000 },
  },
  async ({ body, principal }) => ({ status: 201, data: await recordLoyaltyMovement(principal, body as LoyaltyMovementInput) }),
)
