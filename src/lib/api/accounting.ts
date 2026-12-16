"use client"

// The browser's window onto the accounting API: the chart of accounts, journal entries, one
// account's ledger, and the trial balance.
//
// Money stays text all the way to the screen. `debit`, `credit`, every balance and every total is a
// `numeric(14,2)` rendered by the database as a string; a screen may compare or colour one, but the
// figures in a statement are the server's arithmetic, not a JavaScript sum.

import { apiPage, apiRequest, buildQuery, type CursorPage } from "./client"

// ---------------------------------------------------------------------------
// Chart of accounts
// ---------------------------------------------------------------------------

export type AccountType = "asset" | "liability" | "equity" | "income" | "expense"

export type AccountRow = {
  id: string
  code: string
  name: string
  type: AccountType
  parentId: string | null
  parentCode: string | null
  parentName: string | null
  normalSide: "debit" | "credit"
  hasPostings: boolean
}

export type AccountBody = { code: string; name: string; type: AccountType; parentId?: string | null }

export async function listAccounts(params: { type?: AccountType } = {}): Promise<AccountRow[]> {
  const { data } = await apiRequest<AccountRow[]>(`/api/v1/accounts${buildQuery({ type: params.type })}`)
  return data
}

export async function createAccount(body: AccountBody, idempotencyKey: string): Promise<AccountRow> {
  const { data } = await apiRequest<AccountRow>("/api/v1/accounts", {
    method: "POST",
    body,
    headers: { "idempotency-key": idempotencyKey },
  })
  return data
}

export async function updateAccount(id: string, patch: Partial<AccountBody>): Promise<AccountRow> {
  const { data } = await apiRequest<AccountRow>(`/api/v1/accounts/${encodeURIComponent(id)}`, { method: "PATCH", body: patch })
  return data
}

export async function deleteAccount(id: string): Promise<{ id: string }> {
  const { data } = await apiRequest<{ id: string }>(`/api/v1/accounts/${encodeURIComponent(id)}`, { method: "DELETE" })
  return data
}

// ---------------------------------------------------------------------------
// Journal entries
// ---------------------------------------------------------------------------

export type JournalLine = {
  id: string
  accountId: string
  accountCode: string
  accountName: string
  accountType: AccountType
  debit: string
  credit: string
  net: string
}

export type JournalEntry = {
  id: string
  entryNo: string
  description: string
  postedOn: string
  postedAt: string
  postedByName: string | null
  lineCount: number
  debitTotal: string
  creditTotal: string
  reversed: boolean
  reversedByEntryNo: string | null
  reversesEntryNo: string | null
  periodName: string | null
}

export type JournalEntryDetail = JournalEntry & { lines: JournalLine[] }

export type JournalEntryBody = {
  description: string
  postedOn?: string
  backdateReason?: string
  lines: { accountId: string; debit?: string; credit?: string }[]
}

export function listJournalEntries(
  params: { q?: string; accountId?: string; from?: string; to?: string; state?: string; limit?: number; cursor?: string },
  options: { signal?: AbortSignal } = {},
): Promise<CursorPage<JournalEntry>> {
  const query = buildQuery({
    q: params.q,
    accountId: params.accountId,
    from: params.from,
    to: params.to,
    state: params.state,
    limit: params.limit,
    cursor: params.cursor,
  })
  return apiPage<JournalEntry>(`/api/v1/journal-entries${query}`, { signal: options.signal })
}

export async function getJournalEntry(id: string): Promise<JournalEntryDetail> {
  const { data } = await apiRequest<JournalEntryDetail>(`/api/v1/journal-entries/${encodeURIComponent(id)}`)
  return data
}

export async function createJournalEntry(body: JournalEntryBody, idempotencyKey: string): Promise<JournalEntryDetail> {
  const { data } = await apiRequest<JournalEntryDetail>("/api/v1/journal-entries", {
    method: "POST",
    body,
    headers: { "idempotency-key": idempotencyKey },
  })
  return data
}

