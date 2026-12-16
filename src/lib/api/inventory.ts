// The stock screens' window onto /api/v1/inventory.
//
// WHAT THIS MODULE MAY NOT ASK FOR
//   There is no branch parameter anywhere below, because the endpoints do not accept one:
//   the branch is the session's, decided by `app_sessions`. A screen that could name another
//   branch would be reading another shop's shelf, and an operator would order stock that is
//   already sitting in the next town.
//
// QUANTITIES ARE STRINGS
//   `on_hand`, `reserved` and a movement's `quantity` are `numeric(14,3)`. They arrive as
//   decimal strings and stay strings: a shelf count that has been through a float is how
//   "24 cartons" becomes 23.999999999. `quantity` is SIGNED — positive in, negative out — and
//   the screen must not apply a sign of its own.

import { apiPage, apiRequest, buildQuery, type CursorPage } from './client'

/** One product's shelf position at the caller's branch. */
export type StockRow = {
  productId: string
  sku: string
  name: string
  branchId: string
  branchName: string
  /** Base units. */
  onHand: string
  reserved: string
  reorderPoint: string
  /** Derived by the database from the numbers above, so it cannot disagree with them. */
  status: 'out' | 'low' | 'ok'
}

export type StockListParams = {
  q?: string
  /** Only rows at or below their reorder point. */
  lowOnly?: boolean
  limit?: number
  cursor?: string
}

/**
 * The shelf, ordered by product name.
 *
 * The ordering is the endpoint's, not a parameter: it walks `(name, id)` because that is the
 * index the page uses. Sorting a page client-side is not sorting a list — the next page would
 * restart the alphabet.
 */
export async function listStock(
  params: StockListParams = {},
  options: { signal?: AbortSignal } = {},
): Promise<CursorPage<StockRow>> {
  return apiPage<StockRow>(
    `/api/v1/inventory/stock${buildQuery({
      q: params.q,
      lowOnly: params.lowOnly === undefined ? undefined : String(params.lowOnly),
      limit: params.limit,
      cursor: params.cursor,
    })}`,
    { signal: options.signal },
  )
}

/** One line of the movement ledger. */
export type MovementRow = {
  id: string
  occurredAt: string
  type: string
  /** Signed base units: positive in, negative out. */
  quantity: string
  productId: string
  productName: string
  sku: string
  branchId: string
  branchName: string
  reference: string | null
  note: string | null
  staffName: string | null
}

export type MovementType =
  | 'sale'
  | 'purchase'
  | 'adjustment'
  | 'transfer_in'
  | 'transfer_out'
  | 'return'
  | 'production_in'
  | 'production_out'
  | 'opening'
  | 'count'

export type MovementListParams = {
  productId?: string
  type?: MovementType
  /** `YYYY-MM-DD`, inclusive. */
  from?: string
  /** `YYYY-MM-DD`, inclusive — the endpoint widens it to the end of that day. */
  to?: string
  limit?: number
  cursor?: string
}

/**
 * The ledger, newest first.
 *
 * `occurredAt` is when the row was keyed, not the document's business date: a backdated
 * adjustment appears where it was written, and its `reference` is what ties it to the day it
 * claims. That is the schema's decision and this reads it rather than inventing a second
 * ordering.
 */
export async function listMovements(
  params: MovementListParams = {},
  options: { signal?: AbortSignal } = {},
): Promise<CursorPage<MovementRow>> {
  return apiPage<MovementRow>(
    `/api/v1/inventory/movements${buildQuery({
      productId: params.productId,
      type: params.type,
      from: params.from,
      to: params.to,
      limit: params.limit,
      cursor: params.cursor,
    })}`,
    { signal: options.signal },
  )
}

// ---------------------------------------------------------------------------
// Branches
// ---------------------------------------------------------------------------

/**
 * One shop in the chain, as a transfer form needs it.
 *
 * This is the destination pick-list for stock documents, and it is a whole bounded read rather than
 * a page: a chain has a handful of branches, and a picker that needs a "next" button before an
 * operator can name where the goods are going is a picker that gets filled wrong.
 */
export type BranchOption = {
  id: string
  name: string
  city: string | null
  isDefault: boolean
}

