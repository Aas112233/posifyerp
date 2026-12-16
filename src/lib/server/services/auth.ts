import 'server-only'

// Authentication as a data-access layer.
//
// WHY THIS IS NOT IN THE ROUTE
//   The route's job is HTTP: read a body, set a cookie, choose a status. Whether a
//   credential is valid has to have exactly one answer in the codebase, because a
//   second implementation — a PIN path at the counter, a future mobile client, a
//   support tool — is a second place to get the lockout or the re-hash wrong. So
//   the questions live here and every entry point delegates.
//
// WHAT IS REFUSED AND WHY IT SAYS SO
//   Sign-in failures answer with ONE message for "no such account" and "wrong
//   password", and the answer is deliberately not "which part was wrong". The
//   exception is the lockout: refusing to try at all is a signal, and it is a
//   signal a shop needs, because the person standing at the counter must be told
//   to wait rather than to keep typing.
//
// WHAT IS NEVER RETURNED
//   The password hash, the PIN hash, the session token in a body, or any
//   credential-shaped value. The DTO below is what the interface needs to draw a
//   name and decide a redirect. See the Next.js data-security guide's rule on
//   return values: only what the client needs, never the row.

import { queryOne, withTransaction } from '../db/pool'
import { getEnv } from '../env'
import { ApiError } from '../http/errors'
import { hashPassword, needsRehash, verifyPassword } from '../security/password'
import { RATE, assertNotLockedOut, recordAuthAttempt, throwIfLimited } from '../security/ratelimit'
import { createSession, revokeAllForStaff, type Principal, type SessionMeta } from '../security/session'
import { audit } from '../audit'

const INVALID_CREDENTIALS = 'That email or password is not right.'

export type StaffRecord = {
  id: string
  name: string
  email: string | null
  status: string
  branchId: string
  roleId: string
  roleName: string
  passwordHash: string | null
}

export type SignInOutcome = {
  token: string
  expiresAt: Date
  /** The row's absolute deadline, so the cookie can be given exactly that life. */
  absoluteExpiresAt: Date
  staff: { id: string; name: string; branchId: string; roleName: string }
}

type StaffRow = {
  id: string
  name: string
  email: string | null
  status: string
  branch_id: string
  role_id: string
  role_name: string
  password_hash: string | null
}

const SELECT_STAFF_BY_EMAIL = `
  SELECT s.id, s.name, s.email, s.status, s.branch_id, s.role_id, r.name AS role_name, s.password_hash
    FROM staff s
    JOIN roles r ON r.id = s.role_id
   WHERE s.email = $1`

/**
 * A hash of a value nobody knows, verified when the account does not exist.
 *
 * Argon2id takes tens of milliseconds; a lookup miss takes under one. Without
 * this, "how long did that take" separates a real email from a fake one, and an
 * attacker can enumerate the staff register before guessing a single password.
 * Made once and reused, because making it per request would be a free DoS.
 */
let timingEqualiser: Promise<string> | null = null
async function equaliseTiming(): Promise<void> {
  if (!timingEqualiser) {
    timingEqualiser = hashPassword(`unused-${Math.random()}`)
  }
  await verifyPassword('definitely-not-the-password', await timingEqualiser)
}

export async function signIn(input: {
  email: string
  password: string
  meta?: SessionMeta
  remember?: boolean
}): Promise<SignInOutcome> {
  // Cheapest gate first: a spray that never reaches the database is a spray that
  // costs the shop nothing.
  throwIfLimited('sign-in', input.meta?.ip ?? 'unknown', RATE.signInPerIp.limit, RATE.signInPerIp.windowMs)

  const email = normaliseEmail(input.email)
  const staff = await queryOne<StaffRow>(SELECT_STAFF_BY_EMAIL, [email])

  if (!staff) {
    await equaliseTiming()
    await recordAuthAttempt({ scope: 'web', ok: false, identifier: email, deviceId: input.meta?.userAgent?.slice(0, 128) })
    throw new ApiError('UNAUTHENTICATED', INVALID_CREDENTIALS)
  }

  // Per-account lockout, read from the ledger rather than memory, so it survives a
  // restart and cannot be reset by whoever can bounce the process.
  await assertNotLockedOut('web', staff.id)

  const ok = await verifyPassword(input.password, staff.password_hash)
  await recordAuthAttempt({ scope: 'web', ok, staffId: staff.id, identifier: email })

  if (!ok) throw new ApiError('UNAUTHENTICATED', INVALID_CREDENTIALS)

  if (staff.status !== 'active') {
    throw new ApiError(
      'FORBIDDEN',
      staff.status === 'invited'
        ? 'This account has not been set up yet. Ask a manager to finish the invitation.'
        : 'This account is disabled. Ask a manager to re-enable it.',
    )
  }

  // The plaintext is legitimately in hand exactly once per login, which is the
  // only moment a raised work factor can be applied without forcing a reset.
  if (staff.password_hash && needsRehash(staff.password_hash)) {
    const upgraded = await hashPassword(input.password)
    await queryOne(`UPDATE staff SET password_hash = $2 WHERE id = $1 RETURNING id`, [staff.id, upgraded])
  }

  // "Remember me" lengthens the absolute backstop only. The idle deadline, the
  // lockout and the revocation list all behave exactly as they do without it, so
  // a remembered session is still a session this server can end at any moment.
  const session = await createSession({
    staffId: staff.id,
    branchId: staff.branch_id,
    meta: input.meta,
    absoluteHours: input.remember ? getEnv().POSIFY_SESSION_REMEMBER_HOURS : undefined,
  })

  await audit({
    staffId: staff.id,
    action: 'auth.signed_in',
    target: `staff:${staff.id}`,
    metadata: { ip: input.meta?.ip ?? null, remembered: Boolean(input.remember) },
  })

  return {
    token: session.token,
    expiresAt: session.expiresAt,
    absoluteExpiresAt: session.absoluteExpiresAt,
    staff: { id: staff.id, name: staff.name, branchId: staff.branch_id, roleName: staff.role_name },
  }
}

