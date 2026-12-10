import 'server-only'

// Rate limiting and credential lockout.
//
// TWO MECHANISMS BECAUSE THEY ANSWER DIFFERENT QUESTIONS
//
//   1. *Rate limit* — "is this caller making too many requests?" In-process and
//      deliberately cheap. It protects the box from a script, a stuck retry loop
//      on the till, or someone hammering sign-in. Losing the whole table on a
//      restart costs nothing: the window is seconds to minutes.
//
//   2. *Lockout* — "has this credential failed too many times?" Persisted in
//      `pos_login_attempts`, because a lockout that resets when the process
//      restarts is not a lockout. An attacker who can crash or restart the app
//      between guesses gets an unlimited number of tries if the counter is in
//      memory.
//
// SINGLE-PROCESS CAVEAT, STATED RATHER THAN DISCOVERED
//   The in-process limiter is correct for one server, which is what this
//   deployment is (a shop's own machine, `npm start`). Two instances behind a
//   load balancer each get their own counters, so an attacker effectively gets
//   `limit × instances`. If this is ever multi-instance, move `checkRate`'s state
//   to Redis or a table and change nothing else — the call sites are already
//   behind this one function.
//
// WHAT IS NEVER LEAKED
//   A refusal says "too many attempts". It never says whether the username or the
//   password was the wrong part, and never says how many tries are left. The
//   message is the same one the client shows, so a difference in wording cannot
//   be used to enumerate staff accounts.

import { query, queryOne } from '../db/pool'
import { ApiError } from '../http/errors'

export type RateDecision = { allowed: boolean; retryAfterSeconds: number; remaining: number }

/** Limits tuned for a shop, not a public API. A cashier is one person at one counter. */
export const RATE = {
  /** Sign-in attempts per client address. Covers credential spraying. */
  signInPerIp: { limit: 10, windowMs: 60_000 },
  /** Sign-in attempts per account. Lower than the IP limit so a shared office NAT does not lock the shop out. */
  signInPerStaff: { limit: 5, windowMs: 15 * 60_000 },
  /** Any authenticated write, per member. A held loop or a double-mounted effect looks like this. */
  writesPerStaff: { limit: 240, windowMs: 60_000 },
  /** Report runs: they are the most expensive reads in the building. */
  reportsPerStaff: { limit: 30, windowMs: 60_000 },
} as const

type Bucket = { hits: number[] }
const buckets = new Map<string, Bucket>()
let lastSweep = 0

/**
 * Fixed window, because a fixed window is one comparison and this runs on every
 * request. The boundary artefact (19 requests at 09:00:59 and 19 at 09:01:01) is
 * acceptable for a till application; the alternative — a sorted array per key —
 * buys nothing an attacker at a counter would use.
 */
export function checkRate(scope: string, identity: string, limit: number, windowMs: number): RateDecision {
  const now = Date.now()
  if (now - lastSweep > 60_000) {
    sweepExpired(now, windowMs)
    lastSweep = now
  }

  const key = `${scope}:${identity}`
  const bucket = buckets.get(key) ?? { hits: [] }
  const windowStart = now - windowMs
  bucket.hits = bucket.hits.filter((at) => at > windowStart)

  if (bucket.hits.length >= limit) {
    const retryAfterMs = bucket.hits[0] + windowMs - now
    buckets.set(key, bucket)
    return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(retryAfterMs / 1000)), remaining: 0 }
  }

  bucket.hits.push(now)
  buckets.set(key, bucket)
  return { allowed: true, retryAfterSeconds: 0, remaining: limit - bucket.hits.length }
}

function sweepExpired(now: number, windowMs: number) {
  for (const [key, bucket] of buckets) {
    const newest = bucket.hits.at(-1)
    if (newest === undefined || now - newest > windowMs) buckets.delete(key)
  }
}

/** Test seam. Not for request code. */
export function __resetRateBucketsForTests() {
  buckets.clear()
  lastSweep = 0
}

export function throwIfLimited(scope: string, identity: string, limit: number, windowMs: number): void {
  const decision = checkRate(scope, identity, limit, windowMs)
  if (decision.allowed) return
  throw new ApiError('RATE_LIMITED', 'Too many attempts. Wait a moment and try again.', {
    retryAfterSeconds: decision.retryAfterSeconds,
  })
}

// ---------------------------------------------------------------------------
// Credential lockout, from the attempt ledger
// ---------------------------------------------------------------------------

export type AuthScope = 'web' | 'pos'

export async function recordAuthAttempt(input: {
  scope: AuthScope
  ok: boolean
  staffId?: string | null
  identifier?: string | null
  terminalId?: string | null
  deviceId?: string | null
}): Promise<void> {
  await query(
    `INSERT INTO pos_login_attempts (scope, ok, staff_id, attempted_identifier, terminal_id, device_id)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      input.scope,
      input.ok,
      input.staffId ?? null,
      input.identifier ? String(input.identifier).slice(0, 320) : null,
      input.terminalId ?? null,
      input.deviceId ? String(input.deviceId).slice(0, 128) : null,
    ],
  )
}

/**
 * @throws ApiError LOCKED_OUT with the real remaining wait.
 *
 * Counted per account. An unknown identifier has no row to count against, which
 * is why the IP limiter above is not optional: without it, "the account does not
 * exist" becomes an unlimited guessing channel.
 */
export async function assertNotLockedOut(scope: AuthScope, staffId: string): Promise<void> {
  const windowMinutes = RATE.signInPerStaff.windowMs / 60_000
  const row = await queryOne<{ failures: number; oldest: Date | null }>(
    `SELECT count(*)::int AS failures, min(at) AS oldest
       FROM pos_login_attempts
      WHERE scope = $1 AND staff_id = $2 AND NOT ok
        AND at > now() - make_interval(mins => $3)`,
    [scope, staffId, windowMinutes],
  )
  const limit = RATE.signInPerStaff.limit
  if (!row?.failures || row.failures < limit) return

  // The wait ends when the oldest counted failure leaves the window. Derived from
  // the data rather than hard-coded, so changing the window cannot desync the
  // countdown the operator is shown from the rule the server applies.
  const releaseAt = row.oldest ? row.oldest.getTime() + windowMinutes * 60_000 : Date.now()
  const retryAfterSeconds = Math.max(1, Math.ceil((releaseAt - Date.now()) / 1000))
  throw new ApiError('LOCKED_OUT', 'Too many wrong attempts. Wait before trying again.', {
    retryAfterSeconds,
    details: { retryAfterSeconds },
  })
}
