import 'server-only'

// The sign-in identities of the people in the register.
//
// WHY THIS IS NOT A SECOND ROSTER
//   `services/employees.ts` owns the `staff` row: the name, the role, the branch, the start day, the
//   delete. It also says, in three places, that it cannot give anybody a way to sign in — a new row
//   is `invited` because no credential is created, activating a row without one is refused, and the
//   counter refuses a member with no PIN and tells them to ask a manager. This file is the manager's
//   side of those three sentences and nothing else: the password hash, the counter code and PIN, and
//   the sessions that hold them.
//
// THE CREDENTIALS ARE MADE HERE AND NOWHERE ELSE
//   `hashPassword` and `hashPin` from `security/password.ts` — the same two functions the sign-in and
//   counter-verification paths call, with the same pepper and the same parameters. A second KDF call
//   site would be a second place to get the work factor or the NFKC normalisation wrong, and a
//   credential that verifies on one door and not the other is a support ticket nobody can reproduce.
//
// WHY A CREDENTIAL CHANGE ENDS EVERY SESSION
//   `security/session.ts` names the reasons — `password_changed`, `pin_changed` — and
//   `changePassword` explains when: the reason a credential moves is usually that it should not have
//   been working somewhere else. Revocation therefore happens INSIDE the same transaction as the hash
//   write, through `revokeAllForStaffIn`. The pool-taking `revokeAllForStaff` would run on a second
//   connection that can commit before the credential does, which leaves a live session sitting on a
//   password that has already been replaced.
//
// WHAT `invited` AND `inactive` MEAN WHEN A CREDENTIAL MOVES
//   An `invited` row exists on the roster but cannot sign in, for exactly one reason: no hash. So a
//   password landing on it completes it and the row becomes `active`; leaving it `invited` would show
//   the manager a success message and the sign-in page a refusal. `inactive` is not promoted by the
//   same write, because disabling a person is a decision somebody made about them and supplying a
//   credential is not that decision. Taking a password off an `active` row demotes it to `inactive`,
//   which is the inverse of the rule and the contradiction `updateEmployee` already refuses to store.
//
// ONE CREDENTIAL, TWO DOORS — AND BOTH HAVE TO BE OPEN
//   `signInAtCounter` checks the PIN and then `status = 'active'`, and `active` is only reachable by
//   a row that has a password. A till-only cashier therefore needs a sign-in password as well as a
//   PIN. That is not this module's preference; it is what the two verification paths say, and the
//   screen states it so that nobody discovers it with a queue at the counter.
//
// THE LIST IS A KEYSET PAGE, ON PURPOSE THE SAME ORDER AS THE REGISTER
//   `(lower(name), id)`, walked by `staff_name_idx`, because a screen that ordered the same people
//   differently from the register would be asked which list is right. The two per-row lookups are
//   bounded by one person: live sessions ride `app_sessions_active_idx` (partial, `revoked_at IS
//   NULL`), last-seen rides `app_sessions_staff_seen_idx` (0020). Neither is a scan of the history,
//   and there is no `COUNT(*)` over the table or the branch anywhere in this file.

import { query, withTransaction } from '../db/pool'
import { auditIn } from '../audit'
import { ApiError } from '../http/errors'
import { decodeCursor, encodeCursor, toCursorPage, type CursorPage } from '../http/envelope'
import { z } from 'zod'
import { hashPassword, hashPin } from '../security/password'
import { revokeAllForStaffIn, type Principal } from '../security/session'
import type { CounterSetInput, PasswordSetInput, StaffSearchQuery } from '../contracts/staff'
import { assertInBranch, listBranch } from './hr-common'

export type StaffIdentityDto = {
  id: string
  name: string
  email: string | null
  phone: string | null
  status: 'active' | 'inactive' | 'invited'
  roleId: string
  roleName: string
  branchId: string
  branchName: string
  /** Whether a password exists on the row — the back-office door. Never the hash. */
  canSignIn: boolean
  /** The code typed at the till, or null when the person has never been given one. */
  counterId: string | null
  /**
   * Whether a PIN exists. Separate from `counterId` on purpose: `signInAtCounter` answers these two
   * states with two different sentences, and a row with a code and no PIN is a real, fixable thing
   * the manager should be able to see rather than guess.
   */
  hasPin: boolean
  /**
   * Sessions that are unrevoked and inside their idle deadline right now. A count of one person's
   * session rows, not of the table — the same shape as the register's pending-leave count.
   */
  liveSessions: number
  /** ISO instant of the most recent request this account made, from any device. */
  lastSeenAt: string | null
  createdAt: string
}

