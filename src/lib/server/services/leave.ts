import 'server-only'

// Leave requests and the decision on them.
//
// WHAT A REQUEST IS
//   A person is away for a stretch of days. The range is the fact; the number of days
//   is DERIVED from it (inclusive calendar days) and written down, so the paper and
//   the row cannot disagree. The contractor's rule — how many paid days somebody has
//   left — is not here, because nobody has told this system what it is, and a
//   balance invented in a browser is worse than no balance at all.
//
// WHY THE DAYS ARE CALENDAR DAYS AND NOT WORKING DAYS
//   "Working days" depends on the shop's week, its public holidays and its shift
//   pattern. None of those are in this schema, so claiming to count working days would
//   be claiming to know something the database does not. Inclusive calendar days is
//   the count that can be derived from the two dates that were actually typed.
//
// ONE DECISION, AND THE TRAIL OF IT
//   A request is `pending`, then `approved` or `declined`. It is decided ONCE: the
//   state, who decided it, when, and what they said are all written together, so the
//   employee who comes back next week asking "who refused this?" gets an answer. A
//   second decision is refused rather than applied — a decision that can be rewritten
//   silently is not a decision. Changing the outcome means filing a new request.
//
// WHY APPROVING IS CHECKED AGAINST THE OTHER APPROVED REQUESTS
//   Two overlapping approvals for the same person are a double booking: the roster
//   says they are away twice over, and whoever does the cover does not know which
//   day they are actually there. The check is made against APPROVED requests only,
//   because two people can put in a request for the same week and one of them will
//   not get it.

import { z } from 'zod'
import { query, withTransaction } from '../db/pool'
import { auditIn } from '../audit'
import { ApiError } from '../http/errors'
import { decodeCursor, encodeCursor, toCursorPage, type CursorPage } from '../http/envelope'
import type { Principal } from '../security/session'
import type { LeaveCreateInput, LeaveDecisionInput, LeaveSearchQuery } from '../contracts/hr'
import { assertInBranch, listBranch } from './hr-common'

export type LeaveDto = {
  id: string
  staffId: string
  staffName: string
  branchId: string
  kind: string
  /** `YYYY-MM-DD`. */
  startsOn: string
  /** `YYYY-MM-DD`. */
  endsOn: string
  /** Inclusive calendar days, derived from the range. */
  days: number
  reason: string | null
  state: 'pending' | 'approved' | 'declined'
  decidedBy: string | null
  decidedByName: string | null
  decidedAt: string | null
  decisionNote: string | null
  createdAt: string
}

type LeaveRow = {
  id: string
  staff_id: string
  staff_name: string
  branch_id: string
  kind: string
  starts_on: string
  ends_on: string
  days: number
  reason: string | null
  state: 'pending' | 'approved' | 'declined'
  decided_by: string | null
  decided_by_name: string | null
  decided_at: Date | null
  decision_note: string | null
  created_at: Date
}

const leaveCursorSchema = z.object({
  createdAt: z.string().min(10),
  id: z.string().uuid(),
})

const SELECT_LEAVE = `
  SELECT lr.id,
         lr.staff_id,
         st.name AS staff_name,
         st.branch_id,
         lr.kind,
         to_char(lr.starts_on, 'YYYY-MM-DD') AS starts_on,
         to_char(lr.ends_on, 'YYYY-MM-DD') AS ends_on,
         lr.days,
         lr.reason,
         lr.state,
         lr.decided_by,
         dec.name AS decided_by_name,
         lr.decided_at,
         lr.decision_note,
         lr.created_at
    FROM leave_requests lr
    JOIN staff st ON st.id = lr.staff_id
    LEFT JOIN staff dec ON dec.id = lr.decided_by`

const asLeave = (row: LeaveRow): LeaveDto => ({
  id: row.id,
  staffId: row.staff_id,
  staffName: row.staff_name,
  branchId: row.branch_id,
  kind: row.kind,
  startsOn: row.starts_on,
  endsOn: row.ends_on,
  days: Number(row.days),
  reason: row.reason,
  state: row.state,
  decidedBy: row.decided_by,
  decidedByName: row.decided_by_name,
  decidedAt: row.decided_at ? row.decided_at.toISOString() : null,
  decisionNote: row.decision_note,
  createdAt: row.created_at.toISOString(),
})

