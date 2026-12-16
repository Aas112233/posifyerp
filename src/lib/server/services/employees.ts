import 'server-only'

// The employee register.
//
// AN EMPLOYEE IS A `staff` ROW
//   This application already has one table for the people who work here: `staff` —
//   the same rows that sign in at the till, sign in to the back office and ring up
//   sales. A separate `employees` table would be a second representation of the same
//   person, and the two would disagree the moment somebody changed a name. So the
//   register IS the staff table, read through its role and branch, and the only extra
//   fact an employment carries here is the day it started (`employee_profiles`).
//
// WHAT A NEW ROW MAY NOT HAVE
//   * A PASSWORD. The endpoint creates a person on the roster; it does not create a
//     credential. There is no invitation mail in this system, and a button that says
//     "invite" while sending nothing is a button that lies to the person waiting for
//     the mail. The row is therefore created `invited` — on the roster, not able to
//     sign in — and the screen says exactly that.
//   * A `pos_user_id`. That number is the key at a counter keypad; making every new
//     employee a till login would hand over a till they were never given.
//
// WHAT IS NOT READ
//   `employee_profiles.salary`. The column exists, it is not empty in the seed, and
//   no endpoint here touches it. A salary is the most sensitive figure in this
//   register, it belongs to the payroll module, and no screen in the project has
//   earned the right to show it yet.
//
// THE LIST IS A KEYSET PAGE
//   Walked on `(lower(name), id)` — the order the screen displays, because a cursor
//   that walks a different order than the page shows skips rows at the boundary.
//   `staff_name_idx` (0014) serves it. The register is bounded by the number of people
//   a shop employs, but the walk is still a walk: no `OFFSET`, no `COUNT(*)`.

import { z } from 'zod'
import { query, withTransaction } from '../db/pool'
import { auditIn } from '../audit'
import { ApiError } from '../http/errors'
import { decodeCursor, encodeCursor, toCursorPage, type CursorPage } from '../http/envelope'
import type { Principal } from '../security/session'
import type { EmployeeCreateInput, EmployeePatchInput, EmployeeSearchQuery } from '../contracts/hr'
import { assertInBranch, listBranch, resolveBranch } from './hr-common'

export type EmployeeDto = {
  id: string
  name: string
  email: string | null
  phone: string | null
  status: 'active' | 'inactive' | 'invited'
  roleId: string
  roleName: string
  branchId: string
  branchName: string
  /** `YYYY-MM-DD`, or null when the employment has no recorded start. */
  hiredOn: string | null
  createdAt: string
  /**
   * Whether this row can sign in — that is, whether a password has been set on it.
   * The hash itself never leaves the database; this is a fact about the account, and
   * it is what lets the screen explain an `invited` row honestly.
   */
  canSignIn: boolean
  /** Leave requests waiting for a decision. Read from the requests, not from a counter column. */
  pendingLeave: number
}

type EmployeeRow = {
  id: string
  name: string
  email: string | null
  phone: string | null
  status: 'active' | 'inactive' | 'invited'
  role_id: string
  role_name: string
  branch_id: string
  branch_name: string
  hired_on: string | null
  created_at: Date
  can_sign_in: boolean
  pending_leave: number
}

const employeeCursorSchema = z.object({
  /** The lowercased name: the index the page walks. */
  name: z.string().min(1),
  id: z.string().uuid(),
})

const SELECT_EMPLOYEE = `
  SELECT s.id,
         s.name,
         s.email::text AS email,
         s.phone,
         s.status,
         s.role_id,
         r.name AS role_name,
         s.branch_id,
         b.name AS branch_name,
         to_char(ep.hired_on, 'YYYY-MM-DD') AS hired_on,
         s.created_at,
         (s.password_hash IS NOT NULL) AS can_sign_in,
         (SELECT count(*)::int
            FROM leave_requests lr
           WHERE lr.staff_id = s.id AND lr.state = 'pending') AS pending_leave
    FROM staff s
    JOIN roles r ON r.id = s.role_id
    JOIN branches b ON b.id = s.branch_id
    LEFT JOIN employee_profiles ep ON ep.staff_id = s.id`

const asEmployee = (row: EmployeeRow): EmployeeDto => ({
  id: row.id,
  name: row.name,
  email: row.email,
  phone: row.phone,
  status: row.status,
  roleId: row.role_id,
  roleName: row.role_name,
  branchId: row.branch_id,
  branchName: row.branch_name,
  hiredOn: row.hired_on,
  createdAt: row.created_at.toISOString(),
  canSignIn: row.can_sign_in,
  pendingLeave: Number(row.pending_leave ?? 0),
})

/**
 * The employee register, A→Z.
 *
 * The branch comes from the session. The owner's own branch is one branch among
 * several, so an owner who asks for no branch sees all of them; everyone else sees
 * exactly theirs, and asking for another branch is a refusal rather than a quiet
 * fall-back.
 */
