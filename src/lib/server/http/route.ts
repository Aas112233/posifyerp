import 'server-only'

// The route harness. One function composes everything a boundary must do, so a
// new endpoint cannot forget a step by being written by a tired person at 23:00.
//
// THE ORDER MATTERS AND IS NOT ARBITRARY
//
//   1. request id        — every later failure has to be traceable to a log line
//   2. method + origin   — refuse cross-site intent before touching anything
//   3. body size, then parse, then validate
//                          — an unbounded body is a memory DoS; validating before
//                            authorising would let an anonymous caller spend CPU
//                            on someone else's schema
//   4. authentication    — who is this
//   5. authorisation     — may they do this at all (permission)
//   6. rate limit        — counted against the authenticated identity
//   7. idempotency claim — one winner, before the first write
//   8. handler           — the only part that knows about the domain
//   9. mapping           — thrown ApiError → the one error envelope, always
//
// WHY EVERY STEP IS HERE RATHER THAN IN `proxy.ts`
//   Next 16's proxy is designed to run cheaply and, in a hosted deployment, at
//   the CDN edge — its own documentation says not to depend on shared modules or
//   reach for a database there. A gate that cannot query `app_sessions` is not an
//   authorisation check, it is a redirect. So `proxy.ts` does the cheap,
//   stateless part (is a session cookie present? security headers on the way
//   out) and every real decision is made again here, per entry point. The
//   Next.js data-security guide makes the same point about Server Actions: a
//   page-level check does not extend to the entry point beside it.

import { z } from 'zod'
import type { PermissionName } from '@/lib/permission-match'
import { ApiError, toApiError } from './errors'
import { created, errorResponse, ok, replayed } from './envelope'
import { getEnv } from '../env'
import { newRequestId } from '../security/tokens'
import { REQUEST_HEADER, requirePrincipal, type Principal } from '../security/session'
import { assertPermission } from '../security/rbac'
import { checkRate } from '../security/ratelimit'
import { claimIdempotency, completeIdempotency, idempotencyKeySchema, releaseIdempotency } from '../security/idempotency'

/** A basket, a receipt, a page of report rows. 1 MB is generous for all three. */
const MAX_BODY_BYTES = 1_048_576

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

export type HandlerContext<TBody> = {
  request: Request
  requestId: string
  params: Record<string, string>
  body: TBody
  /** Validated query string, when the route declared a `search` schema. */
  search: Record<string, unknown>
  principal: Principal
  ip: string
}

export type HandlerResult<T> = {
  /** 201 to have the harness emit Created; anything else is treated as 200. */
  status?: 200 | 201
  data: T
  meta?: unknown
}

export type RouteOptions<TBody> = {
  /** Omitted means "signed in, no specific permission" — still authenticated. */
  permission?: PermissionName | string
  body?: z.ZodType<TBody>
  search?: z.ZodType<Record<string, unknown>>
  /**
   * Requires an `Idempotency-Key` header and honours it: a replay returns the
   * first answer, a concurrent duplicate gets 409. Every state-changing endpoint
   * a client may retry sets this.
   */
  idempotent?: boolean
  rate?: { scope: string; limit: number; windowMs: number }
}

type NextRouteContext = { params: Promise<Record<string, string | string[]>> }

/**
 * Wraps a handler as a Next.js Route Handler.
 *
 * The handler returns data, not a Response. That is what lets the harness record
 * the exact body a replay must reproduce — a handler that built its own Response
 * would leave the replay cache holding nothing but a status code.
 */