export async function listBranches(options: { signal?: AbortSignal } = {}): Promise<BranchOption[]> {
  const { data } = await apiRequest<BranchOption[]>('/api/v1/branches', { signal: options.signal })
  return data
}

// ---------------------------------------------------------------------------
// Adjustments
// ---------------------------------------------------------------------------

/**
 * One line of an adjustment as the operator files it.
 *
 * `quantityChange` is SIGNED and it is a number, not a string: the contract says so, because a
 * quantity is a count of things rather than an amount of money (`AGENTS.md`, Units). The direction
 * lives in the sign alone — there is no `direction` field to contradict it.
 */
export type AdjustmentLineBody = {
  productId: string
  quantityChange: number
  unitId?: string | null
}

export type AdjustmentCreateBody = {
  /** `YYYY-MM-DD`. Omitted means today on the server; earlier than today needs `inventory.backdate`. */
  adjustedOn?: string
  reason: string
  backdateReason?: string
  lines: AdjustmentLineBody[]
}

export type AdjustmentState = 'draft' | 'pending' | 'approved' | 'declined'

export type AdjustmentSummary = {
  id: string
  reference: string
  adjustedOn: string
  createdAt: string
  state: AdjustmentState
  reason: string | null
  staffId: string | null
  staffName: string | null
  approvedBy: string | null
  approverName: string | null
  lineCount: number
  backdated: boolean
}

export type AdjustmentDetail = AdjustmentSummary & {
  backdateReason: string | null
  lines: {
    productId: string
    productName: string
    sku: string
    /** Signed BASE units, whatever unit the line was typed in. */
    quantityChange: string
  }[]
}

export type AdjustmentListParams = {
  state?: AdjustmentState
  limit?: number
  cursor?: string
}

export function listAdjustments(
  params: AdjustmentListParams = {},
  options: { signal?: AbortSignal } = {},
): Promise<CursorPage<AdjustmentSummary>> {
  return apiPage<AdjustmentSummary>(
    `/api/v1/inventory/adjustments${buildQuery({
      state: params.state,
      limit: params.limit,
      cursor: params.cursor,
    })}`,
    { signal: options.signal },
  )
}

export async function getAdjustment(id: string): Promise<AdjustmentDetail> {
  const { data } = await apiRequest<AdjustmentDetail>(
    `/api/v1/inventory/adjustments/${encodeURIComponent(id)}`,
  )
  return data
}

export function createAdjustment(body: AdjustmentCreateBody, idempotencyKey: string): Promise<AdjustmentDetail> {
  return apiRequest<AdjustmentDetail>('/api/v1/inventory/adjustments', {
    method: 'POST',
    body,
    headers: { 'idempotency-key': idempotencyKey },
  }).then((response) => response.data)
}

/**
 * Approve or decline. The approval is the moment the shelf moves, so the grant behind it is
 * `inventory.approve` rather than the grant that raised the document.
 */
export function decideAdjustment(
  id: string,
  decision: 'approve' | 'decline',
  reason: string | undefined,
  idempotencyKey: string,
): Promise<AdjustmentDetail> {
  return apiRequest<AdjustmentDetail>(
    `/api/v1/inventory/adjustments/${encodeURIComponent(id)}/${decision}`,
    {
      method: 'POST',
      body: reason ? { reason } : {},
      headers: { 'idempotency-key': idempotencyKey },
    },
  ).then((response) => response.data)
}

// ---------------------------------------------------------------------------
// Transfers and requests
// ---------------------------------------------------------------------------

export type TransferState = 'draft' | 'requested' | 'approved' | 'shipped' | 'received' | 'declined'

export type TransferLineBody = {
  productId: string
  /** Positive. The direction is the document, not the sign. */
  quantity: number
  unitId?: string | null
}

export type TransferCreateBody = {
  toBranchId: string
  transferredOn?: string
  notes?: string
  lines: TransferLineBody[]
}

/** A request is the same shape with a planned date instead of a movement date. */
export type TransferRequestCreateBody = {
  toBranchId: string
  plannedFor?: string
  notes?: string
  lines: TransferLineBody[]
}

