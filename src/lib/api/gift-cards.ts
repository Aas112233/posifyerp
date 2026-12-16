"use client"

// The browser's window onto /api/v1/gift-cards. Every amount is a decimal string in and out: a card balance
// is money a customer paid for, and nothing on this path may put it through a float. docs/gift-cards.md

import { apiRequest, buildQuery, type CursorPage } from "./client"

export type GiftCardRow = {
  id: string
  code: string
  balance: string
  active: boolean
  customerId: string | null
  customerName: string | null
  openedOn: string
  lastActivityAt: string | null
}

export type GiftCardEntry = {
  id: string
  kind: string
  amount: string
  balanceAfter: string
  actorName: string
  reason: string | null
  saleId: string | null
  saleReturnId: string | null
  occurredAt: string
}

export type GiftCard = GiftCardRow & {
  /** Sum of the entries — the figure `balance` is a materialisation of. */
  ledgerBalance: string
  drift: boolean
  entries: GiftCardEntry[]
  entriesTruncated: boolean
}

/** Words for the ledger's own `kind` values, including the ones the till writes and this screen never does. */
export const ENTRY_LABEL: Record<string, string> = {
  issue: "Issued",
  top_up: "Top-up",
  redemption: "Spent at a till",
  reversal: "Sale voided",
  sale_reversal: "Refunded back",
  adjustment: "Correction",
  void: "Written off",
}

export async function listGiftCards(params: {
  q?: string
  code?: string
  state?: "active" | "frozen" | ""
  limit?: number
  cursor?: string | null
}): Promise<CursorPage<GiftCardRow>> {
  const { data, meta } = await apiRequest<GiftCardRow[]>(
    `/api/v1/gift-cards${buildQuery({ ...params, state: params.state || undefined })}`,
  )
  return {
    rows: data,
    hasMore: meta.hasMore === true,
    nextCursor: typeof meta.nextCursor === "string" ? meta.nextCursor : null,
  }
}

export async function getGiftCard(id: string): Promise<GiftCard> {
  const { data } = await apiRequest<GiftCard>(`/api/v1/gift-cards/${id}`)
  return data
}

function post(path: string, body: unknown, key: string) {
  return apiRequest<GiftCard>(`/api/v1/gift-cards${path}`, {
    method: "POST",
    body,
    headers: { "idempotency-key": key },
  }).then((response) => response.data)
}

export function issueGiftCard(
  body: { code: string; amount: string; customerId?: string; note?: string },
  key: string,
): Promise<GiftCard> {
  return post("", body, key)
}

export function topUpGiftCard(id: string, amount: string, note: string, key: string): Promise<GiftCard> {
  return post(`/${id}/top-up`, { amount, note: note || undefined }, key)
}

export function adjustGiftCard(id: string, amount: string, reason: string, key: string): Promise<GiftCard> {
  return post(`/${id}/adjustment`, { amount, reason }, key)
}

export function setGiftCardActive(id: string, active: boolean, key: string): Promise<GiftCard> {
  return post(`/${id}/active`, { active }, key)
}
