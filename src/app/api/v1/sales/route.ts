import { apiRoute } from '@/lib/server/http/route'
import { createSaleSchema } from '@/lib/server/contracts/sales'
import { createSale, listSales, listSalesSearchSchema, type ListSalesQuery } from '@/lib/server/services/sales'
import { ApiError } from '@/lib/server/http/errors'

// GET /api/v1/sales?limit=&cursor=&status=
//
// The list endpoint the receipt screens will use, and the reference shape for the
// rest of the read API:
//
//   * the row set comes from the caller's grants plus their session's branch, never
//     from a query parameter, so a cashier cannot ask for the branch's sales;
//   * one keyset page over `sales_branch_created_idx` — no OFFSET, no COUNT(*);
//   * money leaves as a string, because a JS number in a receipt total is how
//     floating point gets into a legal document;
//   * no permission at all is a 403 that names a role, so the refusal is actionable
//     at a counter rather than a shrug.
//
// There is no `permission:` option here on purpose. A single `sales.view` gate would
// be coarser than the rule: the service separates "the branch's sales" from "my own
// sales" and refuses with the right wording when the caller has neither. Enforcing a
// coarse permission here would lock out `sales.view_own` holders who are entitled to
// this endpoint.
export const GET = apiRoute({ search: listSalesSearchSchema }, async ({ search, principal }) => {
  const page = await listSales(principal, search as ListSalesQuery)
  return {
    data: page.rows,
    meta: {
      hasMore: page.hasMore,
      nextCursor: page.nextCursor,
      pageSize: page.rows.length,
    },
  }
})

// POST /api/v1/sales   with an `Idempotency-Key` header
//
// Ringing a sale is the one write that touches everything at once — header, lines,
// stock, movements, the drawer, the receipt number, the audit row — so it runs as one
// transaction inside the service. This file decides only who may ask, and what the ask
// must look like.
//
// WHY `idempotent: true` IS NOT OPTIONAL
//   The response can be lost after the sale commits. Without a key, the cashier's
//   second press is a second sale: stock leaves the shelf twice, the drawer holds money
//   for goods nobody took, and the day cannot be closed. The harness takes the claim
//   BEFORE the handler runs, so two presses at the same instant yield one sale and one
//   409 — the only pair of outcomes that is safe.
//
// The key below is the value the harness already validated and claimed with; it is read
// again here because it is stamped permanently onto `sales.idempotency_key` as business
// provenance, and a row that carries it must not be able to carry a value that failed
// the shape check.
export const POST = apiRoute(
  {
    body: createSaleSchema,
    permission: 'sales.create',
    idempotent: true,
    rate: { scope: 'sales-write', limit: 120, windowMs: 60_000 },
  },
  async ({ request, body, principal }) => {
    const key = request.headers.get('idempotency-key')
    if (!key) throw new ApiError('VALIDATION_ERROR', 'This operation needs an Idempotency-Key.')

    const receipt = await createSale(principal, body, key)
    return { status: 201, data: receipt }
  },
)
