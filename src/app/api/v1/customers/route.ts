import { apiRoute } from '@/lib/server/http/route'
import { assertAnyPermission } from '@/lib/server/security/rbac'
import { customerCreateSchema, customerSearchSchema, type CustomerCreateInput, type CustomerSearchQuery } from '@/lib/server/contracts/customers'
import { createCustomer, searchCustomers } from '@/lib/server/services/customers'

// GET /api/v1/customers?q=&limit=
//
// Two grants open this: `customers.view` for the back office, and `pos.access` for a cashier who
// has to attach a face at the counter. The response is a summary — id, name, phone, points, what
// they owe — never the row, so the till cannot read a credit limit it has no business seeing.
export const GET = apiRoute({ search: customerSearchSchema }, async ({ search, principal }) => {
  await assertAnyPermission(principal, ['customers.view', 'pos.access'])
  const page = await searchCustomers(principal, search as CustomerSearchQuery)
  return { data: page.rows, meta: { hasMore: page.hasMore, pageSize: page.rows.length } }
})

// POST /api/v1/customers
//
// `customers.manage` only, deliberately: a walk-in sale needs no customer row (`customerId` is
// optional on the sale), so the till does not need the ability to create one, and a register
// filled with "asdf" entries created by a fat finger is a data-quality bill the shop pays later.
export const POST = apiRoute(
  {
    body: customerCreateSchema,
    permission: 'customers.manage',
    idempotent: true,
    rate: { scope: 'customer-create', limit: 60, windowMs: 60_000 },
  },
  async ({ body, principal }) => ({ status: 201, data: await createCustomer(principal, body as CustomerCreateInput) }),
)