/**
 * The leave register, newest first.
 *
 * The branch comes from the session, not from the request: the employee is the
 * filter, and the employee's branch is a fact about the employee.
 */
export async function listLeave(principal: Principal, params: LeaveSearchQuery): Promise<CursorPage<LeaveDto>> {
  const branchId = listBranch(principal, null)
  const cursor = params.cursor ? leaveCursorSchema.parse(decodeCursor(params.cursor, leaveCursorSchema)) : null

  const rows = await query<LeaveRow>(
    `${SELECT_LEAVE}
      WHERE ($1::uuid IS NULL OR st.branch_id = $1::uuid)
        AND ($2::leave_state IS NULL OR lr.state = $2::leave_state)
        AND ($3::uuid IS NULL OR lr.staff_id = $3::uuid)
        AND ($4::date IS NULL OR lr.ends_on >= $4::date)
        AND ($5::date IS NULL OR lr.starts_on <= $5::date)
        AND ($6::text IS NULL OR st.name ILIKE '%' || $6 || '%' OR lr.reason ILIKE '%' || $6 || '%')
        AND ($7::timestamptz IS NULL OR (lr.created_at, lr.id) < ($7::timestamptz, $8::uuid))
      ORDER BY lr.created_at DESC, lr.id DESC
      LIMIT $9`,
    [
      branchId,
      params.state ?? null,
      params.staffId ?? null,
      params.from ?? null,
      params.to ?? null,
      params.q ?? null,
      cursor?.createdAt ?? null,
      cursor?.id ?? null,
      params.limit + 1,
    ],
  )

  return toCursorPage(rows.rows.map(asLeave), params.limit, (row) =>
    encodeCursor({ createdAt: row.createdAt, id: row.id }),
  )
}

/** One request, with the decision trail on it. */
export async function getLeave(principal: Principal, id: string): Promise<LeaveDto> {
  const row = await query<LeaveRow>(`${SELECT_LEAVE} WHERE lr.id = $1`, [id])
  const request = row.rows[0]
  if (!request) throw new ApiError('NOT_FOUND', 'That leave request does not exist.')
  assertInBranch(principal, request.branch_id)
  return asLeave(request)
}

/**
 * Records a request.
 *
 * The employee has to be somebody in this shop — and, for everybody except the owner,
 * somebody at the caller's own branch. The number of days is derived here, in the
 * transaction that writes the row, from the two dates that were typed: a client that
 * sent its own arithmetic would be a client that could send eleven days for a
 * fortnight.
 */
export async function createLeave(principal: Principal, input: LeaveCreateInput): Promise<LeaveDto> {
  const id = await withTransaction(async (client) => {
    const person = await client.query<{ id: string; branch_id: string; name: string }>(
      'SELECT id, branch_id, name FROM staff WHERE id = $1',
      [input.staffId],
    )
    const employee = person.rows[0]
    if (!employee) throw new ApiError('NOT_FOUND', 'That employee does not exist.')
    assertInBranch(principal, employee.branch_id)

    const clash = await client.query<{ id: string; starts_on: string; ends_on: string }>(
      `SELECT lr.id, to_char(lr.starts_on, 'YYYY-MM-DD') AS starts_on, to_char(lr.ends_on, 'YYYY-MM-DD') AS ends_on
         FROM leave_requests lr
        WHERE lr.staff_id = $1
          AND lr.state = 'approved'
          AND lr.starts_on <= $3::date
          AND lr.ends_on >= $2::date
        LIMIT 1`,
      [input.staffId, input.startsOn, input.endsOn],
    )
    const booked = clash.rows[0]
    if (booked) {
      throw new ApiError(
        'CONFLICT',
        `${employee.name} already has approved leave over ${booked.starts_on} → ${booked.ends_on}. Those dates overlap.`,
        { details: { conflictingRequestId: booked.id } },
      )
    }

    const inserted = await client.query<{ id: string }>(
      `INSERT INTO leave_requests (staff_id, kind, starts_on, ends_on, days, reason, state)
       VALUES ($1, $2, $3::date, $4::date, ($4::date - $3::date + 1), $5, 'pending')
       RETURNING id`,
      [input.staffId, input.kind, input.startsOn, input.endsOn, input.reason?.trim() || null],
    )
    const requestId = inserted.rows[0]!.id

    await auditIn(client, {
      staffId: principal.staffId,
      action: 'leave.requested',
      target: `leave:${requestId}`,
      metadata: {
        staffId: input.staffId,
        kind: input.kind,
        startsOn: input.startsOn,
        endsOn: input.endsOn,
      },
    })

    return requestId
  })

  return getLeave(principal, id)
}

