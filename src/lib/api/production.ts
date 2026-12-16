"use client"

// The browser's window onto /api/v1/production/batches. Quantities stay decimal strings, and the expiry
// bucket comes from the server: the tab a batch is listed under and the badge on its row are the same
// answer, so only one of them may be computed. docs/production-batches.md

import { apiRequest, buildQuery, type CursorPage } from "./client"

export const BATCH_STATES = ["expired", "soon", "later", "none"] as const
export type BatchState = (typeof BATCH_STATES)[number]

export type BatchRow = {
  id: string
  productId: string
  productName: string
  sku: string
  unitName: string | null
  batchNo: string
  quantity: string
  producedOn: string
  expiresOn: string | null
  daysToExpiry: number | null
  state: BatchState
}

export const BATCH_STATE_LABEL: Record<BatchState, string> = {
  expired: "Expired",
  soon: "Expires soon",
  later: "In date",
  none: "No expiry",
}

export async function listBatches(params: {
  q?: string
  state?: BatchState | ""
  limit?: number
  cursor?: string | null
}): Promise<CursorPage<BatchRow>> {
  const { data, meta } = await apiRequest<BatchRow[]>(
    `/api/v1/production/batches${buildQuery({ ...params, state: params.state || undefined })}`,
  )
  return {
    rows: data,
    hasMore: meta.hasMore === true,
    nextCursor: typeof meta.nextCursor === "string" ? meta.nextCursor : null,
  }
}

export async function createBatch(
  body: { productId: string; batchNo: string; quantity: string; producedOn: string; expiresOn?: string },
  key: string,
): Promise<BatchRow> {
  const { data } = await apiRequest<BatchRow>(`/api/v1/production/batches`, {
    method: "POST",
    body,
    headers: { "idempotency-key": key },
  })
  return data
}

export async function deleteBatch(id: string, key: string): Promise<{ id: string }> {
  const { data } = await apiRequest<{ id: string }>(`/api/v1/production/batches/${id}`, {
    method: "DELETE",
    headers: { "idempotency-key": key },
  })
  return data
}


// ---------------------------------------------------------------------------
// Production orders — the document, not the label
// ---------------------------------------------------------------------------

/**
 * One raw material on an order. `grossQuantity` is not computed here: the column is generated in Postgres
 * from the net and the wastage, so the figure the approver reads, the figure the queue stores and the figure
 * the movement posts are the one stored cell.
 */
export type ProductionOrderLine = {
  id: string
  productId: string
  productName: string
  sku: string
  unitName: string | null
  netQuantity: string
  wastagePercent: string
  grossQuantity: string
  /** This branch's shelf for the material right now. */
  onHand: string
}

export const PRODUCTION_STATES = ["pending", "approved", "declined"] as const
export type ProductionOrderState = (typeof PRODUCTION_STATES)[number]

export const PRODUCTION_STATE_LABEL: Record<ProductionOrderState, string> = {
  pending: "Waiting for approval",
  approved: "Posted to stock",
  declined: "Refused",
}

export type ProductionOrderSummary = {
  id: string
  reference: string
  state: ProductionOrderState
  productId: string
  productName: string
  sku: string
  unitName: string | null
  quantity: string
  producedOn: string
  raisedBy: string | null
  decidedBy: string | null
  lineCount: number
  backdated: boolean
}

export type ProductionOrder = ProductionOrderSummary & {
  note: string | null
  declineReason: string | null
  backdateReason: string | null
  lines: ProductionOrderLine[]
}

/** A line as the operator typed it: the unit they used and the wastage on that material alone. */
export type ProductionOrderLineInput = {
  productId: string
  quantity: string
  wastagePercent?: string
  unitId?: string | null
}

export async function listProductionOrders(params: {
  q?: string
  state?: ProductionOrderState | ""
  limit?: number
  cursor?: string | null
}): Promise<CursorPage<ProductionOrderSummary>> {
  const { data, meta } = await apiRequest<ProductionOrderSummary[]>(
    `/api/v1/production/orders${buildQuery({ ...params, state: params.state || undefined })}`,
  )
  return {
    rows: data,
    hasMore: meta.hasMore === true,
    nextCursor: typeof meta.nextCursor === "string" ? meta.nextCursor : null,
  }
}

export async function getProductionOrder(id: string): Promise<ProductionOrder> {
  const { data } = await apiRequest<ProductionOrder>(`/api/v1/production/orders/${id}`)
  return data
}

export async function createProductionOrder(
  body: {
    productId: string
    quantity: string
    producedOn: string
    note?: string
    backdateReason?: string
    lines: ProductionOrderLineInput[]
  },
  key: string,
): Promise<ProductionOrder> {
  const { data } = await apiRequest<ProductionOrder>(`/api/v1/production/orders`, {
    method: "POST",
    body,
    headers: { "idempotency-key": key },
  })
  return data
}

export function approveProductionOrder(id: string, key: string): Promise<ProductionOrder> {
  return apiRequest<ProductionOrder>(`/api/v1/production/orders/${id}/approve`, {
    method: "POST",
    body: {},
    headers: { "idempotency-key": key },
  }).then((response) => response.data)
}

export function declineProductionOrder(id: string, reason: string, key: string): Promise<ProductionOrder> {
  return apiRequest<ProductionOrder>(`/api/v1/production/orders/${id}/decline`, {
    method: "POST",
    body: { reason },
    headers: { "idempotency-key": key },
  }).then((response) => response.data)
}