type IdentityRow = {
  id: string
  name: string
  email: string | null
  phone: string | null
  status: 'active' | 'inactive' | 'invited'
  role_id: string
  role_name: string
  branch_id: string
  branch_name: string
  pos_user_id: string | null
  can_sign_in: boolean
  has_pin: boolean
  live_sessions: number | null
  last_seen_at: Date | null
  created_at: Date
}

const SELECT_IDENTITY = `
  SELECT s.id,
         s.name,
         s.email::text AS email,
         s.phone,
         s.status,
         s.role_id,
         r.name AS role_name,
         s.branch_id,
         b.name AS branch_name,
         s.pos_user_id,
         (s.password_hash IS NOT NULL) AS can_sign_in,
         (s.pos_pin_hash IS NOT NULL) AS has_pin,
         (SELECT count(*)::int
            FROM app_sessions a
           WHERE a.staff_id = s.id
             AND a.revoked_at IS NULL
             AND a.expires_at > now()) AS live_sessions,
         (SELECT max(a.last_seen_at) FROM app_sessions a WHERE a.staff_id = s.id) AS last_seen_at,
         s.created_at
    FROM staff s
    JOIN roles r ON r.id = s.role_id
    JOIN branches b ON b.id = s.branch_id`

const asIdentity = (row: IdentityRow): StaffIdentityDto => ({
  id: row.id,
  name: row.name,
  email: row.email,
  phone: row.phone,
  status: row.status,
  roleId: row.role_id,
  roleName: row.role_name,
  branchId: row.branch_id,
  branchName: row.branch_name,
  canSignIn: row.can_sign_in,
  counterId: row.pos_user_id,
  hasPin: row.has_pin,
  liveSessions: Number(row.live_sessions ?? 0),
  lastSeenAt: row.last_seen_at ? row.last_seen_at.toISOString() : null,
  createdAt: row.created_at.toISOString(),
})

const identityCursorSchema = z.object({
  /** The lowercased name: the expression `staff_name_idx` walks. */
  name: z.string().min(1),
  id: z.string().uuid(),
})

/**
 * The people who sign in, A→Z — the register projected as identities.
 *
 * Branch scope is the register's rule, read from the session rather than the query string: an owner
 * who names no branch sees the whole shop, everybody else sees their own.
 */
export async function listStaffIdentities(
  principal: Principal,
  params: StaffSearchQuery,
): Promise<CursorPage<StaffIdentityDto>> {
  const branchId = listBranch(principal, null)
  const cursor = params.cursor
    ? identityCursorSchema.parse(decodeCursor(params.cursor, identityCursorSchema))
    : null

  const rows = await query<IdentityRow>(
    `${SELECT_IDENTITY}
      WHERE ($1::uuid IS NULL OR s.branch_id = $1::uuid)
        AND ($2::text IS NULL OR s.name ILIKE '%' || $2 || '%'
                            OR s.email ILIKE '%' || $2 || '%'
                            OR s.phone ILIKE '%' || $2 || '%')
        AND ($3::staff_status IS NULL OR s.status = $3::staff_status)
        AND ($4::uuid IS NULL OR s.role_id = $4::uuid)
        AND ($5::text IS NULL OR (lower(s.name), s.id) > ($5::text, $6::uuid))
      ORDER BY lower(s.name), s.id
      LIMIT $7`,
    [
      branchId,
      params.q ?? null,
      params.status ?? null,
      params.roleId ?? null,
      cursor?.name ?? null,
      cursor?.id ?? null,
      params.limit + 1,
    ],
  )

  return toCursorPage(rows.rows.map(asIdentity), params.limit, (row) =>
    encodeCursor({ name: row.name.toLowerCase(), id: row.id }),
  )
}

