// The returns picker's window onto `/api/v1/sales*`.
//
// WHAT MONEY LOOKS LIKE HERE
//   Every amount is a decimal STRING, straight out of `numeric(14,2)`. The refund figure is
//   never in a request at all: `createReturn` says which stored line and how many — the
//   server computes what that is worth, which tender it goes back to, and whether it lands
//   in the drawer, a gift card, or outside the till. A client that could send an amount
//   would be a till that can refund more than was paid.

import { apiPage, apiRequest, type CursorPage } from '@/lib/api/client'

export type ReturnableSale = {
  id: string
  receiptNo: string
  saleOn: string
  createdAt: string
  total: string
  status: string
  channel: string
  staffName: string | null
  customerName: string | null
  itemCount: number
}

export type ReturnableLine = {
  saleItemId: string
  name: string
  sku: string | null
  unitName: string
  quantity: string
  unitPrice: string
  discount: string
  lineTotal: string
  /** Already handed back. A picker that ignores this double-refunds and the server refuses. */
  returned: string
  /** What may still come back — the ceiling for this line's input. */
  returnable: string
}

export type ReturnSummary = {
  id: string
  returnNo: string
  amount: string
  reason: string | null
  restocked: boolean
  createdAt: string
  staffName: string | null
}

export type ReturnSettlement = {
  method: string
  amount: string
  where: 'drawer' | 'gift_card' | 'outside_till'
}

export type SaleReturn = {
  id: string
  returnNo: string
  saleId: string
  receiptNo: string
  amount: string
  reason: string
  restocked: boolean
  createdAt: string
  returnedOn: string
  settlement: ReturnSettlement[]
}

/** Recent sales, newest first — or one exact receipt, from the number on the paper. */
export async function listReturnableSales(params: {
  status?: string
  receipt?: string
  cursor?: string | null
  limit?: number
  signal?: AbortSignal
} = {}): Promise<CursorPage<ReturnableSale>> {
  const search = new URLSearchParams()
  search.set('limit', String(params.limit ?? 30))
  if (params.status) search.set('status', params.status)
  if (params.receipt) search.set('receipt', params.receipt)
  if (params.cursor) search.set('cursor', params.cursor)
  return apiPage<ReturnableSale>(`/api/v1/sales?${search.toString()}`, { signal: params.signal })
}

export async function getReturnable(saleId: string, signal?: AbortSignal): Promise<{ lines: ReturnableLine[]; returns: ReturnSummary[] }> {
  const { data } = await apiRequest<{ lines: ReturnableLine[]; returns: ReturnSummary[] }>(
    `/api/v1/sales/${saleId}/returns`,
    { signal },
  )
  return data
}

/**
 * Hand the goods back.
 *
 * `idempotencyKey` is per INTENT: one minted when the picker's lines were first touched, reused
 * by every retry of that same submission, replaced after success. A return moves stock, the
 * drawer and a gift-card balance — a doubled retry is money out of the shop twice.
 */
export async function createReturn(
  saleId: string,
  input: { lines: { saleItemId: string; quantity: number }[]; reason: string; restocked: boolean },
  idempotencyKey: string,
): Promise<SaleReturn> {
  const { data } = await apiRequest<SaleReturn>(`/api/v1/sales/${saleId}/returns`, {
    method: 'POST',
    body: input,
    headers: { 'idempotency-key': idempotencyKey },
  })
  return data
}