export async function reverseJournalEntry(
  id: string,
  body: { reason?: string },
  idempotencyKey: string,
): Promise<JournalEntryDetail> {
  const { data } = await apiRequest<JournalEntryDetail>(`/api/v1/journal-entries/${encodeURIComponent(id)}/reverse`, {
    method: "POST",
    body,
    headers: { "idempotency-key": idempotencyKey },
  })
  return data
}

// ---------------------------------------------------------------------------
// Ledger and trial balance
// ---------------------------------------------------------------------------

export type LedgerLine = {
  id: string
  entryId: string
  entryNo: string
  description: string
  postedOn: string
  debit: string
  credit: string
  runningBalance: string
}

export type AccountLedger = {
  account: { id: string; code: string; name: string; type: AccountType; normalSide: "debit" | "credit" }
  from: string
  to: string
  openingBalance: string
  windowDebits: string
  windowCredits: string
  windowCount: number
  closingBalance: string
  page: CursorPage<LedgerLine>
}

/** The window is required by the contract: a balance is only meaningful as of a date. */
export async function getAccountLedger(
  accountId: string,
  params: { from: string; to: string; limit?: number; cursor?: string },
  options: { signal?: AbortSignal } = {},
): Promise<AccountLedger> {
  const query = buildQuery({ from: params.from, to: params.to, limit: params.limit, cursor: params.cursor })
  const { data } = await apiRequest<AccountLedger>(`/api/v1/accounts/${encodeURIComponent(accountId)}/ledger${query}`, {
    signal: options.signal,
  })
  return data
}

export type TrialBalanceRow = {
  accountId: string
  code: string
  name: string
  type: AccountType
  debits: string
  credits: string
  balance: string
  debitSide: string
  creditSide: string
  normalSide: "debit" | "credit"
  abnormal: boolean
}

export type TrialBalance = {
  asOf: string
  rows: TrialBalanceRow[]
  totals: { debits: string; credits: string; accounts: number; balanced: boolean }
  truncated: boolean
}

export async function getTrialBalance(
  params: { asOf?: string; type?: AccountType; q?: string } = {},
  options: { signal?: AbortSignal } = {},
): Promise<TrialBalance> {
  const { data } = await apiRequest<TrialBalance>(`/api/v1/trial-balance${buildQuery({ asOf: params.asOf, type: params.type })}`, {
    signal: options.signal,
  })
  return data
}


// ---------------------------------------------------------------------------
// Accounting periods
// ---------------------------------------------------------------------------

export type AccountingPeriod = {
  id: string
  branchId: string | null
  branchName: string | null
  startsOn: string
  endsOn: string
  status: string
  closedAt: string | null
  reopenedAt: string | null
  closedByName: string | null
}

export type PeriodState = { id: string; status: string; closedAt: string | null; reopenedAt: string | null }

export async function listAccountingPeriods(): Promise<AccountingPeriod[]> {
  const { data } = await apiRequest<AccountingPeriod[]>(`/api/v1/accounting-periods`)
  return data
}



export async function createAccountingPeriod(
  body: { branchId?: string | null; startsOn: string; endsOn: string },
  key: string,
): Promise<{ id: string }> {
  const { data } = await apiRequest<{ id: string }>(`/api/v1/accounting-periods`, {
    method: "POST",
    body,
    headers: { "idempotency-key": key },
  })
  return data
}

async function periodAction(id: string, action: "close" | "reopen", key: string): Promise<PeriodState> {
  const { data } = await apiRequest<PeriodState>(`/api/v1/accounting-periods/${encodeURIComponent(id)}/${action}`, {
    method: "POST",
    body: {},
    headers: { "idempotency-key": key },
  })
  return data
}

export const closeAccountingPeriod = (id: string, key: string) => periodAction(id, "close", key)
export const reopenAccountingPeriod = (id: string, key: string) => periodAction(id, "reopen", key)
