import 'server-only'

// Idempotency: accepting a key is the contract; honouring it is this file.
//
// THE MONEY RULE
//   A sale whose response is lost in the network is a cashier standing at a
//   counter with a customer waiting. They press again. If the server does not
//   recognise the second request as the same intent, the shop has two sales, two
//   stock deductions and a drawer that will not reconcile at close — and it will
//   be found at close, not now. So a retried write must be *impossible* rather
//   than merely unlikely.
//
// THE CLAIM IS THE GUARD
//   `INSERT … ON CONFLICT DO NOTHING RETURNING` on the (staff_id, key) primary
//   key decides the winner in one statement. A SELECT followed by an INSERT would
//   let two concurrent retries both see "not seen" and both charge. A store that
//   cannot enforce uniqueness in one operation cannot back this at all, which is
//   why the guarantee lives in a primary key and not in code.
//
// THREE OUTCOMES, NOT TWO
//   Success, failure, and *unknown*. A 500 or a dropped connection does not prove
//   the effect did not happen. Only a refusal that is provably before any write
//   (4xx: validation, permission, domain conflict) may release the key for
//   another attempt. Anything 5xx leaves the claim `in_progress` and expiry
//   decides — inconvenient for one operator, correct for the books.
//
// RETENTION
//   30 days, deliberately longer than any path that could re-deliver the same
//   request. A window shorter than the retry chain is a duplicate waiting to
//   happen.

import { z } from 'zod'
import { query, queryOne } from '../db/pool'
import { ApiError } from '../http/errors'
import { hashRequestPayload } from './tokens'

const RETENTION_DAYS = 30

/** Keys are client-generated, so their shape is input like any other. */
export const idempotencyKeySchema = z.string().regex(
  /^[A-Za-z0-9._:-]{8,200}$/,
  'Idempotency-Key must be 8–200 characters of letters, digits, dot, underscore, colon or hyphen.',
)

/**
 * How a client should derive a key: from an immutable identifier of the intent,
 * never from `crypto.randomUUID()` per attempt (every retry becomes a new charge)
 * and never from a timestamp (a random value wearing a hat). Documented here
 * because the server cannot enforce it and the till client must get it right.
 */
export type Claim =
  | { readonly kind: 'execute' }
  | { readonly kind: 'replay'; readonly httpStatus: number; readonly body: unknown }

export async function claimIdempotency(input: {
  staffId: string
  key: string
  route: string
  payload: unknown
}): Promise<Claim> {
  const requestHash = hashRequestPayload(input.payload)

  const claimed = await queryOne<{ staff_id: string }>(
    `INSERT INTO idempotency_keys (staff_id, key, route, request_hash, expires_at)
     VALUES ($1, $2, $3, $4, now() + make_interval(days => $5))
     ON CONFLICT DO NOTHING
     RETURNING staff_id`,
    [input.staffId, input.key, input.route, requestHash, RETENTION_DAYS],
  )
  if (claimed) return { kind: 'execute' }

  const existing = await queryOne<{
    route: string
    request_hash: string
    state: string
    http_status: number | null
    response: unknown
    created_at: Date
  }>(
    `SELECT route, request_hash, state, http_status, response, created_at
       FROM idempotency_keys WHERE staff_id = $1 AND key = $2`,
    [input.staffId, input.key],
  )
  if (!existing) {
    // Claimed and then expired between the two statements — a window of
    // microseconds. Treat it as "try again", never as "run it".
    throw new ApiError('REQUEST_IN_PROGRESS', 'That request is still being processed. Check before sending it again.')
  }

  // Same key, different body: a client bug, and answering it with the first
  // response would silently serve one intent's result for another.
  if (existing.route !== input.route || existing.request_hash !== requestHash) {
    throw new ApiError(
      'IDEMPOTENCY_KEY_REUSED',
      'That request key was already used for different content. Ring the sale again instead.',
      { details: { route: existing.route } },
    )
  }

  if (existing.state === 'succeeded') {
    return { kind: 'replay', httpStatus: existing.http_status ?? 200, body: existing.response }
  }

  if (existing.state === 'failed') {
    // Provably no effect happened, so this attempt may take the key over. The
    // conditional UPDATE keeps it single-winner: a second concurrent retry
    // finds 'in_progress' and gets the 409 below.
    const taken = await queryOne<{ staff_id: string }>(
      `UPDATE idempotency_keys
          SET state = 'in_progress', created_at = now(), completed_at = NULL, expires_at = now() + make_interval(days => $3)
        WHERE staff_id = $1 AND key = $2 AND state = 'failed'
        RETURNING staff_id`,
      [input.staffId, input.key, RETENTION_DAYS],
    )
    if (taken) return { kind: 'execute' }
  }

  // in_progress: the first attempt is still running, or died mid-commit. Under a
  // retry storm this is the common case, and the answer is still "not yet".
  throw new ApiError(
    'REQUEST_IN_PROGRESS',
    'The first attempt at this is still being finished. Look up the record before trying again.',
    { retryAfterSeconds: 3, details: { startedAt: existing.created_at.toISOString?.() ?? existing.created_at } },
  )
}

/** Records the answer a replay must reproduce exactly. */
export async function completeIdempotency(input: {
  staffId: string
  key: string
  httpStatus: number
  body: unknown
}): Promise<void> {
  await query(
    `UPDATE idempotency_keys
        SET state = 'succeeded', http_status = $3, response = $4, completed_at = now()
      WHERE staff_id = $1 AND key = $2`,
    [input.staffId, input.key, input.httpStatus, JSON.stringify(input.body)],
  )
}

/**
 * Releases a key. Only for refusals that are provably before the first write —
 * the caller decides that by looking at the status code, which is why this takes
 * the status rather than a boolean someone will reason about differently.
 */
export async function releaseIdempotency(input: {
  staffId: string
  key: string
  status: number
}): Promise<void> {
  if (input.status < 500) {
    await query(
      `UPDATE idempotency_keys SET state = 'failed', http_status = $3, completed_at = now()
        WHERE staff_id = $1 AND key = $2 AND state = 'in_progress'`,
      [input.staffId, input.key, input.status],
    )
    return
  }
  // 5xx: outcome unknown. Leave the claim in place and log loudly, because the
  // next person to look at this needs to know an attempt ended without an answer.
  console.error(
    `idempotency claim left in_progress (outcome unknown): staff=${input.staffId} key=${input.key} status=${input.status}`,
  )
}

/** Retention sweep. Batched for the same reason session purging is. */
export async function purgeExpiredClaims(limit = 1000): Promise<number> {
  // One bounded statement rather than a read-then-delete: the second of two
  // concurrent sweepers matches nothing, because `USING` is on the primary key.
  const row = await queryOne<{ n: number }>(
    `WITH due AS (
       SELECT staff_id, key
         FROM idempotency_keys
        WHERE expires_at < now()
        ORDER BY expires_at
        LIMIT $1
     ), removed AS (
       DELETE FROM idempotency_keys k
         USING due d
        WHERE k.staff_id = d.staff_id AND k.key = d.key
       RETURNING 1
     )
     SELECT count(*)::int AS n FROM removed`,
    [limit],
  )
  return row?.n ?? 0
}
