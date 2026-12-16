"use client"

// The receipts screen's window onto `/api/v1/sales/:id`.
//
// MONEY STAYS A STRING
//   Every amount below arrives from `numeric(14,2)` as a decimal string and is rendered
//   with `formatMoneyString`. Nothing in this module adds, subtracts or parses an amount.
//
// WHAT EDIT CANNOT SEND
//   `updateSale` has no field for a line, price, tender or total. A posted receipt's money
//   is the document the customer holds; the server's contract refuses those fields and the
//   sanctioned undo is `voidSale`, with goods coming back through the returns screen.

import { apiRequest } from "./client"

export type SaleDetailLine = {
  id: string
  productId: string
  name: string
  sku: string | null
  quantity: string
  unitName: string | null
  baseUnitName: string | null
  fraction: string
  quantityBase: string
  unitPrice: string
  discount: string
  lineTotal: string
}

export type SaleDetailPayment = {
  id: string
  method: string
  amount: string
  reference: string | null
  paidOn: string
}

export type SaleDetailReturn = {
  id: string
  returnNo: string
  amount: string
  reason: string | null
  restocked: boolean
  returnedOn: string
  createdAt: string
  staffName: string | null
}

export type SaleDetail = {
  id: string
  receiptNo: string
  saleOn: string
  createdAt: string
  status: string
  channel: string
  subtotal: string
  discount: string
  lineDiscount: string
  tax: string
  taxRate: string
  taxInclusive: boolean
  rounding: string
  total: string
  staffId: string | null
  staffName: string | null
  customerId: string | null
  customerName: string | null
  customerPhone: string | null
  branchName: string
  terminalName: string | null
  voidedAt: string | null
  voidedByName: string | null
  voidReason: string | null
  backdated: boolean
  backdatedByName: string | null
  backdateReason: string | null
  lines: SaleDetailLine[]
  payments: SaleDetailPayment[]
  returns: SaleDetailReturn[]
}

export async function getSale(saleId: string, options: { signal?: AbortSignal } = {}): Promise<SaleDetail> {
  const { data } = await apiRequest<SaleDetail>(`/api/v1/sales/${saleId}`, { signal: options.signal })
  return data
}

export type UpdateSaleBody = {
  /** `null` clears the customer back to a walk-in; omitted leaves the attribution alone. */
  customerId?: string | null
  saleOn?: string
  backdateReason?: string
}

export async function updateSale(saleId: string, input: UpdateSaleBody): Promise<SaleDetail> {
  const { data } = await apiRequest<SaleDetail>(`/api/v1/sales/${saleId}`, {
    method: "PATCH",
    body: input,
  })
  return data
}

export type VoidSaleOutcome = {
  id: string
  receiptNo: string
  total: string
  unitsRestored: string
  cashReversed: string
  giftReversed: string
  voidedAt: string
}

/**
 * Reverse a receipt. `idempotencyKey` is per intent: one minted when the void dialog is
 * opened and reused by every retry of that same confirmation, so a lost response cannot
 * reverse the money twice.
 */
export async function voidSale(saleId: string, reason: string, idempotencyKey: string): Promise<VoidSaleOutcome> {
  const { data } = await apiRequest<VoidSaleOutcome>(`/api/v1/sales/${saleId}/void`, {
    method: "POST",
    body: { reason },
    headers: { "idempotency-key": idempotencyKey },
  })
  return data
}
