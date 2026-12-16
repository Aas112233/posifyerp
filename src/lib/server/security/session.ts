import 'server-only'

// Sessions: who is asking, decided by the server, revocable by the server.
//
// WHY STORED SESSIONS AND NOT A SIGNED TOKEN
//   A self-contained token is a promise that cannot be withdrawn. This is
//   accounting software where a person can be a cashier at 09:00 and a
//   former-cashier by 17:00; "their token still works until Thursday" is not an
//   answer anyone in a shop would accept. `app_sessions` is the one place that
//   can say *this credential is finished*, and every request asks it.
//
// WHAT IS STORED
//   The SHA-256 of the cookie value, never the value. A database copy therefore
//   cannot be replayed as a login, which is the same reason `staff` keeps a PIN
//   hash and not a PIN.
//
// TWO CLOCKS, BOTH CHECKED
//   `expires_at` is the idle deadline and slides forward on use;
//   `absolute_expires_at` never moves. Idle alone lets an untouched laptop sit
//   authenticated forever as long as something pings it; absolute alone logs the
//   cashier out mid-sale every twelve hours. Both, per OWASP's session guidance.
//
// ROTATION AND THEFT DETECTION
//   The token changes on login, so a session minted before authentication (none
//   exist today, but the invariant is cheap) cannot be promoted. A rotated-away
//   row is kept with `revoked_reason = 'rotated'`: if a token that has already
//   been rotated away comes back, somebody is replaying a captured cookie, so
//   EVERY session for that member is revoked. That is the only response that
//   contains an attacker who is actively using the credential.

import { cookies } from 'next/headers'
import type { PoolClient } from 'pg'
import { queryOne, query, withTransaction } from '../db/pool'
import { randomToken, sha256hex } from './tokens'
import { getEnv } from '../env'
import { ApiError } from '../http/errors'

// The name lives in `lib/cookie-names.ts` because `proxy.ts` has to match on it
// without importing this module (and through it, `pg`). Re-exported so every
// existing importer is unchanged.
export { SESSION_COOKIE } from '../../cookie-names'
import { SESSION_COOKIE } from '../../cookie-names'
/** Header a state-changing request must carry. See `assertTrustedOrigin`. */
export const REQUEST_HEADER = 'x-posify-request'

export type SessionMeta = { ip?: string; userAgent?: string }

export type Principal = {
  sessionId: string
  staffId: string
  name: string
  branchId: string
  roleId: string
  roleName: string
  /** Raw grants as rows, e.g. `['sales.*', 'pos.access']`. Match with `listAllows`. */
  permissions: string[]
}

type SessionRow = {
  session_id: string
  revoked_at: Date | null
  revoked_reason: string | null
  expires_at: Date
  absolute_expires_at: Date
  staff_id: string
  name: string
  staff_status: string
  branch_id: string
  role_id: string
  role_name: string
  permissions: string[]
}

const SELECT_SESSION = `
  SELECT a.id                        AS session_id,
         a.revoked_at,
         a.revoked_reason,
         a.expires_at,
         a.absolute_expires_at,
         s.id                        AS staff_id,
         s.name,
         s.status                    AS staff_status,
         s.branch_id,
         r.id                        AS role_id,
         r.name                      AS role_name,
         COALESCE(array_agg(p.permission_id) FILTER (WHERE p.permission_id IS NOT NULL), '{}')
                                     AS permissions
    FROM app_sessions a
    JOIN staff s ON s.id = a.staff_id
    JOIN roles r ON r.id = s.role_id
    LEFT JOIN role_permissions p ON p.role_id = r.id
   WHERE a.token_hash = $1
   GROUP BY a.id, a.revoked_at, a.revoked_reason, a.expires_at, a.absolute_expires_at,
            s.id, s.name, s.status, s.branch_id, r.id, r.name`

// ---------------------------------------------------------------------------
// Minting
// ---------------------------------------------------------------------------

