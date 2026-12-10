import { z } from 'zod'

const uuid = z.string().uuid()

/**
 * Returning goods from a receipt. The quantities are what came back; the money is calculated by
 * the server from the stored sale, never sent by the caller.
 */
export const saleReturnSchema = z.object({
  lines: z
    .array(
      z.object({
        /** The `sale_items` row being returned, from GET /api/v1/sales/:id/returns. */
        saleItemId: uuid,
        quantity: z.coerce.number().gt(0).lt(1_000_000),
      }),
    )
    .min(1)
    .max(200),
  reason: z.string().trim().min(3).max(300),
  /**
   * False for goods that came back damaged or opened: the customer is refunded and the stock is
   * not restocked. It is an input rather than an inference because only the person at the counter
   * has seen the item.
   */
  restocked: z.boolean().default(true),
})

export type SaleReturnInput = z.infer<typeof saleReturnSchema>
