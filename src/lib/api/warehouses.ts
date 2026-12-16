"use client"

// The locations register: `/api/v1/inventory/locations` plus the two writes on `/api/v1/branches`.
// Stock facts come back as `null` for any branch but the one the session is signed in on.

import { apiRequest } from "./client"

export type StockLocation = {
  id: string
  name: string
  city: string | null
  isDefault: boolean
  openedOn: string
  productsTracked: number | null
  productsWithStock: number | null
  lastMovementAt: string | null
}

export type BranchDto = {
  id: string
  name: string
  city: string | null
  isDefault: boolean
  openedOn: string
}

export async function listStockLocations(): Promise<StockLocation[]> {
  const { data } = await apiRequest<StockLocation[]>(`/api/v1/inventory/locations`)
  return data
}

export async function createBranch(body: { name: string; city?: string }, key: string): Promise<BranchDto> {
  const { data } = await apiRequest<BranchDto>(`/api/v1/branches`, {
    method: "POST",
    body,
    headers: { "idempotency-key": key },
  })
  return data
}

export async function renameBranch(id: string, body: { name?: string; city?: string }): Promise<BranchDto> {
  const { data } = await apiRequest<BranchDto>(`/api/v1/branches/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body,
  })
  return data
}