export type TransferSummary = {
  id: string
  reference: string
  transferredOn: string
  createdAt: string
  state: TransferState
  notes: string | null
  fromBranchId: string
  fromBranchName: string | null
  toBranchId: string
  toBranchName: string | null
  createdBy: string | null
  creatorName: string | null
  lineCount: number
}

export type TransferDetail = TransferSummary & {
  lines: {
    productId: string
    productName: string
    sku: string
    /** BASE units — what the ledger and both shelves agree on. */
    quantity: string
    /** The unit the operator typed in, when it was not the base unit. */
    unitName: string | null
    fraction: string | null
    baseUnitName: string | null
  }[]
}

export type TransferListParams = {
  state?: TransferState
  limit?: number
  cursor?: string
}

/** Transfers touching the caller's branch in either direction; the destination is never a filter. */
export function listTransfers(
  params: TransferListParams = {},
  options: { signal?: AbortSignal } = {},
): Promise<CursorPage<TransferSummary>> {
  return apiPage<TransferSummary>(
    `/api/v1/inventory/transfers${buildQuery({ state: params.state, limit: params.limit, cursor: params.cursor })}`,
    { signal: options.signal },
  )
}

export async function getTransfer(id: string): Promise<TransferDetail> {
  const { data } = await apiRequest<TransferDetail>(`/api/v1/inventory/transfers/${encodeURIComponent(id)}`)
  return data
}

/** A transfer that has already happened: the service files it as `received` and posts both legs. */
export function createTransfer(body: TransferCreateBody, idempotencyKey: string): Promise<TransferDetail> {
  return apiRequest<TransferDetail>('/api/v1/inventory/transfers', {
    method: 'POST',
    body,
    headers: { 'idempotency-key': idempotencyKey },
  }).then((response) => response.data)
}

/** A request moves nothing. The origin approves, and the approval is what posts both legs. */
export function createTransferRequest(
  body: TransferRequestCreateBody,
  idempotencyKey: string,
): Promise<TransferDetail> {
  return apiRequest<TransferDetail>('/api/v1/inventory/transfers/requests', {
    method: 'POST',
    body,
    headers: { 'idempotency-key': idempotencyKey },
  }).then((response) => response.data)
}

export function approveTransferRequest(id: string, idempotencyKey: string): Promise<TransferDetail> {
  return apiRequest<TransferDetail>(`/api/v1/inventory/transfers/${encodeURIComponent(id)}/approve`, {
    method: 'POST',
    body: {},
    headers: { 'idempotency-key': idempotencyKey },
  }).then((response) => response.data)
}

/** A refusal needs a sentence: a request that dies without one leaves both shops chasing paper. */
export function declineTransferRequest(id: string, reason: string): Promise<TransferDetail> {
  return apiRequest<TransferDetail>(`/api/v1/inventory/transfers/${encodeURIComponent(id)}/decline`, {
    method: 'POST',
    body: { reason },
  }).then((response) => response.data)
}

// ---------------------------------------------------------------------------
// Stock counts
// ---------------------------------------------------------------------------

export type CountState = 'in_progress' | 'pending_approval' | 'approved'

export type StockCountSummary = {
  id: string
  reference: string
  state: CountState
  notes: string | null
  startedAt: string
  startedByName: string | null
  approvedAt: string | null
  approvedByName: string | null
  lineCount: number
  countedCount: number
  varianceCount: number
}

export type CountLine = {
  productId: string
  sku: string
  name: string
  baseUnitName: string | null
  /** What the book said when the sheet opened. Frozen, so a late sale cannot move the target. */
  expected: string
  /** What was counted, in base units. Null until somebody counts it. */
  counted: string | null
  variance: string | null
  countedAt: string | null
}

export type StockCountDetail = StockCountSummary & { lines: CountLine[]; uncounted: number }

export function listCounts(
  params: { state?: CountState; limit?: number; cursor?: string } = {},
  options: { signal?: AbortSignal } = {},
): Promise<CursorPage<StockCountSummary>> {
  return apiPage<StockCountSummary>(
    `/api/v1/inventory/counts${buildQuery({ state: params.state, limit: params.limit, cursor: params.cursor })}`,
    { signal: options.signal },
  )
}

export async function getCount(id: string): Promise<StockCountDetail> {
  const { data } = await apiRequest<StockCountDetail>(`/api/v1/inventory/counts/${encodeURIComponent(id)}`)
  return data
}