/**
 * Creates a session row and returns the ONLY copy of the token that will ever
 * exist. Callers must set it on the response and forget it; it is never returned
 * in a body, never logged and never placed in a URL.
 */
export async function createSession(input: {
  staffId: string
  branchId: string
  meta?: SessionMeta
  /**
   * Overrides the absolute deadline for this session only. "Remember me" is the
   * only caller, and it passes a server-side constant. The idle deadline is NOT
   * extended with it: a remembered machine still locks after the idle window.
   */
  absoluteHours?: number
}): Promise<{ token: string; sessionId: string; expiresAt: Date; absoluteExpiresAt: Date }> {
  const { POSIFY_SESSION_IDLE_MINUTES, POSIFY_SESSION_ABSOLUTE_HOURS } = getEnv()
  const token = randomToken(32)
  const tokenHash = sha256hex(token)

  const row = await queryOne<{ id: string; expires_at: Date; absolute_expires_at: Date }>(
    `INSERT INTO app_sessions (staff_id, branch_id, token_hash, expires_at, absolute_expires_at, ip, user_agent)
     VALUES ($1, $2, $3, now() + make_interval(mins => $4), now() + make_interval(hours => $5), $6::inet, $7)
     RETURNING id, expires_at, absolute_expires_at`,
    [
      input.staffId,
      input.branchId,
      tokenHash,
      POSIFY_SESSION_IDLE_MINUTES,
      input.absoluteHours ?? POSIFY_SESSION_ABSOLUTE_HOURS,
      normaliseIp(input.meta?.ip),
      truncate(input.meta?.userAgent, 512),
    ],
  )
  if (!row) throw new ApiError('INTERNAL', 'The session could not be created.')
  return {
    token,
    sessionId: row.id,
    expiresAt: row.expires_at,
    absoluteExpiresAt: row.absolute_expires_at,
  }
}

/**
 * Rotates a session in place: the old row is revoked as 'rotated', a new token
 * is minted for the same staff member, and the lineage is recorded so a day that
 * does not balance can be traced through one continuous login.
 */
