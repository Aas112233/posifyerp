import 'server-only'
import { z } from 'zod'

// The single error taxonomy for every endpoint.
//
// One strategy, used everywhere: a failure is an `ApiError` carrying a
// machine-readable code, a shop-floor-readable message, and the HTTP status that
// code always maps to. A handler that returns `{ error: "boom" }`, one that
// throws a bare Error, and one that answers 200 with `null` in the same build is
// the pattern that forces every client to write three failure paths and get two
// of them wrong.
//
// Status codes are not decoration — they are the contract a retrying till
// branches on:
//
//   400  the request could not be read at all (bad JSON, bad encoding)
//   401  we do not know who you are            → client goes to sign-in
//   403  we know who you are and you may not   → client says who to ask
//   404  no such thing                         → do not leak that it exists elsewhere
//   409  the thing exists but its state forbids this
//   422  the shape or the semantics of the input are wrong
//   429  slow down                             → Retry-After is authoritative
//   500  our fault, and the message is never ours to show you
//   503  a dependency is down                  → retry is safe for reads, not for writes
//
// The distinction that matters most at a counter: 4xx means "retrying the same
// thing will fail the same way", 5xx means "we do not know whether it happened".
// `retryable` carries that explicitly instead of making the client infer it from
// a status code range it will get wrong under load.

export const API_ERROR_CODES = [
  'MALFORMED_REQUEST',
  'VALIDATION_ERROR',
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'NOT_FOUND',
  'METHOD_NOT_ALLOWED',
  'CONFLICT',
  'ALREADY_VOIDED',
  'PERIOD_CLOSED',
  'INSUFFICIENT_STOCK',
  'INSUFFICIENT_BALANCE',
  'SHIFT_ALREADY_OPEN',
  'SHIFT_NOT_OPEN',
  'IDEMPOTENCY_KEY_REUSED',
  'REQUEST_IN_PROGRESS',
  'RATE_LIMITED',
  'LOCKED_OUT',
  'TIMEOUT',
  'DB_UNAVAILABLE',
  'INTERNAL',
] as const

export type ApiErrorCode = (typeof API_ERROR_CODES)[number]

const STATUS_BY_CODE: Record<ApiErrorCode, number> = {
  MALFORMED_REQUEST: 400,
  VALIDATION_ERROR: 422,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  METHOD_NOT_ALLOWED: 405,
  CONFLICT: 409,
  ALREADY_VOIDED: 409,
  PERIOD_CLOSED: 409,
  INSUFFICIENT_STOCK: 409,
  INSUFFICIENT_BALANCE: 409,
  SHIFT_ALREADY_OPEN: 409,
  SHIFT_NOT_OPEN: 409,
  IDEMPOTENCY_KEY_REUSED: 422,
  REQUEST_IN_PROGRESS: 409,
  RATE_LIMITED: 429,
  LOCKED_OUT: 429,
  TIMEOUT: 500,
  DB_UNAVAILABLE: 503,
  INTERNAL: 500,
}

/**
 * 4xx is "the request is wrong, retrying it changes nothing". 5xx is "we do not
 * know what happened to this request", which in a money path is a state the
 * client must resolve by asking, never by blindly re-sending.
 */
const RETRYABLE_CODES = new Set<ApiErrorCode>(['RATE_LIMITED', 'LOCKED_OUT', 'TIMEOUT', 'DB_UNAVAILABLE'])

export class ApiError extends Error {
  readonly code: ApiErrorCode
  readonly status: number
  readonly details?: unknown
  readonly retryable: boolean
  /** Set for 429/423 style refusals so the client can show a real countdown. */
  readonly retryAfterSeconds?: number

  constructor(
    code: ApiErrorCode,
    message: string,
    options: { details?: unknown; retryAfterSeconds?: number } = {},
  ) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.status = STATUS_BY_CODE[code]
    this.details = options.details
    this.retryable = RETRYABLE_CODES.has(code)
    this.retryAfterSeconds = options.retryAfterSeconds
  }

  /**
   * Thrown when a period is closed. Named separately because six services need
   * to raise it with the same wording, and because the message has to name the
   * date a cashier can see on the document.
   */
  static periodClosed(endsOn: string): ApiError {
    return new ApiError(
      'PERIOD_CLOSED',
      `That date is inside a closed period (closed on ${endsOn}). Ask a manager to reopen it or post it in the current period.`,
    )
  }

  static forbidden(permission: string, holders: string[] = []): ApiError {
    const who = holders.length ? ` Ask ${holders.join(' or ')}.` : ''
    return new ApiError('FORBIDDEN', `Your role does not allow this (${permission}).${who}`, {
      details: { permission, rolesThatCan: holders },
    })
  }

  /** A refusal the shopper can be told about, in the shopper's words. */
  static validation(issues: unknown, message = 'Some of the details need fixing.'): ApiError {
    return new ApiError('VALIDATION_ERROR', message, { details: issues })
  }
}

