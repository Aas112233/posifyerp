import { apiRoute } from '@/lib/server/http/route'
import { deleteOwnerLoan } from '@/lib/server/services/owner-loans'

// DELETE /api/v1/owner-loans/:id
// No PATCH: `owner_loans` cannot mark a row corrected, so the operator deletes and re-files. Both are
// audited with actor and timestamp, which is what the table itself has no column for.
export const DELETE = apiRoute(
  {
    permission: 'accounting.post',
    idempotent: true,
  },
  async ({ params, principal }) => ({ data: await deleteOwnerLoan(principal, params.id) }),
)
