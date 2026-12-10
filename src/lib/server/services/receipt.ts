import 'server-only'

import { withTransaction } from '../db/pool'
import { ApiError } from '../http/errors'
import { posAuditIn } from '../audit'
import { principalAllows } from '../security/rbac'
import type { Principal } from '../security/session'

/**
 * Everything a printer needs for one receipt, in one read.
 *
 * The totals are taken from the stored `sales` row rather than recomputed: a reprint two weeks
 * later must reproduce the paper the customer was handed, not today's arithmetic applied to
 * yesterday's sale. A voided sale still prints — reprints happen constantly — but says so.
 */

const RECEIPT = `
  SELECT s.id, s.receipt_no, s.status, s.terminal_id, s.sale_on, s.created_at,
         s.voided_at, s.void_reason,
         s.subtotal::text AS subtotal, s.discount::text AS discount,
         s.line_discount::text AS line_discount, s.tax_rate::text AS tax_rate,
         s.tax::text AS tax, s.tax_inclusive, s.rounding::text AS rounding,
         s.total::text AS total,
         st.name AS staff_name, cu.name AS customer_name, cu.phone AS customer_phone,
         b.name AS branch_name, b.city AS branch_city,
         t.name AS terminal_name, t.header_text, t.footer_text, t.return_policy, t.paper_format,
         t.show_cashier, t.show_item_code, t.show_tax_lines,
         COALESCE((
           SELECT jsonb_agg(jsonb_build_object(
                      'name', COALESCE(p.name, 'Item'),
                      'sku', p.sku,
                      'quantity', si.quantity::text,
                      'unitName', si.unit_name,
                      'unitPrice', si.unit_price::text,
                      'discount', si.discount::text,
                      'lineTotal', si.line_total::text)
                     ORDER BY si.id)
             FROM sale_items si
             LEFT JOIN products p ON p.id = si.product_id
            WHERE si.sale_id = s.id
         ), '[]'::jsonb) AS lines,
         COALESCE((
           SELECT jsonb_agg(jsonb_build_object(
                      'method', sp.method::text,
                      'amount', sp.amount::text,
                      'reference', sp.reference)
                     ORDER BY sp.created_at, sp.id)
             FROM sale_payments sp
            WHERE sp.sale_id = s.id
         ), '[]'::jsonb) AS payments
    FROM sales s
    JOIN branches b ON b.id = s.branch_id
    LEFT JOIN pos_terminals t ON t.id = s.terminal_id
    LEFT JOIN staff st ON st.id = s.staff_id
    LEFT JOIN customers cu ON cu.id = s.customer_id
   WHERE s.id = $1 AND s.branch_id = $2`

type ReceiptRow = {
  id: string
  receipt_no: string
  status: string
  terminal_id: string | null
  sale_on: Date
  created_at: Date
  voided_at: Date | null
  void_reason: string | null
  subtotal: string
  discount: string
  line_discount: string
  tax_rate: string
  tax: string
  tax_inclusive: boolean
  rounding: string
  total: string
  staff_name: string | null
  customer_name: string | null
  customer_phone: string | null
  branch_name: string
  branch_city: string | null
  terminal_name: string | null
  header_text: string | null
  footer_text: string | null
  return_policy: string | null
  paper_format: string | null
  show_cashier: boolean | null
  show_item_code: boolean | null
  show_tax_lines: boolean | null
  lines: unknown[]
  payments: unknown[]
}

export type Receipt = {
  id: string
  receiptNo: string
  status: string
  /** True for a voided sale: the paper is printable, but it says the sale was reversed. */
  voided: boolean
  saleOn: string
  createdAt: string
  branch: { name: string; city: string | null }
  terminal: string | null
  cashier: string | null
  customer: { name: string | null; phone: string | null }
  layout: {
    paperFormat: string
    headerText: string
    footerText: string
    returnPolicy: string
    showCashier: boolean
    showItemCode: boolean
    showTaxLines: boolean
  }
  totals: {
    subtotal: string
    discount: string
    lineDiscount: string
    taxRate: string
    tax: string
    taxInclusive: boolean
    rounding: string
    total: string
  }
  lines: unknown[]
  payments: unknown[]
}

export async function printReceipt(principal: Principal, saleId: string): Promise<Receipt> {
  return withTransaction(async (client) => {
    const found = await client.query<ReceiptRow>(RECEIPT, [saleId, principal.branchId])
    const row = found.rows[0]
    if (!row) throw new ApiError('NOT_FOUND', 'That receipt is not at this branch.')

    // A caller holding only `sales.view_own` may reprint their own receipts, not the branch's.
    const branchWide = principalAllows(principal, 'sales.view') || principalAllows(principal, 'pos.access')
    if (!branchWide) {
      const own = await client.query<{ staff_id: string | null }>('SELECT staff_id FROM sales WHERE id = $1', [saleId])
      if (own.rows[0]?.staff_id !== principal.staffId) {
        throw new ApiError('FORBIDDEN', 'That receipt is not one of your own sales.')
      }
    }

    await posAuditIn(client, {
      terminalId: row.terminal_id,
      branchId: principal.branchId,
      kind: 'reprint',
      actorId: principal.staffId,
      actorName: principal.name,
      amount: row.total,
      reference: row.id,
      detail: `Receipt ${row.receipt_no} reprinted.`,
    })

    return {
      id: row.id,
      receiptNo: row.receipt_no,
      status: row.status,
      voided: row.status === 'voided' || row.voided_at !== null,
      saleOn: row.sale_on.toISOString().slice(0, 10),
      createdAt: row.created_at.toISOString(),
      branch: { name: row.branch_name, city: row.branch_city },
      terminal: row.terminal_name,
      cashier: row.staff_name,
      customer: { name: row.customer_name, phone: row.customer_phone },
      layout: {
        paperFormat: row.paper_format ?? 'thermal_80',
        headerText: row.header_text ?? '',
        footerText: row.footer_text ?? '',
        returnPolicy: row.return_policy ?? '',
        showCashier: row.show_cashier ?? false,
        showItemCode: row.show_item_code ?? false,
        showTaxLines: row.show_tax_lines ?? true,
      },
      totals: {
        subtotal: row.subtotal,
        discount: row.discount,
        lineDiscount: row.line_discount,
        taxRate: row.tax_rate,
        tax: row.tax,
        taxInclusive: row.tax_inclusive,
        rounding: row.rounding,
        total: row.total,
      },
      lines: Array.isArray(row.lines) ? row.lines : [],
      payments: Array.isArray(row.payments) ? row.payments : [],
    }
  })
}