/** One person, with the two doors and where they are standing. */
export async function getStaffIdentity(principal: Principal, id: string): Promise<StaffIdentityDto> {
  const row = await query<IdentityRow>(`${SELECT_IDENTITY} WHERE s.id = $1`, [id])
  const person = row.rows[0]
  if (!person) throw new ApiError('NOT_FOUND', 'That person is not on the staff register.')
  assertInBranch(principal, person.branch_id)
  return asIdentity(person)
}

// ---------------------------------------------------------------------------
// The sign-in password
// ---------------------------------------------------------------------------

/**
 * Gives a person their back-office password, or replaces it.
 *
 * The hash is made before the transaction opens: Argon2id at 19 MiB and t=2 is tens of milliseconds,
 * and holding a row lock across it would make one manager's keystroke block the register. `auth.ts`
 * makes the same choice for the same reason.
 */
export async function setSignInPassword(
  principal: Principal,
  id: string,
  input: PasswordSetInput,
): Promise<StaffIdentityDto> {
  const hashed = await hashPassword(input.password)

  await withTransaction(async (client) => {
    const current = await client.query<{ status: string; branch_id: string; had_password: boolean }>(
      `SELECT s.status, s.branch_id, (s.password_hash IS NOT NULL) AS had_password
         FROM staff s WHERE s.id = $1 FOR UPDATE`,
      [id],
    )
    const person = current.rows[0]
    if (!person) throw new ApiError('NOT_FOUND', 'That person is not on the staff register.')
    assertInBranch(principal, person.branch_id)

    // Only `invited` is completed by this write. See the header: `inactive` is a decision, not a gap.
    const activated = person.status === 'invited'

    await client.query(
      `UPDATE staff
          SET password_hash = $2,
              status = CASE WHEN $3::boolean THEN 'active'::staff_status ELSE status END
        WHERE id = $1`,
      [id, hashed, activated],
    )

    const sessionsRevoked = await revokeAllForStaffIn(client, id, 'password_changed')

    await auditIn(client, {
      staffId: principal.staffId,
      // The password itself is not in here, and never will be: this row is read by whoever opens the
      // activity log, and a metadata field that could hold a secret would eventually hold one.
      action: 'staff.password_set',
      target: `staff:${id}`,
      metadata: { activated, replaced: person.had_password, sessionsRevoked },
    })
  })

  return getStaffIdentity(principal, id)
}

/**
 * Takes the back-office password away — the person has left, or the account is being closed.
 *
 * Refused for the caller's own row. The account being edited is the account making the request, so a
 * success here means the next click from this screen arrives with no credential behind it and nobody
 * else guaranteed to be signed in to undo it.
 */
export async function removeSignInPassword(principal: Principal, id: string): Promise<StaffIdentityDto> {
  if (id === principal.staffId) {
    throw new ApiError(
      'CONFLICT',
      'You cannot remove the sign-in you are using. Ask another owner to do it, or sign out from your profile first.',
    )
  }

  await withTransaction(async (client) => {
    const current = await client.query<{ status: string; branch_id: string; has_password: boolean }>(
      `SELECT s.status, s.branch_id, (s.password_hash IS NOT NULL) AS has_password
         FROM staff s WHERE s.id = $1 FOR UPDATE`,
      [id],
    )
    const person = current.rows[0]
    if (!person) throw new ApiError('NOT_FOUND', 'That person is not on the staff register.')
    assertInBranch(principal, person.branch_id)

    if (!person.has_password) {
      throw new ApiError(
        'CONFLICT',
        'This person has no sign-in password to remove. They were added to the register and never given one.',
      )
    }

    await client.query(
      `UPDATE staff
          SET password_hash = NULL,
              status = CASE WHEN status = 'active'::staff_status THEN 'inactive'::staff_status ELSE status END
        WHERE id = $1`,
      [id],
    )

    const sessionsRevoked = await revokeAllForStaffIn(client, id, 'password_changed')

    await auditIn(client, {
      staffId: principal.staffId,
      action: 'staff.password_removed',
      target: `staff:${id}`,
      metadata: { wasActive: person.status === 'active', sessionsRevoked },
    })
  })

  return getStaffIdentity(principal, id)
}

// ---------------------------------------------------------------------------
// The counter: code and PIN
// ---------------------------------------------------------------------------