/**
 * Postgres errors, translated. The database is a source of truth we already
 * trust, but its messages are for a DBA and some of them echo table and column
 * names that have no business reaching a browser.
 */
export function fromDatabaseError(error: unknown): ApiError {
  const state = (error as { code?: string })?.code
  const raw = error instanceof Error ? error.message : String(error)

  switch (state) {
    case '23505': // unique_violation — the constraint that IS the concurrency guard
      return new ApiError('CONFLICT', 'That record already exists.')
    case '23503': // foreign_key_violation — a reference to something not there
      return new ApiError('CONFLICT', 'A record this one points at no longer exists. Refresh and try again.')
    case '23514': // check_violation — a domain rule the schema enforces for us
      return new ApiError('CONFLICT', 'The database refused this value.', { details: { check: true } })
    case '23502': // not_null_violation
      return new ApiError('VALIDATION_ERROR', 'A required field was missing.')
    case '22001': // string_data_right_truncation
    case '22003': // numeric_value_out_of_range
    case '22P02': // invalid_logarithm / numeric syntax from a bad cast
      return new ApiError('VALIDATION_ERROR', 'One of the values is outside the range this field can hold.')
    case '40001': // serialization_failure — exhausted the bounded retries in withTransaction
    case '40P01': // deadlock_detected
      return new ApiError('CONFLICT', 'Two people changed the same record at once. Reload and try again.')
    case '57014': // query_canceled by statement_timeout
      return new ApiError('TIMEOUT', 'That took longer than the server will allow. Narrow the dates and try again.')
    case '53300': // too_many_connections
    case '57P03': // cannot_connect_now
      return new ApiError('DB_UNAVAILABLE', 'The server is at capacity. Try again in a moment.', {
        retryAfterSeconds: 5,
      })
    case '08006':
    case '08001':
    case '08004':
      return new ApiError('DB_UNAVAILABLE', 'The database is not reachable.', { retryAfterSeconds: 5 })
    default:
      // Never a leak: the driver's message can carry a fragment of the query.
      return new ApiError('INTERNAL', 'Something went wrong on our side. Nothing was changed.', {
        details: process.env.NODE_ENV === 'production' ? undefined : { state, raw },
      })
  }
}

/**
 * A schema parsed inside a handler — a path parameter, a compound key — throws the same ZodError
 * `parseBody` avoids by using `safeParse`, and it deserves the same answer. Left to the generic
 * branch below it becomes a 500 saying "something went wrong on our side", which is untrue (our
 * side worked perfectly; the caller sent `null` where a uuid belongs) and operationally worse than
 * the label suggests: `retryable` is derived from the code, so a till would treat an unusable
 * identifier as a transient fault and retry it until the shift closed.
 *
 * The duck-typing is not paranoia. `instanceof` silently misses when a bundler ends up holding two
 * copies of zod, and the exact failure this exists to prevent is the one a miss reproduces.
 */
function isValidationError(error: unknown): error is z.ZodError {
  if (error instanceof z.ZodError) return true
  const candidate = error as { name?: string; issues?: unknown } | null
  return candidate?.name === 'ZodError' && Array.isArray(candidate.issues)
}

/** Anything can be thrown by anything. This is the only place that decides what a client sees. */
export function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error
  if (error instanceof SyntaxError) {
    // Thrown by Response.json() on a body that is not JSON.
    return new ApiError('MALFORMED_REQUEST', 'The request body was not valid JSON.')
  }
  if (isValidationError(error)) {
    // A malformed path or query value is the caller's mistake, and it must not borrow the
    // wording of ours. See `isValidationError` for why a 500 here is worse than cosmetic.
    return ApiError.validation(z.treeifyError(error), 'That reference is not valid.')
  }
  const name = (error as { name?: string })?.name ?? ''
  if (name === 'DatabaseError' || name === 'PostgresError' || (error as { code?: string })?.code) {
    return fromDatabaseError(error)
  }
  if (error instanceof Error) {
    return new ApiError('INTERNAL', 'Something went wrong on our side. Nothing was changed.', {
      details: process.env.NODE_ENV === 'production' ? undefined : { raw: error.message },
    })
  }
  return new ApiError('INTERNAL', 'Something went wrong on our side. Nothing was changed.')
}