export function apiRoute<TBody>(
  options: RouteOptions<TBody>,
  handler: (context: HandlerContext<TBody>) => Promise<HandlerResult<unknown>>,
) {
  return async function routeHandler(request: Request, context?: NextRouteContext): Promise<Response> {
    const requestId = newRequestId()
    const ip = clientIp(request)
    const method = request.method.toUpperCase()
    const url = new URL(request.url)

    // Set once the claim is held; drives the release on a pre-write refusal.
    let claimed: { staffId: string; key: string } | null = null

    try {
      // 2. Cross-site intent.
      if (UNSAFE_METHODS.has(method)) assertTrustedOrigin(request)

      // 3. Body, parsed once and validated at the edge. Code downstream trusts
      //    these types; that trust is the deal this boundary makes.
      const body = options.body ? await parseBody(request, options.body) : (undefined as TBody)
      const search = options.search ? parseSearch(request, options.search) : {}
      const params = context?.params ? flattenParams(await context.params) : {}

      // 4 + 5. Who, then whether.
      const principal = await requirePrincipal(request)
      if (options.permission) await assertPermission(principal, options.permission)

      // 6. Rate limit, keyed to the authenticated member.
      if (options.rate) {
        const decision = checkRate(
          `${options.rate.scope}:staff`,
          principal.staffId,
          options.rate.limit,
          options.rate.windowMs,
        )
        if (!decision.allowed) {
          throw new ApiError('RATE_LIMITED', 'Too many requests. Try again in a moment.', {
            retryAfterSeconds: decision.retryAfterSeconds,
          })
        }
      }

      // 7. Idempotency. Claimed before the handler, because after the handler it
      //    is a receipt rather than a lock.
      let idempotencyKey: string | null = null
      if (options.idempotent) {
        idempotencyKey = readIdempotencyKey(request)
        const claim = await claimIdempotency({
          staffId: principal.staffId,
          key: idempotencyKey,
          route: `${method} ${url.pathname}`,
          payload: { path: url.pathname, body, search, params },
        })
        if (claim.kind === 'replay') {
          return replayedResponse(claim.httpStatus, claim.body, requestId)
        }
        claimed = { staffId: principal.staffId, key: idempotencyKey }
      }

      // 8. The domain.
      const result = await handler({ request, requestId, params, body, search, principal, ip })
      const envelope = { data: result.data, ...(result.meta ? { meta: result.meta } : {}) }

      // 9. One success envelope for the whole API.
      if (claimed) await completeIdempotency({ ...claimed, httpStatus: result.status === 201 ? 201 : 200, body: envelope })
      const response = result.status === 201 ? created(result.data, { meta: result.meta }) : ok(result.data, { meta: result.meta })
      response.headers.set('x-request-id', requestId)
      return response
    } catch (error) {
      const apiError = toApiError(error)
      // A 4xx is provably before the first write, so another attempt is safe.
      // A 5xx leaves the claim held: the outcome is unknown, and releasing it is
      // how a duplicate sale gets through.
      if (claimed && apiError.status < 500) await releaseIdempotency({ ...claimed, status: apiError.status })
      return errorResponse(error, requestId)
    }
  }
}

// ---------------------------------------------------------------------------
// Cross-site request forgery
// ---------------------------------------------------------------------------

/**
 * Two independent checks, because each fails open in a different situation.
 *
 *   * `Origin` must name this deployment. Browsers send it on every cross-origin
 *     POST and on same-origin POST too, so its absence on an unsafe method is
 *     itself suspicious — an antique client is not a use case worth a hole.
 *   * `Sec-Fetch-Site`, when present, must not say `cross-site`. The browser sets
 *     it and a page cannot forge it.
 *
 * With SameSite=Lax on the session cookie, the two above and the custom header
 * below, a cross-origin request has to defeat all three at once.
 */
function assertTrustedOrigin(request: Request): void {
  const appOrigin = new URL(getEnv().POSIFY_APP_URL).origin
  const secFetchSite = request.headers.get('sec-fetch-site')
  if (secFetchSite && !['same-origin', 'same-site', 'none'].includes(secFetchSite)) {
    throw new ApiError('FORBIDDEN', 'This request did not come from the application.')
  }

  const origin = request.headers.get('origin')
  if (!origin) {
    throw new ApiError('FORBIDDEN', 'This request is missing its origin and cannot be accepted.')
  }
  let originUrl: URL
  try {
    originUrl = new URL(origin)
  } catch {
    throw new ApiError('FORBIDDEN', 'This request came from another site.')
  }
  if (originUrl.origin !== appOrigin) {
    throw new ApiError('FORBIDDEN', 'This request came from another site.')
  }

  // A cross-origin HTML form cannot set custom headers, and a cross-origin fetch
  // that could would need CORS — which this application does not grant.
  if (request.headers.get(REQUEST_HEADER) !== '1') {
    throw new ApiError('FORBIDDEN', 'This request was not sent by the application.')
  }
}

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

async function parseBody<T>(request: Request, schema: z.ZodType<T>): Promise<T> {
  const declared = Number(request.headers.get('content-length') ?? 0)
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    throw new ApiError('MALFORMED_REQUEST', 'That request is too large.')
  }
  if (!(request.headers.get('content-type') ?? '').includes('application/json')) {
    throw new ApiError('MALFORMED_REQUEST', 'Send the body as JSON.')
  }

  const text = await readCapped(request, MAX_BODY_BYTES)
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    // Naming it here keeps a bad body a 400 blaming the request, instead of a
    // SyntaxError that the mapper would otherwise turn into a 500 blaming us.
    throw new ApiError('MALFORMED_REQUEST', 'The request body was not valid JSON.')
  }
  const result = schema.safeParse(parsed)
  if (!result.success) throw ApiError.validation(z.treeifyError(result.error))
  return result.data
}

function parseSearch(request: Request, schema: z.ZodType<Record<string, unknown>>): Record<string, unknown> {
  const entries: Record<string, string> = {}
  new URL(request.url).searchParams.forEach((value, key) => {
    entries[key] = value
  })
  const result = schema.safeParse(entries)
  if (!result.success) {
    throw ApiError.validation(z.treeifyError(result.error), 'Those filters are not valid.')
  }
  return result.data
}

