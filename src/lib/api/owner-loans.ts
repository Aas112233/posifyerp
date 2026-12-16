"use client"

// The browser's window onto `/api/v1/owner-loans`. Amounts stay decimal strings.

import { apiRequest, buildQuery, type CursorPage } from "./client"

export type OwnerLoanKind = "in" | "out" | "loan"

export type OwnerLoanRow = {
  id: string
  kind: OwnerLoanKind
  amount: string
  note: string | null
  onDate: string
}

export type OwnerLoanTotals = Record<OwnerLoanKind, string>

/** A page plus the window's three totals. No net: the schema gives 'loan' no direction. */
export type OwnerLoanPage = CursorPage<OwnerLoanRow> & { totals: OwnerLoanTotals }

export async function listOwnerLoans(params: {
  from?: string
  to?: string
  limit?: number
  cursor?: string | null
}): Promise<OwnerLoanPage> {
  const { data, meta } = await apiRequest<OwnerLoanRow[]>(`/api/v1/owner-loans${buildQuery(params)}`)
  return {
    rows: data,
    hasMore: meta.hasMore === true,
    nextCursor: typeof meta.nextCursor === "string" ? meta.nextCursor : null,
    totals: (meta.totals as OwnerLoanTotals | undefined) ?? { in: "0.00", out: "0.00", loan: "0.00" },
  }
}

export async function createOwnerLoan(
  body: { kind: OwnerLoanKind; amount: string; onDate: string; note?: string },
  key: string,
): Promise<OwnerLoanRow> {
  const { data } = await apiRequest<OwnerLoanRow>(`/api/v1/owner-loans`, {
    method: "POST",
    body,
    headers: { "idempotency-key": key },
  })
  return data
}

export async function deleteOwnerLoan(id: string, key: string): Promise<{ id: string }> {
  const { data } = await apiRequest<{ id: string }>(`/api/v1/owner-loans/${id}`, {
    method: "DELETE",
    headers: { "idempotency-key": key },
  })
  return data
}
