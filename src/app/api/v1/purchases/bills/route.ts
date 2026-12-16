import { apiRoute } from '@/lib/server/http/route'
import { supplierBillSearchSchema, type SupplierBillSearchQuery } from '@/lib/server/contracts/purchases'
import { listSupplierBills } from '@/lib/server/services/supplier-payables'

// GET /api/v1/purchases/bills?status=&supplierId=&q=&limit=&cursor=
//
// The payables list, and the one read in this module that is deliberately not branch-scoped: the shop
// owes the supplier, not the branch does. The originating branch is on each row for reporting, but it
// does not decide who may look — see the header of `services/supplier-payables.ts`.
//
// `status=overdue` is accepted although nothing stores it. A bill becomes overdue when the date
// passes rather than when a row is written, so it is a predicate on `due_on` against today's date, and
// the stored alternative would only ever be as current as the last sweep.
export const GET = apiRoute(
  { search: supplierBillSearchSchema, permission: 'purchasing.view' },
  async ({ search, principal }) => {
    const page = await listSupplierBills(principal, search as SupplierBillSearchQuery)
    return { data: page.rows, meta: { hasMore: page.hasMore, nextCursor: page.nextCursor } }
  },
)
