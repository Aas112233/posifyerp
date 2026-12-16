import { apiRoute } from '@/lib/server/http/route'
import { ownerLoanCreateSchema, ownerLoanSearchSchema, type OwnerLoanCreateInput, type OwnerLoanSearchQuery } from '@/lib/server/contracts/owner-loans'
import { createOwnerLoan, listOwnerLoans } from '@/lib/server/services/owner-loans'

// GET  /api/v1/owner-loans?from=&to=&limit=&cursor=   page + the window's three totals
// POST /api/v1/owner-loans  { kind, amount, onDate, note? }
export const GET = apiRoute(
  {
    search: ownerLoanSearchSchema,
    permission: 'accounting.view',
  },
  async ({ search }) => {
    const page = await listOwnerLoans(search as OwnerLoanSearchQuery)
    return {
      data: page.rows,
      meta: {
        nextCursor: page.nextCursor,
        hasMore: page.hasMore,
        totals: page.totals,
        window: { from: page.windowFrom, to: page.windowTo },
      },
    }
  },
)

export const POST = apiRoute(
  {
    body: ownerLoanCreateSchema,
    permission: 'accounting.post',
    idempotent: true,
    rate: { scope: 'owner-loan-write', limit: 60, windowMs: 60_000 },
  },
  async ({ body, principal }) => ({ status: 201, data: await createOwnerLoan(principal, body as OwnerLoanCreateInput) }),
)
