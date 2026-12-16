import { apiRoute } from '@/lib/server/http/route'
import {
  supplierCreateSchema,
  supplierSearchSchema,
  type SupplierCreateInput,
  type SupplierSearchQuery,
} from '@/lib/server/contracts/suppliers'
import { createSupplier, listSuppliers } from '@/lib/server/services/suppliers'

// GET  /api/v1/suppliers?q=&withBalance=&active=&limit=&cursor=
// POST /api/v1/suppliers   { name, phone?, email?, address?, contactName?, taxNumber?, notes?, termsDays?, active? }
//
// WHY THE MASTER IS GATED ON `purchasing.manage` AND NOT `purchasing.view`
//   A supplier row is who the shop pays. `view` is held by anyone who may read a payables screen,
//   which in a shop of this size includes the person answering the phone; it is not a licence to add
//   a payee or move a supplier's payment terms. The listing stays on `view` because the payables and
//   order screens both need it.
//
// THE BALANCE IS NOT IN EITHER BODY
//   `suppliers.balance` moves when a bill, a payment or a credit note moves it, in that document's
//   transaction. An endpoint that set it would be a way to erase a payable without paying it.
export const GET = apiRoute(
  { search: supplierSearchSchema, permission: 'purchasing.view' },
  async ({ search, principal }) => {
    const page = await listSuppliers(principal, search as SupplierSearchQuery)
    return { data: page.rows, meta: { hasMore: page.hasMore, nextCursor: page.nextCursor } }
  },
)

// `idempotent: true` because the create dialog can be submitted twice by an impatient
// click or retried after a dropped response. Without the claim the second attempt is a
// 409 on the unique name (or, worse, a second row under a different name); with it the
// retry replays the first answer.
export const POST = apiRoute(
  {
    body: supplierCreateSchema,
    permission: 'purchasing.manage',
    idempotent: true,
    rate: { scope: 'purchasing-write', limit: 60, windowMs: 60_000 },
  },
  async ({ body, principal }) => ({
    status: 201,
    data: await createSupplier(principal, body as SupplierCreateInput),
  }),
)
