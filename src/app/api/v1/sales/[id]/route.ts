import { z } from 'zod'
import { apiRoute } from '@/lib/server/http/route'
import { updateSaleSchema, type UpdateSaleInput } from '@/lib/server/contracts/sales'
import { getSale, updateSale } from '@/lib/server/services/sales'

const saleId = z.string().uuid()

// GET /api/v1/sales/:id — one receipt in full: header, lines, tenders, returns and the void trail.
//
// No `permission:` option, for the same reason `GET /api/v1/sales` has none: the service
// separates `sales.view` (the whole branch) from `sales.view_own` (the caller's own receipts)
// and refuses with the wording that names what is missing. A coarse gate here would lock out
// an own-scope cashier who is entitled to read the receipt they just rang.
export const GET = apiRoute(
  { rate: { scope: 'sale-read', limit: 240, windowMs: 60_000 } },
  async ({ params, principal }) => ({
    data: await getSale(principal, saleId.parse(params.id)),
  }),
)

// PATCH /api/v1/sales/:id — correct attribution only: the customer and the trading day.
//
// THERE IS NO DELETE, AND THAT IS THE DOMAIN RULE, NOT AN OMISSION
//   A sale is a legal document. Deleting the row would erase the record that money was ever
//   taken and leave the day unexplainable — a drawer holding cash no document accounts for
//   and a shelf missing units nobody moved. The sanctioned undo is
//   `POST /api/v1/sales/:id/void`, which keeps the receipt number and reverses stock, cash
//   and gift-card value with a name and a reason; goods coming back are
//   `POST /api/v1/sales/:id/returns`. The contract (`updateSaleSchema`) has no field for a
//   price, line, discount, tax or total, so this endpoint cannot become a back door for
//   rewriting the money on a posted receipt.
//
// No `permission:` option: the rules are finer than one grant — `sales.create` to correct
// attribution, `sales.view_own` scoping for own receipts, and `sales.backdate` only when the
// trading day moves — and the service raises each refusal with the right wording.
export const PATCH = apiRoute(
  {
    body: updateSaleSchema,
    rate: { scope: 'sale-update', limit: 60, windowMs: 60_000 },
  },
  async ({ body, params, principal }) => ({
    data: await updateSale(principal, saleId.parse(params.id), body as UpdateSaleInput),
  }),
)
