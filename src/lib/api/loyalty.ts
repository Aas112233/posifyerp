"use client"

// The browser's window onto /api/v1/loyalty. Points are whole numbers and travel as text, so nothing on this
// path puts a member's balance through a float. docs/loyalty.md

import { apiRequest, buildQuery, type CursorPage } from "./client"

export type LoyaltyMember = {
  id: string
  name: string
  phone: string | null
  points: number
  openedOn: string
  lastMovementAt: string | null
}

export type LoyaltyEntry = {
  id: string
  kind: string
  points: number
  pointsAfter: number
  actorName: string
  reason: string | null
  saleId: string | null
  occurredAt: string
}

export type LoyaltyMemberDetail = LoyaltyMember & {
  /** Sum of the entries. `points` is meant to equal it; when it does not, the ledger is the record. */
  ledgerPoints: number
  drift: boolean
  entries: LoyaltyEntry[]
  entriesTruncated: boolean
}

export const LOYALTY_KINDS = ["earn", "redeem", "adjustment"] as const
export type LoyaltyKind = (typeof LOYALTY_KINDS)[number]

/** Words for every kind the ledger can hold, including the ones only a future sale engine will write. */
export const ENTRY_LABEL: Record<string, string> = {
  earn: "Awarded",
  redeem: "Redeemed",
  earn_reversal: "Award reversed",
  redeem_reversal: "Redemption reversed",
  adjustment: "Correction",
  expire: "Expired",
}

export async function listLoyaltyMembers(params: {
  q?: string
  state?: "holding" | "empty" | ""
  limit?: number
  cursor?: string | null
}): Promise<CursorPage<LoyaltyMember>> {
  const { data, meta } = await apiRequest<LoyaltyMember[]>(
    `/api/v1/loyalty${buildQuery({ ...params, state: params.state || undefined })}`,
  )
  return {
    rows: data,
    hasMore: meta.hasMore === true,
    nextCursor: typeof meta.nextCursor === "string" ? meta.nextCursor : null,
  }
}

export async function getLoyaltyMember(customerId: string): Promise<LoyaltyMemberDetail> {
  const { data } = await apiRequest<LoyaltyMemberDetail>(`/api/v1/loyalty/${customerId}`)
  return data
}

export function recordLoyaltyMovement(
  body: { customerId: string; kind: LoyaltyKind; points: string; reason: string },
  key: string,
): Promise<LoyaltyMemberDetail> {
  return apiRequest<LoyaltyMemberDetail>(`/api/v1/loyalty/movements`, {
    method: "POST",
    body,
    headers: { "idempotency-key": key },
  }).then((response) => response.data)
}
