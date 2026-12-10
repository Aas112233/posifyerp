// The counter's only window onto the till endpoints.
//
// WHY THIS FILE EXISTS
//   The POS screen used to price, stock and record a sale from a client-side copy of the
//   catalogue and a client-side drawer. A sale written that way is a sale the server has never
//   heard of, and a total computed in the browser is a suggestion rather than a legal document.
//   So every fact the counter shows now comes back from `/api/v1/pos/*`, and the sale goes to
//   `POST /api/v1/sales`, which derives the price, the tax, the branch, the staff member and the
//   receipt number itself.
//
// WHAT A CALLER MAY NOT DO WITH THIS MODULE
//   There is no way to send a price, a line total, a tax figure or a receipt number through it,
//   because the request body below has no field for one. That is the point: `contracts/sales.ts`
//   refuses to accept them, and a client that cannot express them cannot learn to expect them.
//
// THE TWO HEADERS
//   `credentials: 'same-origin'` sends the session cookie, and `x-posify-request: 1` is the
//   custom header the API pipeline demands on an unsafe method — a cross-origin form cannot set
//   it, so it is one of the three independent CSRF defences. `Origin` is set by the browser for
//   a same-origin POST and must never be written here: it is a forbidden header, and forging it
//   would defeat the check the server actually performs.

/**
 * The DTOs below mirror `src/lib/server/services/till.ts` field for field. They are repeated
 * rather than imported because that module is `server-only` — importing it from a client
 * component would fail the build, which is the intended behaviour of that guard.
 *
 * Money is a STRING here and stays one. `numeric(14,2)` in the database is exact; a JS number is
 * not, and a receipt total that has been through a float is a rounding argument with a customer.
 */

export type TillTerminal = {
  id: string
  name: string
  receiptPrefix: string
  /** A rate as a decimal string, e.g. "15.00". */
  taxRate: string
  taxInclusive: boolean
  requireShift: boolean
  voidWindowMinutes: number | null
  maxDiscountPercent: string
  allowDiscount: boolean
  allowPriceChange: boolean
  allowNegativeStock: boolean
  roundingIncrement: string
  quickAmounts: string[]
  paperFormat: string
  printOnSale: boolean
}

export type TillRegister = {
  id: string
  name: string
  status: string
  floatAmount: string
  cashSales: string
  openedAt: string
  /** From `v_pos_drawer`: what should be in the drawer right now. */
  expectedCash: string
  /** Null until somebody counts the drawer — "not counted" is not "zero". */
  countedCash: string | null
}

export type TillContext = {
  terminals: TillTerminal[]
  /** The open drawer per terminal id. An absent key means the shift is closed. */
  openRegisters: Record<string, TillRegister>
}

export type TillProductUnit = {
  unitId: string
  name: string
  /** How many base units this unit is, as a decimal string. Stock moves in base units. */
  fraction: string
  barcode: string | null
}

export type TillProduct = {
  id: string
  sku: string
  name: string
  barcode: string | null
  /** This product's unit price as the catalogue holds it. Display only — never submitted. */
  price: string
  cost: string
  categoryId: string | null
  baseUnit: string | null
  /** This branch's stock, as a decimal string of base units. */
  onHand: string
  units: TillProductUnit[]
}

export type TillCatalogPage = {
  rows: TillProduct[]
  /** True when the query matched more rows than the page: the cashier should type more. */
  hasMore: boolean
}

/** What `POST /api/v1/sales` answers with. The server's receipt *is* the receipt. */
export type SaleReceipt = {
  id: string
  receiptNo: string
  saleOn: string
  subtotal: string
  discount: string
  tax: string
  total: string
  payments: { method: string; amount: string; giftCardId: string | null }[]
}

/** The tenders `contracts/sales.ts` accepts. `store_credit` is absent because no such balance exists. */
export const TENDERS = ['cash', 'card', 'mobile_money', 'bank_transfer', 'gift_card'] as const
export type Tender = (typeof TENDERS)[number]

