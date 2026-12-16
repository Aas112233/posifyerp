// The quotations screen's window onto /api/v1/quotations.
//
// No request here can carry a price: the create body holds product ids, quantities and
// whole-line discounts, and the server copies prices from the catalogue — the same contract
// discipline as the till. Conversion carries tenders only; the receipt's figures come back.

import { apiPage, apiRequest, newIdempotencyKey, type CursorPage } from '@/lib/api/client'

export type QuotationRow = {
  id: string
  quoteNo: string
  status: string
  total: string
  subtotal: string
  discount: string
  tax: string
  validUntil: string | null
  customerName: string | null
  staffName: string | null
  lineCount: number
  createdAt: string
  expired: boolean
}

export type QuotationLine = {
  productId: string
  name: string | null
  quantity: string
  unitName: string | null
  unitPrice: string
  discount: string
  lineTotal: string
}

export type Quotation = QuotationRow & {
  branchName: string | null
  note: string | null
  vatRate: string
  taxInclusive: boolean
  convertedSaleId: string | null
  convertedSaleNo: string | null
  declinedReason: string | null
  lines: QuotationLine[]
}

export async function listQuotations(params: {
  status?: string
  quote?: string
  cursor?: string | null
  signal?: AbortSignal
} = {}): Promise<CursorPage<QuotationRow>> {
  const search = new URLSearchParams()
  search.set('limit', '50')
  if (params.status) search.set('status', params.status)
  if (params.quote) search.set('quote', params.quote)
  if (params.cursor) search.set('cursor', params.cursor)
  return apiPage<QuotationRow>(`/api/v1/quotations?${search.toString()}`, { signal: params.signal })
}

export async function getQuotation(id: string, signal?: AbortSignal): Promise<Quotation> {
  const { data } = await apiRequest<Quotation>(`/api/v1/quotations/${id}`, { signal })
  return data
}

export async function createQuotation(input: {
  customerId?: string
  validUntil?: string
  note?: string
  lines: { productId: string; quantity: number; unitId?: string; discount?: number }[]
  idempotencyKey: string
}): Promise<Quotation> {
  const { data } = await apiRequest<Quotation>('/api/v1/quotations', {
    method: 'POST',
    body: {
      ...(input.customerId ? { customerId: input.customerId } : {}),
      ...(input.validUntil ? { validUntil: input.validUntil } : {}),
      ...(input.note ? { note: input.note } : {}),
      lines: input.lines,
    },
    headers: { 'idempotency-key': input.idempotencyKey },
  })
  return data
}

export async function declineQuotation(id: string, reason: string): Promise<Quotation> {
  const { data } = await apiRequest<Quotation>(`/api/v1/quotations/${id}/decline`, {
    method: 'POST',
    body: { reason },
    headers: { 'idempotency-key': newIdempotencyKey('quote-decline') },
  })
  return data
}

export type ConvertResult = {
  quotation: Quotation
  receipt: {
    id: string
    receiptNo: string
    saleOn: string
    subtotal: string
    discount: string
    tax: string
    total: string
    payments: { method: string; amount: string; giftCardId: string | null }[]
  }
}

/**
 * Sell the quote. One key per intent, reused on retry: the sale claims the SAME key, so a
 * dropped response replayed by the cashier returns the FIRST receipt — never a second sale.
 */
export async function convertQuotation(
  id: string,
  input: {
    terminalId: string
    registerId?: string
    payments: { method: string; amount: number; reference?: string; giftCardId?: string }[]
  },
  idempotencyKey: string,
): Promise<ConvertResult> {
  const { data } = await apiRequest<ConvertResult>(`/api/v1/quotations/${id}/convert`, {
    method: 'POST',
    body: input,
    headers: { 'idempotency-key': idempotencyKey },
  })
  return data
}
