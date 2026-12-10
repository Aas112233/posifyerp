import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { voidSale } from '@/lib/server/services/sales'

// POST /api/v1/sales/:id/void   { reason }
//
// The only sanctioned way to undo a sale, and the reason `void` is a verb on a
// sub-resource rather than a DELETE on the sale itself: the document survives, its
// money is reversed by entries of its own, and the row records who undid it and why.
//
// WHY `reason` IS REQUIRED RATHER THAN DEFAULTED
//   A default of "operator request" would satisfy the column and defeat the control.
//   The sentence an auditor reads has to have come from a person.
//
// WHY NO `branchId` IN THE PATH OR BODY
//   The sale is looked up scoped to the caller's own branch, and a sale belonging to
//   another branch answers exactly like a sale that does not exist. Anything more
//   precise — "that one exists, but not for you" — is a way to enumerate other
//   branches' receipt ids.
const voidBodySchema = z.object({
  reason: z.string().trim().min(3).max(500),
})

export const POST = apiRoute(
  {
    body: voidBodySchema,
    // Deliberately not gated here. The rule is finer than one permission: `sales.void`
    // is any sale at any time, `sales.void_own` is the caller's own sale inside the
    // till's window, and the service refuses with the right wording for each. A coarse
    // gate here would reject own-voids that are perfectly allowed.
    idempotent: true,
    rate: { scope: 'sales-write', limit: 60, windowMs: 60_000 },
  },
  async ({ body, params, principal }) => {
    const saleId = z.string().uuid().parse(params.id)
    const outcome = await voidSale(principal, saleId, body.reason)
    return { data: outcome }
  },
)