/**
 * Decides a request.
 *
 * One transaction, one decision: the state, who decided, when, and what they said are
 * written together with the audit row, or none of them are. The request is locked
 * first, so two managers pressing the button at the same moment produce one decision
 * and one refusal, not two decisions.
 */
export async function decideLeave(
  principal: Principal,
  id: string,
  input: LeaveDecisionInput,
): Promise<LeaveDto> {
  await withTransaction(async (client) => {
    const current = await client.query<{
      staff_id: string
      branch_id: string
      staff_name: string
      state: 'pending' | 'approved' | 'declined'
      starts_on: string
      ends_on: string
      decided_by_name: string | null
      decided_at: Date | null
    }>(
      `SELECT lr.staff_id, st.branch_id, st.name AS staff_name, lr.state,
              to_char(lr.starts_on, 'YYYY-MM-DD') AS starts_on,
              to_char(lr.ends_on, 'YYYY-MM-DD') AS ends_on,
              dec.name AS decided_by_name, lr.decided_at
         FROM leave_requests lr
         JOIN staff st ON st.id = lr.staff_id
         LEFT JOIN staff dec ON dec.id = lr.decided_by
        WHERE lr.id = $1
        FOR UPDATE OF lr`,
      [id],
    )
    const request = current.rows[0]
    if (!request) throw new ApiError('NOT_FOUND', 'That leave request does not exist.')
    assertInBranch(principal, request.branch_id)

    if (request.state !== 'pending') {
      const when = request.decided_at ? new Date(request.decided_at).toISOString().slice(0, 10) : 'earlier'
      const who = request.decided_by_name ? ` by ${request.decided_by_name}` : ''
      throw new ApiError(
        'CONFLICT',
        `This request was already ${request.state}${who} on ${when}. A decision is not rewritten — file a new request if the dates change.`,
        { details: { state: request.state } },
      )
    }

    if (input.decision === 'approved') {
      const clash = await client.query<{ id: string; starts_on: string; ends_on: string }>(
        `SELECT lr.id, to_char(lr.starts_on, 'YYYY-MM-DD') AS starts_on, to_char(lr.ends_on, 'YYYY-MM-DD') AS ends_on
           FROM leave_requests lr
          WHERE lr.staff_id = $1
            AND lr.id <> $4
            AND lr.state = 'approved'
            AND lr.starts_on <= $3::date
            AND lr.ends_on >= $2::date
          LIMIT 1`,
        [request.staff_id, request.starts_on, request.ends_on, id],
      )
      const booked = clash.rows[0]
      if (booked) {
        throw new ApiError(
          'CONFLICT',
          `${request.staff_name} already has approved leave over ${booked.starts_on} → ${booked.ends_on}. Two approvals over the same days is a double booking.`,
          { details: { conflictingRequestId: booked.id } },
        )
      }
    }

    const decided = await client.query(
      `UPDATE leave_requests
          SET state = $2::leave_state,
              decided_by = $3,
              decided_at = now(),
              decision_note = $4
        WHERE id = $1 AND state = 'pending'`,
      [id, input.decision, principal.staffId, input.note?.trim() || null],
    )
    if (!decided.rowCount) throw new ApiError('CONFLICT', 'That request was decided a moment ago. Reload the list.')

    await auditIn(client, {
      staffId: principal.staffId,
      action: `leave.${input.decision}`,
      target: `leave:${id}`,
      metadata: {
        staffId: request.staff_id,
        startsOn: request.starts_on,
        endsOn: request.ends_on,
        note: input.note ?? null,
      },
    })
  })

  return getLeave(principal, id)
}
