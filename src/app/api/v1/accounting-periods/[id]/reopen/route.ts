import { apiRoute } from '@/lib/server/http/route'
import { reopenPeriod } from '@/lib/server/services/periods'

// POST /api/v1/accounting-periods/:id/reopen — writes status 'open' plus reopened_at/reopened_by.
// Not 'reopened': every write guard tests status <> 'open', so that value would leave the month
// blocked while the button claimed otherwise. See docs/accounting-periods.md.
export const POST = apiRoute(
  {
    permission: 'accounting.close',
    idempotent: true,
  },
  async ({ params, principal }) => ({ data: await reopenPeriod(principal, params.id) }),
)
