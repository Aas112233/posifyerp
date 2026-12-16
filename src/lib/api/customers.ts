"use client"

// The browser's window onto /api/v1/customers — currently just the counter-style search, which is what a
// form that can attach a person to a document needs. Amounts come back as decimal strings and stay that way.

import { apiRequest, buildQuery } from "./client"

export type CustomerSummary = {
  id: string
  name: string
  phone: string | null
  loyaltyPoints: number
  /** What the customer owes the shop. */
  due: string
  creditLimit: string
}

export async function searchCustomers(q: string, limit = 20): Promise<CustomerSummary[]> {
  const { data } = await apiRequest<CustomerSummary[]>(`/api/v1/customers${buildQuery({ q, limit })}`)
  return data
}