/**
 * The sale body, exactly as the contract defines it.
 *
 * No `price`, no `lineTotal`, no `tax`, no `total`, no `receiptNo`, no `branchId`, no `staffId`.
 * Quantities are positive, in the unit named by `unitId` (or the product's base unit when it is
 * omitted), and `discount` is whole-line money off — per-unit price changes are a manager action.
 */
export type SaleLineBody = {
  productId: string
  quantity: number
  unitId?: string
  discount?: number
}

export type SalePaymentBody = {
  method: Tender
  amount: number
  reference?: string
  giftCardId?: string
}

export type CreateSaleBody = {
  terminalId: string
  registerId?: string
  customerId?: string
  /** `YYYY-MM-DD`. Omitted means the server's today. */
  saleOn?: string
  lines: SaleLineBody[]
  payments: SalePaymentBody[]
}

/**
 * A refusal, in the shape the server already speaks.
 *
 * `message` is carried verbatim by design: the API writes 403s that name the permission and the
 * roles that hold it, 409s that say the drawer is closed, and 422s that say the tenders do not add
 * up. Replacing that with "something went wrong" is how a cashier learns to press the button again.
 */
export class TillError extends Error {
  readonly code: string
  readonly status: number
  /** True when sending the same request again could work (5xx, 429). */
  readonly retryable: boolean
  readonly details?: unknown
  readonly requestId?: string

  constructor(input: {
    message: string
    code?: string
    status?: number
    retryable?: boolean
    details?: unknown
    requestId?: string
  }) {
    super(input.message)
    this.name = 'TillError'
    this.code = input.code ?? 'UNKNOWN'
    this.status = input.status ?? 0
    this.retryable = input.retryable ?? false
    this.details = input.details
    this.requestId = input.requestId
  }

  /** True when the session is gone and the counter must go back to sign-in. */
  get isUnauthenticated(): boolean {
    return this.status === 401 || this.code === 'UNAUTHENTICATED'
  }

  /** True when the caller asked for something their role does not carry. */
  get isForbidden(): boolean {
    return this.status === 403 || this.code === 'FORBIDDEN'
  }
}

const REQUEST_HEADER = 'x-posify-request'

type ErrorEnvelope = {
  error?: {
    code?: string
    message?: string
    retryable?: boolean
    details?: unknown
    requestId?: string
  }
}

type SuccessEnvelope<T> = { data: T; meta?: Record<string, unknown> }

type RequestOptions = {
  method?: 'GET' | 'POST'
  body?: unknown
  /** Extra headers, e.g. the idempotency key. */
  headers?: Record<string, string>
  signal?: AbortSignal
}

/**
 * One request, one envelope, one error type.
 *
 * It never invents a fallback: a network failure is thrown, a refusal is thrown with the server's
 * own words, and the caller decides whether that becomes a banner or a retry. Swallowing either
 * into an empty list would be a till that reports a sale it did not make.
 */
