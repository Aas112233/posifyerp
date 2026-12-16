// The browser's window onto the purchasing endpoints.
//
// WHAT THIS FILE IS
//   The URL list for `/api/v1/purchases/*` and the shapes those endpoints answer. It is the only
//   place in the client that knows a purchase order lives at `/purchases/orders` and its payable at
//   `/purchases/bills`, so a route rename is one edit rather than a search through every screen.
//
// MONEY AND QUANTITIES ARE STRINGS, END TO END
//   Every figure below that came from `numeric(14,2)` or `numeric(14,3)` arrives and stays a decimal
//   string, because the server computed it in `numeric` and a float on the way through the browser
//   is how an invoice ends up a cent short against the supplier's paper. Where a screen needs to
//   *compare* a figure it may parse — a colour, a sort, a total row — but it never sends a parsed
//   number back.
//
// THE BODY OF A WRITE NEVER CARRIES A DERIVED FIGURE
//   `CreateOrderBody` has no `total`, `ReceiveInvoiceBody` has no `subtotal`, `tax` or `total`, and a
//   return line has no `unitCost`. Those are not omissions for the UI to fill in later: the contracts
//   in `src/lib/server/contracts/purchases.ts` refuse them, and a client type that offered the field
//   would be an invitation to send one and be rejected on production.
//
// IDEMPOTENCY KEYS BELONG TO THE INTENT
//   Every write here takes a key minted by `newIdempotencyKey` when the dialog opens and reuses it for
//   every retry of that same save. A second key for the same intent is a second document — and on
//   `POST /purchases/invoices` that is stock booked twice and a payable the shop does not owe.

import { apiPage, apiRequest, buildQuery, type CursorPage } from './client'

// ---------------------------------------------------------------------------
// Purchase orders
// ---------------------------------------------------------------------------

export type PurchaseOrderStatus = 'draft' | 'sent' | 'partially_received' | 'received' | 'cancelled'

export type PurchaseOrderSummary = {
  id: string
  orderNo: string
  status: PurchaseOrderStatus
  /** `YYYY-MM-DD` — the day the order was placed. */
  orderedOn: string | null
  expectedOn: string | null
  createdAt: string
  supplierId: string
  supplierName: string
  branchId: string
  branchName: string | null
  createdBy: string | null
  creatorName: string | null
  /** Goods value of the order, before VAT: `round(sum(quantity × unit_cost), 2)`. */
  total: string
  lineCount: number
  /** Base units ordered and invoiced. The screen shows the order's progress from these two. */
  baseOrdered: string
  baseReceived: string
  vatTypeId: string | null
  vatName: string | null
  vatRate: string | null
  notes: string | null
  sentAt: string | null
  cancelledAt: string | null
  cancelledBy: string | null
  cancelReason: string | null
  closedAt: string | null
}

export type PurchaseOrderLine = {
  id: string
  productId: string
  productName: string
  sku: string
  /** The quantity on the paper, in `unitName`. The order total is built from this. */
  quantity: string
  /** Base units, for the reorder arithmetic. */
  quantityBase: string
  unitName: string | null
  fraction: string | null
  baseUnitName: string | null
  unitCost: string
  lineTotal: string
  invoicedBase: string
}

export type PurchaseOrderDetail = PurchaseOrderSummary & { lines: PurchaseOrderLine[] }

export type PurchaseOrderListParams = {
  status?: PurchaseOrderStatus
  supplierId?: string
  /** Open orders only: not cancelled, not closed, not fully delivered. */
  openOnly?: boolean
  q?: string
  limit?: number
  cursor?: string
}

/** The line as typed: the product, the quantity in the unit chosen, the price on the paper. */
export type PurchaseOrderLineBody = {
  productId: string
  quantity: number
  unitId?: string | null
  /** Per the typed unit, as a decimal string. */
  unitCost: string
}

export type CreateOrderBody = {
  supplierId: string
  orderedOn?: string
  expectedOn?: string
  vatTypeId?: string | null
  notes?: string
  lines: PurchaseOrderLineBody[]
}

export type UpdateOrderBody = Partial<CreateOrderBody>

export function listPurchaseOrders(
  params: PurchaseOrderListParams = {},
  options: { signal?: AbortSignal } = {},
): Promise<CursorPage<PurchaseOrderSummary>> {
  const query = buildQuery({
    status: params.status,
    supplierId: params.supplierId,
    openOnly: params.openOnly,
    q: params.q,
    limit: params.limit,
    cursor: params.cursor,
  })
  return apiPage<PurchaseOrderSummary>(`/api/v1/purchases/orders${query}`, { signal: options.signal })
}

export async function getPurchaseOrder(id: string): Promise<PurchaseOrderDetail> {
  const { data } = await apiRequest<PurchaseOrderDetail>(`/api/v1/purchases/orders/${encodeURIComponent(id)}`)
  return data
}

export async function createPurchaseOrder(body: CreateOrderBody, idempotencyKey: string): Promise<PurchaseOrderDetail> {
  const { data } = await apiRequest<PurchaseOrderDetail>('/api/v1/purchases/orders', {
    method: 'POST',
    body,
    headers: { 'idempotency-key': idempotencyKey },
  })
  return data
}

