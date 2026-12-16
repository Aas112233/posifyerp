// The browser's window onto /api/v1/suppliers.
//
// WHY THIS FILE EXISTS
//   The suppliers screen used to add and edit rows in a client-side collection. That
//   collection is a demo: a supplier written there is a supplier nobody can pay, and a
//   balance shown there is a number the database has never heard of. Every read and write
//   now goes through the endpoints, and this module is the only place that knows their URLs.
//
// MONEY IS A STRING AND STAYS ONE
//   `balance` and `overdueBalance` are `numeric(14,2)` in the database and arrive as decimal
//   strings. They are never parsed to a number here: a payable that has been through a float
//   is a rounding argument with a supplier. The table formats the string directly.
//
// THE TRANSPORT IS SHARED
//   `apiRequest` / `apiPage` in `./client` own the session cookie, the CSRF header, the one
//   envelope and the one error type. This file only names the supplier endpoints.

import { apiPage, apiRequest, buildQuery, type CursorPage } from './client'

export type SupplierSummary = {
  id: string
  name: string
  phone: string | null
  email: string | null
  address: string | null
  contactName: string | null
  taxNumber: string | null
  notes: string | null
  termsDays: number
  active: boolean
  /** What the shop owes, as the database holds it. A decimal string. */
  balance: string
  /** Derived from the bills' due dates at read time; never a stored figure. */
  overdueBalance: string
  createdAt: string
}

export type SupplierDetail = SupplierSummary & {
  openBills: number
  openOrders: number
  suppliedProducts: number
  invoicesCount: number
}

export type SupplierListParams = {
  q?: string
  active?: boolean
  withBalance?: boolean
  limit?: number
  cursor?: string
}

export type SupplierCreateBody = {
  name: string
  phone?: string
  email?: string
  address?: string
  contactName?: string
  taxNumber?: string
  notes?: string
  termsDays?: number
  active?: boolean
}

/** Every field optional: a PATCH that omits one leaves it alone. */
export type SupplierPatchBody = Partial<SupplierCreateBody>

/**
 * One page of suppliers, A→Z.
 *
 * The search is sent to the server rather than filtering the loaded page: once the rows live
 * in the database, a search box that only sees what was fetched is broken, not merely slow.
 */
export function listSuppliers(
  params: SupplierListParams = {},
  options: { signal?: AbortSignal } = {},
): Promise<CursorPage<SupplierSummary>> {
  const query = buildQuery({
    q: params.q,
    active: params.active,
    withBalance: params.withBalance,
    limit: params.limit,
    cursor: params.cursor,
  })
  return apiPage<SupplierSummary>(`/api/v1/suppliers${query}`, { signal: options.signal })
}

export async function getSupplier(id: string): Promise<SupplierDetail> {
  const { data } = await apiRequest<SupplierDetail>(`/api/v1/suppliers/${encodeURIComponent(id)}`)
  return data
}

/**
 * Adds a supplier.
 *
 * `idempotencyKey` belongs to the INTENT, not the attempt: a retry after a dropped response
 * must carry the same key or the shop ends up with the supplier twice. The form keeps one
 * key for as long as the dialog is open and mints a new one only after a success.
 */
export async function createSupplier(input: SupplierCreateBody, idempotencyKey: string): Promise<SupplierDetail> {
  const { data } = await apiRequest<SupplierDetail>('/api/v1/suppliers', {
    method: 'POST',
    body: input,
    headers: { 'idempotency-key': idempotencyKey },
  })
  return data
}

export async function updateSupplier(id: string, patch: SupplierPatchBody): Promise<SupplierDetail> {
  const { data } = await apiRequest<SupplierDetail>(`/api/v1/suppliers/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: patch,
  })
  return data
}

/**
 * Deletes a supplier, which the server only allows when no document has ever named it.
 * A supplier with history is retired (a PATCH of `active: false`) instead; the refusal says
 * so in words and the screen shows them.
 */
export async function deleteSupplier(id: string): Promise<{ id: string }> {
  const { data } = await apiRequest<{ id: string }>(`/api/v1/suppliers/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
  return data
}