export async function listEmployees(
  principal: Principal,
  params: EmployeeSearchQuery,
): Promise<CursorPage<EmployeeDto>> {
  const branchId = listBranch(principal, params.branchId)
  const cursor = params.cursor
    ? employeeCursorSchema.parse(decodeCursor(params.cursor, employeeCursorSchema))
    : null

  const rows = await query<EmployeeRow>(
    `${SELECT_EMPLOYEE}
      WHERE ($1::uuid IS NULL OR s.branch_id = $1::uuid)
        AND ($2::text IS NULL OR s.name ILIKE '%' || $2 || '%'
                            OR s.email ILIKE '%' || $2 || '%'
                            OR s.phone ILIKE '%' || $2 || '%')
        AND ($3::staff_status IS NULL OR s.status = $3::staff_status)
        AND ($4::text IS NULL OR (lower(s.name), s.id) > ($4::text, $5::uuid))
      ORDER BY lower(s.name), s.id
      LIMIT $6`,
    [
      branchId,
      params.q ?? null,
      params.status ?? null,
      cursor?.name ?? null,
      cursor?.id ?? null,
      params.limit + 1,
    ],
  )

  return toCursorPage(rows.rows.map(asEmployee), params.limit, (row) =>
    encodeCursor({ name: row.name.toLowerCase(), id: row.id }),
  )
}

/** One employee, with everything the register shows about them. */
export async function getEmployee(principal: Principal, id: string): Promise<EmployeeDto> {
  const row = await query<EmployeeRow>(`${SELECT_EMPLOYEE} WHERE s.id = $1`, [id])
  const employee = row.rows[0]
  if (!employee) throw new ApiError('NOT_FOUND', 'That employee does not exist.')
  assertInBranch(principal, employee.branch_id)
  return asEmployee(employee)
}

/**
 * Puts somebody on the roster.
 *
 * The row is created `invited` — it exists, it appears on the register, and it cannot
 * sign in, because no credential was created. The email address is optional for the
 * same reason: an address that nothing sends mail to is a way of having two people
 * in the register with the same name and no way to tell them apart, and the database
 * will refuse a duplicate anyway.
 */
export async function createEmployee(principal: Principal, input: EmployeeCreateInput): Promise<EmployeeDto> {
  const id = await withTransaction(async (client) => {
    const role = await client.query('SELECT id FROM roles WHERE id = $1', [input.roleId])
    if (!role.rows[0]) throw new ApiError('VALIDATION_ERROR', 'That role does not exist.')

    const branchId = resolveBranch(principal, input.branchId)

    const inserted = await client
      .query<{ id: string }>(
        `INSERT INTO staff (name, email, phone, role_id, branch_id, status)
         VALUES ($1, $2, $3, $4, $5, 'invited')
         RETURNING id`,
        [input.name, input.email ?? null, input.phone ?? null, input.roleId, branchId],
      )
      .catch((error) => {
        if ((error as { code?: string }).code === '23505') {
          throw new ApiError('CONFLICT', 'Another person already uses that email address.')
        }
        throw error
      })

    const employeeId = inserted.rows[0]!.id

    if (input.hiredOn) {
      await client.query(
        `INSERT INTO employee_profiles (staff_id, hired_on) VALUES ($1, $2::date)
         ON CONFLICT (staff_id) DO UPDATE SET hired_on = EXCLUDED.hired_on`,
        [employeeId, input.hiredOn],
      )
    }

    await auditIn(client, {
      staffId: principal.staffId,
      action: 'staff.created',
      target: `staff:${employeeId}`,
      metadata: { name: input.name, roleId: input.roleId, branchId, hiredOn: input.hiredOn ?? null },
    })

    return employeeId
  })

  return getEmployee(principal, id)
}

/**
 * Edits an employee.
 *
 * Two of the fields have rules that are not in the contract because the facts are not
 * in the request:
 *
 *   * `active` needs a password. A row marked active that has no credential is a
 *     person the register calls an employee of the shop and the sign-in page cannot
 *     admit, and that contradiction is worse than a row honestly marked `invited`.
 *   * `branch` is refused while the person has a live session, because a session is
 *     pinned to a branch by a foreign key and the database will not let the two
 *     disagree. The wording says what to do about it.
 */