/**
 * Gives a person the till credential: the code the keypad resolves them from, and the PIN they type.
 *
 * They arrive together because one without the other is half a till — a code with no PIN is the exact
 * state `signInAtCounter` has a bespoke sentence for. Setting the PIN revokes their sessions, so a
 * PIN that has been read over a shoulder stops working at every till the moment it is replaced.
 */
export async function setCounter(
  principal: Principal,
  id: string,
  input: CounterSetInput,
): Promise<{ id: string; counterId: string; hasPin: true; sessionsRevoked: number }> {
  const hashed = await hashPin(input.pin)

  const sessionsRevoked = await withTransaction(async (client) => {
    const current = await client.query<{ branch_id: string; pos_user_id: string | null }>(
      `SELECT s.branch_id, s.pos_user_id FROM staff s WHERE s.id = $1 FOR UPDATE`,
      [id],
    )
    const person = current.rows[0]
    if (!person) throw new ApiError('NOT_FOUND', 'That person is not on the staff register.')
    assertInBranch(principal, person.branch_id)

    // Asked before the write so the refusal can name the holder. The unique key is still the thing
    // that decides: two managers saving the same code at once cannot both win.
    const clash = await client.query<{ name: string }>(
      `SELECT name FROM staff WHERE pos_user_id = $1 AND id <> $2`,
      [input.counterId, id],
    )
    if (clash.rows[0]) {
      throw new ApiError(
        'CONFLICT',
        `${clash.rows[0].name} already uses counter code ${input.counterId}. One code has to mean one person, or every sale it rings up is attributed to the wrong name.`,
      )
    }

    await client.query(
      `UPDATE staff
          SET pos_user_id = $2, pos_pin_hash = $3, pos_pin_salt = NULL
        WHERE id = $1`,
      [id, input.counterId, hashed],
    )

    const revoked = await revokeAllForStaffIn(client, id, 'pin_changed')

    await auditIn(client, {
      staffId: principal.staffId,
      action: 'staff.counter_set',
      target: `staff:${id}`,
      metadata: { counterId: input.counterId, replaced: person.pos_user_id !== null, sessionsRevoked: revoked },
    })

    return revoked
  })

  return { id, counterId: input.counterId, hasPin: true, sessionsRevoked }
}

/**
 * Removes the till credential: the PIN and the code together.
 *
 * Clearing only the PIN while leaving the code would keep the person findable at a keypad and leave
 * them staring at "ask a manager to set one"; clearing only the code would strand a PIN nobody can
 * type. The column `pos_pin_salt` is set NULL on the way out for the reason `terminals.ts` records:
 * the PHC hash carries its own salt, and a stale one reads as a second, unused credential.
 */
export async function clearCounter(
  principal: Principal,
  id: string,
): Promise<{ id: string; counterId: null; hasPin: false; sessionsRevoked: number }> {
  const sessionsRevoked = await withTransaction(async (client) => {
    const current = await client.query<{ branch_id: string; pos_user_id: string | null; has_pin: boolean }>(
      `SELECT s.branch_id, s.pos_user_id, (s.pos_pin_hash IS NOT NULL) AS has_pin
         FROM staff s WHERE s.id = $1 FOR UPDATE`,
      [id],
    )
    const person = current.rows[0]
    if (!person) throw new ApiError('NOT_FOUND', 'That person is not on the staff register.')
    assertInBranch(principal, person.branch_id)

    if (person.pos_user_id === null && !person.has_pin) {
      throw new ApiError('CONFLICT', 'This person has no counter code or PIN to remove.')
    }

    await client.query(`UPDATE staff SET pos_user_id = NULL, pos_pin_hash = NULL, pos_pin_salt = NULL WHERE id = $1`, [id])

    const revoked = await revokeAllForStaffIn(client, id, 'pin_changed')

    await auditIn(client, {
      staffId: principal.staffId,
      action: 'staff.counter_cleared',
      target: `staff:${id}`,
      metadata: { counterId: person.pos_user_id, sessionsRevoked: revoked },
    })

    return revoked
  })

  return { id, counterId: null, hasPin: false, sessionsRevoked }
}

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------

