import 'server-only'

// Credential hashing.
//
// ALGORITHM — Argon2id, at the OWASP Password Storage Cheat Sheet minimum for an
// interactive login: m=19456 KiB (19 MiB), t=2, p=1, 32-byte output. Argon2id is
// the variant that resists both side-channel and GPU attacks, and it is the
// algorithm `db/migrations/0001_baseline.sql` already promised in the comment on
// `staff.pos_pin_hash`. Bcrypt is legacy per the same document; PBKDF2 is only
// preferred when FIPS-140 is a requirement, which this deployment does not have.
//
// FORMAT — the PHC string that `@node-rs/argon2` returns
// (`$argon2id$v=19$m=19456,t=2,p=1$<salt>$<digest>`) is stored verbatim. The
// algorithm, its parameters and the salt travel with the hash, which is what
// makes the work factor raisable: bump the constants, and each account is
// transparently re-hashed on its next successful login, with no forced resets
// and no second column recording which scheme a row uses.
//
// PEPPER — `POSIFY_PASSWORD_PEPPER` is passed as Argon2's `secret` input on every
// hash and every verify. It is not stored in the database, so a database dump is
// not sufficient to begin offline cracking. Putting it inside the KDF rather than
// as a separate step also means forgetting it is a hard failure, not a silent
// downgrade.
//
// WHAT THIS FILE DOES NOT DO — it does not compare passwords to anything and it
// does not know what a user is. Verification is here; policy, lockout and session
// creation are in `services/auth.ts`, so the question "is this credential valid"
// has exactly one answer in the codebase.

import { hash, verify } from '@node-rs/argon2'
import type { Algorithm, Version } from '@node-rs/argon2'
import { pepperKey } from './tokens'

// `Algorithm` and `Version` are ambient const enums in this package, which
// `isolatedModules` forbids referencing as values — and the runtime objects are
// empty anyway, so `Algorithm.Argon2id` would be `undefined` at call time. The
// numeric values are what the binding actually reads, so they are named here once,
// with the member each one stands for written beside it.
//   Algorithm.Argon2id = 2   (Argon2d=0, Argon2i=1, Argon2id=2)
//   Version.V0x13     = 1   (V0x10=0, V0x13=1 → emits `v=19` in the PHC string)
const ALGORITHM_ARGON2ID = 2 as Algorithm
const VERSION_13 = 1 as Version

/** The parameters every NEW hash is made with. Raise these deliberately, not casually. */
export const PASSWORD_PARAMS = {
  algorithm: ALGORITHM_ARGON2ID,
  version: VERSION_13,
  memoryCost: 19_456, // KiB
  timeCost: 2,
  parallelism: 1,
  outputLen: 32,
} as const

export type PasswordHash = string

/**
 * NIST SP 800-63B §5.1.1.2 asks for Unicode normalisation before hashing so that
 * two keyboards producing visually identical strings authenticate as the same
 * password. NFKC is what the guidance names. It is applied identically on
 * verify, which is the only thing that makes it safe: normalise on one path only
 * and every Arabic-locale password silently stops working.
 */
function prepare(secret: string): Buffer {
  return Buffer.from(secret.normalize('NFKC'), 'utf8')
}

export async function hashPassword(secret: string): Promise<PasswordHash> {
  return hash(prepare(secret), { ...PASSWORD_PARAMS, secret: pepperKey() })
}

/**
 * False for a malformed, foreign or pepper-mismatched hash. Never throws: a
 * corrupt hash in the database must read as "wrong password" rather than 500,
 * because a 500 tells an attacker they have found a row worth poking at.
 */
export async function verifyPassword(candidate: string, stored: PasswordHash | null | undefined): Promise<boolean> {
  if (!stored) return false
  try {
    // RETURN the value. `verify` resolves `false` for a wrong password — it does not
    // throw — so `await verify(...); return true` is an authentication bypass that
    // survives every test except the one that types the wrong password. Found by
    // `npm run verify`, on the first run, against the real server.
    return await verify(stored, prepare(candidate), { secret: pepperKey() })
  } catch {
    // A malformed, foreign or wrong-pepper hash throws. That is still "no".
    return false
  }
}

/**
 * Does this stored hash need re-making? True when the algorithm is not Argon2id
 * or the parameters are below what we now require. Called after a successful
 * verification, when the plaintext is legitimately in hand and can be re-hashéd.
 */
export function needsRehash(stored: PasswordHash): boolean {
  // $argon2id$v=19$m=19456,t=2,p=1$salt$digest
  const match = /^\$argon2id\$v=\d+\$m=(\d+),t=(\d+),p=(\d+)\$/.exec(stored)
  if (!match) return true // bcrypt, argon2i, argon2d, md5-crypt, plaintext — all get upgraded or refused
  const [, memory, time, parallelism] = match
  return (
    Number(memory) < PASSWORD_PARAMS.memoryCost ||
    Number(time) < PASSWORD_PARAMS.timeCost ||
    Number(parallelism) < PASSWORD_PARAMS.parallelism
  )
}

// ---------------------------------------------------------------------------
// The counter PIN
//
// A 4–6 digit PIN is roughly 10^4–10^6 possibilities, so the hash is not what
// protects it — the rate limiter and the lockout are. What hashing still buys is
// that a database leak does not hand out the PINs directly, and a unique salt
// per member stops one cracked PIN from reading every other row.
//
// The parameters are deliberately stronger than a password's: a PIN is verified
// a handful of times per shift (so the latency is invisible), while the offline
// attack against it is far cheaper than the one against a real password.
// ---------------------------------------------------------------------------
export const PIN_PARAMS = {
  algorithm: ALGORITHM_ARGON2ID,
  version: VERSION_13,
  memoryCost: 65_536, // KiB — 64 MiB
  timeCost: 3,
  parallelism: 1,
  outputLen: 32,
} as const

export async function hashPin(pin: string): Promise<PasswordHash> {
  if (!/^\d{4,12}$/.test(pin)) throw new Error('a counter PIN must be 4–12 digits')
  return hash(Buffer.from(pin.normalize('NFKC'), 'utf8'), { ...PIN_PARAMS, secret: pepperKey() })
}

export async function verifyPin(candidate: string, stored: PasswordHash | null | undefined): Promise<boolean> {
  if (!stored || !/^\d{4,12}$/.test(candidate)) return false
  try {
    // Same trap as `verifyPassword`: a wrong PIN resolves false, it does not throw.
    return await verify(stored, Buffer.from(candidate.normalize('NFKC'), 'utf8'), { secret: pepperKey() })
  } catch {
    return false
  }
}