export async function updateEmployee(
  principal: Principal,
  id: string,
  patch: EmployeePatchInput,
): Promise<EmployeeDto> {
  await withTransaction(async (client) => {
    const current = await client.query<{
      branch_id: string
      status: string
      has_password: boolean
    }>(
      `SELECT s.branch_id, s.status, (s.password_hash IS NOT NULL) AS has_password
         FROM staff s WHERE s.id = $1 FOR UPDATE`,
      [id],
    )
    const person = current.rows[0]
    if (!person) throw new ApiError('NOT_FOUND', 'That employee does not exist.')
    assertInBranch(principal, person.branch_id)

    if (patch.roleId) {
      const role = await client.query('SELECT id FROM roles WHERE id = $1', [patch.roleId])
      if (!role.rows[0]) throw new ApiError('VALIDATION_ERROR', 'That role does not exist.')
    }

    if (patch.status === 'active' && !person.has_password) {
      throw new ApiError(
        'CONFLICT',
        'This person has no sign-in yet, so there is nothing to activate. Give them a password first, or leave the record as it is.',
      )
    }

    const branchId = patch.branchId ? resolveBranch(principal, patch.branchId) : null

    await client
      .query(
        `UPDATE staff
            SET name = COALESCE($2, name),
                email = CASE WHEN $3::boolean THEN $4::citext ELSE email END,
                phone = CASE WHEN $5::boolean THEN $6 ELSE phone END,
                role_id = COALESCE($7, role_id),
                branch_id = COALESCE($8, branch_id),
                status = COALESCE($9, status)
          WHERE id = $1`,
        [
          id,
          patch.name ?? null,
          patch.email !== undefined,
          patch.email ?? null,
          patch.phone !== undefined,
          patch.phone ?? null,
          patch.roleId ?? null,
          branchId,
          patch.status ?? null,
        ],
      )
      .catch((error) => {
        if ((error as { code?: string }).code === '23505') {
          throw new ApiError('CONFLICT', 'Another person already uses that email address.')
        }
        // The session table pins a session to the branch of its staff member, so moving
        // somebody who is signed in is refused by the database. Say so in words.
        if ((error as { code?: string }).code === '23503') {
          throw new ApiError(
            'CONFLICT',
            'This person still has sign-in sessions at their old branch. End those sessions before moving them.',
          )
        }
        throw error
      })

    if (patch.hiredOn !== undefined) {
      await client.query(
        `INSERT INTO employee_profiles (staff_id, hired_on) VALUES ($1, $2::date)
         ON CONFLICT (staff_id) DO UPDATE SET hired_on = EXCLUDED.hired_on`,
        [id, patch.hiredOn],
      )
    }

    await auditIn(client, {
      staffId: principal.staffId,
      action: 'staff.updated',
      target: `staff:${id}`,
      metadata: { fields: Object.keys(patch) },
    })
  })

  return getEmployee(principal, id)
}

/**
 * Removes a person who was a typing mistake.
 *
 * A person who has worked here has rows behind them — a receipt, a day of attendance,
 * a leave request — and those rows have to keep saying who they were. So the delete is
 * only for a record that never happened, and everything else is answered with the
 * instruction that actually helps: set them inactive.
 */
export async function deleteEmployee(principal: Principal, id: string): Promise<{ id: string }> {
  await withTransaction(async (client) => {
    const refs = await client.query<{
      name: string
      branch_id: string
      sales: string
      attendance: string
      leave: string
      shifts: string
    }>(
      `SELECT s.name, s.branch_id,
              (SELECT count(*) FROM sales sa WHERE sa.staff_id = s.id)::text AS sales,
              (SELECT count(*) FROM attendance a WHERE a.staff_id = s.id)::text AS attendance,
              (SELECT count(*) FROM leave_requests lr WHERE lr.staff_id = s.id)::text AS leave,
              (SELECT count(*) FROM shifts sh WHERE sh.staff_id = s.id)::text AS shifts
         FROM staff s WHERE s.id = $1 FOR UPDATE`,
      [id],
    )
    const person = refs.rows[0]
    if (!person) throw new ApiError('NOT_FOUND', 'That employee does not exist.')
    assertInBranch(principal, person.branch_id)

    const blockers = [
      { count: Number(person.sales), label: 'sale' },
      { count: Number(person.attendance), label: 'attendance day' },
      { count: Number(person.leave), label: 'leave request' },
      { count: Number(person.shifts), label: 'shift' },
    ].filter((entry) => entry.count > 0)

    if (blockers.length) {
      throw new ApiError(
        'CONFLICT',
        `${person.name} has ${blockers.map((entry) => `${entry.count} ${entry.label}${entry.count === 1 ? '' : 's'}`).join(', ')} behind them. ` +
          'Set the record to inactive instead — the paperwork still has to be able to say who it was.',
        { details: { sales: person.sales, attendance: person.attendance, leave: person.leave, shifts: person.shifts } },
      )
    }

    await client.query('DELETE FROM staff WHERE id = $1', [id])

    await auditIn(client, {
      staffId: principal.staffId,
      action: 'staff.deleted',
      target: `staff:${id}`,
      metadata: { name: person.name },
    })
  })

  return { id }
}