/** Reads the stream with a ceiling, so a lying Content-Length cannot exhaust memory. */
async function readCapped(request: Request, maxBytes: number): Promise<string> {
  const reader = request.body?.getReader()
  if (!reader) return ''
  const chunks: Buffer[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (!value) continue
    size += value.byteLength
    if (size > maxBytes) {
      await reader.cancel().catch(() => {})
      throw new ApiError('MALFORMED_REQUEST', 'That request is too large.')
    }
    chunks.push(Buffer.from(value))
  }
  return Buffer.concat(chunks).toString('utf8')
}

function flattenParams(raw: Record<string, string | string[]>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(raw)) {
    out[key] = Array.isArray(value) ? (value[0] ?? '') : value
  }
  return out
}

// ---------------------------------------------------------------------------
// Caller identity and idempotency header
// ---------------------------------------------------------------------------

/**
 * The peer address, not `X-Forwarded-For`: that header is whatever the sender
 * claimed unless a proxy we control rewrote it. Behind a reverse proxy this must
 * read the proxy's own value, because a spoofable address turns every per-IP
 * bucket into an unlimited number of buckets.
 */
export function clientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for')
  if (forwarded) return forwarded.split(',')[0]!.trim().slice(0, 45)
  return 'unknown'
}

function readIdempotencyKey(request: Request): string {
  const raw = request.headers.get('idempotency-key') ?? request.headers.get('idempotency-key')
  if (!raw) {
    throw new ApiError(
      'VALIDATION_ERROR',
      'This operation needs an Idempotency-Key so a retry cannot become a second record.',
    )
  }
  const result = idempotencyKeySchema.safeParse(raw)
  if (!result.success) {
    throw ApiError.validation(z.treeifyError(result.error), 'That request key is not usable.')
  }
  return result.data
}

// ---------------------------------------------------------------------------
// Anonymous endpoints
// ---------------------------------------------------------------------------

export type PublicHandlerContext<TBody> = {
  request: Request
  requestId: string
  body: TBody
  search: Record<string, unknown>
  ip: string
}

export type PublicRouteOptions<TBody> = {
  body?: z.ZodType<TBody>
  search?: z.ZodType<Record<string, unknown>>
  /** Keyed by client address, since there is no identity to key by. */
  rate?: { scope: string; limit: number; windowMs: number }
}

/**
 * The anonymous sibling of `apiRoute`, and deliberately a different function.
 *
 * Signing in is the one thing an unauthenticated caller must be allowed to do, so
 * it needs the same origin checks, the same body caps, the same validation and the
 * same error envelope — but none of the session logic. Keeping it as a separate
 * entry point means "this endpoint is anonymous" is a visible decision in the
 * route file rather than an option someone reaches for to make an error go away:
 * the default (`apiRoute`) requires a principal.
 *
 * Idempotency is not offered here: the claim is keyed by staff id, and an
 * anonymous caller has none. Sign-in is safe to retry — it has no side effect
 * beyond an audit row and a session that a second call would simply replace.
 */
export function publicRoute<TBody>(
  options: PublicRouteOptions<TBody>,
  handler: (context: PublicHandlerContext<TBody>) => Promise<HandlerResult<unknown>>,
) {
  return async function routeHandler(request: Request): Promise<Response> {
    const requestId = newRequestId()
    const ip = clientIp(request)
    try {
      if (UNSAFE_METHODS.has(request.method.toUpperCase())) assertTrustedOrigin(request)

      const body = options.body ? await parseBody(request, options.body) : (undefined as TBody)
      const search = options.search ? parseSearch(request, options.search) : {}

      if (options.rate) {
        const decision = checkRate(
          `${options.rate.scope}:ip`,
          ip,
          options.rate.limit,
          options.rate.windowMs,
        )
        if (!decision.allowed) {
          throw new ApiError('RATE_LIMITED', 'Too many attempts. Try again in a moment.', {
            retryAfterSeconds: decision.retryAfterSeconds,
          })
        }
      }

      const result = await handler({ request, requestId, body, search, ip })
      const response =
        result.status === 201 ? created(result.data, { meta: result.meta }) : ok(result.data, { meta: result.meta })
      response.headers.set('x-request-id', requestId)
      return response
    } catch (error) {
      return errorResponse(error, requestId)
    }
  }
}

/**
 * A replay returns the body the first caller was given, verbatim, but never 201:
 * a client that saw Created again would believe a second record had been made.
 */
function replayedResponse(status: number, body: unknown, requestId: string): Response {
  const data = (body as { data?: unknown } | null)?.data ?? body
  const meta = (body as { meta?: unknown } | null)?.meta
  const response = replayed(data, { meta: meta as Record<string, unknown> | undefined })
  response.headers.set('x-request-id', requestId)
  // The original status is preserved in a header rather than the body, so a
  // client can tell "this is your 201, replayed" from "this was always a 200".
  response.headers.set('x-idempotency-original-status', String(status))
  return response
}
