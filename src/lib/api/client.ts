// The browser's one window onto `/api/v1`.
//
// WHY THIS FILE EXISTS
//   Every screen used to read a client-side copy of the catalogue, the ledger and the
//   stock, seeded at import time. A number rendered from that copy is a number the
//   server has never heard of: a product edited in one tab is stale in another, a
//   balance is whatever the seed said, and closing the browser throws the day's work
//   away. So the seed is gone and every screen reads the API.
//
// WHAT A CALLER MAY NOT DO WITH THIS MODULE
//   There is no way to send a derived figure through it. A sale body has no total, a
//   product body has no stock, an adjustment has no resulting balance — the contracts in
//   `src/lib/server/contracts` refuse them, and a client that cannot express them cannot
//   learn to expect them.
//
// THE TWO HEADERS
//   `credentials: 'same-origin'` sends the session cookie, and `x-posify-request: 1` is
//   the custom header the pipeline demands on an unsafe method — a cross-origin form
//   cannot set it, so it is one of the three independent CSRF defences. `Origin` is set
//   by the browser for a same-origin request and must never be written here: it is a
//   forbidden header, and forging it would defeat the check the server performs.
//
// MONEY
//   Money leaves the server as a decimal string because `numeric(14,2)` is exact and a
//   JS number is not. It stays a string here; `formatCurrency` parses at the last moment,
//   for display only. Nothing in this module arithmetic-shifts a money value.

import { redirectToSignIn } from './session-redirect'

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

/**
 * A refusal, in the shape the server already speaks.
 *
 * `message` is carried verbatim by design: the API writes 403s that name the permission
 * and the roles that hold it, 409s that say a row is still in use, and 422s that say the
 * numbers do not add up. Replacing that with "something went wrong" is how an operator
 * learns to press the button again.
 */
export class ApiClientError extends Error {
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
    this.name = 'ApiClientError'
    this.code = input.code ?? 'UNKNOWN'
    this.status = input.status ?? 0
    this.retryable = input.retryable ?? false
    this.details = input.details
    this.requestId = input.requestId
  }

  /** True when the session is gone and the screen must go back to sign-in. */
  get isUnauthenticated(): boolean {
    return this.status === 401 || this.code === 'UNAUTHENTICATED'
  }

  /** True when the caller asked for something their role does not carry. */
  get isForbidden(): boolean {
    return this.status === 403 || this.code === 'FORBIDDEN'
  }

  /**
   * True when the server refused because something else still points at this row.
   *
   * This is the replacement for the old client-side "usage registry": the database's
   * foreign keys are the only usage map that cannot go stale, so the screen asks to
   * delete and reports the 409 rather than guessing in advance.
   */
  get isConflict(): boolean {
    return this.status === 409 || this.code === 'CONFLICT'
  }

  /** True when the input was rejected and the message names the field. */
  get isValidation(): boolean {
    return this.status === 422 || this.code === 'VALIDATION_ERROR'
  }
}