async function request<T>(
  path: string,
  options: RequestOptions = {},
): Promise<{ data: T; meta: Record<string, unknown>; response: Response }> {
  const method = options.method ?? 'GET'

  let response: Response
  try {
    response = await fetch(path, {
      method,
      // The session cookie is HttpOnly and same-origin; a counter on this deployment only ever
      // calls its own API, so `same-origin` is the narrowest credential mode that works.
      credentials: 'same-origin',
      headers: {
        // Always sent, not only on unsafe methods: a GET ignores it, and a header that is
        // conditional is a header somebody forgets on the one call that needs it.
        [REQUEST_HEADER]: '1',
        ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
        ...options.headers,
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: options.signal,
      // A 4xx must reach the code below rather than being followed to an HTML page.
      redirect: 'manual',
    })
  } catch (error) {
    // An aborted request is the caller's own doing (a newer keystroke, an unmount) and must not
    // be reported as a failure at the counter.
    if (options.signal?.aborted || (error instanceof DOMException && error.name === 'AbortError')) throw error
    throw new TillError({
      code: 'UNREACHABLE',
      message: 'The server could not be reached. Nothing was saved — check the connection.',
    })
  }

  const payload = (await response.json().catch(() => null)) as SuccessEnvelope<T> | ErrorEnvelope | null

  if (!response.ok) {
    const failure = (payload as ErrorEnvelope | null)?.error
    throw new TillError({
      status: response.status,
      code: failure?.code,
      // The server's message verbatim, including a 403 that names the missing grant and a 422
      // that says the payments do not add up to the total. Only a body-less failure falls back.
      message: failure?.message ?? `The server refused this (HTTP ${response.status}).`,
      retryable: failure?.retryable ?? response.status >= 500,
      details: failure?.details,
      requestId: failure?.requestId,
    })
  }

  const success = payload as SuccessEnvelope<T> | null
  if (!success || success.data === undefined) {
    throw new TillError({
      status: response.status,
      code: 'MALFORMED_RESPONSE',
      message: 'The server answered in a shape this screen does not understand. Nothing was saved here.',
      retryable: true,
    })
  }

  return { data: success.data, meta: success.meta ?? {}, response }
}

/**
 * Which terminal this is, and which drawer is open on it.
 *
 * No branch parameter exists, on purpose: the branch is the session's, and a till that could ask
 * for another branch's terminals would be selling another shop's stock.
 */
export async function getTillContext(options: {
  terminalId?: string
  signal?: AbortSignal
} = {}): Promise<TillContext> {
  const query = options.terminalId ? `?terminalId=${encodeURIComponent(options.terminalId)}` : ''
  const { data } = await request<TillContext>(`/api/v1/pos/context${query}`, { signal: options.signal })
  return data
}

/**
 * Search what this counter can sell, with this branch's stock.
 *
 * The server refuses an unfiltered call with a 422 because a full catalogue read per keystroke is
 * how a till freezes at 19:00, so `q` (2+ characters), `barcode` or `category` is required; the
 * 422 is thrown as a `TillError` and surfaced, never papered over with an empty grid.
 */
export async function searchTillCatalog(params: {
  q?: string
  barcode?: string
  category?: string
  includeOutOfStock?: boolean
  limit?: number
  signal?: AbortSignal
}): Promise<TillCatalogPage> {
  const search = new URLSearchParams()
  if (params.q !== undefined) search.set('q', params.q)
  if (params.barcode !== undefined) search.set('barcode', params.barcode)
  if (params.category !== undefined) search.set('category', params.category)
  if (params.includeOutOfStock !== undefined) search.set('includeOutOfStock', String(params.includeOutOfStock))
  if (params.limit !== undefined) search.set('limit', String(params.limit))

  const { data, meta } = await request<TillProduct[]>(`/api/v1/pos/catalog?${search.toString()}`, {
    signal: params.signal,
  })

  return { rows: data, hasMore: meta.hasMore === true }
}

/**
 * Ring the sale.
 *
 * `idempotencyKey` belongs to the INTENT, not the attempt: the same cart retried after a dropped
 * response must arrive with the same key, or the second press is a second sale — two stock
 * deductions, two drawer entries, one customer. The key is minted once when the sale starts and
 * thrown away only when the sale finishes.
 *
 * A replay is reported rather than hidden: the response carries the FIRST receipt, and the caller
 * must show that one instead of treating it as a fresh sale (a second printed receipt for the same
 * money is the failure the key exists to prevent). The harness flags it in `meta.replayed` and in
 * the `x-idempotency-original-status` header, and both are checked because the header survives a
 * body a future proxy might rewrite.
 */
export async function createSale(
  body: CreateSaleBody,
  idempotencyKey: string,
): Promise<{ receipt: SaleReceipt; replayed: boolean }> {
  if (!idempotencyKey) {
    // A guard in the client as well as the server: a request without a key is the one bug that
    // silently double-sells, so it never leaves this module.
    throw new TillError({
      code: 'MISSING_IDEMPOTENCY_KEY',
      message: 'This sale has no idempotency key, so a retry could charge twice. Start the sale again.',
    })
  }

  const { data, meta, response } = await request<SaleReceipt>('/api/v1/sales', {
    method: 'POST',
    body,
    headers: { 'idempotency-key': idempotencyKey },
  })

  return {
    receipt: data,
    replayed: meta.replayed === true || response.headers.has('x-idempotency-original-status'),
  }
}