export async function rotateSession(
  sessionId: string,
  meta?: SessionMeta,
): Promise<{ token: string; sessionId: string; expiresAt: Date }> {
  const { POSIFY_SESSION_IDLE_MINUTES, POSIFY_SESSION_ABSOLUTE_HOURS } = getEnv()
  const token = randomToken(32)

  // Retire and mint in ONE transaction. Split across two, a crash between them
  // leaves the user holding a token whose row is revoked and a new cookie that
  // was never written — logged out with no way to explain why.
  const created = await withTransaction(async (client) => {
    const parent = await client.query<{ staff_id: string; branch_id: string }>(
      `UPDATE app_sessions
          SET revoked_at = now(), revoked_reason = 'rotated'
        WHERE id = $1 AND revoked_at IS NULL
        RETURNING staff_id, branch_id`,
      [sessionId],
    )
    const origin = parent.rows[0]
    if (!origin) return null

    const next = await client.query<{ id: string; expires_at: Date }>(
      `INSERT INTO app_sessions (staff_id, branch_id, token_hash, expires_at, absolute_expires_at,
                                 rotated_from_id, ip, user_agent)
       VALUES ($1, $2, $3,
               now() + make_interval(mins => $4),
               now() + make_interval(hours => $5),
               $6, $7::inet, $8)
       RETURNING id, expires_at`,
      [
        origin.staff_id,
        origin.branch_id,
        sha256hex(token),
        POSIFY_SESSION_IDLE_MINUTES,
        POSIFY_SESSION_ABSOLUTE_HOURS,
        sessionId,
        normaliseIp(meta?.ip),
        truncate(meta?.userAgent, 512),
      ],
    )
    return next.rows[0] ?? null
  })

  if (!created) throw new ApiError('INTERNAL', 'The session could not be rotated. Sign in again.')
  return { token, sessionId: created.id, expiresAt: created.expires_at }
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

export function tokenFromRequest(request: Request): string | null {
  const header = request.headers.get('cookie')
  if (!header) return null
  for (const part of header.split(';')) {
    const [name, ...rest] = part.trim().split('=')
    if (name === SESSION_COOKIE) return rest.join('=') || null
  }
  return null
}

/** Server-component path: the same cookie, read through Next's store. */
export async function tokenFromCookies(): Promise<string | null> {
  return (await cookies()).get(SESSION_COOKIE)?.value ?? null
}

/**
 * The authorisation gate for every protected entry point.
 *
 * Returns null rather than throwing so a public endpoint (sign-in) can call the
 * same function to ask "is anyone here?" without a try/catch; protected callers
 * use `requirePrincipal`, which turns null into the correct 401.
 */
export async function loadPrincipal(token: string | null): Promise<Principal | null> {
  if (!token || token.length < 32) return null
  const row = await queryOne<SessionRow>(SELECT_SESSION, [sha256hex(token)])
  if (!row) return null

  const now = Date.now()

  if (row.revoked_at) {
    // A token that was already rotated away has come back. Either a cookie was
    // captured and replayed, or a client is retrying with a stale store. Treat
    // it as theft: one stolen session must not outlive the discovery of it.
    if (row.revoked_reason === 'rotated') {
      await revokeAllForStaff(row.staff_id, 'stolen_token')
    }
    return null
  }
  if (row.staff_status !== 'active') {
    // Disabled mid-session: revoke rather than merely refuse, so the row cannot
    // be revived by re-enabling the account.
    await revokeSession(row.session_id, 'staff_disabled')
    return null
  }
  if (row.expires_at.getTime() < now || row.absolute_expires_at.getTime() < now) {
    await revokeSession(row.session_id, 'expired')
    return null
  }

  // Slide the idle deadline forward, but only once a fifth of the window has
  // been used. Every dashboard poll would otherwise be a write to a table that
  // exists to be read.
  await query(
    `UPDATE app_sessions
        SET last_seen_at = now(),
            expires_at = LEAST(now() + make_interval(mins => $2), absolute_expires_at)
      WHERE id = $1
        AND last_seen_at < now() - make_interval(mins => $2) / 5`,
    [row.session_id, getEnv().POSIFY_SESSION_IDLE_MINUTES],
  )

  return {
    sessionId: row.session_id,
    staffId: row.staff_id,
    name: row.name,
    branchId: row.branch_id,
    roleId: row.role_id,
    roleName: row.role_name,
    permissions: row.permissions ?? [],
  }
}

export async function requirePrincipal(request: Request): Promise<Principal> {
  const principal = await loadPrincipal(tokenFromRequest(request))
  if (!principal) {
    throw new ApiError('UNAUTHENTICATED', 'You are not signed in. Sign in again to continue.')
  }
  return principal
}

/**
 * The server-component / DAL form of the same check, for code that is not a
 * route handler. Kept separate so a page cannot accidentally authenticate by
 * reading a header it does not have.
 */
export async function currentPrincipal(): Promise<Principal | null> {
  return loadPrincipal(await tokenFromCookies())
}

// ---------------------------------------------------------------------------
// Ending
// ---------------------------------------------------------------------------

export async function revokeSession(sessionId: string, reason: RevocationReason): Promise<void> {
  await query(
    `UPDATE app_sessions
        SET revoked_at = now(), revoked_reason = $2
      WHERE id = $1 AND revoked_at IS NULL`,
    [sessionId, reason],
  )
}

/**
 * Signs a person out of every device. Used when their password or PIN changes,
 * when their role changes, and when a replayed token is detected — the three
 * moments where an old credential must stop working immediately, not eventually.
 */
export async function revokeAllForStaff(staffId: string, reason: RevocationReason): Promise<number> {
  const result = await query(
    `UPDATE app_sessions
        SET revoked_at = now(), revoked_reason = $2
      WHERE staff_id = $1 AND revoked_at IS NULL`,
    [staffId, reason],
  )
  return result.rowCount ?? 0
}

/**
 * The same revocation, on a caller's transaction.
 *
 * `revokeAllForStaff` takes its own connection from the pool, so calling it in the middle of a
 * transaction that is changing the credential would revoke on a second connection that can commit
 * before the credential does — a window in which a session that should have ended is still live
 * against a password that has already moved. A write that ends a credential and a write that ends
 * the sessions holding it are one decision, so they commit together.
 *
 * `services/auth.ts` writes this statement inline for the same reason. Naming it here is what stops
 * the SQL and its comment from having three copies to keep in step.
 */
export async function revokeAllForStaffIn(
  client: PoolClient,
  staffId: string,
  reason: RevocationReason,
): Promise<number> {
  const result = await client.query(
    `UPDATE app_sessions
        SET revoked_at = now(), revoked_reason = $2
      WHERE staff_id = $1 AND revoked_at IS NULL`,
    [staffId, reason],
  )
  return result.rowCount ?? 0
}

export type RevocationReason =
  | 'signed_out'
  | 'password_changed'
  | 'pin_changed'
  | 'role_changed'
  | 'staff_disabled'
  | 'administrative'
  | 'rotated'
  | 'expired'
  | 'stolen_token'

/**
 * Housekeeping for a table that only grows.
 *
 * The rule — revoked rows are garbage, an unnoticed absolute expiry has a seven-day
 * grace, a merely idle deadline is not deletion criteria — lives in
 * `pos_purge_expired_sessions()` (0008), which `npm run db:maintenance` calls too.
 * Stating it here as SQL would give the retention policy two definitions and let them
 * drift, which is the one failure a cleanup job must not have.
 */
export async function purgeExpiredSessions(limit = 500): Promise<number> {
  const row = await queryOne<{ removed: number }>(
    `SELECT pos_purge_expired_sessions($1) AS removed`,
    [limit],
  )
  return row?.removed ?? 0
}

// ---------------------------------------------------------------------------
// Cookies
// ---------------------------------------------------------------------------

function cookieBase() {
  const isProduction = getEnv().NODE_ENV === 'production'
  return {
    path: '/',
    // Lax, not Strict: the till is reached by a link from the operator's own
    // bookmark and by an internal redirect. Strict would drop the cookie on the
    // first navigation after a reload and log people out for no reason. Lax still
    // blocks the cookie on a cross-site POST, which is the attack that matters.
    sameSite: 'lax' as const,
    // Never readable from JavaScript. An XSS bug can still *use* the session, so
    // CSP matters, but it cannot exfiltrate the token for offline use.
    httpOnly: true,
    secure: isProduction,
  }
}

/**
 * Sets the session cookie. `maxAgeSeconds` must be the row's own absolute
 * deadline, not a constant: a cookie that outlives its row is a browser holding
 * a credential the server has already forgotten, and one that dies early signs a
 * "remembered" user out mid-shift.
 */
export async function setSessionCookie(token: string, maxAgeSeconds?: number): Promise<void> {
  const store = await cookies()
  const { POSIFY_SESSION_ABSOLUTE_HOURS } = getEnv()
  store.set(SESSION_COOKIE, token, {
    ...cookieBase(),
    maxAge: maxAgeSeconds ?? POSIFY_SESSION_ABSOLUTE_HOURS * 60 * 60,
  })
}

export async function clearSessionCookie(): Promise<void> {
  const store = await cookies()
  store.set(SESSION_COOKIE, '', { ...cookieBase(), maxAge: 0 })
}

// ---------------------------------------------------------------------------
// misc
// ---------------------------------------------------------------------------

/** `inet` refuses anything that is not an address; a proxy header is user input. */
function normaliseIp(value: string | undefined): string | null {
  if (!value) return null
  const candidate = value.split(',')[0]?.trim() ?? ''
  return /^(\d{1,3}\.){3}\d{1,3}$/.test(candidate) || /^[0-9a-fA-F:]+$/.test(candidate) ? candidate : null
}

function truncate(value: string | undefined, max: number): string | null {
  if (!value) return null
  return value.slice(0, max)
}