/** Opens a sheet: the shelf is snapshotted now, and every line is measured against that snapshot. */
export function startCount(
  body: { categoryIds?: string[]; notes?: string },
  idempotencyKey: string,
): Promise<StockCountDetail> {
  return apiRequest<StockCountDetail>('/api/v1/inventory/counts', {
    method: 'POST',
    body,
    headers: { 'idempotency-key': idempotencyKey },
  }).then((response) => response.data)
}

/**
 * One counted product. No idempotency key: the sheet is last-write-wins per product until it is
 * handed in, so recording 12 twice is still a count of 12.
 *
 * The answer is the LINE, not the sheet — which is what a screen counting a shelf wants: the counted
 * figure, the variance against the frozen expectation, and the moment it was keyed, without re-reading
 * every other product on a sheet that can hold hundreds of rows. The caller patches that one row and
 * leaves the rest of the sheet as it holds it.
 */
export function recordCountLine(
  countId: string,
  line: { productId: string; counted: number; unitId?: string | null },
): Promise<CountLine> {
  return apiRequest<CountLine>(`/api/v1/inventory/counts/${encodeURIComponent(countId)}/lines`, {
    method: 'POST',
    body: line,
  }).then((response) => response.data)
}

/** Handing the sheet in answers with the SUMMARY: the lines are already the operator's own rows. */
export function submitCount(countId: string): Promise<StockCountSummary> {
  return apiRequest<StockCountDetail>(`/api/v1/inventory/counts/${encodeURIComponent(countId)}/submit`, {
    method: 'POST',
    body: {},
  }).then((response) => response.data)
}

/** Every non-zero variance posts as one `count` movement, in one transaction, under the sheet's reference. */
export function approveCount(countId: string, idempotencyKey: string): Promise<StockCountDetail> {
  return apiRequest<StockCountDetail>(`/api/v1/inventory/counts/${encodeURIComponent(countId)}/approve`, {
    method: 'POST',
    body: {},
    headers: { 'idempotency-key': idempotencyKey },
  }).then((response) => response.data)
}

// ---------------------------------------------------------------------------
// Opening stock
// ---------------------------------------------------------------------------

/**
 * The first stock a branch records for one product.
 *
 * One product per call, because that is what the route is: a bulk sheet would be a different
 * contract, and the screen says so rather than looping this quietly two hundred times.
 */
export function setOpeningStock(
  body: { productId: string; quantity: number; unitId?: string | null },
  idempotencyKey: string,
): Promise<{ productId: string; onHand: string; reference: string }> {
  return apiRequest<{ productId: string; onHand: string; reference: string }>('/api/v1/inventory/opening', {
    method: 'POST',
    body,
    headers: { 'idempotency-key': idempotencyKey },
  }).then((response) => response.data)
}


// ---------------------------------------------------------------------------
// The product picker for stock documents
// ---------------------------------------------------------------------------

/**
 * One product as a stock line sees it: identity, this branch's quantity, and the units it can be
 * typed in. There is no price and no cost on this row, because the stock contracts take no money and
 * `inventory.view` is a grant about quantities.
 */
export type StockProductRow = {
  id: string
  sku: string
  name: string
  barcode: string | null
  status: 'active' | 'archived'
  /** This branch's shelf, in base units. */
  onHand: string
  baseUnitName: string | null
  units: { unitId: string; name: string; abbreviation: string; fraction: string }[]
  saleable: boolean
  purchasable: boolean
  rawMaterial: boolean
}

/**
 * Search what a transfer, adjustment, count or opening can be about.
 *
 * There is no cursor: the endpoint answers like the till's catalog, where `hasMore` means "type a
 * narrower search" rather than "there is a second page". A stock form that paged a product list would
 * be a form where the operator stops looking at row twenty and picks the row nearest the top.
 */
export function searchStockProducts(
  input: { q?: string; limit?: number } = {},
  options: { signal?: AbortSignal } = {},
): Promise<CursorPage<StockProductRow>> {
  return apiPage<StockProductRow>(
    `/api/v1/inventory/products${buildQuery({ q: input.q || undefined, limit: input.limit ?? 20 })}`,
    { signal: options.signal },
  )
}
