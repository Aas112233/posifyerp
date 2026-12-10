import 'server-only'

// The response shapes. Every endpoint answers with one of these two, and nothing
// else. Predictability is the feature: a till client can write one `request<T>()`
// helper and trust it for the whole application.
//
//   success  { data, meta? }                     2xx
//   failure  { error: { code, message, … } }     4xx / 5xx
//
// The existing `/api/reports` endpoints answer `{ error: "plain string" }` and
// `{ ...report result }` bare. Those stay as they are rather than being churned
// for style reasons; `/api/v1/**` is the contract going forward and the old
// shape is documented as legacy in docs/backend.md.

import { z } from 'zod'
import { ApiError, toApiError } from './errors'

export const NO_STORE = { 'cache-control': 'private, no-store, max-age=0' }

/**
 * Keyset pages carry a cursor and no total. `COUNT(*)` over two years of sales
 * to render page one is a full index walk the operator never asked for, and the
 * "next" button does not need it. Totals are for small reference tables only.
 */
export type CursorPage<T> = {
  rows: T[]
  nextCursor: string | null
  hasMore: boolean
}

export type TotalPage<T> = {
  rows: T[]
  total: number
  page: number
  pageSize: number
}

type ResponseInit = { meta?: unknown; headers?: Record<string, string> }

function json(body: unknown, status: number, init: ResponseInit & { requestId?: string } = {}): Response {
  const headers = new Headers({ 'content-type': 'application/json; charset=utf-8', ...NO_STORE })
  for (const [key, value] of Object.entries(init.headers ?? {})) headers.set(key, value)
  if (init.requestId) headers.set('x-request-id', init.requestId)
  return new Response(JSON.stringify(body), { status, headers })
}

export function ok<T>(data: T, init: ResponseInit = {}): Response {
  return json({ data, ...(init.meta ? { meta: init.meta } : {}) }, 200, init)
}

/** 201 for a create. The body is the created record, so the client need not refetch. */
export function created<T>(data: T, init: ResponseInit = {}): Response {
  return json({ data, ...(init.meta ? { meta: init.meta } : {}) }, 201, init)
}

/**
 * 200 with the first answer, flagged as a replay. A replayed create must not
 * return 201 again — the client would believe a second record was made — and it
 * must not return an error, because the caller's intent genuinely succeeded.
 */
export function replayed<T>(data: T, init: ResponseInit = {}): Response {
  return json({ data, meta: { ...(init.meta ?? {}), replayed: true } }, 200, init)
}

export function noContent(): Response {
  return new Response(null, { status: 204, headers: new Headers(NO_STORE) })
}

export function errorResponse(error: unknown, requestId?: string): Response {
  const apiError = toApiError(error)
  const body = {
    error: {
      code: apiError.code,
      message: apiError.message,
      retryable: apiError.retryable,
      ...(apiError.details === undefined ? {} : { details: apiError.details }),
      ...(requestId ? { requestId } : {}),
    },
  }
  const headers: Record<string, string> = {}
  if (apiError.retryAfterSeconds) headers['retry-after'] = String(apiError.retryAfterSeconds)
  if (apiError.status === 500) {
    // The one place a stack trace is allowed out: the server's own log. A
    // requestId ties this line to the message the cashier saw.
    console.error(`[${requestId ?? 'no-id'}] ${apiError.code}`, error)
  }
  return json(body, apiError.status, { headers, requestId })
}

// ---------------------------------------------------------------------------
// Cursors
// ---------------------------------------------------------------------------

/**
 * A cursor is a positional claim about the last row of the previous page, not an
 * opaque secret. It is base64url JSON, and it is validated like any other
 * client input before it reaches SQL: a hand-edited cursor is an attacker
 * putting values in a WHERE clause, and bind parameters alone would only catch
 * the ones that do not type-check.
 */
export function encodeCursor(values: Record<string, string | number | null>): string {
  return Buffer.from(JSON.stringify(values), 'utf8').toString('base64url')
}

export function decodeCursor(raw: string, schema: z.ZodType): Record<string, unknown> {
  let parsed: unknown
  try {
    parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'))
  } catch {
    throw new ApiError('VALIDATION_ERROR', 'The page marker in this link is not valid. Start the list again.')
  }
  const result = schema.safeParse(parsed)
  if (!result.success) {
    throw ApiError.validation(z.treeifyError(result.error), 'That page marker does not fit this list.')
  }
  return result.data as Record<string, unknown>
}

/**
 * Turns "did we fetch one more row than we could show" into a page. The +1 read
 * is what keeps `hasMore` honest without a second round trip for a count.
 */
export function toCursorPage<T>(fetched: T[], pageSize: number, cursorFor: (row: T) => string): CursorPage<T> {
  const hasMore = fetched.length > pageSize
  const rows = hasMore ? fetched.slice(0, pageSize) : fetched
  return {
    rows,
    hasMore,
    nextCursor: hasMore && rows.length ? cursorFor(rows[rows.length - 1]) : null,
  }
}

export const PAGE_SIZE = { default: 50, max: 200 } as const

export const pageQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(PAGE_SIZE.max).default(PAGE_SIZE.default),
  cursor: z.string().max(2048).optional(),
})

export type PageQuery = z.infer<typeof pageQuerySchema>