/** A fresh key for a new intent. Retries of the SAME intent must reuse the one already minted. */
export function newIdempotencyKey(prefix: string): string {
  const uuid =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`
  return `${prefix}-${uuid}`
}

/**
 * Query strings from a bag of optional values.
 *
 * `undefined` and `null` are dropped rather than stringified: `?status=undefined` is a
 * 422 the screen then has to explain, and an empty string is a real filter on most
 * endpoints. Numbers are stringified, booleans become `"true"`/`"false"` because that is
 * what the contracts parse.
 */
export function buildQuery(params: Record<string, string | number | boolean | null | undefined>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue
    search.set(key, String(value))
  }
  const query = search.toString()
  return query ? `?${query}` : ''
}

export type RequestOptions = {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
  body?: unknown
  /** Extra headers, e.g. the idempotency key. */
  headers?: Record<string, string>
  signal?: AbortSignal
}

export type ApiResponse<T> = {
  data: T
  meta: Record<string, unknown>
  response: Response
}

/**
 * One request, one envelope, one error type.
 *
 * It never invents a fallback: a network failure is thrown, a refusal is thrown with the
 * server's own words, and the caller decides whether that becomes a banner, an empty
 * state or a retry. Swallowing either into an empty list is how a screen reports rows
 * that do not exist.
 */
export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<ApiResponse<T>> {
  const method = options.method ?? 'GET'

  let response: Response
  try {
    response = await fetch(path, {
      method,
      // The session cookie is HttpOnly and same-origin; this deployment only ever calls
      // its own API, so `same-origin` is the narrowest credential mode that works.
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
    // An aborted request is the caller's own doing (a newer keystroke, an unmount) and
    // must not be reported as a failure on the screen.
    if (options.signal?.aborted || (error instanceof DOMException && error.name === 'AbortError')) throw error
    throw new ApiClientError({
      code: 'UNREACHABLE',
      message: 'The server could not be reached. Nothing was saved — check the connection.',
    })
  }

  const payload = (await response.json().catch(() => null)) as SuccessEnvelope<T> | ErrorEnvelope | null

  if (!response.ok) {
    const failure = (payload as ErrorEnvelope | null)?.error
    const error = new ApiClientError({
      status: response.status,
      code: failure?.code,
      // The server's message verbatim, including a 403 that names the missing grant and
      // a 422 that says the lines do not add up. Only a body-less failure falls back.
      message: failure?.message ?? `The server refused this (HTTP ${response.status}).`,
      retryable: failure?.retryable ?? response.status >= 500,
      details: failure?.details,
      requestId: failure?.requestId ?? response.headers.get('x-request-id') ?? undefined,
    })

    // Signed out is the one refusal a screen must not be left holding. A 409 or a 422 is information
    // the operator can act on where they stand; a 401 means the page underneath has no data and can
    // never load any, so the browser goes to the sign-in page — and the error is still thrown,
    // because the navigation is a page swap and this call's caller must not fall through to a
    // "success" path with `data` missing. `session-redirect.ts` explains why the decision is here
    // rather than in the eighty screens, and why a second 401 cannot start a second navigation.
    if (error.isUnauthenticated) redirectToSignIn()

    throw error
  }

  const success = payload as SuccessEnvelope<T> | null
  if (!success || success.data === undefined) {
    throw new ApiClientError({
      status: response.status,
      code: 'MALFORMED_RESPONSE',
      message: 'The server answered in a shape this screen does not understand. Nothing was saved here.',
      retryable: true,
    })
  }

  return { data: success.data, meta: success.meta ?? {}, response }
}

/** One keyset page, as every list endpoint in `/api/v1` answers. */
export type CursorPage<T> = {
  rows: T[]
  hasMore: boolean
  nextCursor: string | null
}

/**
 * A list endpoint's answer, normalised.
 *
 * Every list in `/api/v1` answers `{ data: rows, meta: { hasMore, nextCursor } }`, so the
 * screens share one unwrapping instead of each inventing its own reading of `meta`. A
 * missing `nextCursor` means "the end", not "ask again".
 */
export async function apiPage<T>(path: string, options: RequestOptions = {}): Promise<CursorPage<T>> {
  const { data, meta } = await apiRequest<T[]>(path, options)
  const nextCursor = typeof meta.nextCursor === 'string' ? meta.nextCursor : null
  return {
    rows: data,
    hasMore: meta.hasMore === true,
    nextCursor: meta.hasMore === true ? nextCursor : null,
  }
}

/** A list endpoint that answers with a total instead of a cursor (small reference tables). */
export async function apiTotalPage<T>(
  path: string,
  options: RequestOptions = {},
): Promise<{ rows: T[]; total: number }> {
  const { data, meta } = await apiRequest<T[]>(path, options)
  return { rows: data, total: typeof meta.total === 'number' ? meta.total : data.length }
}