export type StaffSessionDto = {
  id: string
  /** Where the sign-in came from. `inet` arrives as text; it is a fact, not a search key. */
  ip: string | null
  /** What the browser called itself. Free text, unverified, and labelled as such on the screen. */
  device: string | null
  branchName: string | null
  signedInAt: string
  lastSeenAt: string
  expiresAt: string
}

type SessionRow = {
  id: string
  ip: string | null
  user_agent: string | null
  branch_name: string | null
  created_at: Date
  last_seen_at: Date
  expires_at: Date
}

const sessionCursorSchema = z.object({
  lastSeenAt: z.string().min(10),
  id: z.string().uuid(),
})

/**
 * Where this person is signed in right now.
 *
 * Only live rows: `revoked_at IS NULL AND expires_at > now()`. A revoked session is a row waiting for
 * the maintenance sweep, and listing it beside a live one would ask the manager to work out which
 * column decides, which is exactly the question `purgeExpiredSessions` already answers.
 *
 * Walked on `(last_seen_at DESC, id DESC)` — newest activity first, because the question this screen
 * is opened with is "which laptop is still on".
 */
export async function listStaffSessions(
  principal: Principal,
  staffId: string,
  params: { limit: number; cursor?: string },
): Promise<CursorPage<StaffSessionDto>> {
  // The branch rule is the person's, not the session's: a session inherits its owner's branch, so
  // checking the row once here covers every session page under it.
  await getStaffIdentity(principal, staffId)

  const cursor = params.cursor
    ? sessionCursorSchema.parse(decodeCursor(params.cursor, sessionCursorSchema))
    : null

  const rows = await query<SessionRow>(
    `SELECT a.id,
            a.ip::text AS ip,
            a.user_agent,
            b.name AS branch_name,
            a.created_at,
            a.last_seen_at,
            a.expires_at
       FROM app_sessions a
       LEFT JOIN branches b ON b.id = a.branch_id
      WHERE a.staff_id = $1
        AND a.revoked_at IS NULL
        AND a.expires_at > now()
        AND ($2::timestamptz IS NULL OR (a.last_seen_at, a.id) < ($2::timestamptz, $3::uuid))
      ORDER BY a.last_seen_at DESC, a.id DESC
      LIMIT $4`,
    [staffId, cursor ? new Date(cursor.lastSeenAt) : null, cursor?.id ?? null, params.limit + 1],
  )

  return toCursorPage(
    rows.rows.map((row) => ({
      id: row.id,
      ip: row.ip,
      device: row.user_agent,
      branchName: row.branch_name,
      signedInAt: row.created_at.toISOString(),
      lastSeenAt: row.last_seen_at.toISOString(),
      expiresAt: row.expires_at.toISOString(),
    })),
    params.limit,
    (row) => encodeCursor({ lastSeenAt: row.lastSeenAt, id: row.id }),
  )
}

/**
 * Ends every session this person has, on every device and every till.
 *
 * This is the answer to the sentence `updateEmployee` writes when somebody signed in is moved to
 * another branch — "end those sessions before moving them" — which previously had no button anywhere
 * in the application. It is also the answer to a laptop left open in the stockroom.
 *
 * Zero live sessions is an answer, not a failure: the operator asked to be sure, and the honest reply
 * is that there was nothing to end.
 */
export async function endAllSessions(
  principal: Principal,
  staffId: string,
): Promise<{ id: string; sessionsRevoked: number }> {
  const sessionsRevoked = await withTransaction(async (client) => {
    const person = await client.query<{ branch_id: string; name: string }>(
      `SELECT s.branch_id, s.name FROM staff s WHERE s.id = $1 FOR UPDATE`,
      [staffId],
    )
    const found = person.rows[0]
    if (!found) throw new ApiError('NOT_FOUND', 'That person is not on the staff register.')
    assertInBranch(principal, found.branch_id)

    const revoked = await revokeAllForStaffIn(client, staffId, 'administrative')

    await auditIn(client, {
      staffId: principal.staffId,
      action: 'staff.sessions_ended',
      target: `staff:${staffId}`,
      metadata: { sessionsRevoked: revoked },
    })

    return revoked
  })

  return { id: staffId, sessionsRevoked }
}