/**
 * Signs the caller out of this device and, when asked, of every device.
 *
 * A stolen laptop in the stockroom is the reason `everywhere` exists: signing out
 * of one browser must not be the only available answer.
 */
export async function signOut(input: { staffId: string; sessionId: string; everywhere: boolean }): Promise<void> {
  if (input.everywhere) {
    await revokeAllForStaff(input.staffId, 'signed_out')
  } else {
    await withTransaction(async (client) => {
      await client.query(
        `UPDATE app_sessions SET revoked_at = now(), revoked_reason = 'signed_out'
          WHERE id = $1 AND revoked_at IS NULL`,
        [input.sessionId],
      )
      await client.query(
        `INSERT INTO activity_log (staff_id, action, target, metadata)
         VALUES ($1, 'auth.signed_out', $2, $3::jsonb)`,
        [input.staffId, `staff:${input.staffId}`, JSON.stringify({ everywhere: false })],
      )
    })
  }
}

/**
 * Changes a password. Every session for the member is revoked afterwards —
 * including this one — because the reason a password changes is usually that it
 * should not have been working somewhere else.
 */
export async function changePassword(input: {
  principal: Principal
  currentPassword: string
  newPassword: string
}): Promise<void> {
  const staff = await queryOne<{ password_hash: string | null; name: string }>(
    'SELECT password_hash, name FROM staff WHERE id = $1',
    [input.principal.staffId],
  )
  if (!staff) throw new ApiError('NOT_FOUND', 'That account no longer exists.')

  if (!(await verifyPassword(input.currentPassword, staff.password_hash))) {
    // Deliberately the sign-in wording: this endpoint is a way to test a stolen
    // session against a known account, and it must not answer more precisely than
    // the sign-in form would.
    throw new ApiError('UNAUTHENTICATED', INVALID_CREDENTIALS)
  }
  if (input.newPassword === input.currentPassword) {
    throw new ApiError('VALIDATION_ERROR', 'That is the password you already have.')
  }

  const hashed = await hashPassword(input.newPassword)
  await withTransaction(async (client) => {
    await client.query('UPDATE staff SET password_hash = $2 WHERE id = $1', [input.principal.staffId, hashed])
    await client.query(
      `UPDATE app_sessions SET revoked_at = now(), revoked_reason = 'password_changed'
        WHERE staff_id = $1 AND revoked_at IS NULL`,
      [input.principal.staffId],
    )
    await client.query(
      `INSERT INTO activity_log (staff_id, action, target, metadata)
       VALUES ($1, 'auth.password_changed', $2, $3::jsonb)`,
      [input.principal.staffId, `staff:${input.principal.staffId}`, JSON.stringify({ sessions_revoked: true })],
    )
  })
}

/**
 * Email normalisation, and only this: case-folding is what `citext` already does,
 * trimming stops a pasted address from becoming a different account, and nothing
 * here "validates" an address beyond the zod schema at the route. Trimming dots,
 * stripping plus-tags or lowercasing domains would silently merge two people who
 * typed different addresses.
 */
export function normaliseEmail(value: string): string {
  return value.trim().toLowerCase()
}

/**
 * The `/me` DTO. Field-by-field on purpose: a future column on `staff` cannot
 * reach the browser by accident, which is the exposure the data-security guide's
 * audit checklist looks for in a `"use client"` component's props.
 */
export function principalDto(principal: Principal): {
  id: string
  name: string
  branchId: string
  role: { id: string; name: string }
  permissions: string[]
} {
  return {
    id: principal.staffId,
    name: principal.name,
    branchId: principal.branchId,
    role: { id: principal.roleId, name: principal.roleName },
    permissions: principal.permissions,
  }
}
