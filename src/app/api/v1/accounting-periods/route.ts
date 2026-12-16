import { apiRoute } from '@/lib/server/http/route'
import { periodCreateSchema, type PeriodCreateInput } from '@/lib/server/contracts/periods'
import { createPeriod, listAccountingPeriods } from '@/lib/server/services/periods'

// GET /api/v1/accounting-periods — every period, newest window first.
// POST — open one: { branchId?, startsOn, endsOn }. branchId null covers every branch.
// Overlap is refused by the table's EXCLUDE constraint, not by a check in this file.
export const GET = apiRoute({ permission: 'accounting.view' }, async () => ({ data: await listAccountingPeriods() }))

export const POST = apiRoute(
  {
    body: periodCreateSchema,
    permission: 'accounting.close',
    idempotent: true,
    rate: { scope: 'periods-write', limit: 30, windowMs: 60_000 },
  },
  async ({ body, principal }) => ({ status: 201, data: await createPeriod(principal, body as PeriodCreateInput) }),
)
