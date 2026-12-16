import { apiRoute } from '@/lib/server/http/route'
import { closePeriod } from '@/lib/server/services/periods'

// POST /api/v1/accounting-periods/:id/close — trading in that window stops being writable.
// Idempotent-keyed: this changes the books, not a draft.
export const POST = apiRoute(
  {
    permission: 'accounting.close',
    idempotent: true,
  },
  async ({ params, principal }) => ({ data: await closePeriod(principal, params.id) }),
)
