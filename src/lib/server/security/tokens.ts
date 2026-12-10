import 'server-only'

// Random identifiers and the small cryptographic helpers built on them.
//
// Everything here is `node:crypto`, which is the platform's own CSPRNG. Nothing
// in this file may be seeded, derived from a counter, or built from `Math.random`
// — a session token or idempotency key that is guessable is an account takeover
// with extra steps, and every one of these values is either an authentication
// secret or a uniqueness claim.

import { createHash, createHmac, randomBytes, timingSafeEqual, randomUUID } from 'node:crypto'
import { getEnv } from '../env'

/** URL-safe random string. 32 bytes = 256 bits, so it is never enumerable. */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url')
}

/** Lowercase hex SHA-256. Used where a value is looked up by its digest. */
export function sha256hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex')
}

/**
 * The pepper. A secret that lives in the environment and NOT in the database, so
 * a stolen dump is not enough to start cracking: the attacker has to break the
 * application's configuration as well.
 *
 * This is applied inside Argon2's own `secret` input rather than as a separate
 * HMAC over the finished digest, which keeps "the pepper was forgotten"
 * unrepresentable — a hash made with a pepper cannot be verified without it, so
 * a code path that omits it fails closed instead of silently accepting less.
 */
export function pepperKey(): Buffer {
  return Buffer.from(getEnv().POSIFY_PASSWORD_PEPPER, 'utf8')
}

/**
 * Length-independent comparison of a digest.
 *
 * Not used on passwords (Argon2's own `verify` is already constant-time) but used
 * on the idempotency request hash, where a timing channel would tell an attacker
 * how many characters of a legitimate hash they had guessed.
 */
export function constantTimeHexEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, 'hex')
  const right = Buffer.from(b, 'hex')
  if (left.length !== right.length || left.length === 0) return false
  return timingSafeEqual(left, right)
}

/** Correlates a client-visible error with a server-side log line. Not a secret. */
export function newRequestId(): string {
  return randomUUID()
}

/** sha256 over a canonical JSON form, for idempotency payload comparison. */
export function hashRequestPayload(value: unknown): string {
  return createHmac('sha256', pepperKey()).update(canonicalJson(value), 'utf8').digest('hex')
}

/**
 * Key-sorted JSON, so `{a:1,b:2}` and `{b:2,a:1}` hash the same. A client that
 * reorders two fields and retries must be recognised as the same intent, not
 * charged twice — which is the whole reason the payload is hashed at all.
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortValue(value))
}

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortValue)
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(value as object).sort()) {
      const entry = (value as Record<string, unknown>)[key]
      // undefined members vanish in JSON anyway; skipping them keeps the string
      // identical to what a re-serialised body would produce.
      if (entry !== undefined) out[key] = sortValue(entry)
    }
    return out
  }
  return value
}