/** Draft only. `lines`, when present, replaces the whole line set. */
export async function updatePurchaseOrder(id: string, body: UpdateOrderBody): Promise<PurchaseOrderDetail> {
  const { data } = await apiRequest<PurchaseOrderDetail>(`/api/v1/purchases/orders/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body,
  })
  return data
}

/** draft → sent. Sends `{}`: the endpoint has no data of its own, and an empty object is explicit. */
export async function sendPurchaseOrder(id: string): Promise<PurchaseOrderDetail> {
  const { data } = await apiRequest<PurchaseOrderDetail>(
    `/api/v1/purchases/orders/${encodeURIComponent(id)}/send`,
    { method: 'POST', body: {} },
  )
  return data
}

export async function cancelPurchaseOrder(id: string, reason: string): Promise<PurchaseOrderDetail> {
  const { data } = await apiRequest<PurchaseOrderDetail>(
    `/api/v1/purchases/orders/${encodeURIComponent(id)}/cancel`,
    { method: 'POST', body: { reason } },
  )
  return data
}

/** "The rest is not coming." Keeps the order and its number; stops the reorder screen asking. */
export async function closePurchaseOrder(id: string, reason: string): Promise<PurchaseOrderDetail> {
  const { data } = await apiRequest<PurchaseOrderDetail>(
    `/api/v1/purchases/orders/${encodeURIComponent(id)}/close`,
    { method: 'POST', body: { reason } },
  )
  return data
}

// ---------------------------------------------------------------------------
// Purchase invoices — the delivery and the payable in one document
// ---------------------------------------------------------------------------

export type PayableRef = {
  id: string
  billNo: string
  paid: string
  outstanding: string
  status: 'open' | 'part_paid' | 'paid'
  billedOn: string | null
  dueOn: string | null
  /** Computed by the server against the clock, so the screen never decides what "late" means. */
  overdue: boolean
} | null

export type PurchaseInvoiceSummary = {
  id: string
  invoiceNo: string
  supplierId: string
  supplierName: string
  supplierRef: string | null
  branchId: string
  branchName: string | null
  issuedOn: string
  issuedAt: string
  createdAt: string
  createdBy: string | null
  creatorName: string | null
  subtotal: string
  discount: string
  tax: string
  freight: string
  total: string
  vatTypeId: string | null
  vatName: string | null
  vatRate: string | null
  notes: string | null
  stockPosted: boolean
  postedAt: string | null
  poId: string | null
  poNo: string | null
  backdated: boolean
  backdateReason: string | null
  bill: PayableRef
}

export type PurchaseInvoiceLine = {
  productId: string
  productName: string
  sku: string
  quantity: string
  quantityBase: string
  unitName: string | null
  fraction: string | null
  baseUnitName: string | null
  unitCost: string
  lineTotal: string
  poLineId: string | null
}

export type PurchaseInvoiceDetail = PurchaseInvoiceSummary & { lines: PurchaseInvoiceLine[] }

export type PurchaseInvoiceListParams = {
  supplierId?: string
  poId?: string
  outstandingOnly?: boolean
  q?: string
  limit?: number
  cursor?: string
}

export type ReceiveInvoiceBody = {
  supplierId: string
  poId?: string
  issuedOn?: string
  supplierRef?: string
  vatTypeId?: string | null
  discount?: string
  freight?: string
  notes?: string
  termsDays?: number
  backdateReason?: string
  lines: (PurchaseOrderLineBody & { poLineId?: string })[]
}

export function listPurchaseInvoices(
  params: PurchaseInvoiceListParams = {},
  options: { signal?: AbortSignal } = {},
): Promise<CursorPage<PurchaseInvoiceSummary>> {
  const query = buildQuery({
    supplierId: params.supplierId,
    poId: params.poId,
    outstandingOnly: params.outstandingOnly,
    q: params.q,
    limit: params.limit,
    cursor: params.cursor,
  })
  return apiPage<PurchaseInvoiceSummary>(`/api/v1/purchases/invoices${query}`, { signal: options.signal })
}

export async function getPurchaseInvoice(id: string): Promise<PurchaseInvoiceDetail> {
  const { data } = await apiRequest<PurchaseInvoiceDetail>(`/api/v1/purchases/invoices/${encodeURIComponent(id)}`)
  return data
}

/**
 * Books a delivery: stock, payable and audit in the server's single transaction.
 *
 * There is no "save the invoice, then post it" call, because a document that could exist without
 * posting is exactly the half-delivered state the service refuses to create.
 */
export async function receivePurchaseInvoice(
  body: ReceiveInvoiceBody,
  idempotencyKey: string,
): Promise<PurchaseInvoiceDetail> {
  const { data } = await apiRequest<PurchaseInvoiceDetail>('/api/v1/purchases/invoices', {
    method: 'POST',
    body,
    headers: { 'idempotency-key': idempotencyKey },
  })
  return data
}

// ---------------------------------------------------------------------------
// Payables and payments
// ---------------------------------------------------------------------------

export type SupplierBill = {
  id: string
  billNo: string
  supplierId: string
  supplierName: string
  total: string
  paid: string
  outstanding: string
  status: 'open' | 'part_paid' | 'paid'
  overdue: boolean
  daysOverdue: number
  billedOn: string | null
  dueOn: string | null
  createdAt: string
  poId: string | null
  poNo: string | null
  invoiceId: string | null
  invoiceNo: string | null
  branchId: string | null
  branchName: string | null
}

export type SupplierPayment = {
  id: string
  billId: string
  amount: string
  method: string
  paidOn: string
  reference: string | null
  recordedBy: string | null
  recorderName: string | null
  backdated: boolean
  backdateReason: string | null
}

export type SupplierBillListParams = {
  status?: 'open' | 'part_paid' | 'paid' | 'overdue'
  supplierId?: string
  q?: string
  limit?: number
  cursor?: string
}

export function listSupplierBills(
  params: SupplierBillListParams = {},
  options: { signal?: AbortSignal } = {},
): Promise<CursorPage<SupplierBill>> {
  const query = buildQuery({
    status: params.status,
    supplierId: params.supplierId,
    q: params.q,
    limit: params.limit,
    cursor: params.cursor,
  })
  return apiPage<SupplierBill>(`/api/v1/purchases/bills${query}`, { signal: options.signal })
}

export async function getSupplierBill(id: string): Promise<SupplierBill> {
  const { data } = await apiRequest<SupplierBill>(`/api/v1/purchases/bills/${encodeURIComponent(id)}`)
  return data
}

export function listBillPayments(
  billId: string,
  params: { limit?: number; cursor?: string } = {},
  options: { signal?: AbortSignal } = {},
): Promise<CursorPage<SupplierPayment>> {
  const query = buildQuery({ limit: params.limit, cursor: params.cursor })
  return apiPage<SupplierPayment>(`/api/v1/purchases/bills/${encodeURIComponent(billId)}/payments${query}`, {
    signal: options.signal,
  })
}

export type PayBillBody = {
  /** Decimal string. The server refuses an amount above what the bill still owes. */
  amount: string
  method: 'bank_transfer' | 'card' | 'mobile_money' | 'cash'
  paidOn?: string
  reference?: string
  backdateReason?: string
}

/**
 * Pays part or all of a bill and answers with both the settled bill and the payment row.
 *
 * The caller does not recompute the outstanding figure: the response carries the server's own, so a
 * screen can never show a remainder it derived itself.
 */
export async function recordBillPayment(
  billId: string,
  body: PayBillBody,
  idempotencyKey: string,
): Promise<{ bill: SupplierBill; payment: SupplierPayment }> {
  const { data } = await apiRequest<{ bill: SupplierBill; payment: SupplierPayment }>(
    `/api/v1/purchases/bills/${encodeURIComponent(billId)}/payments`,
    { method: 'POST', body, headers: { 'idempotency-key': idempotencyKey } },
  )
  return data
}

// ---------------------------------------------------------------------------
// Purchase returns
// ---------------------------------------------------------------------------

export type PurchaseReturnSummary = {
  id: string
  returnNo: string
  supplierId: string
  supplierName: string
  invoiceId: string | null
  invoiceNo: string | null
  amount: string
  reason: string | null
  createdBy: string | null
  creatorName: string | null
  createdAt: string
  lineCount: number
  baseQuantity: string
  branchIds: string[]
}

export type PurchaseReturnLine = {
  productId: string
  productName: string
  sku: string
  branchId: string
  branchName: string | null
  quantity: string
  quantityBase: string
  unitName: string | null
  fraction: string | null
  baseUnitName: string | null
  unitCost: string
  lineTotal: string
}

export type PurchaseReturnDetail = PurchaseReturnSummary & { lines: PurchaseReturnLine[] }

export type CreateReturnBody = {
  invoiceId: string
  reason: string
  /** Quantity in the unit the delivery came in. No cost: the server prices from the invoice. */
  lines: { productId: string; quantity: number; unitId?: string | null }[]
}

export function listPurchaseReturns(
  params: { supplierId?: string; invoiceId?: string; q?: string; limit?: number; cursor?: string } = {},
  options: { signal?: AbortSignal } = {},
): Promise<CursorPage<PurchaseReturnSummary>> {
  const query = buildQuery({
    supplierId: params.supplierId,
    invoiceId: params.invoiceId,
    q: params.q,
    limit: params.limit,
    cursor: params.cursor,
  })
  return apiPage<PurchaseReturnSummary>(`/api/v1/purchases/returns${query}`, { signal: options.signal })
}

export async function getPurchaseReturn(id: string): Promise<PurchaseReturnDetail> {
  const { data } = await apiRequest<PurchaseReturnDetail>(`/api/v1/purchases/returns/${encodeURIComponent(id)}`)
  return data
}

export async function createPurchaseReturn(
  body: CreateReturnBody,
  idempotencyKey: string,
): Promise<PurchaseReturnDetail> {
  const { data } = await apiRequest<PurchaseReturnDetail>('/api/v1/purchases/returns', {
    method: 'POST',
    body,
    headers: { 'idempotency-key': idempotencyKey },
  })
  return data
}

