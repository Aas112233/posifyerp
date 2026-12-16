import { z } from 'zod'
import { pageQuerySchema } from '../http/envelope'

// The supplier master contract.
//
// WHAT A SUPPLIER ROW IS WORTH
//   `suppliers.balance` is money the shop owes, and no field in this file can set it. The
//   balance moves only when a bill, a payment or a credit note moves it, in the transaction that
//   writes that document (see `services/purchase-invoices.ts`). A contract that accepted
//   `balance` would be a way to erase a payable without paying it — and the drift view would
//   then report a row, because the ledger and the figure would disagree.
//
// MONEY IS A STRING HERE, AS EVERYWHERE ELSE
//   `termsDays` is a count of days, so it arrives as a number. Nothing in this file is money.

/**
 * `suppliers.email` is `citext`, which folds case and nothing else: the format is this
 * boundary's job. Deliberately not RFC-complete — an address that reaches a real mailbox is
 * good enough to bill, and a rule stricter than the mail system's own only locks out suppliers.
 */
const email = z
  .string()
  .trim()
  .max(254)
  .regex(/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]{2,}$/, 'That does not look like an email address.')
  .optional()

const phone = z.string().trim().max(40).optional()

export const supplierSearchSchema = pageQuerySchema.extend({
  /** Name, phone or tax number, partial. Matched in the database, never in a render path. */
  q: z.string().trim().max(80).optional(),
  /** Only suppliers the shop currently owes money to (or holds credit from). */
  withBalance: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
  /** Suppliers that can still be bought from. Retired ones stay readable: paper names them. */
  active: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
})

export const supplierCreateSchema = z.object({
  name: z.string().trim().min(2, 'A supplier needs a name worth printing.').max(160),
  phone,
  email,
  address: z.string().trim().max(300).optional(),
  contactName: z.string().trim().max(120).optional(),
  /** The supplier's own VAT/tax registration, printed on the paper the shop files. */
  taxNumber: z.string().trim().max(60).optional(),
  notes: z.string().trim().max(1000).optional(),
  /**
   * Payment terms applied when a bill arrives without a due date of its own. Capped at a year
   * because a longer figure is a typo, and a typo here quietly moves every due date this
   * supplier ever has.
   */
  termsDays: z.coerce.number().int('Days must be a whole number.').min(0).max(365).default(0),
  active: z.boolean().default(true),
})

/**
 * Every field is optional and at least one must be present, so an empty PATCH cannot be
 * mistaken for a no-op write that still bumps the audit row.
 */
export const supplierPatchSchema = supplierCreateSchema
  .partial()
  .refine((value) => Object.values(value).some((field) => field !== undefined), 'Send at least one field to change.')

export type SupplierSearchQuery = z.infer<typeof supplierSearchSchema>
export type SupplierCreateInput = z.infer<typeof supplierCreateSchema>
export type SupplierPatchInput = z.infer<typeof supplierPatchSchema>
