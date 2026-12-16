import { apiRequest, buildQuery, type CursorPage } from './client'

/**
 * The browser's window onto `/api/v1/expenses`.
 *
 * WHY MONEY IS A STRING IN EVERY TYPE BELOW
 *   `amount` is `numeric(14,2)` and the contract refuses a number for it. A client that parsed to a
 *   float on the way in would be the one place this app loses cents, so the string is carried all the
 *   way to `formatMoneyString` and nowhere in between is it arithmetic.
 *
 * WHY THERE IS NO `status`, NO `reference`, NO BRANCH
 *   The table has no such column, so the endpoint has no such field, and this client would be
 *   documenting a fiction. An expense belongs to the shop: the list is the whole shop's spending at
 *   every branch, which is what `GET /api/v1/expenses` says and what the report has always said.
 */
export type ExpenseRow = {
  id: string
  category: string
  description: string | null
  amount: string
  /** `YYYY-MM-DD`. */
  spentOn: string
  paidFromAccountId: string | null
  paidFromAccountName: string | null
  staffId: string
  staffName: string | null
  createdAt: string
}

export type ExpenseTotals = {
  from: string
  to: string
  count: number
  total: string
  byCategory: { category: string; total: string; count: number }[]
}

export type ExpenseCreateBody = {
  category: string
  description?: string
  amount: string
  spentOn?: string
  paidFromAccountId?: string | null
}

export type ExpensePatchBody = Partial<ExpenseCreateBody>

export type ExpenseListParams = {
  q?: string
  category?: string
  from?: string
  to?: string
  limit?: number
  cursor?: string
}

/**
 * One keyset page. `totals` is present only when BOTH `from` and `to` were sent, because that is the
 * only case in which a sum can be stated honestly; with a window missing the server sends `null` and
 * the screen shows no figure rather than a figure over everything.
 */
export async function listExpenses(
  params: ExpenseListParams = {},
  options: { signal?: AbortSignal } = {},
): Promise<CursorPage<ExpenseRow> & { totals: ExpenseTotals | null }> {
  const { data, meta } = await apiRequest<ExpenseRow[]>(
    `/api/v1/expenses${buildQuery({
      q: params.q,
      category: params.category,
      from: params.from,
      to: params.to,
      limit: params.limit,
      cursor: params.cursor,
    })}`,
    { signal: options.signal },
  )
  return {
    rows: data,
    hasMore: meta.hasMore === true,
    nextCursor: typeof meta.nextCursor === 'string' ? meta.nextCursor : null,
    totals: (meta.totals as ExpenseTotals | null) ?? null,
  }
}

export async function getExpense(id: string): Promise<ExpenseRow> {
  const { data } = await apiRequest<ExpenseRow>(`/api/v1/expenses/${encodeURIComponent(id)}`)
  return data
}

export function createExpense(body: ExpenseCreateBody, idempotencyKey: string): Promise<ExpenseRow> {
  return apiRequest<ExpenseRow>('/api/v1/expenses', {
    method: 'POST',
    body,
    headers: { 'idempotency-key': idempotencyKey },
  }).then((response) => response.data)
}

export function updateExpense(id: string, body: ExpensePatchBody): Promise<ExpenseRow> {
  return apiRequest<ExpenseRow>(`/api/v1/expenses/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body,
  }).then((response) => response.data)
}

/** The two bounded lists behind the form's pickers. */
export async function listExpenseOptions(
  options: { signal?: AbortSignal } = {},
): Promise<{ categories: { category: string; count: number }[]; accounts: { id: string; code: string; name: string }[] }> {
  const { data } = await apiRequest<{
    categories: { category: string; count: number }[]
    accounts: { id: string; code: string; name: string }[]
  }>('/api/v1/expenses/options', { signal: options.signal })
  return data
}

